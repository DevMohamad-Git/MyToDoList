import {
  apiGet,
  apiGetOptional,
  apiPatchOptional,
  apiPost,
  apiRequestJson,
  runBatched,
} from '@/api/client'
import { db } from '@/database/db'
import { createTask } from '@/database/factories'
import { CLOSED_TASK_STATUSES } from '@/config/constants'
import { logActivity } from '@/storage/activityRepo'
import { attachmentRepo, type DeletedAttachmentBackup } from '@/storage/attachmentRepo'
import { isServerStorage } from '@/storage/driver'
import { nextOccurrence } from '@/services/recurrence'
import type { DayKey, FocusSession, ID, Priority, Task, TaskStatus, TimeEntry } from '@/types'
import { nowISO, toDayKey, toISO } from '@/utils/date'
import { newId } from '@/utils/id'

/**
 * Task repository — the only module allowed to write to the `tasks` table.
 *
 * Two invariants it is responsible for:
 *  1. **Referential safety.** Deleting a task removes its subtrees, its
 *     attachments (and their blobs), its time entries, and any dependency edges
 *     pointing at it. Nothing is left dangling.
 *  2. **Audit completeness.** Every meaningful mutation writes an activity row,
 *     because the review and analytics features read history, not just state.
 */

export interface DeletedTaskSnapshot {
  tasks: Task[]
  attachments: DeletedAttachmentBackup[]
  timeEntries: TimeEntry[]
  focusSessionTaskLinks: { sessionId: ID; taskId: ID }[]
  removedDependencyLinks: { dependentTaskId: ID; dependencyId: ID }[]
}

export interface TaskFilter {
  status?: TaskStatus[]
  priority?: Priority[]
  projectId?: ID | null
  milestoneId?: ID | null
  goalId?: ID | null
  tags?: string[]
  /** Only tasks whose due date is before now and which are still open. */
  overdue?: boolean
  /** `true` = scheduled (has startDate), `false` = unscheduled. */
  scheduled?: boolean
  dueBefore?: string
  dueAfter?: string
  /** Substring match across title, description, notes and tags. */
  search?: string
  includeArchived?: boolean
  includeSubtasks?: boolean
  minEstimate?: number
  maxEstimate?: number
}

function matchesFilter(task: Task, filter: TaskFilter, now: Date): boolean {
  if (!filter.includeArchived && task.archived) return false
  if (!filter.includeSubtasks && task.parentTaskId) return false
  if (filter.status?.length && !filter.status.includes(task.status)) return false
  if (filter.priority?.length && !filter.priority.includes(task.priority)) return false
  if (filter.projectId !== undefined && task.projectId !== filter.projectId) return false
  if (filter.milestoneId !== undefined && (task.milestoneId ?? null) !== filter.milestoneId) return false
  if (filter.goalId !== undefined && task.goalId !== filter.goalId) return false
  if (filter.tags?.length && !filter.tags.every((t) => task.tags.includes(t))) return false
  if (filter.scheduled === true && !task.startDate) return false
  if (filter.scheduled === false && task.startDate) return false
  if (filter.overdue) {
    if (!task.dueDate) return false
    if (CLOSED_TASK_STATUSES.includes(task.status)) return false
    if (new Date(task.dueDate) >= now) return false
  }
  if (filter.dueBefore && (!task.dueDate || task.dueDate > filter.dueBefore)) return false
  if (filter.dueAfter && (!task.dueDate || task.dueDate < filter.dueAfter)) return false
  if (filter.minEstimate != null && (task.estimatedDuration ?? 0) < filter.minEstimate) return false
  if (filter.maxEstimate != null && (task.estimatedDuration ?? 0) > filter.maxEstimate) return false
  if (filter.search) {
    const q = filter.search.toLowerCase()
    const haystack = `${task.title}\n${task.description}\n${task.notes}\n${task.tags.join(' ')}`
    if (!haystack.toLowerCase().includes(q)) return false
  }
  return true
}

/** Pure in-memory filter + default sort matching `taskRepo.list`. */
export function filterTasks(
  rows: Task[],
  filter: TaskFilter = {},
  now: Date = new Date(),
): Task[] {
  return rows.filter((t) => matchesFilter(t, filter, now)).sort(compareTasks)
}

function collectSubtreeIds(all: Task[], rootId: ID): ID[] {
  const childrenOf = new Map<ID, ID[]>()
  for (const t of all) {
    if (!t.parentTaskId) continue
    const list = childrenOf.get(t.parentTaskId)
    if (list) list.push(t.id)
    else childrenOf.set(t.parentTaskId, [t.id])
  }
  const out: ID[] = []
  const queue = [rootId]
  const seen = new Set<ID>()
  while (queue.length) {
    const id = queue.shift()!
    if (seen.has(id)) continue
    seen.add(id)
    out.push(id)
    for (const child of childrenOf.get(id) ?? []) queue.push(child)
  }
  return out
}

function sortTopologicallyParentsFirst(tasks: Task[]): Task[] {
  const byId = new Map(tasks.map((t) => [t.id, t]))
  const depthOf = (task: Task): number => {
    let depth = 0
    let cur: Task | undefined = task
    const seen = new Set<ID>()
    while (cur?.parentTaskId && !seen.has(cur.id)) {
      seen.add(cur.id)
      const parent = byId.get(cur.parentTaskId)
      if (!parent) break
      depth++
      cur = parent
    }
    return depth
  }
  return [...tasks].sort((a, b) => depthOf(a) - depthOf(b))
}

export const taskRepo = {
  async get(id: ID): Promise<Task | undefined> {
    if (isServerStorage()) {
      return apiGetOptional<Task>(`/api/tasks/${encodeURIComponent(id)}`)
    }
    return db.tasks.get(id)
  },

  async getMany(ids: ID[]): Promise<Task[]> {
    if (ids.length === 0) return []
    if (isServerStorage()) {
      const items = await Promise.all(ids.map((id) => taskRepo.get(id)))
      return items.filter((t): t is Task => Boolean(t))
    }
    const rows = await db.tasks.bulkGet(ids)
    return rows.filter((t): t is Task => Boolean(t))
  },

  async allForWorkspace(workspaceId: ID): Promise<Task[]> {
    if (isServerStorage()) {
      return apiGet<Task[]>(`/api/workspaces/${encodeURIComponent(workspaceId)}/tasks`)
    }
    return db.tasks.where('workspaceId').equals(workspaceId).toArray()
  },

  /** Filtered list. Runs the indexed narrowing first, then in-memory predicates. */
  async list(workspaceId: ID, filter: TaskFilter = {}): Promise<Task[]> {
    let rows: Task[]
    if (isServerStorage()) {
      const params = new URLSearchParams()
      if (filter.projectId !== undefined && filter.projectId !== null) params.set('projectId', filter.projectId)
      if (filter.milestoneId !== undefined) params.set('milestoneId', filter.milestoneId === null ? 'null' : filter.milestoneId)
      if (filter.status && filter.status.length === 1) params.set('status', filter.status[0])
      if (filter.goalId !== undefined && filter.goalId !== null) params.set('goalId', filter.goalId)
      if (!filter.includeArchived) params.set('archived', 'false')
      const qs = params.toString()
      rows = await apiGet<Task[]>(
        `/api/workspaces/${encodeURIComponent(workspaceId)}/tasks${qs ? `?${qs}` : ''}`,
      )
    } else if (filter.projectId !== undefined && filter.projectId !== null) {
      rows = await db.tasks
        .where('[workspaceId+projectId]')
        .equals([workspaceId, filter.projectId])
        .toArray()
    } else if (filter.status && filter.status.length === 1) {
      rows = await db.tasks
        .where('[workspaceId+status]')
        .equals([workspaceId, filter.status[0]])
        .toArray()
    } else if (filter.status && filter.status.length > 1) {
      rows = await db.tasks
        .where('[workspaceId+status]')
        .anyOf(filter.status.map((s) => [workspaceId, s]))
        .toArray()
    } else {
      rows = await db.tasks.where('workspaceId').equals(workspaceId).toArray()
    }
    return filterTasks(rows, filter)
  },

  /**
   * Fast workspace-level task status metrics (Inbox, Blocked, Overdue, Total Open).
   * Not scoped to transient UI filters, providing true situational awareness.
   */
  async workspaceCounts(workspaceId: ID): Promise<{
    inbox: number
    blocked: number
    overdue: number
    open: number
    total: number
  }> {
    const tasks = await taskRepo.allForWorkspace(workspaceId)
    const now = new Date()
    let inbox = 0
    let blocked = 0
    let overdue = 0
    let open = 0
    for (const t of tasks) {
      if (t.archived) continue
      const isClosed = CLOSED_TASK_STATUSES.includes(t.status)
      if (!isClosed) open++
      if (t.status === 'inbox') inbox++
      if (t.status === 'blocked') blocked++
      if (!isClosed && t.dueDate && new Date(t.dueDate) < now) overdue++
    }
    return { inbox, blocked, overdue, open, total: tasks.length }
  },

  /**
   * Aggregated metadata (subtasks counts and attachment counts) in one batch pass
   * to avoid N+1 queries when rendering task list rows.
   */
  async getMetadataCounts(workspaceId: ID): Promise<{
    subtasks: Map<ID, { total: number; completed: number }>
    attachments: Map<ID, number>
  }> {
    const [tasks, attachments] = await Promise.all([
      taskRepo.allForWorkspace(workspaceId),
      attachmentRepo.forWorkspace(workspaceId),
    ])
    const subtasks = new Map<ID, { total: number; completed: number }>()
    for (const t of tasks) {
      if (t.parentTaskId) {
        const current = subtasks.get(t.parentTaskId) ?? { total: 0, completed: 0 }
        current.total++
        if (t.status === 'completed') current.completed++
        subtasks.set(t.parentTaskId, current)
      }
    }
    const attMap = new Map<ID, number>()
    for (const a of attachments) {
      if (a.taskId) {
        attMap.set(a.taskId, (attMap.get(a.taskId) ?? 0) + 1)
      }
    }
    return { subtasks, attachments: attMap }
  },

  async subtasks(workspaceId: ID, parentTaskId: ID): Promise<Task[]> {
    if (isServerStorage()) {
      return apiGet<Task[]>(
        `/api/workspaces/${encodeURIComponent(workspaceId)}/tasks?parentTaskId=${encodeURIComponent(parentTaskId)}`,
      )
    }
    return db.tasks.where('[workspaceId+parentTaskId]').equals([workspaceId, parentTaskId]).toArray()
  },

  async byProject(workspaceId: ID, projectId: ID): Promise<Task[]> {
    if (isServerStorage()) {
      return apiGet<Task[]>(
        `/api/workspaces/${encodeURIComponent(workspaceId)}/tasks?projectId=${encodeURIComponent(projectId)}`,
      )
    }
    return db.tasks.where('[workspaceId+projectId]').equals([workspaceId, projectId]).toArray()
  },

  async byGoal(workspaceId: ID, goalId: ID): Promise<Task[]> {
    if (isServerStorage()) {
      return apiGet<Task[]>(
        `/api/workspaces/${encodeURIComponent(workspaceId)}/tasks?goalId=${encodeURIComponent(goalId)}`,
      )
    }
    return db.tasks.where('[workspaceId+goalId]').equals([workspaceId, goalId]).toArray()
  },

  /** Tasks scheduled to start inside a window — the planner and calendar query. */
  async scheduledBetween(workspaceId: ID, startISO: string, endISO: string): Promise<Task[]> {
    if (isServerStorage()) {
      const all = await taskRepo.allForWorkspace(workspaceId)
      return all.filter((t) => Boolean(t.startDate && t.startDate >= startISO && t.startDate <= endISO))
    }
    return db.tasks
      .where('[workspaceId+startDate]')
      .between([workspaceId, startISO], [workspaceId, endISO], true, true)
      .toArray()
  },

  /** Tasks *due* inside a window, regardless of whether they are scheduled. */
  async dueBetween(workspaceId: ID, startISO: string, endISO: string): Promise<Task[]> {
    if (isServerStorage()) {
      const all = await taskRepo.allForWorkspace(workspaceId)
      return all.filter((t) => Boolean(t.dueDate && t.dueDate >= startISO && t.dueDate <= endISO))
    }
    return db.tasks
      .where('[workspaceId+dueDate]')
      .between([workspaceId, startISO], [workspaceId, endISO], true, true)
      .toArray()
  },

  async overdue(workspaceId: ID, now: Date = new Date()): Promise<Task[]> {
    if (isServerStorage()) {
      const nowStr = toISO(now)
      const all = await taskRepo.allForWorkspace(workspaceId)
      return all
        .filter((t) => !t.archived && !CLOSED_TASK_STATUSES.includes(t.status) && Boolean(t.dueDate && t.dueDate < nowStr))
        .sort((a, b) => (a.dueDate ?? '').localeCompare(b.dueDate ?? ''))
    }
    const rows = await db.tasks
      .where('[workspaceId+dueDate]')
      .between([workspaceId, ''], [workspaceId, toISO(now)], true, false)
      .toArray()
    return rows
      .filter((t) => !t.archived && !CLOSED_TASK_STATUSES.includes(t.status))
      .sort((a, b) => (a.dueDate ?? '').localeCompare(b.dueDate ?? ''))
  },

  async create(workspaceId: ID, input: Partial<Task> = {}): Promise<Task> {
    const task = createTask(workspaceId, input)
    if (isServerStorage()) {
      return apiPost<Task>(`/api/workspaces/${encodeURIComponent(workspaceId)}/tasks`, task)
    }
    await db.tasks.add(task)
    await logActivity(
      workspaceId,
      task.parentTaskId ? 'subtask_created' : 'task_created',
      'task',
      task.id,
      `Created ${task.parentTaskId ? 'subtask' : 'task'} “${task.title}”`,
      { priority: task.priority, projectId: task.projectId },
    )
    return task
  },

  async createMany(workspaceId: ID, inputs: Partial<Task>[]): Promise<Task[]> {
    if (isServerStorage()) {
      const created: Task[] = []
      for (const input of inputs) {
        created.push(await taskRepo.create(workspaceId, input))
      }
      return created
    }
    const tasks = inputs.map((i) => createTask(workspaceId, i))
    await db.tasks.bulkAdd(tasks)
    for (const t of tasks) {
      await logActivity(workspaceId, 'task_created', 'task', t.id, `Created task “${t.title}”`, {
        priority: t.priority,
      })
    }
    return tasks
  },

  /**
   * Patch a task and record what changed. Schedule and deadline moves get their
   * own activity types because the review/analytics layer treats "rescheduled"
   * and "deadline changed" as behavioural signals, not incidental edits.
   */
  async update(id: ID, patch: Partial<Task>): Promise<Task | undefined> {
    if (isServerStorage()) {
      return apiPatchOptional<Task>(`/api/tasks/${encodeURIComponent(id)}`, patch)
    }
    const before = await db.tasks.get(id)
    if (!before) return undefined
    const next: Task = { ...before, ...patch, updatedAt: nowISO() }
    if (patch.projectId !== undefined && patch.projectId !== before.projectId && patch.milestoneId === undefined) {
      next.milestoneId = null
    }
    if (!next.projectId) {
      next.milestoneId = null
    }
    await db.tasks.put(next)

    if (patch.startDate !== undefined && patch.startDate !== before.startDate) {
      await logActivity(
        next.workspaceId,
        'task_rescheduled',
        'task',
        id,
        patch.startDate
          ? `Scheduled “${next.title}” for ${toDayKey(patch.startDate)}`
          : `Unscheduled “${next.title}”`,
        { from: before.startDate, to: patch.startDate },
      )
    }
    if (patch.dueDate !== undefined && patch.dueDate !== before.dueDate) {
      await logActivity(
        next.workspaceId,
        'task_deadline_changed',
        'task',
        id,
        patch.dueDate
          ? `Deadline for “${next.title}” set to ${toDayKey(patch.dueDate)}`
          : `Deadline removed from “${next.title}”`,
        { from: before.dueDate, to: patch.dueDate },
      )
    }
    if (patch.archived !== undefined && patch.archived !== before.archived) {
      await logActivity(
        next.workspaceId,
        'task_archived',
        'task',
        id,
        `${patch.archived ? 'Archived' : 'Restored'} “${next.title}”`,
      )
    }
    // A generic edit still deserves a trace, but only when it is not already
    // covered by one of the specific events above.
    const specific =
      patch.startDate !== undefined || patch.dueDate !== undefined || patch.archived !== undefined
    if (!specific && patch.status === undefined) {
      await logActivity(next.workspaceId, 'task_updated', 'task', id, `Updated “${next.title}”`)
    }
    return next
  },

  async updateMany(ids: ID[], patch: Partial<Task>): Promise<void> {
    for (const id of ids) await taskRepo.update(id, patch)
  },

  /**
   * Bulk schedule or reschedule tasks within a single atomic transaction.
   * Minimizes table locking and eliminates live-query churn.
   */
  async bulkUpdateSchedule(
    patches: { id: ID; startDate?: string | null; status?: TaskStatus; estimatedDuration?: number }[],
  ): Promise<void> {
    if (patches.length === 0) return

    if (isServerStorage()) {
      const tasks = await taskRepo.getMany(patches.map((p) => p.id))
      const byWorkspace = new Map<ID, typeof patches>()
      const wsById = new Map(tasks.map((t) => [t.id, t.workspaceId]))
      for (const p of patches) {
        const wsId = wsById.get(p.id)
        if (!wsId) continue
        const list = byWorkspace.get(wsId) ?? []
        list.push(p)
        byWorkspace.set(wsId, list)
      }
      for (const [wsId, wsPatches] of byWorkspace) {
        await apiPost(`/api/workspaces/${encodeURIComponent(wsId)}/tasks/bulk-schedule`, {
          patches: wsPatches,
        })
      }
      return
    }

    const ids = patches.map((p) => p.id)
    await db.transaction('rw', [db.tasks, db.activity], async () => {
      const existing = await db.tasks.bulkGet(ids)
      const now = nowISO()
      const updatedTasks: Task[] = []

      for (let i = 0; i < patches.length; i++) {
        const patch = patches[i]
        const before = existing[i]
        if (!before) continue

        const next: Task = {
          ...before,
          ...(patch.startDate !== undefined ? { startDate: patch.startDate } : {}),
          ...(patch.status !== undefined ? { status: patch.status } : {}),
          ...(patch.estimatedDuration !== undefined ? { estimatedDuration: patch.estimatedDuration } : {}),
          updatedAt: now,
        }
        updatedTasks.push(next)

        if (patch.startDate !== undefined && patch.startDate !== before.startDate) {
          await logActivity(
            next.workspaceId,
            'task_rescheduled',
            'task',
            patch.id,
            patch.startDate
              ? `Scheduled “${next.title}” for ${toDayKey(patch.startDate)}`
              : `Unscheduled “${next.title}”`,
            { from: before.startDate, to: patch.startDate },
          )
        }
      }

      await db.tasks.bulkPut(updatedTasks)
    })
  },

  /**
   * Set status with the side effects that make the rest of the app coherent:
   * stamps `completedAt`, cascades completion to subtasks, and materialises the
   * next occurrence of a recurring task.
   */
  async setStatus(id: ID, status: TaskStatus): Promise<Task | undefined> {
    const before = await taskRepo.get(id)
    if (!before) return undefined
    return applyTaskStatus(before, status)
  },

  async toggleComplete(id: ID): Promise<Task | undefined> {
    const task = await taskRepo.get(id)
    if (!task) return undefined
    return applyTaskStatus(task, task.status === 'completed' ? 'planned' : 'completed')
  },

  /**
   * Materialise the next instance of a recurring task. The completed instance
   * keeps the history; the new row carries the recurrence forward with an
   * incremented counter so `count`/`until` limits terminate correctly.
   */
  async spawnNextOccurrence(task: Task): Promise<Task | null> {
    if (!task.recurrence) return null
    const anchor = task.startDate ?? task.dueDate ?? task.createdAt
    const next = nextOccurrence(task.recurrence, new Date(anchor))
    if (!next) return null

    const shift = next.getTime() - new Date(anchor).getTime()
    const shifted = (value: string | null) =>
      value ? toISO(new Date(new Date(value).getTime() + shift)) : null

    const clone = createTask(task.workspaceId, {
      projectId: task.projectId,
      milestoneId: task.milestoneId ?? null,
      goalId: task.goalId,
      title: task.title,
      description: task.description,
      status: 'planned',
      priority: task.priority,
      tags: [...task.tags],
      startDate: task.startDate ? shifted(task.startDate) : null,
      dueDate: task.dueDate ? shifted(task.dueDate) : null,
      estimatedDuration: task.estimatedDuration,
      scoreWeight: task.scoreWeight,
      recurrence: { ...task.recurrence, generated: task.recurrence.generated + 1 },
      links: task.links.map((l) => ({ ...l, id: newId() })),
      notes: task.notes,
      recurrenceSourceId: task.recurrenceSourceId ?? task.id,
    })

    if (isServerStorage()) {
      const created = await apiPost<Task>(
        `/api/workspaces/${encodeURIComponent(task.workspaceId)}/tasks`,
        clone,
      )
      await apiPatchOptional(`/api/tasks/${encodeURIComponent(task.id)}`, { recurrence: null })
      return created
    }

    await db.tasks.add(clone)
    // The finished instance stops recurring; the new row owns the rule now.
    await db.tasks.update(task.id, { recurrence: null })
    await logActivity(
      task.workspaceId,
      'task_created',
      'task',
      clone.id,
      `Recurring task “${clone.title}” scheduled for ${toDayKey(clone.startDate ?? clone.dueDate ?? clone.createdAt)}`,
    )
    return clone
  },

  /** Deep copy including subtasks, links and dependency edges. */
  async duplicate(id: ID): Promise<Task | undefined> {
    const source = await taskRepo.get(id)
    if (!source) return undefined
    const copy = createTask(source.workspaceId, {
      ...source,
      id: newId(),
      title: `${source.title} (copy)`,
      status: source.status === 'completed' ? 'planned' : source.status,
      completedAt: null,
      actualDuration: 0,
      manualProgress: null,
      links: source.links.map((l) => ({ ...l, id: newId() })),
      createdAt: nowISO(),
      updatedAt: nowISO(),
      order: Date.now(),
    })

    const subs = await taskRepo.subtasks(source.workspaceId, source.id)

    if (isServerStorage()) {
      const createdCopy = await apiPost<Task>(
        `/api/workspaces/${encodeURIComponent(source.workspaceId)}/tasks`,
        copy,
      )
      for (const sub of subs) {
        const subCopy = createTask(sub.workspaceId, {
          ...sub,
          id: newId(),
          parentTaskId: createdCopy.id,
          completedAt: null,
          actualDuration: 0,
          manualProgress: null,
          status: sub.status === 'completed' ? 'planned' : sub.status,
          links: sub.links.map((l) => ({ ...l, id: newId() })),
          createdAt: nowISO(),
          updatedAt: nowISO(),
        })
        await apiPost(`/api/workspaces/${encodeURIComponent(sub.workspaceId)}/tasks`, subCopy)
      }
      return createdCopy
    }

    await db.tasks.add(copy)
    for (const sub of subs) {
      await db.tasks.add(
        createTask(sub.workspaceId, {
          ...sub,
          id: newId(),
          parentTaskId: copy.id,
          completedAt: null,
          actualDuration: 0,
          manualProgress: null,
          status: sub.status === 'completed' ? 'planned' : sub.status,
          links: sub.links.map((l) => ({ ...l, id: newId() })),
          createdAt: nowISO(),
          updatedAt: nowISO(),
        }),
      )
    }
    await logActivity(
      copy.workspaceId,
      'task_created',
      'task',
      copy.id,
      `Duplicated “${source.title}”`,
    )
    return copy
  },

  /**
   * Delete a task and everything that only exists because of it. Returns a
   * summary (plus a full restore snapshot for Undo) so the confirmation dialog
   * and Undo toast can restore subtasks, attachments, and time entries.
   */
  async remove(
    id: ID,
  ): Promise<{
    tasks: number
    attachments: number
    timeEntries: number
    snapshot?: DeletedTaskSnapshot
  }> {
    if (isServerStorage()) {
      const task = await taskRepo.get(id)
      if (!task) return { tasks: 0, attachments: 0, timeEntries: 0 }

      const wsEncoded = encodeURIComponent(task.workspaceId)
      const [allTasks, allTimeEntries, allFocusSessions] = await Promise.all([
        taskRepo.allForWorkspace(task.workspaceId),
        apiGet<TimeEntry[]>(`/api/workspaces/${wsEncoded}/time-entries`),
        apiGet<FocusSession[]>(`/api/workspaces/${wsEncoded}/focus-sessions`),
      ])

      const ids = collectSubtreeIds(allTasks, id)
      const idSet = new Set(ids)
      const taskById = new Map(allTasks.map((t) => [t.id, t]))
      const deletedTasks = ids.map((tid) => taskById.get(tid)).filter((t): t is Task => Boolean(t))

      const deletedAttachments: DeletedAttachmentBackup[] = []
      for (const tid of ids) {
        const captured = await attachmentRepo.captureForTask(tid)
        deletedAttachments.push(...captured)
      }

      const deletedTimeEntries = allTimeEntries.filter((e) => e.taskId && idSet.has(e.taskId))
      const focusSessionTaskLinks = allFocusSessions
        .filter((s) => s.taskId && idSet.has(s.taskId))
        .map((s) => ({ sessionId: s.id, taskId: s.taskId! }))

      const removedDependencyLinks: { dependentTaskId: ID; dependencyId: ID }[] = []
      for (const dep of allTasks) {
        if (idSet.has(dep.id)) continue
        for (const depId of dep.dependencies) {
          if (idSet.has(depId)) {
            removedDependencyLinks.push({ dependentTaskId: dep.id, dependencyId: depId })
          }
        }
      }

      const { data: summary } = await apiRequestJson<{
        ok: boolean
        id: string
        tasks: number
        attachments: number
        timeEntries: number
      }>(`/api/tasks/${encodeURIComponent(id)}`, { method: 'DELETE' })

      return {
        tasks: Math.max(summary.tasks, deletedTasks.length),
        attachments: Math.max(summary.attachments, deletedAttachments.length),
        timeEntries: Math.max(summary.timeEntries, deletedTimeEntries.length),
        snapshot: {
          tasks: deletedTasks,
          attachments: deletedAttachments,
          timeEntries: deletedTimeEntries,
          focusSessionTaskLinks,
          removedDependencyLinks,
        },
      }
    }

    const task = await db.tasks.get(id)
    if (!task) return { tasks: 0, attachments: 0, timeEntries: 0 }

    const ids = await taskRepo.collectSubtree(task.workspaceId, id)
    const deletedTasks = (await db.tasks.bulkGet(ids)).filter((t): t is Task => Boolean(t))
    const deletedAttachments: DeletedAttachmentBackup[] = []
    const deletedTimeEntries: TimeEntry[] = []
    const focusSessionTaskLinks: { sessionId: ID; taskId: ID }[] = []
    const removedDependencyLinks: { dependentTaskId: ID; dependencyId: ID }[] = []

    let attachments = 0
    let timeEntries = 0

    for (const tid of ids) {
      const capturedAtts = await attachmentRepo.captureForTask(tid)
      deletedAttachments.push(...capturedAtts)
      attachments += await attachmentRepo.removeForTask(tid)

      const taskTimeEntries = await db.timeEntries.where('taskId').equals(tid).toArray()
      deletedTimeEntries.push(...taskTimeEntries)
      timeEntries += await db.timeEntries.where('taskId').equals(tid).delete()

      // Focus sessions are historical facts about the user's day, not artefacts
      // of the task, so they survive with a null task reference.
      const linkedSessions = await db.focusSessions.where('taskId').equals(tid).toArray()
      for (const session of linkedSessions) {
        focusSessionTaskLinks.push({ sessionId: session.id, taskId: tid })
      }
      await db.focusSessions.where('taskId').equals(tid).modify({ taskId: null })
    }
    await db.tasks.bulkDelete(ids)

    // Drop dependency edges that now point at nothing.
    const idSet = new Set(ids)
    const dependents = await db.tasks.where('workspaceId').equals(task.workspaceId).toArray()
    for (const dep of dependents) {
      const removed = dep.dependencies.filter((d) => idSet.has(d))
      if (removed.length > 0) {
        for (const dependencyId of removed) {
          removedDependencyLinks.push({ dependentTaskId: dep.id, dependencyId })
        }
        const filtered = dep.dependencies.filter((d) => !idSet.has(d))
        await db.tasks.update(dep.id, { dependencies: filtered, updatedAt: nowISO() })
      }
    }

    await logActivity(
      task.workspaceId,
      'task_deleted',
      'task',
      id,
      `Deleted “${task.title}”${ids.length > 1 ? ` and ${ids.length - 1} subtask(s)` : ''}`,
    )
    return {
      tasks: ids.length,
      attachments,
      timeEntries,
      snapshot: {
        tasks: deletedTasks,
        attachments: deletedAttachments,
        timeEntries: deletedTimeEntries,
        focusSessionTaskLinks,
        removedDependencyLinks,
      },
    }
  },

  /** Re-insert a previously deleted task bundle (subtasks, attachments, time entries) for Undo. */
  async restore(target: Task | DeletedTaskSnapshot): Promise<void> {
    const snapshot: DeletedTaskSnapshot =
      'tasks' in target
        ? target
        : {
            tasks: [target],
            attachments: [],
            timeEntries: [],
            focusSessionTaskLinks: [],
            removedDependencyLinks: [],
          }

    if (snapshot.tasks.length === 0) return

    if (isServerStorage()) {
      const ordered = sortTopologicallyParentsFirst(snapshot.tasks)
      for (const t of ordered) {
        await apiPost(`/api/workspaces/${encodeURIComponent(t.workspaceId)}/tasks`, t)
      }

      if (snapshot.attachments.length > 0) {
        await attachmentRepo.restoreBackups(snapshot.attachments)
      }

      for (const te of snapshot.timeEntries) {
        await apiPost(`/api/workspaces/${encodeURIComponent(te.workspaceId)}/time-entries`, te)
      }

      for (const link of snapshot.focusSessionTaskLinks) {
        await apiPatchOptional(`/api/focus-sessions/${encodeURIComponent(link.sessionId)}`, {
          taskId: link.taskId,
        })
      }

      if (snapshot.removedDependencyLinks.length > 0) {
        const linksByDependent = new Map<ID, ID[]>()
        for (const link of snapshot.removedDependencyLinks) {
          const list = linksByDependent.get(link.dependentTaskId) ?? []
          list.push(link.dependencyId)
          linksByDependent.set(link.dependentTaskId, list)
        }
        for (const [dependentId, depIds] of linksByDependent) {
          const dependent = await taskRepo.get(dependentId)
          if (!dependent) continue
          const merged = Array.from(new Set([...dependent.dependencies, ...depIds]))
          if (merged.length !== dependent.dependencies.length) {
            await apiPatchOptional(`/api/tasks/${encodeURIComponent(dependentId)}`, {
              dependencies: merged,
            })
          }
        }
      }

      const root = snapshot.tasks[0]
      await logActivity(
        root.workspaceId,
        'task_created',
        'task',
        root.id,
        `Restored task “${root.title}”${snapshot.tasks.length > 1 ? ` and ${snapshot.tasks.length - 1} subtask(s)` : ''}`,
      )
      return
    }

    await db.tasks.bulkPut(snapshot.tasks)

    if (snapshot.attachments.length > 0) {
      await attachmentRepo.restoreBackups(snapshot.attachments)
    }

    if (snapshot.timeEntries.length > 0) {
      await db.timeEntries.bulkPut(snapshot.timeEntries)
    }

    for (const link of snapshot.focusSessionTaskLinks) {
      await db.focusSessions.update(link.sessionId, { taskId: link.taskId })
    }

    if (snapshot.removedDependencyLinks.length > 0) {
      const linksByDependent = new Map<ID, ID[]>()
      for (const link of snapshot.removedDependencyLinks) {
        const list = linksByDependent.get(link.dependentTaskId) ?? []
        list.push(link.dependencyId)
        linksByDependent.set(link.dependentTaskId, list)
      }
      for (const [dependentId, depIds] of linksByDependent) {
        const dependent = await db.tasks.get(dependentId)
        if (!dependent) continue
        const merged = Array.from(new Set([...dependent.dependencies, ...depIds]))
        if (merged.length !== dependent.dependencies.length) {
          await db.tasks.update(dependentId, { dependencies: merged, updatedAt: nowISO() })
        }
      }
    }

    const root = snapshot.tasks[0]
    await logActivity(
      root.workspaceId,
      'task_created',
      'task',
      root.id,
      `Restored task “${root.title}”${snapshot.tasks.length > 1 ? ` and ${snapshot.tasks.length - 1} subtask(s)` : ''}`,
    )
  },

  /** Ids of a task plus all descendants, breadth-first. */
  async collectSubtree(workspaceId: ID, rootId: ID): Promise<ID[]> {
    const all = await taskRepo.allForWorkspace(workspaceId)
    return collectSubtreeIds(all, rootId)
  },

  /** Persist an explicit ordering (drag-to-reorder in list views). */
  async reorder(ids: ID[]): Promise<void> {
    if (isServerStorage()) {
      await runBatched(ids, (id, i) =>
        apiPatchOptional(`/api/tasks/${encodeURIComponent(id)}`, { order: i }),
      )
      return
    }
    await db.transaction('rw', db.tasks, async () => {
      for (let i = 0; i < ids.length; i++) {
        await db.tasks.update(ids[i], { order: i, updatedAt: nowISO() })
      }
    })
  },

  /** Recompute `actualDuration` from time entries — the single source of truth. */
  async syncActualDuration(taskId: ID): Promise<number> {
    if (isServerStorage()) {
      const task = await taskRepo.get(taskId)
      if (!task) return 0
      const entries = await apiGet<TimeEntry[]>(
        `/api/workspaces/${encodeURIComponent(task.workspaceId)}/time-entries?taskId=${encodeURIComponent(taskId)}`,
      )
      const total = entries.reduce((acc, e) => acc + e.duration, 0)
      await apiPatchOptional(`/api/tasks/${encodeURIComponent(taskId)}`, { actualDuration: total })
      return total
    }
    const entries = await db.timeEntries.where('taskId').equals(taskId).toArray()
    const total = entries.reduce((acc, e) => acc + e.duration, 0)
    await db.tasks.update(taskId, { actualDuration: total, updatedAt: nowISO() })
    return total
  },

  async completedOn(workspaceId: ID, day: DayKey): Promise<Task[]> {
    const rows = await taskRepo.allForWorkspace(workspaceId)
    return rows.filter((t) => t.completedAt && toDayKey(t.completedAt) === day)
  },

  async allTags(workspaceId: ID): Promise<string[]> {
    const rows = await taskRepo.allForWorkspace(workspaceId)
    const set = new Set<string>()
    for (const t of rows) for (const tag of t.tags) set.add(tag)
    return Array.from(set).sort((a, b) => a.localeCompare(b))
  },

  async restoreRaw(task: Task): Promise<void> {
    if (isServerStorage()) {
      const existing = await taskRepo.get(task.id)
      if (existing) {
        await apiPatchOptional(`/api/tasks/${encodeURIComponent(task.id)}`, task)
      } else {
        await apiPost(`/api/workspaces/${encodeURIComponent(task.workspaceId)}/tasks`, task)
      }
      return
    }
    await db.tasks.put(task)
  },
}

async function applyTaskStatus(before: Task, status: TaskStatus): Promise<Task | undefined> {
  const id = before.id
  const closing = CLOSED_TASK_STATUSES.includes(status)
  const wasClosed = CLOSED_TASK_STATUSES.includes(before.status)
  const completedAt = status === 'completed' ? (before.completedAt ?? nowISO()) : null
  const manualProgress =
    status === 'completed' ? 100 : before.manualProgress === 100 ? null : before.manualProgress

  if (isServerStorage()) {
    const next = await apiPatchOptional<Task>(`/api/tasks/${encodeURIComponent(id)}`, {
      status,
      completedAt,
      manualProgress,
    })
    if (!next) return undefined

    if (status === 'completed' && !wasClosed) {
      const subs = await taskRepo.subtasks(next.workspaceId, id)
      await Promise.all(
        subs
          .filter((sub) => !CLOSED_TASK_STATUSES.includes(sub.status))
          .map((sub) =>
            apiPatchOptional(`/api/tasks/${encodeURIComponent(sub.id)}`, {
              status: 'completed',
              completedAt: nowISO(),
              manualProgress: 100,
            }),
          ),
      )
      if (next.recurrence) await taskRepo.spawnNextOccurrence(next)
    }
    return next
  }

  const next: Task = {
    ...before,
    status,
    completedAt,
    // Reaching a terminal state means 100%; reopening drops the override so
    // progress falls back to being derived from subtasks again.
    manualProgress,
    updatedAt: nowISO(),
  }
  await db.tasks.put(next)

  if (status === 'completed' && !wasClosed) {
    await logActivity(next.workspaceId, 'task_completed', 'task', id, `Completed “${next.title}”`, {
      priority: next.priority,
      onTime: next.dueDate ? next.completedAt! <= next.dueDate : true,
    })
    // Completing a parent closes out its remaining subtasks — leaving them
    // open would make project progress read below 100% for a done parent.
    const subs = await taskRepo.subtasks(next.workspaceId, id)
    for (const sub of subs) {
      if (!CLOSED_TASK_STATUSES.includes(sub.status)) {
        await db.tasks.put({
          ...sub,
          status: 'completed',
          completedAt: nowISO(),
          manualProgress: 100,
          updatedAt: nowISO(),
        })
      }
    }
    if (next.recurrence) await taskRepo.spawnNextOccurrence(next)
  } else if (!closing && wasClosed) {
    await logActivity(next.workspaceId, 'task_reopened', 'task', id, `Reopened “${next.title}”`)
  } else if (closing && status === 'cancelled') {
    await logActivity(next.workspaceId, 'task_updated', 'task', id, `Cancelled “${next.title}”`)
  } else {
    await logActivity(
      next.workspaceId,
      'task_updated',
      'task',
      id,
      `“${next.title}” moved to ${status.replace('_', ' ')}`,
      { from: before.status, to: status },
    )
  }
  return next
}

/**
 * Default task ordering: open before closed, then explicit order, then urgency.
 * Keeping this in one place means every list in the app agrees on "first".
 */
export function compareTasks(a: Task, b: Task): number {
  const aClosed = CLOSED_TASK_STATUSES.includes(a.status)
  const bClosed = CLOSED_TASK_STATUSES.includes(b.status)
  if (aClosed !== bClosed) return aClosed ? 1 : -1
  if (a.order !== b.order) return a.order - b.order
  if (a.dueDate && b.dueDate) return a.dueDate.localeCompare(b.dueDate)
  if (a.dueDate) return -1
  if (b.dueDate) return 1
  return a.createdAt.localeCompare(b.createdAt)
}
