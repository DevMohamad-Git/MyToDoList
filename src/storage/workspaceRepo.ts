import { apiDelete, apiGet, apiGetOptional, apiPatchOptional, apiPost, runBatched } from '@/api/client'
import { db } from '@/database/db'
import { createWorkspace } from '@/database/factories'
import { defaultWorkspaceSettings } from '@/config/constants'
import { activityRepo } from '@/storage/activityRepo'
import { isServerStorage } from '@/storage/driver'
import { unlinkFolder } from '@/storage/fileSystem'
import { metaRepo } from '@/storage/metaRepo'
import type {
  Attachment,
  DailyReview,
  EarnedAchievement,
  FocusSession,
  Goal,
  Habit,
  ID,
  Project,
  Task,
  TimeEntry,
  WeeklyReview,
  Workspace,
  WorkspaceSettings,
} from '@/types'
import { nowISO } from '@/utils/date'

const ACTIVE_WORKSPACE_KEY = 'activeWorkspaceId'

async function deleteWorkspaceMeta(id: ID): Promise<void> {
  const snapPrefix = `snapshot_${id}_`
  const legacySnapKey = `snapshot_workspace_${id}`
  const convPrefix = `assistant_conv_${id}_`
  const allMeta = await metaRepo.listAll()
  const keysToDelete = allMeta
    .filter(
      (row) =>
        row.key === legacySnapKey ||
        row.key.startsWith(snapPrefix) ||
        row.key.startsWith(convPrefix),
    )
    .map((row) => row.key)
  if (keysToDelete.length > 0) {
    await metaRepo.bulkDelete(keysToDelete)
  }
}

/**
 * Workspaces are the isolation boundary: every other table carries a
 * `workspaceId`, so switching workspaces changes every query's scope rather
 * than filtering in the UI. Deleting one must therefore sweep every table.
 */
export const workspaceRepo = {
  async get(id: ID): Promise<Workspace | undefined> {
    if (isServerStorage()) {
      return apiGetOptional<Workspace>(`/api/workspaces/${encodeURIComponent(id)}`)
    }
    return db.workspaces.get(id)
  },

  async list(): Promise<Workspace[]> {
    if (isServerStorage()) {
      const rows = await apiGet<Workspace[]>('/api/workspaces')
      return rows.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    }
    const rows = await db.workspaces.toArray()
    return rows.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  },

  async count(): Promise<number> {
    if (isServerStorage()) {
      const rows = await workspaceRepo.list()
      return rows.length
    }
    return db.workspaces.count()
  },

  async create(input: Partial<Workspace> = {}): Promise<Workspace> {
    const workspace = createWorkspace(input)
    if (isServerStorage()) {
      return apiPost<Workspace>('/api/workspaces', workspace)
    }
    await db.workspaces.add(workspace)
    return workspace
  },

  async update(id: ID, patch: Partial<Workspace>): Promise<Workspace | undefined> {
    if (isServerStorage()) {
      return apiPatchOptional<Workspace>(`/api/workspaces/${encodeURIComponent(id)}`, patch)
    }
    const before = await db.workspaces.get(id)
    if (!before) return undefined
    const next = { ...before, ...patch, updatedAt: nowISO() }
    await db.workspaces.put(next)
    return next
  },

  /** Deep-merge settings so a partial patch never drops sibling sections. */
  async updateSettings(id: ID, patch: DeepPartial<WorkspaceSettings>): Promise<Workspace | undefined> {
    const before = await workspaceRepo.get(id)
    if (!before) return undefined
    const defaults = defaultWorkspaceSettings()
    const baseSettings = {
      planning: {
        ...defaults.planning,
        ...(before.settings?.planning ?? {}),
        workingHours: {
          ...defaults.planning.workingHours,
          ...(before.settings?.planning?.workingHours ?? {}),
        },
      },
      scoring: {
        weights: { ...defaults.scoring.weights, ...(before.settings?.scoring?.weights ?? {}) },
        thresholds: { ...defaults.scoring.thresholds, ...(before.settings?.scoring?.thresholds ?? {}) },
      },
      pomodoro: { ...defaults.pomodoro, ...(before.settings?.pomodoro ?? {}) },
      activityRetentionDays: before.settings?.activityRetentionDays ?? defaults.activityRetentionDays,
    }
    const settings: WorkspaceSettings = {
      planning: {
        ...baseSettings.planning,
        ...patch.planning,
        // `workingHours` is itself an object, so a shallow spread of `patch.planning`
        // would substitute a partial for the whole thing and lose start/end/days.
        workingHours: {
          ...baseSettings.planning.workingHours,
          ...patch.planning?.workingHours,
        },
      },
      scoring: {
        weights: { ...baseSettings.scoring.weights, ...patch.scoring?.weights },
        thresholds: { ...baseSettings.scoring.thresholds, ...patch.scoring?.thresholds },
      },
      pomodoro: { ...baseSettings.pomodoro, ...patch.pomodoro },
      activityRetentionDays:
        patch.activityRetentionDays !== undefined
          ? patch.activityRetentionDays
          : baseSettings.activityRetentionDays,
    }
    if (isServerStorage()) {
      return apiPatchOptional<Workspace>(`/api/workspaces/${encodeURIComponent(id)}`, { settings })
    }
    const next = { ...before, settings, updatedAt: nowISO() }
    await db.workspaces.put(next)
    return next
  },

  async resetSettings(id: ID): Promise<void> {
    if (isServerStorage()) {
      await apiPatchOptional<Workspace>(`/api/workspaces/${encodeURIComponent(id)}`, {
        settings: defaultWorkspaceSettings(),
      })
      return
    }
    await db.workspaces.update(id, { settings: defaultWorkspaceSettings(), updatedAt: nowISO() })
  },

  /**
   * Remove a workspace and every record scoped to it, including attachment
   * blobs. Runs inside one transaction so a failure cannot leave orphans.
   */
  async remove(id: ID): Promise<void> {
    if (isServerStorage()) {
      await apiDelete(`/api/workspaces/${encodeURIComponent(id)}`)
      return
    }
    await db.transaction(
      'rw',
      [
        db.workspaces,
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
        db.habits,
        db.habitEntries,
        db.dailyReviews,
        db.weeklyReviews,
        db.achievements,
        db.activity,
        db.meta,
      ],
      async () => {
        await db.projects.where('workspaceId').equals(id).delete()
        await db.projectInstallments.where('workspaceId').equals(id).delete()
        await db.projectExpenses.where('workspaceId').equals(id).delete()
        await db.projectLinks.where('workspaceId').equals(id).delete()
        await db.projectNotes.where('workspaceId').equals(id).delete()
        await db.tasks.where('workspaceId').equals(id).delete()
        await db.attachments.where('workspaceId').equals(id).delete()
        await db.blobs.where('workspaceId').equals(id).delete()
        await db.timeEntries.where('workspaceId').equals(id).delete()
        await db.focusSessions.where('workspaceId').equals(id).delete()
        await db.goals.where('workspaceId').equals(id).delete()
        await db.habits.where('workspaceId').equals(id).delete()
        await db.habitEntries.where('workspaceId').equals(id).delete()
        await db.dailyReviews.where('workspaceId').equals(id).delete()
        await db.weeklyReviews.where('workspaceId').equals(id).delete()
        await db.achievements.where('workspaceId').equals(id).delete()
        await db.activity.where('workspaceId').equals(id).delete()
        await deleteWorkspaceMeta(id)
        await db.workspaces.delete(id)
      },
    )
    // Handles live outside the transaction's table set.
    await unlinkFolder(id)
  },

  /** Delete the workspace's content but keep the workspace itself. */
  async clearContent(id: ID): Promise<void> {
    if (isServerStorage()) {
      const ws = encodeURIComponent(id)
      const [
        attachments,
        projects,
        goals,
        habits,
        timeEntries,
        focusSessions,
        dailyReviews,
        weeklyReviews,
        achievements,
      ] = await Promise.all([
        apiGet<Attachment[]>(`/api/workspaces/${ws}/attachments`),
        apiGet<Project[]>(`/api/workspaces/${ws}/projects`),
        apiGet<Goal[]>(`/api/workspaces/${ws}/goals`),
        apiGet<Habit[]>(`/api/workspaces/${ws}/habits?includeArchived=true`),
        apiGet<TimeEntry[]>(`/api/workspaces/${ws}/time-entries`),
        apiGet<FocusSession[]>(`/api/workspaces/${ws}/focus-sessions`),
        apiGet<DailyReview[]>(`/api/workspaces/${ws}/daily-reviews`),
        apiGet<WeeklyReview[]>(`/api/workspaces/${ws}/weekly-reviews`),
        apiGet<EarnedAchievement[]>(`/api/workspaces/${ws}/achievements`),
      ])

      await runBatched(attachments, (a) => apiDelete(`/api/attachments/${encodeURIComponent(a.id)}`))
      await runBatched(projects, (p) =>
        apiDelete(`/api/projects/${encodeURIComponent(p.id)}?taskStrategy=delete`),
      )

      const remainingTasks = await apiGet<Task[]>(`/api/workspaces/${ws}/tasks`)
      const rootTasks = remainingTasks.filter((t) => !t.parentTaskId)
      await runBatched(rootTasks, (t) => apiDelete(`/api/tasks/${encodeURIComponent(t.id)}`))
      const leftoverTasks = await apiGet<Task[]>(`/api/workspaces/${ws}/tasks`)
      await runBatched(leftoverTasks, (t) => apiDelete(`/api/tasks/${encodeURIComponent(t.id)}`))

      await runBatched(
        [
          ...goals.map((g) => () => apiDelete(`/api/goals/${encodeURIComponent(g.id)}`)),
          ...habits.map((h) => () => apiDelete(`/api/habits/${encodeURIComponent(h.id)}`)),
          ...timeEntries.map((e) => () => apiDelete(`/api/time-entries/${encodeURIComponent(e.id)}`)),
          ...focusSessions.map((f) => () => apiDelete(`/api/focus-sessions/${encodeURIComponent(f.id)}`)),
          ...dailyReviews.map((r) => () => apiDelete(`/api/daily-reviews/${encodeURIComponent(r.id)}`)),
          ...weeklyReviews.map((r) => () => apiDelete(`/api/weekly-reviews/${encodeURIComponent(r.id)}`)),
          ...achievements.map((a) => () => apiDelete(`/api/achievements/${encodeURIComponent(a.id)}`)),
        ],
        (task) => task(),
      )

      // Sweep activity logs created during entity deletion as well as existing logs.
      await activityRepo.clearForWorkspace(id)
      await deleteWorkspaceMeta(id)
      return
    }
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
        db.habits,
        db.habitEntries,
        db.dailyReviews,
        db.weeklyReviews,
        db.achievements,
        db.activity,
        db.meta,
      ],
      async () => {
        await db.projects.where('workspaceId').equals(id).delete()
        await db.projectInstallments.where('workspaceId').equals(id).delete()
        await db.projectExpenses.where('workspaceId').equals(id).delete()
        await db.projectLinks.where('workspaceId').equals(id).delete()
        await db.projectNotes.where('workspaceId').equals(id).delete()
        await db.tasks.where('workspaceId').equals(id).delete()
        await db.attachments.where('workspaceId').equals(id).delete()
        await db.blobs.where('workspaceId').equals(id).delete()
        await db.timeEntries.where('workspaceId').equals(id).delete()
        await db.focusSessions.where('workspaceId').equals(id).delete()
        await db.goals.where('workspaceId').equals(id).delete()
        await db.habits.where('workspaceId').equals(id).delete()
        await db.habitEntries.where('workspaceId').equals(id).delete()
        await db.dailyReviews.where('workspaceId').equals(id).delete()
        await db.weeklyReviews.where('workspaceId').equals(id).delete()
        await db.achievements.where('workspaceId').equals(id).delete()
        await db.activity.where('workspaceId').equals(id).delete()
        await deleteWorkspaceMeta(id)
      },
    )
  },

  /** Record counts for the workspace card and export summary. */
  async stats(id: ID) {
    if (isServerStorage()) {
      return apiGet<{
        projects: number
        tasks: number
        goals: number
        habits: number
        attachments: number
        focusSessions: number
        timeEntries: number
      }>(`/api/workspaces/${encodeURIComponent(id)}/stats`)
    }
    const [projects, tasks, goals, habits, attachments, focusSessions, timeEntries] = await Promise.all([
      db.projects.where('workspaceId').equals(id).count(),
      db.tasks.where('workspaceId').equals(id).count(),
      db.goals.where('workspaceId').equals(id).count(),
      db.habits.where('workspaceId').equals(id).count(),
      db.attachments.where('workspaceId').equals(id).count(),
      db.focusSessions.where('workspaceId').equals(id).count(),
      db.timeEntries.where('workspaceId').equals(id).count(),
    ])
    return { projects, tasks, goals, habits, attachments, focusSessions, timeEntries }
  },

  async getActiveId(): Promise<ID | null> {
    const val = await metaRepo.get<ID>(ACTIVE_WORKSPACE_KEY)
    return val ?? null
  },

  async setActiveId(id: ID): Promise<void> {
    await metaRepo.set(ACTIVE_WORKSPACE_KEY, id)
  },

  async getMeta<T>(key: string): Promise<T | undefined> {
    return metaRepo.get<T>(key)
  },

  async setMeta(key: string, value: unknown): Promise<void> {
    await metaRepo.set(key, value)
  },
}

/**
 * Recursive partial used for settings patches.
 *
 * Arrays are treated as leaves rather than recursed into: a patch for
 * `workingHours.days` means "use these days", not "merge index-by-index", and
 * recursing would widen the element type to `WeekDay | undefined`.
 */
export type DeepPartial<T> = {
  [K in keyof T]?: T[K] extends readonly unknown[]
    ? T[K]
    : T[K] extends object
      ? DeepPartial<T[K]>
      : T[K]
}
