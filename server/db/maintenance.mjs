import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { buildWorkspaceExportBundle } from '../storage/backups.mjs'
import { deleteBlob, resolveBlobPath } from '../storage/blobs.mjs'
import { getStorageStats } from '../storage/dataDir.mjs'
import { removeFileIfExists } from '../storage/safeFs.mjs'
import { runTransaction } from './database.mjs'

function nowISO() {
  return new Date().toISOString()
}

function toDayKey(iso) {
  return String(iso || nowISO()).slice(0, 10)
}

function newId() {
  return crypto.randomUUID()
}

function parseJson(raw, fallback) {
  if (raw === null || raw === undefined || raw === '') return fallback
  try {
    return JSON.parse(raw)
  } catch {
    return fallback
  }
}

function stringifyJson(val, fallback) {
  return JSON.stringify(val !== undefined ? val : fallback)
}

function getFileSize(filePath) {
  try {
    return fs.statSync(filePath).size
  } catch {
    return 0
  }
}

export const DEFAULT_STORAGE_ATTACHMENTS_LIMIT = 100
export const MAX_STORAGE_ATTACHMENTS_LIMIT = 500
const ACCESS_BATCH_SIZE = 16

async function pathExistsAsync(targetPath) {
  try {
    await fs.promises.access(targetPath, fs.constants.F_OK)
    return true
  } catch {
    return false
  }
}

/**
 * Count total stored attachments (optionally scoped to `workspaceId`).
 */
export function countStorageAttachments(db, workspaceId = null) {
  const whereClause = workspaceId ? 'WHERE workspaceId = ?' : ''
  const params = workspaceId ? [workspaceId] : []
  const row = db.prepare(`SELECT COUNT(*) AS cnt FROM attachments ${whereClause}`).get(...params)
  return Number(row?.cnt ?? 0)
}

/**
 * Asynchronously list attachments sorted largest-to-smallest, enriched with workspace/task/project titles,
 * checking blob presence with `fs.promises.access` and supporting `limit` / `offset` pagination.
 */
export async function listStorageAttachments(db, dataDir, workspaceId = null, options = {}) {
  const rawLimit = options.limit ?? DEFAULT_STORAGE_ATTACHMENTS_LIMIT
  const limit = Math.max(1, Math.min(MAX_STORAGE_ATTACHMENTS_LIMIT, Math.floor(Number(rawLimit) || DEFAULT_STORAGE_ATTACHMENTS_LIMIT)))
  const offset = Math.max(0, Math.floor(Number(options.offset) || 0))

  const whereClause = workspaceId ? 'WHERE a.workspaceId = ?' : ''
  const params = workspaceId ? [workspaceId, limit, offset] : [limit, offset]
  const rows = db
    .prepare(
      `SELECT
         a.*,
         w.name AS workspaceName,
         t.title AS taskTitle,
         p.name AS projectName
       FROM attachments a
       LEFT JOIN workspaces w ON w.id = a.workspaceId
       LEFT JOIN tasks t ON t.id = a.taskId
       LEFT JOIN projects p ON p.id = a.projectId
       ${whereClause}
       ORDER BY a.size DESC, a.createdAt DESC
       LIMIT ? OFFSET ?`,
    )
    .all(...params)

  const results = new Array(rows.length)
  for (let i = 0; i < rows.length; i += ACCESS_BATCH_SIZE) {
    const batch = rows.slice(i, i + ACCESS_BATCH_SIZE)
    const mappedBatch = await Promise.all(
      batch.map(async (row) => {
        let blobExists = false
        try {
          const target = resolveBlobPath(dataDir, row.workspaceId, row.id)
          blobExists = await pathExistsAsync(target)
        } catch {
          blobExists = false
        }
        return {
          id: row.id,
          workspaceId: row.workspaceId,
          workspaceName: row.workspaceName ?? '',
          taskId: row.taskId ?? null,
          taskTitle: row.taskTitle ?? null,
          projectId: row.projectId ?? null,
          projectName: row.projectName ?? null,
          filename: row.filename,
          mimeType: row.mimeType,
          size: Number(row.size ?? 0),
          storage: row.storage,
          blobKey: row.blobKey ?? null,
          filePath: row.filePath ?? null,
          blobExists,
          createdAt: row.createdAt,
        }
      }),
    )
    for (let j = 0; j < mappedBatch.length; j += 1) {
      results[i + j] = mappedBatch[j]
    }
  }

  return results
}

/**
 * Safely delete an attachment binary from `blobs/` and its metadata from SQLite.
 */
export function deleteStorageAttachment(dataDir, store, attachmentId) {
  const att = store.attachments.get(attachmentId)
  if (!att) {
    return { ok: false, notFound: true }
  }
  const removed = store.attachments.remove(attachmentId)
  if (!removed) {
    return { ok: false, notFound: true }
  }
  return {
    ok: true,
    id: attachmentId,
    workspaceId: att.workspaceId,
    filename: att.filename,
    freedBytes: Number(att.size ?? 0),
  }
}

/**
 * Run a non-destructive health & space audit for `workspaceId` on the SQLite database and `blobs/`.
 */
export function diagnoseWorkspaceServer(db, dataDir, dbDiag, workspaceId) {
  const ws = db.prepare('SELECT id FROM workspaces WHERE id = ?').get(workspaceId)
  if (!ws) return null

  const storageStats = getStorageStats(dataDir, dbDiag)
  const storageEstimate = {
    usage: storageStats.totalBytes,
    quota: 0,
  }

  const tasks = db.prepare('SELECT id, parentTaskId, goalId, dependencies, actualDuration, status, archived, completedAt FROM tasks WHERE workspaceId = ?').all(workspaceId)
  const projects = db.prepare('SELECT id, milestones FROM projects WHERE workspaceId = ?').all(workspaceId)
  const projectInstallments = db
    .prepare('SELECT id, projectId, milestoneId FROM projectInstallments WHERE workspaceId = ?')
    .all(workspaceId)
  const projectExpenses = db
    .prepare('SELECT id, projectId FROM projectExpenses WHERE workspaceId = ?')
    .all(workspaceId)
  const projectLinks = db
    .prepare('SELECT id, projectId FROM projectLinks WHERE workspaceId = ?')
    .all(workspaceId)
  const projectNotes = db
    .prepare('SELECT id, projectId FROM projectNotes WHERE workspaceId = ?')
    .all(workspaceId)
  const goals = db.prepare('SELECT id FROM goals WHERE workspaceId = ?').all(workspaceId)
  const habits = db.prepare('SELECT id FROM habits WHERE workspaceId = ?').all(workspaceId)
  const habitEntries = db.prepare('SELECT id, habitId FROM habitEntries WHERE workspaceId = ?').all(workspaceId)
  const timeEntries = db.prepare('SELECT id, taskId, projectId, duration FROM timeEntries WHERE workspaceId = ?').all(workspaceId)
  const focusSessionsCount = Number(
    db.prepare('SELECT COUNT(*) AS c FROM focusSessions WHERE workspaceId = ?').get(workspaceId)?.c ?? 0,
  )
  const dailyReviewsCount = Number(
    db.prepare('SELECT COUNT(*) AS c FROM dailyReviews WHERE workspaceId = ?').get(workspaceId)?.c ?? 0,
  )
  const weeklyReviewsCount = Number(
    db.prepare('SELECT COUNT(*) AS c FROM weeklyReviews WHERE workspaceId = ?').get(workspaceId)?.c ?? 0,
  )
  const activityLogsCount = Number(
    db.prepare('SELECT COUNT(*) AS c FROM activity WHERE workspaceId = ?').get(workspaceId)?.c ?? 0,
  )
  const attachments = db
    .prepare('SELECT id, taskId, projectId, size, storage, blobKey FROM attachments WHERE workspaceId = ?')
    .all(workspaceId)
  const blobRows = db.prepare('SELECT key, attachmentId, size FROM blobs WHERE workspaceId = ?').all(workspaceId)

  const taskMap = new Map(tasks.map((t) => [t.id, t]))
  const projectIds = new Set(projects.map((p) => p.id))
  const projectMilestoneMap = new Map(
    projects.map((p) => [
      p.id,
      new Set(
        (Array.isArray(parseJson(p.milestones, [])) ? parseJson(p.milestones, []) : [])
          .map((m) => m?.id)
          .filter(Boolean),
      ),
    ]),
  )
  const goalIds = new Set(goals.map((g) => g.id))
  const habitIds = new Set(habits.map((h) => h.id))
  const attachmentIds = new Set(attachments.map((a) => a.id))
  const referencedBlobKeys = new Set(attachments.map((a) => a.blobKey).filter(Boolean))

  let orphanedBlobsCount = 0
  let orphanedBlobsBytes = 0
  let blobsTotalBytes = 0

  for (const row of blobRows) {
    const size = Number(row.size ?? 0)
    blobsTotalBytes += size
    const isOrphanRow =
      !referencedBlobKeys.has(row.key) && (!row.attachmentId || !attachmentIds.has(row.attachmentId))
    if (isOrphanRow) {
      orphanedBlobsCount += 1
      orphanedBlobsBytes += size
    }
  }

  // Also check disk files in `<dataDir>/blobs/<workspaceId>/` without DB attachments
  const wsBlobsDir = path.resolve(dataDir, 'blobs', workspaceId)
  if (fs.existsSync(wsBlobsDir)) {
    for (const entry of fs.readdirSync(wsBlobsDir, { withFileTypes: true })) {
      if (!entry.isFile() || entry.name.includes('.tmp.')) continue
      if (!attachmentIds.has(entry.name)) {
        const fileSize = getFileSize(path.join(wsBlobsDir, entry.name))
        orphanedBlobsCount += 1
        orphanedBlobsBytes += fileSize
        blobsTotalBytes += fileSize
      }
    }
  }

  let brokenAttachmentsCount = 0
  for (const att of attachments) {
    let broken = false
    if (att.taskId && !taskMap.has(att.taskId)) {
      broken = true
    } else if (att.projectId && !projectIds.has(att.projectId)) {
      broken = true
    } else if (att.storage === 'filesystem') {
      try {
        const blobPath = resolveBlobPath(dataDir, workspaceId, att.id)
        if (!fs.existsSync(blobPath)) broken = true
      } catch {
        broken = true
      }
    }
    if (broken) brokenAttachmentsCount += 1
  }

  const durationByTaskId = new Map()
  for (const te of timeEntries) {
    if (te.taskId) {
      durationByTaskId.set(te.taskId, (durationByTaskId.get(te.taskId) ?? 0) + Number(te.duration || 0))
    }
  }

  let danglingParentTasksCount = 0
  let brokenDependenciesCount = 0
  let desyncedDurationsCount = 0
  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString()
  let staleCompletedTasksCount = 0

  for (const t of tasks) {
    if (t.parentTaskId && (!taskMap.has(t.parentTaskId) || t.parentTaskId === t.id)) {
      danglingParentTasksCount += 1
    }
    const deps = parseJson(t.dependencies, [])
    const taskProjMilestones = t.projectId ? projectMilestoneMap.get(t.projectId) : null
    if (
      deps.some((depId) => !taskMap.has(depId)) ||
      (t.goalId && !goalIds.has(t.goalId)) ||
      (t.milestoneId && (!t.projectId || !taskProjMilestones || !taskProjMilestones.has(t.milestoneId)))
    ) {
      brokenDependenciesCount += 1
    }
    const realSum = durationByTaskId.get(t.id) ?? 0
    if (Number(t.actualDuration ?? 0) !== realSum) {
      desyncedDurationsCount += 1
    }
    if (!t.archived && t.status === 'completed' && t.completedAt && t.completedAt < thirtyDaysAgo) {
      staleCompletedTasksCount += 1
    }
  }

  let orphanedHabitEntriesCount = 0
  for (const he of habitEntries) {
    if (!habitIds.has(he.habitId)) {
      orphanedHabitEntriesCount += 1
    }
  }

  let orphanedTimeEntriesCount = 0
  for (const te of timeEntries) {
    if ((te.taskId && !taskMap.has(te.taskId)) || (te.projectId && !projectIds.has(te.projectId))) {
      orphanedTimeEntriesCount += 1
    }
  }

  let orphanedFinanceRecordsCount = 0
  for (const inst of projectInstallments) {
    const pMilestones = projectMilestoneMap.get(inst.projectId)
    if (!projectIds.has(inst.projectId) || (inst.milestoneId && (!pMilestones || !pMilestones.has(inst.milestoneId)))) {
      orphanedFinanceRecordsCount += 1
    }
  }
  for (const exp of projectExpenses) {
    if (!projectIds.has(exp.projectId)) {
      orphanedFinanceRecordsCount += 1
    }
  }
  for (const lnk of projectLinks) {
    if (!projectIds.has(lnk.projectId)) {
      orphanedFinanceRecordsCount += 1
    }
  }
  for (const nt of projectNotes) {
    if (!projectIds.has(nt.projectId)) {
      orphanedFinanceRecordsCount += 1
    }
  }

  const oldActivityLogsCount = Number(
    db
      .prepare('SELECT COUNT(*) AS c FROM activity WHERE workspaceId = ? AND createdAt < ?')
      .get(workspaceId, thirtyDaysAgo)?.c ?? 0,
  )

  // Activity logs are permanently preserved and never penalize health score.
  let penalty = 0
  penalty += orphanedBlobsCount * 5
  penalty += brokenAttachmentsCount * 4
  penalty += danglingParentTasksCount * 3
  penalty += brokenDependenciesCount * 2
  penalty += desyncedDurationsCount * 2
  penalty += orphanedHabitEntriesCount * 2
  penalty += orphanedTimeEntriesCount * 2
  penalty += orphanedFinanceRecordsCount * 2
  if (staleCompletedTasksCount > 50) penalty += 5

  const healthScore = Math.max(0, Math.min(100, Math.round(100 - penalty)))

  const totalEntities =
    tasks.length +
    projects.length +
    projectInstallments.length +
    projectExpenses.length +
    projectLinks.length +
    projectNotes.length +
    goals.length +
    habits.length +
    habitEntries.length +
    timeEntries.length +
    focusSessionsCount +
    dailyReviewsCount +
    weeklyReviewsCount +
    activityLogsCount +
    attachments.length

  return {
    healthScore,
    totalEntities,
    storageEstimate,
    breakdown: {
      tasksCount: tasks.length,
      projectsCount: projects.length,
      projectInstallmentsCount: projectInstallments.length,
      projectExpensesCount: projectExpenses.length,
      projectLinksCount: projectLinks.length,
      projectNotesCount: projectNotes.length,
      goalsCount: goals.length,
      habitsCount: habits.length,
      habitEntriesCount: habitEntries.length,
      timeEntriesCount: timeEntries.length,
      focusSessionsCount,
      reviewsCount: dailyReviewsCount + weeklyReviewsCount,
      activityLogsCount,
      attachmentsCount: attachments.length,
      blobsCount: Math.max(attachments.length, blobRows.length),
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
      orphanedFinanceRecordsCount,
      oldActivityLogsCount,
      staleCompletedTasksCount,
    },
  }
}

/**
 * Repair dangling references, purge orphan blobs, checkpoint WAL, and VACUUM SQLite.
 * Permanent policy: `activity` rows are NEVER pruned or auto-deleted.
 */
export function optimizeWorkspaceServer(db, dataDir, dbPath, workspaceId, options = {}) {
  const ws = db.prepare('SELECT id FROM workspaces WHERE id = ?').get(workspaceId)
  if (!ws) return null

  const {
    purgeOrphanBlobs = true,
    fixDanglingReferences = true,
    resyncDurations = true,
    archiveCompletedDays = null,
  } = options

  const result = {
    freedBytes: 0,
    removedOrphanBlobs: 0,
    fixedBrokenAttachments: 0,
    fixedParentTasks: 0,
    fixedDependencies: 0,
    resyncedDurations: 0,
    removedOrphanHabitEntries: 0,
    removedOrphanTimeEntries: 0,
    fixedFinanceRecords: 0,
    prunedActivityLogs: 0,
    archivedCompletedTasks: 0,
  }

  const walPath = `${dbPath}-wal`
  const dbBytesBefore = getFileSize(dbPath) + getFileSize(walPath)
  const filesToDeleteAfterCommit = []

  runTransaction(db, () => {
    const tasks = db.prepare('SELECT * FROM tasks WHERE workspaceId = ?').all(workspaceId)
    const projects = db.prepare('SELECT id, milestones FROM projects WHERE workspaceId = ?').all(workspaceId)
    const projectInstallments = db
      .prepare('SELECT id, projectId, milestoneId FROM projectInstallments WHERE workspaceId = ?')
      .all(workspaceId)
    const projectExpenses = db
      .prepare('SELECT id, projectId FROM projectExpenses WHERE workspaceId = ?')
      .all(workspaceId)
    const projectLinks = db
      .prepare('SELECT id, projectId FROM projectLinks WHERE workspaceId = ?')
      .all(workspaceId)
    const projectNotes = db
      .prepare('SELECT id, projectId FROM projectNotes WHERE workspaceId = ?')
      .all(workspaceId)
    const goals = db.prepare('SELECT id FROM goals WHERE workspaceId = ?').all(workspaceId)
    const habits = db.prepare('SELECT id FROM habits WHERE workspaceId = ?').all(workspaceId)
    const habitEntries = db.prepare('SELECT id, habitId FROM habitEntries WHERE workspaceId = ?').all(workspaceId)
    const timeEntries = db
      .prepare('SELECT id, taskId, projectId, duration FROM timeEntries WHERE workspaceId = ?')
      .all(workspaceId)
    const attachments = db
      .prepare('SELECT id, taskId, projectId, size, storage, blobKey FROM attachments WHERE workspaceId = ?')
      .all(workspaceId)
    const blobRows = db.prepare('SELECT key, attachmentId, size FROM blobs WHERE workspaceId = ?').all(workspaceId)

    const taskMap = new Map(tasks.map((t) => [t.id, t]))
    const projectIds = new Set(projects.map((p) => p.id))
    const projectMilestoneMap = new Map(
      projects.map((p) => [
        p.id,
        new Set(
          (Array.isArray(parseJson(p.milestones, [])) ? parseJson(p.milestones, []) : [])
            .map((m) => m?.id)
            .filter(Boolean),
        ),
      ]),
    )
    const goalIds = new Set(goals.map((g) => g.id))
    const habitIds = new Set(habits.map((h) => h.id))

    const brokenAttIds = []
    for (const att of attachments) {
      if ((att.taskId && !taskMap.has(att.taskId)) || (att.projectId && !projectIds.has(att.projectId))) {
        brokenAttIds.push(att)
      }
    }
    for (const att of brokenAttIds) {
      db.prepare('DELETE FROM blobs WHERE key = ? OR attachmentId = ?').run(att.blobKey ?? '', att.id)
      db.prepare('DELETE FROM attachments WHERE id = ?').run(att.id)
      result.fixedBrokenAttachments += 1
      try {
        const p = resolveBlobPath(dataDir, workspaceId, att.id)
        if (fs.existsSync(p)) {
          filesToDeleteAfterCommit.push(p)
        }
      } catch {
        // Ignore invalid legacy IDs
      }
    }

    const survivingAttRows = db
      .prepare('SELECT id, blobKey FROM attachments WHERE workspaceId = ?')
      .all(workspaceId)
    const survivingAttIds = new Set(survivingAttRows.map((a) => a.id))
    const survivingBlobKeys = new Set(survivingAttRows.map((a) => a.blobKey).filter(Boolean))

    if (purgeOrphanBlobs) {
      for (const row of blobRows) {
        const isOrphan =
          !survivingBlobKeys.has(row.key) && (!row.attachmentId || !survivingAttIds.has(row.attachmentId))
        if (isOrphan) {
          db.prepare('DELETE FROM blobs WHERE key = ?').run(row.key)
          result.removedOrphanBlobs += 1
          result.freedBytes += Number(row.size ?? 0)
        }
      }

      const wsBlobsDir = path.resolve(dataDir, 'blobs', workspaceId)
      if (fs.existsSync(wsBlobsDir)) {
        for (const entry of fs.readdirSync(wsBlobsDir, { withFileTypes: true })) {
          if (!entry.isFile() || entry.name.includes('.tmp.')) continue
          if (!survivingAttIds.has(entry.name)) {
            const p = path.join(wsBlobsDir, entry.name)
            filesToDeleteAfterCommit.push(p)
            result.removedOrphanBlobs += 1
            result.freedBytes += getFileSize(p)
          }
        }
      }
    }

    const durationByTaskId = new Map()
    for (const te of timeEntries) {
      if (te.taskId) {
        durationByTaskId.set(te.taskId, (durationByTaskId.get(te.taskId) ?? 0) + Number(te.duration || 0))
      }
    }

    const archiveCutoff =
      archiveCompletedDays != null && Number(archiveCompletedDays) > 0
        ? new Date(Date.now() - Number(archiveCompletedDays) * 24 * 60 * 60 * 1000).toISOString()
        : null

    const now = nowISO()
    const updateTaskStmt = db.prepare(
      `UPDATE tasks
       SET parentTaskId = ?, dependencies = ?, projectId = ?, milestoneId = ?, goalId = ?, actualDuration = ?, archived = ?, updatedAt = ?
       WHERE id = ?`,
    )

    for (const t of tasks) {
      let nextParent = t.parentTaskId ?? null
      let nextDeps = parseJson(t.dependencies, [])
      let nextProject = t.projectId ?? null
      let nextMilestone = t.milestoneId ?? null
      let nextGoal = t.goalId ?? null
      let nextDuration = Number(t.actualDuration ?? 0)
      let nextArchived = Boolean(t.archived)
      let changed = false

      if (fixDanglingReferences) {
        if (nextParent && (!taskMap.has(nextParent) || nextParent === t.id)) {
          nextParent = null
          result.fixedParentTasks += 1
          changed = true
        }
        if (nextDeps.length > 0) {
          const validDeps = nextDeps.filter((depId) => taskMap.has(depId) && depId !== t.id)
          if (validDeps.length !== nextDeps.length) {
            result.fixedDependencies += nextDeps.length - validDeps.length
            nextDeps = validDeps
            changed = true
          }
        }
        if (nextProject && !projectIds.has(nextProject)) {
          nextProject = null
          changed = true
        }
        const validProjMilestones = nextProject ? projectMilestoneMap.get(nextProject) : null
        if (nextMilestone && (!nextProject || !validProjMilestones || !validProjMilestones.has(nextMilestone))) {
          nextMilestone = null
          changed = true
        }
        if (nextGoal && !goalIds.has(nextGoal)) {
          nextGoal = null
          changed = true
        }
      }

      if (resyncDurations) {
        const realSum = durationByTaskId.get(t.id) ?? 0
        if (nextDuration !== realSum) {
          nextDuration = realSum
          result.resyncedDurations += 1
          changed = true
        }
      }

      if (
        archiveCutoff &&
        !nextArchived &&
        t.status === 'completed' &&
        t.completedAt &&
        t.completedAt < archiveCutoff
      ) {
        nextArchived = true
        result.archivedCompletedTasks += 1
        changed = true
      }

      if (changed) {
        updateTaskStmt.run(
          nextParent,
          stringifyJson(nextDeps, []),
          nextProject,
          nextMilestone,
          nextGoal,
          nextDuration,
          nextArchived ? 1 : 0,
          now,
          t.id,
        )
      }
    }

    for (const he of habitEntries) {
      if (!habitIds.has(he.habitId)) {
        db.prepare('DELETE FROM habitEntries WHERE id = ?').run(he.id)
        result.removedOrphanHabitEntries += 1
      }
    }

    for (const te of timeEntries) {
      let nextTaskId = te.taskId ?? null
      let nextProjectId = te.projectId ?? null
      let changed = false
      if (nextTaskId && !taskMap.has(nextTaskId)) {
        nextTaskId = null
        result.removedOrphanTimeEntries += 1
        changed = true
      }
      if (nextProjectId && !projectIds.has(nextProjectId)) {
        nextProjectId = null
        changed = true
      }
      if (changed) {
        db.prepare('UPDATE timeEntries SET taskId = ?, projectId = ? WHERE id = ?').run(
          nextTaskId,
          nextProjectId,
          te.id,
        )
      }
    }

    if (fixDanglingReferences) {
      for (const inst of projectInstallments) {
        if (!projectIds.has(inst.projectId)) {
          db.prepare('DELETE FROM projectInstallments WHERE id = ?').run(inst.id)
          result.fixedFinanceRecords += 1
        } else if (inst.milestoneId) {
          const pMilestones = projectMilestoneMap.get(inst.projectId)
          if (!pMilestones || !pMilestones.has(inst.milestoneId)) {
            db.prepare('UPDATE projectInstallments SET milestoneId = NULL, updatedAt = ? WHERE id = ?').run(
              now,
              inst.id,
            )
            result.fixedFinanceRecords += 1
          }
        }
      }
      for (const exp of projectExpenses) {
        if (!projectIds.has(exp.projectId)) {
          db.prepare('DELETE FROM projectExpenses WHERE id = ?').run(exp.id)
          result.fixedFinanceRecords += 1
        }
      }
      for (const lnk of projectLinks) {
        if (!projectIds.has(lnk.projectId)) {
          db.prepare('DELETE FROM projectLinks WHERE id = ?').run(lnk.id)
          result.fixedFinanceRecords += 1
        }
      }
      for (const nt of projectNotes) {
        if (!projectIds.has(nt.projectId)) {
          db.prepare('DELETE FROM projectNotes WHERE id = ?').run(nt.id)
          result.fixedFinanceRecords += 1
        }
      }
    }

    db.prepare(
      `INSERT INTO activity (id, workspaceId, type, entityKind, entityId, summary, meta, createdAt, day)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      newId(),
      workspaceId,
      'task_updated',
      'workspace',
      workspaceId,
      `Database vacuum & optimization completed: ${result.removedOrphanBlobs} orphaned blobs removed, ${result.resyncedDurations} durations resynced`,
      stringifyJson(result, {}),
      now,
      toDayKey(now),
    )
  })

  for (const filePath of filesToDeleteAfterCommit) {
    removeFileIfExists(filePath)
  }

  db.exec('PRAGMA wal_checkpoint(TRUNCATE);')
  db.exec('VACUUM;')

  const dbBytesAfter = getFileSize(dbPath) + getFileSize(walPath)
  if (dbBytesBefore > dbBytesAfter) {
    result.freedBytes += dbBytesBefore - dbBytesAfter
  }

  return result
}

/* ----------------------------------------------------- server snapshots -- */

export function listSnapshotsServer(db, workspaceId) {
  const prefix = `snapshot_${workspaceId}_`
  const legacyKey = `snapshot_workspace_${workspaceId}`
  const rows = db
    .prepare('SELECT key, value FROM meta WHERE key LIKE ? OR key = ?')
    .all(`${prefix}%`, legacyKey)

  const list = []
  for (const row of rows) {
    const parsed = parseJson(row.value, null)
    if (parsed && typeof parsed === 'object' && parsed.meta) {
      list.push({
        ...parsed.meta,
        id: parsed.meta.id || (row.key === legacyKey ? 'legacy' : row.key.slice(prefix.length)),
      })
    }
  }
  return list.sort((a, b) => String(b.savedAt || '').localeCompare(String(a.savedAt || '')))
}

export function createSnapshotServer(db, workspaceId) {
  const bundle = buildWorkspaceExportBundle(db, workspaceId)
  if (!bundle) return null

  const serialized = JSON.stringify(bundle, null, 2)
  const id = `snap_${Date.now()}`
  const meta = {
    id,
    savedAt: nowISO(),
    workspaceName: bundle.workspace.name,
    tasksCount: bundle.tasks.length,
    projectsCount: bundle.projects.length,
    sizeBytes: Buffer.byteLength(serialized, 'utf8'),
  }

  db.prepare(
    'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  ).run(`snapshot_${workspaceId}_${id}`, JSON.stringify({ meta, bundle }))

  return meta
}

export function restoreSnapshotServer(db, dataDir, workspaceId, snapshotId) {
  const ws = db.prepare('SELECT id FROM workspaces WHERE id = ?').get(workspaceId)
  if (!ws) return false

  let targetKey = null
  if (snapshotId) {
    targetKey =
      snapshotId === 'legacy' ? `snapshot_workspace_${workspaceId}` : `snapshot_${workspaceId}_${snapshotId}`
  } else {
    const list = listSnapshotsServer(db, workspaceId)
    if (list.length === 0) return false
    const latest = list[0]
    targetKey =
      latest.id === 'legacy' ? `snapshot_workspace_${workspaceId}` : `snapshot_${workspaceId}_${latest.id}`
  }

  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(targetKey)
  if (!row) return false
  const parsed = parseJson(row.value, null)
  const bundle = parsed?.bundle
  if (!bundle || typeof bundle !== 'object') return false

  const oldAttachments = db
    .prepare('SELECT id FROM attachments WHERE workspaceId = ?')
    .all(workspaceId)
    .map((r) => r.id)

  const idMap = new Map()
  const remap = (oldId) => {
    if (!oldId) return null
    if (idMap.has(oldId)) return idMap.get(oldId)
    const fresh = newId()
    idMap.set(oldId, fresh)
    return fresh
  }

  const projects = Array.isArray(bundle.projects) ? bundle.projects : []
  const projectInstallments = Array.isArray(bundle.projectInstallments) ? bundle.projectInstallments : []
  const projectExpenses = Array.isArray(bundle.projectExpenses) ? bundle.projectExpenses : []
  const projectLinks = Array.isArray(bundle.projectLinks) ? bundle.projectLinks : []
  const projectNotes = Array.isArray(bundle.projectNotes) ? bundle.projectNotes : []
  const goals = Array.isArray(bundle.goals) ? bundle.goals : []
  const habits = Array.isArray(bundle.habits) ? bundle.habits : []
  const tasks = Array.isArray(bundle.tasks) ? bundle.tasks : []
  const habitEntries = Array.isArray(bundle.habitEntries) ? bundle.habitEntries : []
  const timeEntries = Array.isArray(bundle.timeEntries) ? bundle.timeEntries : []
  const focusSessions = Array.isArray(bundle.focusSessions) ? bundle.focusSessions : []
  const dailyReviews = Array.isArray(bundle.dailyReviews) ? bundle.dailyReviews : []
  const weeklyReviews = Array.isArray(bundle.weeklyReviews) ? bundle.weeklyReviews : []
  const achievements = Array.isArray(bundle.achievements) ? bundle.achievements : []
  const activity = Array.isArray(bundle.activity) ? bundle.activity : []
  const attachments = Array.isArray(bundle.attachments) ? bundle.attachments : []

  for (const p of projects) if (p.id) remap(p.id)
  for (const t of tasks) if (t.id) remap(t.id)
  for (const g of goals) if (g.id) remap(g.id)
  for (const h of habits) if (h.id) remap(h.id)

  runTransaction(db, () => {
    db.prepare('DELETE FROM blobs WHERE workspaceId = ?').run(workspaceId)
    db.prepare('DELETE FROM attachments WHERE workspaceId = ?').run(workspaceId)
    db.prepare('DELETE FROM timeEntries WHERE workspaceId = ?').run(workspaceId)
    db.prepare('DELETE FROM focusSessions WHERE workspaceId = ?').run(workspaceId)
    db.prepare('DELETE FROM habitEntries WHERE workspaceId = ?').run(workspaceId)
    db.prepare('DELETE FROM habits WHERE workspaceId = ?').run(workspaceId)
    db.prepare('DELETE FROM dailyReviews WHERE workspaceId = ?').run(workspaceId)
    db.prepare('DELETE FROM weeklyReviews WHERE workspaceId = ?').run(workspaceId)
    db.prepare('DELETE FROM achievements WHERE workspaceId = ?').run(workspaceId)
    db.prepare('DELETE FROM activity WHERE workspaceId = ?').run(workspaceId)
    db.prepare('DELETE FROM tasks WHERE workspaceId = ?').run(workspaceId)
    db.prepare('DELETE FROM goals WHERE workspaceId = ?').run(workspaceId)
    db.prepare('DELETE FROM projectInstallments WHERE workspaceId = ?').run(workspaceId)
    db.prepare('DELETE FROM projectExpenses WHERE workspaceId = ?').run(workspaceId)
    db.prepare('DELETE FROM projectLinks WHERE workspaceId = ?').run(workspaceId)
    db.prepare('DELETE FROM projectNotes WHERE workspaceId = ?').run(workspaceId)
    db.prepare('DELETE FROM projects WHERE workspaceId = ?').run(workspaceId)

    const ts = nowISO()
    const knownProjectIds = new Set()
    const milestoneIdMap = new Map()
    const insertProj = db.prepare(
      `INSERT INTO projects (
        id, workspaceId, name, description, color, icon, status, priority,
        startDate, deadline, manualProgress, tags, milestones,
        projectType, hasFinance, contractAmount, clientName, clientContact,
        "order", createdAt, updatedAt, completedAt
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    for (const p of projects) {
      const pid = remap(p.id) ?? newId()
      knownProjectIds.add(pid)
      const pType = p.projectType === 'university' || p.projectType === 'client' ? p.projectType : 'personal'
      const remappedMilestones = Array.isArray(p.milestones)
        ? p.milestones.map((m) => {
            const nextMid = newId()
            if (m?.id) milestoneIdMap.set(`${pid}:${m.id}`, nextMid)
            return { ...m, id: nextMid }
          })
        : []
      insertProj.run(
        pid,
        workspaceId,
        p.name || 'Untitled project',
        p.description ?? '',
        p.color ?? '#3b82f6',
        p.icon ?? 'folder',
        p.status ?? 'active',
        p.priority ?? 'medium',
        p.startDate ?? null,
        p.deadline ?? null,
        p.manualProgress ?? null,
        stringifyJson(p.tags, []),
        stringifyJson(remappedMilestones, []),
        pType,
        p.hasFinance ? 1 : 0,
        p.contractAmount !== undefined && p.contractAmount !== null
          ? Math.max(0, Math.round(Number(p.contractAmount)))
          : null,
        typeof p.clientName === 'string' ? p.clientName : '',
        typeof p.clientContact === 'string' ? p.clientContact : '',
        Number(p.order ?? 0),
        p.createdAt || ts,
        p.updatedAt || ts,
        p.completedAt ?? null,
      )
    }

    const insertInst = db.prepare(
      `INSERT INTO projectInstallments (
        id, workspaceId, projectId, title, amount, dueDate, status, receivedAt, milestoneId, note, "order", createdAt, updatedAt
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    for (const inst of projectInstallments) {
      const pid = inst.projectId ? idMap.get(inst.projectId) : null
      if (!pid || !knownProjectIds.has(pid)) continue
      const mappedMilestoneId = inst.milestoneId ? (milestoneIdMap.get(`${pid}:${inst.milestoneId}`) ?? null) : null
      insertInst.run(
        newId(),
        workspaceId,
        pid,
        inst.title || 'Installment',
        Math.max(0, Math.round(Number(inst.amount ?? 0))),
        inst.dueDate ?? null,
        inst.status === 'received' ? 'received' : 'pending',
        inst.receivedAt ?? null,
        mappedMilestoneId,
        inst.note ?? '',
        Number(inst.order ?? 0),
        inst.createdAt || ts,
        inst.updatedAt || ts,
      )
    }

    const insertExp = db.prepare(
      `INSERT INTO projectExpenses (
        id, workspaceId, projectId, amount, date, description, category, createdAt, updatedAt
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    for (const exp of projectExpenses) {
      const pid = exp.projectId ? idMap.get(exp.projectId) : null
      if (!pid || !knownProjectIds.has(pid)) continue
      insertExp.run(
        newId(),
        workspaceId,
        pid,
        Math.max(0, Math.round(Number(exp.amount ?? 0))),
        exp.date || ts,
        exp.description ?? '',
        exp.category || 'commute_misc',
        exp.createdAt || ts,
        exp.updatedAt || ts,
      )
    }

    const insertLink = db.prepare(
      `INSERT INTO projectLinks (
        id, workspaceId, projectId, title, url, icon, "order", createdAt, updatedAt
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    for (const lnk of projectLinks) {
      const pid = lnk.projectId ? idMap.get(lnk.projectId) : null
      if (!pid || !knownProjectIds.has(pid)) continue
      const rawUrl = String(lnk.url ?? '').trim()
      if (!rawUrl) continue
      let safeUrl = null
      try {
        const candidate = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(rawUrl) ? rawUrl : `https://${rawUrl}`
        const parsed = new URL(candidate)
        if ((parsed.protocol === 'http:' || parsed.protocol === 'https:') && parsed.hostname) {
          safeUrl = parsed.href
        }
      } catch {
        safeUrl = null
      }
      if (!safeUrl) continue
      insertLink.run(
        newId(),
        workspaceId,
        pid,
        String(lnk.title ?? '').trim() || new URL(safeUrl).hostname,
        safeUrl,
        lnk.icon || 'globe',
        Number(lnk.order ?? 0),
        lnk.createdAt || ts,
        lnk.updatedAt || ts,
      )
    }

    const insertNote = db.prepare(
      `INSERT INTO projectNotes (
        id, workspaceId, projectId, title, content, noteType, noteDate, pinned, createdAt, updatedAt
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    for (const nt of projectNotes) {
      const pid = nt.projectId ? idMap.get(nt.projectId) : null
      if (!pid || !knownProjectIds.has(pid)) continue
      insertNote.run(
        newId(),
        workspaceId,
        pid,
        String(nt.title ?? '').trim() || 'یادداشت',
        typeof nt.content === 'string' ? nt.content : '',
        nt.noteType === 'decision' ? 'decision' : 'normal',
        nt.noteDate || ts,
        nt.pinned ? 1 : 0,
        nt.createdAt || ts,
        nt.updatedAt || ts,
      )
    }

    const knownHabitIds = new Set()
    const insertHabit = db.prepare(
      `INSERT INTO habits (
        id, workspaceId, title, description, frequency, target, unit,
        weekDays, color, icon, archived, "order", createdAt, updatedAt
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    for (const h of habits) {
      const hid = remap(h.id) ?? newId()
      knownHabitIds.add(hid)
      insertHabit.run(
        hid,
        workspaceId,
        h.title || 'Untitled habit',
        h.description ?? '',
        h.frequency ?? 'daily',
        Number(h.target ?? 1),
        h.unit ?? '',
        stringifyJson(h.weekDays, []),
        h.color ?? '#8b5cf6',
        h.icon ?? 'check',
        h.archived ? 1 : 0,
        Number(h.order ?? 0),
        h.createdAt || ts,
        h.updatedAt || ts,
      )
    }

    const knownGoalIds = new Set()
    const insertGoal = db.prepare(
      `INSERT INTO goals (
        id, workspaceId, title, description, status, priority, deadline, milestones,
        linkedProjectIds, linkedHabitIds, targetType, targetAmount, currentAmount, unit,
        financialTransactions, manualProgress, notes, color, "order", createdAt, updatedAt, achievedAt
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    for (const g of goals) {
      const gid = remap(g.id) ?? newId()
      knownGoalIds.add(gid)
      insertGoal.run(
        gid,
        workspaceId,
        g.title || 'Untitled goal',
        g.description ?? '',
        g.status ?? 'active',
        g.priority ?? 'medium',
        g.deadline ?? null,
        stringifyJson(
          Array.isArray(g.milestones) ? g.milestones.map((m) => ({ ...m, id: newId() })) : [],
          [],
        ),
        stringifyJson(
          (Array.isArray(g.linkedProjectIds) ? g.linkedProjectIds : [])
            .map((id) => idMap.get(id))
            .filter((id) => id && knownProjectIds.has(id)),
          [],
        ),
        stringifyJson(
          (Array.isArray(g.linkedHabitIds) ? g.linkedHabitIds : [])
            .map((id) => idMap.get(id))
            .filter((id) => id && knownHabitIds.has(id)),
          [],
        ),
        g.targetType ?? 'standard',
        g.targetAmount ?? null,
        g.currentAmount ?? null,
        g.unit ?? '',
        stringifyJson(g.financialTransactions, []),
        g.manualProgress ?? null,
        g.notes ?? '',
        g.color ?? '#10b981',
        Number(g.order ?? 0),
        g.createdAt || ts,
        g.updatedAt || ts,
        g.achievedAt ?? null,
      )
    }

    const knownTaskIds = new Set(tasks.map((t) => idMap.get(t.id) ?? t.id))
    const byMappedId = new Map(tasks.map((t) => [idMap.get(t.id) ?? t.id, t]))
    const depthMemo = new Map()
    const getDepth = (tid, stack = new Set()) => {
      if (depthMemo.has(tid)) return depthMemo.get(tid)
      const row = byMappedId.get(tid)
      const parentMapped = row?.parentTaskId ? idMap.get(row.parentTaskId) : null
      if (!parentMapped || !byMappedId.has(parentMapped) || stack.has(tid)) {
        depthMemo.set(tid, 0)
        return 0
      }
      stack.add(tid)
      const d = 1 + getDepth(parentMapped, stack)
      depthMemo.set(tid, d)
      return d
    }
    const sortedTasks = [...tasks].sort(
      (a, b) => getDepth(idMap.get(a.id) ?? a.id) - getDepth(idMap.get(b.id) ?? b.id),
    )

    const insertTask = db.prepare(
      `INSERT INTO tasks (
        id, workspaceId, projectId, milestoneId, parentTaskId, goalId, title, description, status, priority,
        tags, startDate, dueDate, estimatedDuration, actualDuration, manualProgress, scoreWeight,
        recurrence, dependencies, links, notes, "order", archived, recurrenceSourceId,
        createdAt, updatedAt, completedAt
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    for (const t of sortedTasks) {
      const tid = idMap.get(t.id) ?? newId()
      const pid = t.projectId ? idMap.get(t.projectId) : null
      const validPid = pid && knownProjectIds.has(pid) ? pid : null
      const mappedMilestoneId =
        validPid && t.milestoneId ? (milestoneIdMap.get(`${validPid}:${t.milestoneId}`) ?? null) : null
      const gid = t.goalId ? idMap.get(t.goalId) : null
      const parentId = t.parentTaskId ? idMap.get(t.parentTaskId) : null
      insertTask.run(
        tid,
        workspaceId,
        validPid,
        mappedMilestoneId,
        parentId && knownTaskIds.has(parentId) && parentId !== tid ? parentId : null,
        gid && knownGoalIds.has(gid) ? gid : null,
        t.title || 'Untitled task',
        t.description ?? '',
        t.status ?? 'inbox',
        t.priority ?? 'medium',
        stringifyJson(t.tags, []),
        t.startDate ?? null,
        t.dueDate ?? null,
        t.estimatedDuration ?? null,
        Number(t.actualDuration ?? 0),
        t.manualProgress ?? null,
        Number(t.scoreWeight ?? 1),
        t.recurrence ? stringifyJson(t.recurrence, null) : null,
        stringifyJson(
          (Array.isArray(t.dependencies) ? t.dependencies : [])
            .map((d) => idMap.get(d))
            .filter((d) => d && knownTaskIds.has(d) && d !== tid),
          [],
        ),
        stringifyJson(
          Array.isArray(t.links) ? t.links.map((l) => ({ ...l, id: newId() })) : [],
          [],
        ),
        t.notes ?? '',
        Number(t.order ?? 0),
        t.archived ? 1 : 0,
        t.recurrenceSourceId ? (idMap.get(t.recurrenceSourceId) ?? null) : null,
        t.createdAt || ts,
        t.updatedAt || ts,
        t.completedAt ?? null,
      )
    }

    const insertHe = db.prepare(
      'INSERT OR IGNORE INTO habitEntries (id, workspaceId, habitId, day, count, note, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?)',
    )
    for (const he of habitEntries) {
      const hid = he.habitId ? idMap.get(he.habitId) : null
      if (!hid || !knownHabitIds.has(hid)) continue
      insertHe.run(newId(), workspaceId, hid, he.day, Number(he.count ?? 0), he.note ?? '', he.createdAt || ts)
    }

    const insertTe = db.prepare(
      `INSERT INTO timeEntries (id, workspaceId, taskId, projectId, startTime, endTime, duration, sessionType, note, day, createdAt)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    for (const te of timeEntries) {
      const tid = te.taskId ? idMap.get(te.taskId) : null
      const pid = te.projectId ? idMap.get(te.projectId) : null
      const startTime = te.startTime || ts
      insertTe.run(
        newId(),
        workspaceId,
        tid && knownTaskIds.has(tid) ? tid : null,
        pid && knownProjectIds.has(pid) ? pid : null,
        startTime,
        te.endTime || startTime,
        Number(te.duration ?? 0),
        te.sessionType ?? 'focus',
        te.note ?? '',
        te.day || toDayKey(startTime),
        te.createdAt || ts,
      )
    }

    const insertFocus = db.prepare(
      `INSERT INTO focusSessions (
        id, workspaceId, taskId, projectId, startTime, endTime, duration, mode,
        pomodoroCycle, plannedDuration, completed, interruptions, reflection, day, createdAt
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    for (const fsRow of focusSessions) {
      const tid = fsRow.taskId ? idMap.get(fsRow.taskId) : null
      const pid = fsRow.projectId ? idMap.get(fsRow.projectId) : null
      const startTime = fsRow.startTime || ts
      insertFocus.run(
        newId(),
        workspaceId,
        tid && knownTaskIds.has(tid) ? tid : null,
        pid && knownProjectIds.has(pid) ? pid : null,
        startTime,
        fsRow.endTime || startTime,
        Number(fsRow.duration ?? 0),
        fsRow.mode ?? 'pomodoro',
        fsRow.pomodoroCycle ?? null,
        Number(fsRow.plannedDuration ?? 25),
        fsRow.completed ? 1 : 0,
        Number(fsRow.interruptions ?? 0),
        fsRow.reflection ?? null,
        fsRow.day || toDayKey(startTime),
        fsRow.createdAt || ts,
      )
    }

    const insertDr = db.prepare(
      `INSERT OR IGNORE INTO dailyReviews (
        id, workspaceId, day, score, completedTaskIds, incompleteTaskIds,
        selfRating, wentWell, blockers, improve, notes, createdAt, updatedAt
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    for (const dr of dailyReviews) {
      insertDr.run(
        newId(),
        workspaceId,
        dr.day,
        Number(dr.score ?? 0),
        stringifyJson((Array.isArray(dr.completedTaskIds) ? dr.completedTaskIds : []).map((x) => idMap.get(x)).filter(Boolean), []),
        stringifyJson((Array.isArray(dr.incompleteTaskIds) ? dr.incompleteTaskIds : []).map((x) => idMap.get(x)).filter(Boolean), []),
        dr.selfRating ?? null,
        dr.wentWell ?? '',
        dr.blockers ?? '',
        dr.improve ?? '',
        dr.notes ?? '',
        dr.createdAt || ts,
        ts,
      )
    }

    const insertWr = db.prepare(
      `INSERT OR IGNORE INTO weeklyReviews (
        id, workspaceId, weekStart, score, completionRate, focusMinutes,
        bestDay, weakestDay, highlights, challenges, nextWeekFocus, notes, aiAnalysis,
        createdAt, updatedAt
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    for (const wr of weeklyReviews) {
      insertWr.run(
        newId(),
        workspaceId,
        wr.weekStart,
        Number(wr.score ?? 0),
        Number(wr.completionRate ?? 0),
        Number(wr.focusMinutes ?? 0),
        wr.bestDay ?? null,
        wr.weakestDay ?? null,
        wr.highlights ?? '',
        wr.challenges ?? '',
        wr.nextWeekFocus ?? '',
        wr.notes ?? '',
        wr.aiAnalysis ?? null,
        wr.createdAt || ts,
        ts,
      )
    }

    const insertAch = db.prepare(
      'INSERT OR IGNORE INTO achievements (id, workspaceId, achievementKey, earnedAt, value) VALUES (?, ?, ?, ?, ?)',
    )
    for (const ach of achievements) {
      insertAch.run(newId(), workspaceId, ach.achievementKey, ach.earnedAt || ts, Number(ach.value ?? 0))
    }

    const insertAct = db.prepare(
      'INSERT INTO activity (id, workspaceId, type, entityKind, entityId, summary, meta, createdAt, day) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    )
    for (const act of activity) {
      const createdAt = act.createdAt || ts
      insertAct.run(
        newId(),
        workspaceId,
        act.type || 'task_updated',
        act.entityKind || 'workspace',
        (act.entityId ? idMap.get(act.entityId) : null) ?? act.entityId ?? workspaceId,
        act.summary ?? '',
        stringifyJson(act.meta, {}),
        createdAt,
        act.day || toDayKey(createdAt),
      )
    }

    const insertAtt = db.prepare(
      `INSERT INTO attachments (
        id, workspaceId, taskId, projectId, filename, mimeType, size, storage, blobKey, filePath, clientVisible, createdAt
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    for (const att of attachments) {
      const tid = att.taskId ? idMap.get(att.taskId) : null
      const pid = att.projectId ? idMap.get(att.projectId) : null
      insertAtt.run(
        newId(),
        workspaceId,
        tid && knownTaskIds.has(tid) ? tid : null,
        pid && knownProjectIds.has(pid) ? pid : null,
        att.filename || 'file',
        att.mimeType || 'application/octet-stream',
        Number(att.size ?? 0),
        att.storage === 'filesystem' ? 'filesystem' : 'indexeddb',
        null,
        att.filePath ?? null,
        att.clientVisible ? 1 : 0,
        att.createdAt || ts,
      )
    }
  })

  for (const attId of oldAttachments) {
    try {
      deleteBlob(dataDir, workspaceId, attId)
    } catch {
      // Ignore invalid IDs
    }
  }

  return true
}

export function deleteSnapshotServer(db, workspaceId, snapshotId) {
  const key =
    snapshotId === 'legacy' ? `snapshot_workspace_${workspaceId}` : `snapshot_${workspaceId}_${snapshotId}`
  const res = db.prepare('DELETE FROM meta WHERE key = ?').run(key)
  return Number(res.changes ?? 0) > 0
}

export function clearAllSnapshotsServer(db, workspaceId) {
  const prefix = `snapshot_${workspaceId}_`
  const legacyKey = `snapshot_workspace_${workspaceId}`
  const res = db.prepare('DELETE FROM meta WHERE key LIKE ? OR key = ?').run(`${prefix}%`, legacyKey)
  return Number(res.changes ?? 0)
}
