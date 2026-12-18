import { apiDelete, apiGet, apiGetOptional, apiPatchOptional, apiPost } from '@/api/client'
import { db } from '@/database/db'
import { createProject } from '@/database/factories'
import { logActivity } from '@/storage/activityRepo'
import { attachmentRepo } from '@/storage/attachmentRepo'
import { isServerStorage } from '@/storage/driver'
import { deleteFileFromFolder, getLinkedFolder } from '@/storage/fileSystem'
import type {
  ID,
  Milestone,
  Project,
  ProjectExpense,
  ProjectInstallment,
  ProjectLink,
  ProjectNote,
  ProjectStatus,
  Task,
  TimeEntry,
} from '@/types'
import { nowISO } from '@/utils/date'
import { byOrderThenCreated } from '@/utils/math'

export type ProjectRemoveOptions = { deleteTasks?: boolean } | 'delete' | 'detach'

function collectSubtreeIdsFromTasks(all: Task[], rootIds: ID[]): ID[] {
  const childrenOf = new Map<ID, ID[]>()
  for (const t of all) {
    if (!t.parentTaskId) continue
    const list = childrenOf.get(t.parentTaskId)
    if (list) list.push(t.id)
    else childrenOf.set(t.parentTaskId, [t.id])
  }
  const out: ID[] = []
  const queue = [...rootIds]
  const seen = new Set<ID>()
  while (queue.length > 0) {
    const current = queue.shift()!
    if (seen.has(current)) continue
    seen.add(current)
    out.push(current)
    for (const childId of childrenOf.get(current) ?? []) queue.push(childId)
  }
  return out
}

export const projectRepo = {
  async get(id: ID): Promise<Project | undefined> {
    if (isServerStorage()) {
      return apiGetOptional<Project>(`/api/projects/${encodeURIComponent(id)}`)
    }
    return db.projects.get(id)
  },

  async list(workspaceId: ID, statuses?: ProjectStatus[]): Promise<Project[]> {
    if (isServerStorage()) {
      const qs = statuses?.length ? `?status=${encodeURIComponent(statuses.join(','))}` : ''
      const rows = await apiGet<Project[]>(`/api/workspaces/${encodeURIComponent(workspaceId)}/projects${qs}`)
      return rows.sort(byOrderThenCreated)
    }
    const rows = await db.projects.where('workspaceId').equals(workspaceId).toArray()
    const filtered = statuses?.length ? rows.filter((p) => statuses.includes(p.status)) : rows
    return filtered.sort(byOrderThenCreated)
  },

  async active(workspaceId: ID): Promise<Project[]> {
    return projectRepo.list(workspaceId, ['active', 'planning'])
  },

  async create(workspaceId: ID, input: Partial<Project> = {}): Promise<Project> {
    const project = createProject(workspaceId, input)
    if (isServerStorage()) {
      return apiPost<Project>(`/api/workspaces/${encodeURIComponent(workspaceId)}/projects`, project)
    }
    await db.projects.add(project)
    await logActivity(workspaceId, 'project_created', 'project', project.id, `Created project “${project.name}”`)
    return project
  },

  async update(id: ID, patch: Partial<Project>): Promise<Project | undefined> {
    if (isServerStorage()) {
      return apiPatchOptional<Project>(`/api/projects/${encodeURIComponent(id)}`, patch)
    }
    const before = await db.projects.get(id)
    if (!before) return undefined
    const completing = patch.status === 'completed' && before.status !== 'completed'
    const next: Project = {
      ...before,
      ...patch,
      completedAt: completing ? nowISO() : patch.status && patch.status !== 'completed' ? null : before.completedAt,
      updatedAt: nowISO(),
    }
    await db.projects.put(next)
    if (completing) {
      await logActivity(next.workspaceId, 'project_completed', 'project', id, `Completed project “${next.name}”`)
    } else {
      await logActivity(next.workspaceId, 'project_updated', 'project', id, `Updated project “${next.name}”`)
    }
    return next
  },

  /** Add/replace/remove milestones; milestone completion feeds project progress. */
  async setMilestones(id: ID, milestones: Milestone[]): Promise<void> {
    if (isServerStorage()) {
      await apiPatchOptional<Project>(`/api/projects/${encodeURIComponent(id)}`, { milestones })
      return
    }
    const nextIds = new Set(milestones.map((m) => m.id))
    await db.transaction('rw', [db.projects, db.projectInstallments, db.tasks], async () => {
      const project = await db.projects.get(id)
      const now = nowISO()
      await db.projects.update(id, { milestones, updatedAt: now })
      if (project) {
        const linkedInstallments = await db.projectInstallments
          .where('projectId')
          .equals(id)
          .toArray()
        for (const inst of linkedInstallments) {
          if (inst.milestoneId && !nextIds.has(inst.milestoneId)) {
            await db.projectInstallments.update(inst.id, { milestoneId: null, updatedAt: now })
          }
        }
        const linkedTasks = await db.tasks
          .where('[workspaceId+projectId]')
          .equals([project.workspaceId, id])
          .toArray()
        for (const task of linkedTasks) {
          if (task.milestoneId && !nextIds.has(task.milestoneId)) {
            await db.tasks.update(task.id, { milestoneId: null, updatedAt: now })
          }
        }
      }
    })
  },

  async toggleMilestone(id: ID, milestoneId: ID): Promise<void> {
    const project = await projectRepo.get(id)
    if (!project) return
    const milestones = project.milestones.map((m) =>
      m.id === milestoneId
        ? { ...m, completed: !m.completed, completedAt: !m.completed ? nowISO() : null }
        : m,
    )
    if (isServerStorage()) {
      await apiPatchOptional<Project>(`/api/projects/${encodeURIComponent(id)}`, { milestones })
      return
    }
    await db.projects.update(id, { milestones, updatedAt: nowISO() })
  },

  /**
   * Report what deleting a project would take with it, so the confirm dialog can
   * state real numbers instead of a generic warning.
   */
  async deletionImpact(id: ID): Promise<{
    tasks: number
    attachments: number
    timeEntries: number
    installments: number
    expenses: number
    links: number
    notes: number
  }> {
    const project = await projectRepo.get(id)
    if (!project) {
      return { tasks: 0, attachments: 0, timeEntries: 0, installments: 0, expenses: 0, links: 0, notes: 0 }
    }

    if (isServerStorage()) {
      const ws = encodeURIComponent(project.workspaceId)
      const [tasks, allAttachments, allTimeEntries, installments, expenses, links, notes] = await Promise.all([
        apiGet<Task[]>(`/api/workspaces/${ws}/tasks?projectId=${encodeURIComponent(id)}`),
        attachmentRepo.forWorkspace(project.workspaceId),
        apiGet<TimeEntry[]>(`/api/workspaces/${ws}/time-entries`),
        apiGet<ProjectInstallment[]>(
          `/api/workspaces/${ws}/projects/${encodeURIComponent(id)}/installments`,
        ),
        apiGet<ProjectExpense[]>(
          `/api/workspaces/${ws}/projects/${encodeURIComponent(id)}/expenses`,
        ),
        apiGet<ProjectLink[]>(
          `/api/workspaces/${ws}/projects/${encodeURIComponent(id)}/links`,
        ),
        apiGet<ProjectNote[]>(
          `/api/workspaces/${ws}/projects/${encodeURIComponent(id)}/notes`,
        ),
      ])
      const taskIds = new Set(tasks.map((t) => t.id))
      const attachments = allAttachments.filter(
        (a) => a.projectId === id || (a.taskId && taskIds.has(a.taskId)),
      ).length
      const timeEntries = allTimeEntries.filter((e) => e.projectId === id).length
      return {
        tasks: tasks.length,
        attachments,
        timeEntries,
        installments: installments.length,
        expenses: expenses.length,
        links: links.length,
        notes: notes.length,
      }
    }

    const [tasks, allAttachments, allTimeEntries, installments, expenses, links, notes] = await Promise.all([
      db.tasks
        .where('[workspaceId+projectId]')
        .equals([project.workspaceId, id])
        .toArray(),
      attachmentRepo.forWorkspace(project.workspaceId),
      db.timeEntries.where('workspaceId').equals(project.workspaceId).toArray(),
      db.projectInstallments.where('[workspaceId+projectId]').equals([project.workspaceId, id]).count(),
      db.projectExpenses.where('[workspaceId+projectId]').equals([project.workspaceId, id]).count(),
      db.projectLinks.where('[workspaceId+projectId]').equals([project.workspaceId, id]).count(),
      db.projectNotes.where('[workspaceId+projectId]').equals([project.workspaceId, id]).count(),
    ])
    const taskIds = tasks.map((t) => t.id)
    const attachments = allAttachments.filter(
      (a) => a.projectId === id || (a.taskId && taskIds.includes(a.taskId)),
    ).length
    const timeEntries = allTimeEntries.filter((e) => e.projectId === id).length
    return { tasks: tasks.length, attachments, timeEntries, installments, expenses, links, notes }
  },

  /**
   * Delete a project. `options.deleteTasks` (default `false`) decides the fate
   * of its tasks: deleting them (along with subtasks, attachments, time entries,
   * and dependency references), or detaching them into the workspace inbox.
   * Detach is the default because losing work silently is the worse failure.
   */
  async remove(id: ID, options: ProjectRemoveOptions = { deleteTasks: false }): Promise<void> {
    const deleteTasks = typeof options === 'string' ? options === 'delete' : Boolean(options?.deleteTasks)

    if (isServerStorage()) {
      await apiDelete(`/api/projects/${encodeURIComponent(id)}?deleteTasks=${deleteTasks ? 'true' : 'false'}`)
      return
    }

    const fsCleanup: { workspaceId: ID; filePath: string }[] = []

    await db.transaction(
      'rw',
      [
        db.projects,
        db.projectInstallments,
        db.projectExpenses,
        db.projectLinks,
        db.projectNotes,
        db.tasks,
        db.attachments,
        db.blobs,
        db.timeEntries,
        db.focusSessions,
        db.goals,
        db.activity,
      ],
      async () => {
        const project = await db.projects.get(id)
        if (!project) return

        const projectTasks = await db.tasks
          .where('[workspaceId+projectId]')
          .equals([project.workspaceId, id])
          .toArray()
        const rootTaskIds = projectTasks.map((t) => t.id)
        let affectedTaskCount = rootTaskIds.length

        if (deleteTasks) {
          const wsTasks = await db.tasks.where('workspaceId').equals(project.workspaceId).toArray()
          const allTaskIds = collectSubtreeIdsFromTasks(wsTasks, rootTaskIds)
          const allTaskIdSet = new Set(allTaskIds)
          affectedTaskCount = allTaskIds.length

          for (const tid of allTaskIds) {
            const taskAtts = await db.attachments.where('taskId').equals(tid).toArray()
            const blobKeys = taskAtts
              .filter((a) => a.storage === 'indexeddb' && a.blobKey)
              .map((a) => a.blobKey!)
            if (blobKeys.length > 0) await db.blobs.bulkDelete(blobKeys)
            for (const att of taskAtts) {
              if (att.storage === 'filesystem' && att.filePath) {
                fsCleanup.push({ workspaceId: att.workspaceId, filePath: att.filePath })
              }
            }
            if (taskAtts.length > 0) await db.attachments.bulkDelete(taskAtts.map((a) => a.id))
            await db.timeEntries.where('taskId').equals(tid).delete()
            await db.focusSessions.where('taskId').equals(tid).modify({ taskId: null })
          }

          if (allTaskIds.length > 0) {
            await db.tasks.bulkDelete(allTaskIds)
          }

          // Clean up dependency edges on surviving tasks in the workspace.
          if (allTaskIdSet.size > 0) {
            const now = nowISO()
            for (const dep of wsTasks) {
              if (allTaskIdSet.has(dep.id)) continue
              if (dep.dependencies.some((d) => allTaskIdSet.has(d))) {
                await db.tasks.update(dep.id, {
                  dependencies: dep.dependencies.filter((d) => !allTaskIdSet.has(d)),
                  updatedAt: now,
                })
              }
            }
          }
        } else {
          const now = nowISO()
          for (const task of projectTasks) {
            await db.tasks.update(task.id, { projectId: null, milestoneId: null, updatedAt: now })
          }
        }

        const projectAtts = await db.attachments.where('projectId').equals(id).toArray()
        const projBlobKeys = projectAtts
          .filter((a) => a.storage === 'indexeddb' && a.blobKey)
          .map((a) => a.blobKey!)
        if (projBlobKeys.length > 0) await db.blobs.bulkDelete(projBlobKeys)
        for (const att of projectAtts) {
          if (att.storage === 'filesystem' && att.filePath) {
            fsCleanup.push({ workspaceId: att.workspaceId, filePath: att.filePath })
          }
        }
        if (projectAtts.length > 0) await db.attachments.bulkDelete(projectAtts.map((a) => a.id))

        await db.timeEntries.where('projectId').equals(id).modify({ projectId: null })
        await db.focusSessions.where('projectId').equals(id).modify({ projectId: null })

        // Unlink from any goals that referenced it.
        const goals = await db.goals.where('workspaceId').equals(project.workspaceId).toArray()
        const goalNow = nowISO()
        for (const goal of goals) {
          if (goal.linkedProjectIds.includes(id)) {
            await db.goals.update(goal.id, {
              linkedProjectIds: goal.linkedProjectIds.filter((p) => p !== id),
              updatedAt: goalNow,
            })
          }
        }

        await db.projectInstallments.where('projectId').equals(id).delete()
        await db.projectExpenses.where('projectId').equals(id).delete()
        await db.projectLinks.where('projectId').equals(id).delete()
        await db.projectNotes.where('projectId').equals(id).delete()

        await db.projects.delete(id)
        await logActivity(
          project.workspaceId,
          'project_deleted',
          'project',
          id,
          `Deleted project “${project.name}” (${deleteTasks ? `${affectedTaskCount} task(s) deleted` : `${affectedTaskCount} task(s) moved to Inbox`})`,
        )
      },
    )

    for (const item of fsCleanup) {
      try {
        const folder = await getLinkedFolder(item.workspaceId)
        if (folder) await deleteFileFromFolder(folder, item.filePath)
      } catch {
        // Ignore filesystem cleanup failures after atomic DB commit.
      }
    }
  },

  async reorder(ids: ID[]): Promise<void> {
    if (ids.length === 0) return
    if (isServerStorage()) {
      const first = await projectRepo.get(ids[0])
      if (!first) return
      await apiPost(`/api/workspaces/${encodeURIComponent(first.workspaceId)}/projects/reorder`, { ids })
      return
    }
    await db.transaction('rw', db.projects, async () => {
      for (let i = 0; i < ids.length; i++) {
        await db.projects.update(ids[i], { order: i, updatedAt: nowISO() })
      }
    })
  },

  async restoreRaw(project: Project): Promise<void> {
    if (isServerStorage()) {
      const existing = await projectRepo.get(project.id)
      if (existing) {
        await apiPatchOptional(`/api/projects/${encodeURIComponent(project.id)}`, project)
      } else {
        await apiPost(`/api/workspaces/${encodeURIComponent(project.workspaceId)}/projects`, project)
      }
      return
    }
    await db.projects.put(project)
  },
}
