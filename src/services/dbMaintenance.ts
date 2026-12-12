import { apiDelete, apiGet } from '@/api/client'
import { db } from '@/database/db'
import { activityRepo, logActivity } from '@/storage/activityRepo'
import { attachmentRepo } from '@/storage/attachmentRepo'
import { isServerStorage } from '@/storage/driver'
import { goalRepo } from '@/storage/goalRepo'
import { habitRepo } from '@/storage/habitRepo'
import { metaRepo } from '@/storage/metaRepo'
import { projectRepo } from '@/storage/projectRepo'
import { reviewRepo } from '@/storage/reviewRepo'
import { taskRepo } from '@/storage/taskRepo'
import { focusRepo, timeRepo } from '@/storage/timeRepo'
import { exportWorkspace, importBundle, serializeBundle, type ExportBundle } from '@/services/importExport'
import type { ID, Task } from '@/types'
import { nowISO } from '@/utils/date'

export interface StorageBreakdown {
  tasksCount: number
  projectsCount: number
  goalsCount: number
  habitsCount: number
  habitEntriesCount: number
  timeEntriesCount: number
  focusSessionsCount: number
  reviewsCount: number
  activityLogsCount: number
  attachmentsCount: number
  blobsCount: number
  blobsTotalBytes: number
}

export interface DatabaseAnomalies {
  orphanedBlobsCount: number
  orphanedBlobsBytes: number
  brokenAttachmentsCount: number
  danglingParentTasksCount: number
  brokenDependenciesCount: number
  desyncedDurationsCount: number
  orphanedHabitEntriesCount: number
  orphanedTimeEntriesCount: number
  oldActivityLogsCount: number
  staleCompletedTasksCount: number
}

export interface DatabaseDiagnostics {
  healthScore: number
  totalEntities: number
  storageEstimate: { usage: number; quota: number } | null
  breakdown: StorageBreakdown
  anomalies: DatabaseAnomalies
}

export interface OptimizationOptions {
  purgeOrphanBlobs?: boolean
  fixDanglingReferences?: boolean
  resyncDurations?: boolean
  pruneActivityDays?: number | null // e.g. 30, 60, 90 or null to keep all
  archiveCompletedDays?: number | null // e.g. 14, 30 or null
}

export interface OptimizationResult {
  freedBytes: number
  removedOrphanBlobs: number
  fixedBrokenAttachments: number
  fixedParentTasks: number
  fixedDependencies: number
  resyncedDurations: number
  removedOrphanHabitEntries: number
  removedOrphanTimeEntries: number
  prunedActivityLogs: number
  archivedCompletedTasks: number
}

export interface LocalSnapshotMeta {
  id: string
  savedAt: string
  workspaceName: string
  tasksCount: number
  projectsCount: number
  sizeBytes: number
}

/**
 * Perform a non-destructive audit of database integrity, orphan records, and space usage.
 */
export async function diagnoseWorkspace(workspaceId: ID): Promise<DatabaseDiagnostics> {
  const serverMode = isServerStorage()

  const [
    tasks,
    projects,
    goals,
    habits,
    habitEntries,
    timeEntries,
    focusSessions,
    dailyReviews,
    weeklyReviews,
    activityLogs,
    attachments,
    blobs,
  ] = serverMode
    ? await Promise.all([
        taskRepo.allForWorkspace(workspaceId),
        projectRepo.list(workspaceId),
        goalRepo.list(workspaceId),
        habitRepo.list(workspaceId, true),
        habitRepo.entries(workspaceId),
        timeRepo.forWorkspace(workspaceId),
        focusRepo.forWorkspace(workspaceId),
        reviewRepo.allDaily(workspaceId),
        reviewRepo.allWeekly(workspaceId),
        activityRepo.recent(workspaceId, 1000),
        attachmentRepo.forWorkspace(workspaceId),
        Promise.resolve([] as Array<{ key: string; workspaceId: ID; blob: Blob }>),
      ])
    : await Promise.all([
        db.tasks.where('workspaceId').equals(workspaceId).toArray(),
        db.projects.where('workspaceId').equals(workspaceId).toArray(),
        db.goals.where('workspaceId').equals(workspaceId).toArray(),
        db.habits.where('workspaceId').equals(workspaceId).toArray(),
        db.habitEntries.where('workspaceId').equals(workspaceId).toArray(),
        db.timeEntries.where('workspaceId').equals(workspaceId).toArray(),
        db.focusSessions.where('workspaceId').equals(workspaceId).toArray(),
        db.dailyReviews.where('workspaceId').equals(workspaceId).toArray(),
        db.weeklyReviews.where('workspaceId').equals(workspaceId).toArray(),
        db.activity.where('workspaceId').equals(workspaceId).toArray(),
        db.attachments.where('workspaceId').equals(workspaceId).toArray(),
        db.blobs.where('workspaceId').equals(workspaceId).toArray(),
      ])

  let storageEstimate: { usage: number; quota: number } | null = null
  if (serverMode) {
    try {
      const status = await apiGet<{
        database?: { sizeBytes?: number }
        attachments?: { totalBytes?: number }
      }>('/api/storage/status', { suppressConnectionError: true })
      storageEstimate = {
        usage: (status.database?.sizeBytes ?? 0) + (status.attachments?.totalBytes ?? 0),
        quota: 0,
      }
    } catch {
      // Ignore if status endpoint is unavailable
    }
  } else if (navigator.storage?.estimate) {
    try {
      const est = await navigator.storage.estimate()
      storageEstimate = { usage: est.usage ?? 0, quota: est.quota ?? 0 }
    } catch {
      // Ignore
    }
  }

  const taskMap = new Map<ID, Task>(tasks.map((t) => [t.id, t]))
  const projectIds = new Set(projects.map((p) => p.id))
  const goalIds = new Set(goals.map((g) => g.id))
  const habitIds = new Set(habits.map((h) => h.id))

  // 1. Orphaned Blobs detection
  let orphanedBlobsCount = 0
  let orphanedBlobsBytes = 0
  let blobsTotalBytes = 0

  if (serverMode) {
    for (const a of attachments) {
      blobsTotalBytes += a.size ?? 0
    }
  } else {
    const referencedBlobKeys = new Set(
      attachments.map((a) => a.blobKey).filter((k): k is string => Boolean(k)),
    )
    for (const b of blobs) {
      const size = b.blob?.size ?? 0
      blobsTotalBytes += size
      if (!referencedBlobKeys.has(b.key)) {
        orphanedBlobsCount++
        orphanedBlobsBytes += size
      }
    }
  }

  // 2. Broken Attachments detection
  const existingBlobKeys = new Set(blobs.map((b) => b.key))
  let brokenAttachmentsCount = 0
  for (const a of attachments) {
    if (!serverMode && a.storage === 'indexeddb' && a.blobKey && !existingBlobKeys.has(a.blobKey)) {
      brokenAttachmentsCount++
    } else if (a.taskId && !taskMap.has(a.taskId)) {
      brokenAttachmentsCount++
    } else if (a.projectId && !projectIds.has(a.projectId)) {
      brokenAttachmentsCount++
    }
  }

  // 3. Task Referential Safety (parentTaskId, dependencies, durations)
  let danglingParentTasksCount = 0
  let brokenDependenciesCount = 0
  let desyncedDurationsCount = 0

  // Pre-calculate task actual duration sum from timeEntries
  const durationByTaskId = new Map<ID, number>()
  for (const te of timeEntries) {
    if (te.taskId) {
      durationByTaskId.set(te.taskId, (durationByTaskId.get(te.taskId) ?? 0) + (te.duration || 0))
    }
  }

  for (const t of tasks) {
    if (t.parentTaskId && (!taskMap.has(t.parentTaskId) || t.parentTaskId === t.id)) {
      danglingParentTasksCount++
    }
    if (t.dependencies?.some((depId) => !taskMap.has(depId)) || (t.goalId && !goalIds.has(t.goalId))) {
      brokenDependenciesCount++
    }
    const realSum = durationByTaskId.get(t.id) ?? 0
    if (t.actualDuration !== realSum) {
      desyncedDurationsCount++
    }
  }

  // 4. Orphaned Habit Entries
  let orphanedHabitEntriesCount = 0
  for (const he of habitEntries) {
    if (!habitIds.has(he.habitId)) {
      orphanedHabitEntriesCount++
    }
  }

  // 5. Orphaned Time Entries & Focus Sessions
  let orphanedTimeEntriesCount = 0
  for (const te of timeEntries) {
    if (te.taskId && !taskMap.has(te.taskId)) {
      orphanedTimeEntriesCount++
    }
    if (te.projectId && !projectIds.has(te.projectId)) {
      orphanedTimeEntriesCount++
    }
  }

  // 6. Old Activity Logs (> 30 days)
  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString()
  let oldActivityLogsCount = 0
  for (const act of activityLogs) {
    if (act.createdAt < thirtyDaysAgo) {
      oldActivityLogsCount++
    }
  }

  // 7. Stale Completed Tasks (> 30 days ago and not archived)
  let staleCompletedTasksCount = 0
  for (const t of tasks) {
    if (!t.archived && t.status === 'completed' && t.completedAt && t.completedAt < thirtyDaysAgo) {
      staleCompletedTasksCount++
    }
  }

  // Compute Health Score: start from 100 and deduct for issues
  let penalty = 0
  penalty += orphanedBlobsCount * 5
  penalty += brokenAttachmentsCount * 4
  penalty += danglingParentTasksCount * 3
  penalty += brokenDependenciesCount * 2
  penalty += desyncedDurationsCount * 2
  penalty += orphanedHabitEntriesCount * 2
  penalty += orphanedTimeEntriesCount * 2
  if (oldActivityLogsCount > 500) penalty += 5
  if (staleCompletedTasksCount > 50) penalty += 5

  const healthScore = Math.max(0, Math.min(100, Math.round(100 - penalty)))

  const totalEntities =
    tasks.length +
    projects.length +
    goals.length +
    habits.length +
    habitEntries.length +
    timeEntries.length +
    focusSessions.length +
    dailyReviews.length +
    weeklyReviews.length +
    activityLogs.length +
    attachments.length

  return {
    healthScore,
    totalEntities,
    storageEstimate,
    breakdown: {
      tasksCount: tasks.length,
      projectsCount: projects.length,
      goalsCount: goals.length,
      habitsCount: habits.length,
      habitEntriesCount: habitEntries.length,
      timeEntriesCount: timeEntries.length,
      focusSessionsCount: focusSessions.length,
      reviewsCount: dailyReviews.length + weeklyReviews.length,
      activityLogsCount: activityLogs.length,
      attachmentsCount: attachments.length,
      blobsCount: serverMode ? attachments.length : blobs.length,
      blobsTotalBytes,
    },
    anomalies: {
      orphanedBlobsCount,
      orphanedBlobsBytes,
      brokenAttachmentsCount,
      danglingParentTasksCount,
      brokenDependenciesCount,
      desyncedDurationsCount,
      orphanedHabitEntriesCount,
      orphanedTimeEntriesCount,
      oldActivityLogsCount,
      staleCompletedTasksCount,
    },
  }
}

/**
 * One-click database vacuum, sanitization, and optimization.
 */
export async function optimizeAndVacuumWorkspace(
  workspaceId: ID,
  options: OptimizationOptions = {},
): Promise<OptimizationResult> {
  const {
    purgeOrphanBlobs = true,
    fixDanglingReferences = true,
    resyncDurations = true,
    pruneActivityDays = null,
    archiveCompletedDays = null,
  } = options

  const result: OptimizationResult = {
    freedBytes: 0,
    removedOrphanBlobs: 0,
    fixedBrokenAttachments: 0,
    fixedParentTasks: 0,
    fixedDependencies: 0,
    resyncedDurations: 0,
    removedOrphanHabitEntries: 0,
    removedOrphanTimeEntries: 0,
    prunedActivityLogs: 0,
    archivedCompletedTasks: 0,
  }

  if (isServerStorage()) {
    const [tasks, projects, goals, habits, habitEntries, timeEntries, attachments] =
      await Promise.all([
        taskRepo.allForWorkspace(workspaceId),
        projectRepo.list(workspaceId),
        goalRepo.list(workspaceId),
        habitRepo.list(workspaceId, true),
        habitRepo.entries(workspaceId),
        timeRepo.forWorkspace(workspaceId),
        attachmentRepo.forWorkspace(workspaceId),
      ])

    const taskMap = new Map<ID, Task>(tasks.map((t) => [t.id, t]))
    const projectIds = new Set(projects.map((p) => p.id))
    const goalIds = new Set(goals.map((g) => g.id))
    const habitIds = new Set(habits.map((h) => h.id))

    for (const a of attachments) {
      if ((a.taskId && !taskMap.has(a.taskId)) || (a.projectId && !projectIds.has(a.projectId))) {
        await attachmentRepo.remove(a.id)
        result.fixedBrokenAttachments++
      }
    }

    const durationByTaskId = new Map<ID, number>()
    for (const te of timeEntries) {
      if (te.taskId) {
        durationByTaskId.set(te.taskId, (durationByTaskId.get(te.taskId) ?? 0) + (te.duration || 0))
      }
    }

    const archiveCutoff =
      archiveCompletedDays != null
        ? new Date(Date.now() - archiveCompletedDays * 24 * 60 * 60 * 1000).toISOString()
        : null

    for (const t of tasks) {
      const patch: Partial<Task> = {}
      let changed = false

      if (fixDanglingReferences) {
        if (t.parentTaskId && (!taskMap.has(t.parentTaskId) || t.parentTaskId === t.id)) {
          patch.parentTaskId = null
          result.fixedParentTasks++
          changed = true
        }
        if (t.dependencies && t.dependencies.length > 0) {
          const validDeps = t.dependencies.filter((depId) => taskMap.has(depId) && depId !== t.id)
          if (validDeps.length !== t.dependencies.length) {
            result.fixedDependencies += t.dependencies.length - validDeps.length
            patch.dependencies = validDeps
            changed = true
          }
        }
        if (t.projectId && !projectIds.has(t.projectId)) {
          patch.projectId = null
          changed = true
        }
        if (t.goalId && !goalIds.has(t.goalId)) {
          patch.goalId = null
          changed = true
        }
      }

      if (resyncDurations) {
        const realSum = durationByTaskId.get(t.id) ?? 0
        if (t.actualDuration !== realSum) {
          patch.actualDuration = realSum
          result.resyncedDurations++
          changed = true
        }
      }

      if (
        archiveCutoff &&
        !t.archived &&
        t.status === 'completed' &&
        t.completedAt &&
        t.completedAt < archiveCutoff
      ) {
        patch.archived = true
        result.archivedCompletedTasks++
        changed = true
      }

      if (changed) {
        await taskRepo.update(t.id, patch)
      }
    }

    for (const he of habitEntries) {
      if (!habitIds.has(he.habitId)) {
        await apiDelete(`/api/habit-entries/${encodeURIComponent(he.id)}`)
        result.removedOrphanHabitEntries++
      }
    }

    for (const te of timeEntries) {
      const patch: { taskId?: ID | null; projectId?: ID | null } = {}
      let changed = false
      if (te.taskId && !taskMap.has(te.taskId)) {
        patch.taskId = null
        result.removedOrphanTimeEntries++
        changed = true
      }
      if (te.projectId && !projectIds.has(te.projectId)) {
        patch.projectId = null
        changed = true
      }
      if (changed) {
        await timeRepo.update(te.id, patch)
      }
    }

    if (pruneActivityDays != null && pruneActivityDays > 0) {
      result.prunedActivityLogs = await activityRepo.pruneOlderThan(workspaceId, pruneActivityDays)
    }

    await logActivity(
      workspaceId,
      'task_updated',
      'workspace',
      workspaceId,
      `Database vacuum & optimization completed: ${result.removedOrphanBlobs} orphaned blobs removed, ${result.resyncedDurations} durations resynced, ${result.prunedActivityLogs} logs pruned`,
      {
        freedBytes: result.freedBytes,
        removedOrphanBlobs: result.removedOrphanBlobs,
        resyncedDurations: result.resyncedDurations,
        prunedActivityLogs: result.prunedActivityLogs,
      },
    )

    return result
  }

  await db.transaction(
    'rw',
    [
      db.tasks,
      db.projects,
      db.goals,
      db.habits,
      db.habitEntries,
      db.timeEntries,
      db.focusSessions,
      db.attachments,
      db.blobs,
      db.activity,
    ],
    async () => {
      const [tasks, projects, goals, habits, habitEntries, timeEntries, attachments, blobs] =
        await Promise.all([
          db.tasks.where('workspaceId').equals(workspaceId).toArray(),
          db.projects.where('workspaceId').equals(workspaceId).toArray(),
          db.goals.where('workspaceId').equals(workspaceId).toArray(),
          db.habits.where('workspaceId').equals(workspaceId).toArray(),
          db.habitEntries.where('workspaceId').equals(workspaceId).toArray(),
          db.timeEntries.where('workspaceId').equals(workspaceId).toArray(),
          db.attachments.where('workspaceId').equals(workspaceId).toArray(),
          db.blobs.where('workspaceId').equals(workspaceId).toArray(),
        ])

      const taskMap = new Map<ID, Task>(tasks.map((t) => [t.id, t]))
      const projectIds = new Set(projects.map((p) => p.id))
      const goalIds = new Set(goals.map((g) => g.id))
      const habitIds = new Set(habits.map((h) => h.id))

      // 1. Purge Orphaned Blobs
      if (purgeOrphanBlobs) {
        const referencedBlobKeys = new Set(
          attachments.map((a) => a.blobKey).filter((k): k is string => Boolean(k)),
        )
        const orphanBlobKeysToDelete: string[] = []
        for (const b of blobs) {
          if (!referencedBlobKeys.has(b.key)) {
            orphanBlobKeysToDelete.push(b.key)
            result.freedBytes += b.blob?.size ?? 0
            result.removedOrphanBlobs++
          }
        }
        if (orphanBlobKeysToDelete.length > 0) {
          await db.blobs.bulkDelete(orphanBlobKeysToDelete)
        }
      }

      // 2. Fix broken attachment records
      const existingBlobKeys = new Set(blobs.map((b) => b.key))
      const brokenAttachmentIdsToDelete: ID[] = []
      for (const a of attachments) {
        let isBroken = false
        if (a.storage === 'indexeddb' && a.blobKey && !existingBlobKeys.has(a.blobKey)) {
          isBroken = true
        } else if (a.taskId && !taskMap.has(a.taskId)) {
          isBroken = true
        } else if (a.projectId && !projectIds.has(a.projectId)) {
          isBroken = true
        }
        if (isBroken) {
          brokenAttachmentIdsToDelete.push(a.id)
          result.fixedBrokenAttachments++
        }
      }
      if (brokenAttachmentIdsToDelete.length > 0) {
        await db.attachments.bulkDelete(brokenAttachmentIdsToDelete)
      }

      // 3. Fix dangling parent tasks, circular dependencies, and unlinked foreign keys
      const tasksToUpdate: Task[] = []
      const durationByTaskId = new Map<ID, number>()
      for (const te of timeEntries) {
        if (te.taskId) {
          durationByTaskId.set(te.taskId, (durationByTaskId.get(te.taskId) ?? 0) + (te.duration || 0))
        }
      }

      const now = nowISO()
      const archiveCutoff =
        archiveCompletedDays != null
          ? new Date(Date.now() - archiveCompletedDays * 24 * 60 * 60 * 1000).toISOString()
          : null

      for (const t of tasks) {
        let changed = false
        const next = { ...t }

        if (fixDanglingReferences) {
          // Parent task reference
          if (next.parentTaskId && (!taskMap.has(next.parentTaskId) || next.parentTaskId === next.id)) {
            next.parentTaskId = null
            result.fixedParentTasks++
            changed = true
          }
          // Dependencies
          if (next.dependencies && next.dependencies.length > 0) {
            const validDeps = next.dependencies.filter((depId) => taskMap.has(depId) && depId !== next.id)
            if (validDeps.length !== next.dependencies.length) {
              result.fixedDependencies += next.dependencies.length - validDeps.length
              next.dependencies = validDeps
              changed = true
            }
          }
          // Project link
          if (next.projectId && !projectIds.has(next.projectId)) {
            next.projectId = null
            changed = true
          }
          // Goal link
          if (next.goalId && !goalIds.has(next.goalId)) {
            next.goalId = null
            changed = true
          }
        }

        // Resync actualDuration
        if (resyncDurations) {
          const realSum = durationByTaskId.get(t.id) ?? 0
          if (next.actualDuration !== realSum) {
            next.actualDuration = realSum
            result.resyncedDurations++
            changed = true
          }
        }

        // Auto-archive completed tasks older than threshold
        if (
          archiveCutoff &&
          !next.archived &&
          next.status === 'completed' &&
          next.completedAt &&
          next.completedAt < archiveCutoff
        ) {
          next.archived = true
          result.archivedCompletedTasks++
          changed = true
        }

        if (changed) {
          next.updatedAt = now
          tasksToUpdate.push(next)
        }
      }

      if (tasksToUpdate.length > 0) {
        await db.tasks.bulkPut(tasksToUpdate)
      }

      // 4. Remove Orphaned Habit Entries
      const orphanHabitEntryIds: ID[] = []
      for (const he of habitEntries) {
        if (!habitIds.has(he.habitId)) {
          orphanHabitEntryIds.push(he.id)
          result.removedOrphanHabitEntries++
        }
      }
      if (orphanHabitEntryIds.length > 0) {
        await db.habitEntries.bulkDelete(orphanHabitEntryIds)
      }

      // 5. Clean Orphaned References in Time Entries
      const timeEntriesToUpdate = []
      for (const te of timeEntries) {
        let changed = false
        const next = { ...te }
        if (next.taskId && !taskMap.has(next.taskId)) {
          next.taskId = null
          result.removedOrphanTimeEntries++
          changed = true
        }
        if (next.projectId && !projectIds.has(next.projectId)) {
          next.projectId = null
          changed = true
        }
        if (changed) timeEntriesToUpdate.push(next)
      }
      if (timeEntriesToUpdate.length > 0) {
        await db.timeEntries.bulkPut(timeEntriesToUpdate)
      }

      // 6. Prune old activity logs if requested
      if (pruneActivityDays != null && pruneActivityDays > 0) {
        const cutoffISO = new Date(Date.now() - pruneActivityDays * 24 * 60 * 60 * 1000).toISOString()
        const oldLogIds = await db.activity
          .where('workspaceId')
          .equals(workspaceId)
          .filter((act) => act.createdAt < cutoffISO)
          .primaryKeys()

        if (oldLogIds.length > 0) {
          await db.activity.bulkDelete(oldLogIds)
          result.prunedActivityLogs = oldLogIds.length
        }
      }
    },
  )

  await logActivity(
    workspaceId,
    'task_updated',
    'workspace',
    workspaceId,
    `Database vacuum & optimization completed: ${result.removedOrphanBlobs} orphaned blobs removed, ${result.resyncedDurations} durations resynced, ${result.prunedActivityLogs} logs pruned`,
    {
      freedBytes: result.freedBytes,
      removedOrphanBlobs: result.removedOrphanBlobs,
      resyncedDurations: result.resyncedDurations,
      prunedActivityLogs: result.prunedActivityLogs,
    },
  )

  return result
}

/**
 * Creates an instant local snapshot in storage meta (IndexedDB or server SQLite) with unique ID.
 */
export async function createLocalSnapshot(workspaceId: ID): Promise<LocalSnapshotMeta> {
  const bundle = await exportWorkspace(workspaceId, { includeAttachments: false, includeActivity: true })
  const serialized = serializeBundle(bundle)
  const id = `snap_${Date.now()}`
  const meta: LocalSnapshotMeta = {
    id,
    savedAt: nowISO(),
    workspaceName: bundle.workspace.name,
    tasksCount: bundle.tasks.length,
    projectsCount: bundle.projects.length,
    sizeBytes: new TextEncoder().encode(serialized).byteLength,
  }

  await metaRepo.set(`snapshot_${workspaceId}_${id}`, { meta, bundle })

  return meta
}

/**
 * List all saved snapshots for a workspace, ordered newest first.
 */
export async function listSnapshots(workspaceId: ID): Promise<LocalSnapshotMeta[]> {
  const prefix = `snapshot_${workspaceId}_`
  const legacyKey = `snapshot_workspace_${workspaceId}`

  const allRows = await metaRepo.listAll()
  const snapshots: LocalSnapshotMeta[] = []

  for (const row of allRows) {
    if (row.key.startsWith(prefix)) {
      const data = row.value as { meta?: LocalSnapshotMeta }
      if (data?.meta) {
        snapshots.push({
          ...data.meta,
          id: data.meta.id || row.key.replace(prefix, ''),
        })
      }
    } else if (row.key === legacyKey) {
      const data = row.value as { meta?: LocalSnapshotMeta }
      if (data?.meta) {
        snapshots.push({
          ...data.meta,
          id: data.meta.id || 'legacy',
        })
      }
    }
  }

  return snapshots.sort((a, b) => b.savedAt.localeCompare(a.savedAt))
}

/**
 * Read the latest local snapshot info if one exists.
 */
export async function getLatestSnapshot(workspaceId: ID): Promise<LocalSnapshotMeta | null> {
  const list = await listSnapshots(workspaceId)
  return list[0] ?? null
}

/**
 * Restore workspace state from a specific snapshot or the latest one.
 */
export async function restoreFromSnapshot(workspaceId: ID, snapshotId?: string): Promise<boolean> {
  let targetKey: string
  if (snapshotId) {
    targetKey = snapshotId === 'legacy' ? `snapshot_workspace_${workspaceId}` : `snapshot_${workspaceId}_${snapshotId}`
  } else {
    const list = await listSnapshots(workspaceId)
    if (list.length === 0) return false
    const latest = list[0]
    targetKey = latest.id === 'legacy' ? `snapshot_workspace_${workspaceId}` : `snapshot_${workspaceId}_${latest.id}`
  }

  const rowValue = await metaRepo.get<{ bundle?: ExportBundle }>(targetKey)
  if (!rowValue || typeof rowValue !== 'object') return false
  if (!rowValue.bundle) return false

  await importBundle(rowValue.bundle, 'replace', workspaceId)
  return true
}

/**
 * Delete a specific snapshot by its ID.
 */
export async function deleteSnapshot(workspaceId: ID, snapshotId: string): Promise<void> {
  const key = snapshotId === 'legacy' ? `snapshot_workspace_${workspaceId}` : `snapshot_${workspaceId}_${snapshotId}`
  await metaRepo.remove(key)
}

/**
 * Clear all saved local snapshots for a workspace to free up memory.
 */
export async function clearAllSnapshots(workspaceId: ID): Promise<number> {
  const prefix = `snapshot_${workspaceId}_`
  const legacyKey = `snapshot_workspace_${workspaceId}`

  const allRows = await metaRepo.listAll()
  const keysToDelete: string[] = []

  for (const row of allRows) {
    if (row.key.startsWith(prefix) || row.key === legacyKey) {
      keysToDelete.push(row.key)
    }
  }

  if (keysToDelete.length > 0) {
    await metaRepo.bulkDelete(keysToDelete)
  }
  return keysToDelete.length
}
