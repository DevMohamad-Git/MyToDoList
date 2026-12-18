import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { backup as sqliteBackup } from 'node:sqlite'
import { removeFileIfExists, removeFileIfExistsAsync, writeFileAtomic } from './safeFs.mjs'

export const EXPORT_FORMAT = 'flow-os.workspace'
export const EXPORT_VERSION = 1
export const SCHEMA_VERSION = 2
export const LATEST_BACKUP_FILENAME = 'flowos-latest.json'
export const MAX_DAILY_BACKUPS = 5
export const AUTO_BACKUP_DEBOUNCE_MS = 10_000
export const AUTO_BACKUP_MIN_INTERVAL_MS = 60_000
export const BACKUP_STATE_META_KEY = 'serverAutoBackupState'

const DAILY_JSON_RE = /^flowos-(\d{4}-\d{2}-\d{2})\.json$/
const DAILY_DB_RE = /^flowos-(\d{4}-\d{2}-\d{2})\.db$/
const SAFE_BACKUP_FILENAME_RE = /^[A-Za-z0-9._-]+$/

function parseJson(raw, fallback) {
  if (raw === null || raw === undefined || raw === '') return fallback
  try {
    return JSON.parse(raw)
  } catch {
    return fallback
  }
}

export function formatLocalDayKey(date = new Date()) {
  const yyyy = date.getFullYear()
  const mm = String(date.getMonth() + 1).padStart(2, '0')
  const dd = String(date.getDate()).padStart(2, '0')
  return `${yyyy}-${mm}-${dd}`
}

/**
 * Strip AI / secret fields from workspace settings so API keys can never leak into backups.
 */
export function sanitizeWorkspaceForExport(row) {
  const settings = parseJson(row.settings, {})
  const cleanSettings = {
    ...(settings && typeof settings === 'object' ? settings : {}),
  }
  delete cleanSettings.ai
  delete cleanSettings.apiKey
  delete cleanSettings.apiKeys
  delete cleanSettings.secrets

  return {
    id: row.id,
    name: row.name,
    description: row.description ?? '',
    color: row.color ?? '#3b82f6',
    icon: row.icon ?? 'briefcase',
    isDemo: Boolean(row.isDemo),
    settings: cleanSettings,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

/**
 * Build a `flow-os.workspace` v1 export bundle directly from SQLite for `workspaceId`.
 * Never reads `secrets.json` and strips any legacy secret fields from settings.
 */
export function buildWorkspaceExportBundle(db, workspaceId) {
  const wsRow = db.prepare('SELECT * FROM workspaces WHERE id = ?').get(workspaceId)
  if (!wsRow) return null

  const workspace = sanitizeWorkspaceForExport(wsRow)

  const projects = db
    .prepare('SELECT * FROM projects WHERE workspaceId = ? ORDER BY "order" ASC, createdAt ASC')
    .all(workspaceId)
    .map((r) => ({
      id: r.id,
      workspaceId: r.workspaceId,
      name: r.name,
      description: r.description ?? '',
      color: r.color,
      icon: r.icon,
      status: r.status,
      priority: r.priority,
      startDate: r.startDate ?? null,
      deadline: r.deadline ?? null,
      manualProgress: r.manualProgress ?? null,
      tags: parseJson(r.tags, []),
      milestones: parseJson(r.milestones, []),
      projectType: r.projectType ?? 'personal',
      hasFinance: Boolean(r.hasFinance),
      contractAmount: r.contractAmount ?? null,
      clientName: r.clientName ?? '',
      clientContact: r.clientContact ?? '',
      order: Number(r.order ?? 0),
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
      completedAt: r.completedAt ?? null,
    }))

  const projectInstallments = db
    .prepare('SELECT * FROM projectInstallments WHERE workspaceId = ? ORDER BY "order" ASC, createdAt ASC')
    .all(workspaceId)
    .map((r) => ({
      id: r.id,
      workspaceId: r.workspaceId,
      projectId: r.projectId,
      title: r.title,
      amount: Number(r.amount ?? 0),
      dueDate: r.dueDate ?? null,
      status: r.status ?? 'pending',
      receivedAt: r.receivedAt ?? null,
      milestoneId: r.milestoneId ?? null,
      note: r.note ?? '',
      order: Number(r.order ?? 0),
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
    }))

  const projectExpenses = db
    .prepare('SELECT * FROM projectExpenses WHERE workspaceId = ? ORDER BY date DESC, createdAt DESC')
    .all(workspaceId)
    .map((r) => ({
      id: r.id,
      workspaceId: r.workspaceId,
      projectId: r.projectId,
      amount: Number(r.amount ?? 0),
      date: r.date,
      description: r.description ?? '',
      category: r.category ?? 'commute_misc',
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
    }))

  const projectLinks = db
    .prepare('SELECT * FROM projectLinks WHERE workspaceId = ? ORDER BY "order" ASC, createdAt ASC')
    .all(workspaceId)
    .map((r) => ({
      id: r.id,
      workspaceId: r.workspaceId,
      projectId: r.projectId,
      title: r.title,
      url: r.url,
      icon: r.icon ?? 'globe',
      order: Number(r.order ?? 0),
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
    }))

  const projectNotes = db
    .prepare('SELECT * FROM projectNotes WHERE workspaceId = ? ORDER BY pinned DESC, noteDate DESC, updatedAt DESC')
    .all(workspaceId)
    .map((r) => ({
      id: r.id,
      workspaceId: r.workspaceId,
      projectId: r.projectId,
      title: r.title,
      content: r.content ?? '',
      noteType: r.noteType ?? 'normal',
      noteDate: r.noteDate,
      pinned: Boolean(r.pinned),
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
    }))

  const tasks = db
    .prepare('SELECT * FROM tasks WHERE workspaceId = ? ORDER BY "order" ASC, createdAt ASC')
    .all(workspaceId)
    .map((r) => ({
      id: r.id,
      workspaceId: r.workspaceId,
      projectId: r.projectId ?? null,
      milestoneId: r.milestoneId ?? null,
      parentTaskId: r.parentTaskId ?? null,
      goalId: r.goalId ?? null,
      title: r.title,
      description: r.description ?? '',
      status: r.status,
      priority: r.priority,
      tags: parseJson(r.tags, []),
      startDate: r.startDate ?? null,
      dueDate: r.dueDate ?? null,
      estimatedDuration: r.estimatedDuration ?? null,
      actualDuration: Number(r.actualDuration ?? 0),
      manualProgress: r.manualProgress ?? null,
      scoreWeight: Number(r.scoreWeight ?? 1),
      recurrence: r.recurrence ? parseJson(r.recurrence, null) : null,
      dependencies: parseJson(r.dependencies, []),
      links: parseJson(r.links, []),
      notes: r.notes ?? '',
      order: Number(r.order ?? 0),
      archived: Boolean(r.archived),
      recurrenceSourceId: r.recurrenceSourceId ?? null,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
      completedAt: r.completedAt ?? null,
    }))

  const goals = db
    .prepare('SELECT * FROM goals WHERE workspaceId = ? ORDER BY "order" ASC, createdAt ASC')
    .all(workspaceId)
    .map((r) => ({
      id: r.id,
      workspaceId: r.workspaceId,
      title: r.title,
      description: r.description ?? '',
      status: r.status,
      priority: r.priority,
      deadline: r.deadline ?? null,
      milestones: parseJson(r.milestones, []),
      linkedProjectIds: parseJson(r.linkedProjectIds, []),
      linkedHabitIds: parseJson(r.linkedHabitIds, []),
      targetType: r.targetType ?? 'standard',
      targetAmount: r.targetAmount ?? null,
      currentAmount: r.currentAmount ?? null,
      unit: r.unit ?? '',
      financialTransactions: parseJson(r.financialTransactions, []),
      manualProgress: r.manualProgress ?? null,
      notes: r.notes ?? '',
      color: r.color,
      order: Number(r.order ?? 0),
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
      achievedAt: r.achievedAt ?? null,
    }))

  const habits = db
    .prepare('SELECT * FROM habits WHERE workspaceId = ? ORDER BY "order" ASC, createdAt ASC')
    .all(workspaceId)
    .map((r) => ({
      id: r.id,
      workspaceId: r.workspaceId,
      title: r.title,
      description: r.description ?? '',
      frequency: r.frequency,
      target: Number(r.target ?? 1),
      unit: r.unit ?? '',
      weekDays: parseJson(r.weekDays, []),
      color: r.color,
      icon: r.icon,
      archived: Boolean(r.archived),
      order: Number(r.order ?? 0),
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
    }))

  const habitEntries = db
    .prepare('SELECT * FROM habitEntries WHERE workspaceId = ? ORDER BY day ASC')
    .all(workspaceId)
    .map((r) => ({
      id: r.id,
      workspaceId: r.workspaceId,
      habitId: r.habitId,
      day: r.day,
      count: Number(r.count ?? 0),
      note: r.note ?? '',
      createdAt: r.createdAt,
    }))

  const timeEntries = db
    .prepare('SELECT * FROM timeEntries WHERE workspaceId = ? ORDER BY startTime ASC')
    .all(workspaceId)
    .map((r) => ({
      id: r.id,
      workspaceId: r.workspaceId,
      taskId: r.taskId ?? null,
      projectId: r.projectId ?? null,
      startTime: r.startTime,
      endTime: r.endTime,
      duration: Number(r.duration ?? 0),
      sessionType: r.sessionType,
      note: r.note ?? '',
      day: r.day,
      createdAt: r.createdAt,
    }))

  const focusSessions = db
    .prepare('SELECT * FROM focusSessions WHERE workspaceId = ? ORDER BY startTime ASC')
    .all(workspaceId)
    .map((r) => ({
      id: r.id,
      workspaceId: r.workspaceId,
      taskId: r.taskId ?? null,
      projectId: r.projectId ?? null,
      startTime: r.startTime,
      endTime: r.endTime,
      duration: Number(r.duration ?? 0),
      mode: r.mode,
      pomodoroCycle: r.pomodoroCycle ?? null,
      plannedDuration: Number(r.plannedDuration ?? 25),
      completed: Boolean(r.completed),
      interruptions: Number(r.interruptions ?? 0),
      reflection: r.reflection ?? null,
      day: r.day,
      createdAt: r.createdAt,
    }))

  const dailyReviews = db
    .prepare('SELECT * FROM dailyReviews WHERE workspaceId = ? ORDER BY day DESC')
    .all(workspaceId)
    .map((r) => ({
      id: r.id,
      workspaceId: r.workspaceId,
      day: r.day,
      score: Number(r.score ?? 0),
      completedTaskIds: parseJson(r.completedTaskIds, []),
      incompleteTaskIds: parseJson(r.incompleteTaskIds, []),
      selfRating: r.selfRating ?? null,
      wentWell: r.wentWell ?? '',
      blockers: r.blockers ?? '',
      improve: r.improve ?? '',
      notes: r.notes ?? '',
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
    }))

  const weeklyReviews = db
    .prepare('SELECT * FROM weeklyReviews WHERE workspaceId = ? ORDER BY weekStart DESC')
    .all(workspaceId)
    .map((r) => ({
      id: r.id,
      workspaceId: r.workspaceId,
      weekStart: r.weekStart,
      score: Number(r.score ?? 0),
      completionRate: Number(r.completionRate ?? 0),
      focusMinutes: Number(r.focusMinutes ?? 0),
      bestDay: r.bestDay ?? null,
      weakestDay: r.weakestDay ?? null,
      highlights: r.highlights ?? '',
      challenges: r.challenges ?? '',
      nextWeekFocus: r.nextWeekFocus ?? '',
      notes: r.notes ?? '',
      aiAnalysis: r.aiAnalysis ?? null,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
    }))

  const achievements = db
    .prepare('SELECT * FROM achievements WHERE workspaceId = ? ORDER BY earnedAt DESC')
    .all(workspaceId)
    .map((r) => ({
      id: r.id,
      workspaceId: r.workspaceId,
      achievementKey: r.achievementKey,
      earnedAt: r.earnedAt,
      value: Number(r.value ?? 0),
    }))

  const activity = db
    .prepare('SELECT * FROM activity WHERE workspaceId = ? ORDER BY createdAt DESC')
    .all(workspaceId)
    .map((r) => ({
      id: r.id,
      workspaceId: r.workspaceId,
      type: r.type,
      entityKind: r.entityKind,
      entityId: r.entityId,
      summary: r.summary ?? '',
      meta: parseJson(r.meta, {}),
      createdAt: r.createdAt,
      day: r.day,
    }))

  const attachments = db
    .prepare('SELECT * FROM attachments WHERE workspaceId = ? ORDER BY createdAt ASC')
    .all(workspaceId)
    .map((r) => ({
      id: r.id,
      workspaceId: r.workspaceId,
      taskId: r.taskId ?? null,
      projectId: r.projectId ?? null,
      filename: r.filename,
      mimeType: r.mimeType,
      size: Number(r.size ?? 0),
      storage: r.storage,
      blobKey: r.blobKey ?? null,
      filePath: r.filePath ?? null,
      clientVisible: Boolean(r.clientVisible),
      createdAt: r.createdAt,
    }))

  const scratchpadPrefix = `scratchpad_${workspaceId}_`
  const scratchpadRows = db
    .prepare('SELECT key, value FROM meta WHERE key LIKE ?')
    .all(`${scratchpadPrefix}%`)
  const scratchpads = {}
  for (const row of scratchpadRows) {
    const dayKey = String(row.key).slice(scratchpadPrefix.length)
    const val = parseJson(row.value, '')
    if (/^\d{4}-\d{2}-\d{2}$/.test(dayKey) && typeof val === 'string' && val.length > 0) {
      scratchpads[dayKey] = val
    }
  }

  return {
    format: EXPORT_FORMAT,
    version: EXPORT_VERSION,
    schemaVersion: SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    appName: 'FlowOS',
    workspace,
    projects,
    projectInstallments,
    projectExpenses,
    projectLinks,
    projectNotes,
    tasks,
    goals,
    habits,
    habitEntries,
    timeEntries,
    focusSessions,
    dailyReviews,
    weeklyReviews,
    achievements,
    activity,
    attachments,
    ...(Object.keys(scratchpads).length > 0 ? { scratchpads } : {}),
    statistics: {
      tasks: tasks.length,
      completedTasks: tasks.filter((t) => t.status === 'completed').length,
      projects: projects.length,
      goals: goals.length,
      habits: habits.length,
      focusMinutes: focusSessions.reduce((acc, s) => acc + (s.duration || 0), 0),
      trackedMinutes: timeEntries.reduce((acc, e) => acc + (e.duration || 0), 0),
      attachmentBytes: attachments.reduce((acc, a) => acc + (a.size || 0), 0),
      last30DayScore: 0,
    },
  }
}

/**
 * Compute deterministic SHA-256 hash directly from an already-serialized compact JSON buffer
 * by excluding the volatile `exportedAt` timestamp without cloning or re-serializing the bundle.
 */
export function hashSerializedBundle(jsonBuf, exportedAt) {
  const hasher = crypto.createHash('sha256')
  if (typeof exportedAt === 'string' && exportedAt.length > 0) {
    const token = Buffer.from(`"exportedAt":${JSON.stringify(exportedAt)}`, 'utf8')
    const idx = jsonBuf.indexOf(token)
    if (idx !== -1) {
      hasher.update(jsonBuf.subarray(0, idx))
      hasher.update(jsonBuf.subarray(idx + token.length))
      return hasher.digest('hex')
    }
  }
  hasher.update(jsonBuf)
  return hasher.digest('hex')
}

/**
 * Compute deterministic SHA-256 hash of a workspace export bundle excluding volatile fields.
 */
export function computeBundleHash(bundle) {
  const jsonBuf = Buffer.from(JSON.stringify(bundle), 'utf8')
  return hashSerializedBundle(jsonBuf, bundle?.exportedAt)
}

/**
 * Safely resolve a backup filename inside `<dataDir>/backups/`, rejecting any path traversal.
 */
export function resolveSafeBackupPath(dataDir, filename) {
  if (typeof filename !== 'string' || !filename || filename === '.' || filename === '..') {
    const err = new Error('Invalid backup filename')
    err.statusCode = 400
    throw err
  }
  if (filename.includes('/') || filename.includes('\\') || filename.includes('\0') || filename.includes('.tmp.')) {
    const err = new Error('Invalid backup filename')
    err.statusCode = 400
    throw err
  }
  if (!SAFE_BACKUP_FILENAME_RE.test(filename)) {
    const err = new Error('Invalid backup filename')
    err.statusCode = 400
    throw err
  }

  const backupsRoot = path.resolve(dataDir, 'backups')
  const target = path.resolve(backupsRoot, filename)
  if (!target.startsWith(backupsRoot + path.sep) || path.dirname(target) !== backupsRoot) {
    const err = new Error('Backup path escapes backups directory')
    err.statusCode = 400
    throw err
  }
  return target
}

function classifyBackupKind(filename) {
  if (filename === LATEST_BACKUP_FILENAME) return 'latest'
  if (DAILY_JSON_RE.test(filename)) return 'daily-json'
  if (DAILY_DB_RE.test(filename)) return 'daily-db'
  if (filename.startsWith('pre-migration-') || filename.startsWith('pre-hub-migration-')) return 'pre-migration'
  return 'other'
}

/**
 * List all backup files in `<dataDir>/backups/` with size and timestamps.
 */
export function listBackupFiles(dataDir) {
  const backupsDir = path.resolve(dataDir, 'backups')
  if (!fs.existsSync(backupsDir)) return []

  const entries = fs.readdirSync(backupsDir, { withFileTypes: true })
  const items = []
  for (const entry of entries) {
    if (!entry.isFile() || entry.name.includes('.tmp.')) continue
    const fullPath = path.join(backupsDir, entry.name)
    try {
      const stat = fs.statSync(fullPath)
      const kind = classifyBackupKind(entry.name)
      items.push({
        filename: entry.name,
        sizeBytes: stat.size,
        modifiedAt: stat.mtime.toISOString(),
        createdAt: stat.birthtime ? stat.birthtime.toISOString() : stat.mtime.toISOString(),
        kind,
        isLatest: entry.name === LATEST_BACKUP_FILENAME,
      })
    } catch {
      // Skip files that vanish concurrently
    }
  }

  return items.sort((a, b) => {
    if (a.isLatest && !b.isLatest) return -1
    if (!a.isLatest && b.isLatest) return 1
    const timeDiff = b.modifiedAt.localeCompare(a.modifiedAt)
    if (timeDiff !== 0) return timeDiff
    return b.filename.localeCompare(a.filename)
  })
}

/**
 * Asynchronously list all backup files in `<dataDir>/backups/` with size and timestamps.
 */
export async function listBackupFilesAsync(dataDir) {
  const backupsDir = path.resolve(dataDir, 'backups')
  let entries
  try {
    entries = await fs.promises.readdir(backupsDir, { withFileTypes: true })
  } catch (err) {
    if (err && err.code === 'ENOENT') return []
    throw err
  }

  const fileEntries = entries.filter((entry) => entry.isFile() && !entry.name.includes('.tmp.'))
  const settled = await Promise.all(
    fileEntries.map(async (entry) => {
      const fullPath = path.join(backupsDir, entry.name)
      try {
        const stat = await fs.promises.stat(fullPath)
        const kind = classifyBackupKind(entry.name)
        return {
          filename: entry.name,
          sizeBytes: stat.size,
          modifiedAt: stat.mtime.toISOString(),
          createdAt: stat.birthtime ? stat.birthtime.toISOString() : stat.mtime.toISOString(),
          kind,
          isLatest: entry.name === LATEST_BACKUP_FILENAME,
        }
      } catch {
        return null
      }
    }),
  )

  return settled.filter(Boolean).sort((a, b) => {
    if (a.isLatest && !b.isLatest) return -1
    if (!a.isLatest && b.isLatest) return 1
    const timeDiff = b.modifiedAt.localeCompare(a.modifiedAt)
    if (timeDiff !== 0) return timeDiff
    return b.filename.localeCompare(a.filename)
  })
}

/**
 * Safely delete a backup file inside `<dataDir>/backups/`.
 */
export function deleteBackupFile(dataDir, filename) {
  const target = resolveSafeBackupPath(dataDir, filename)
  if (!fs.existsSync(target)) {
    return { deleted: false, freedBytes: 0, filename }
  }
  const stat = fs.statSync(target)
  if (!stat.isFile()) {
    const err = new Error('Target is not a file')
    err.statusCode = 400
    throw err
  }
  const deleted = removeFileIfExists(target)
  return { deleted, freedBytes: deleted ? stat.size : 0, filename }
}

/**
 * Return filenames exceeding `keep` most recent days matching `pattern`.
 */
export function selectBackupsToPrune(filenames, pattern, keep = MAX_DAILY_BACKUPS) {
  const matched = filenames.filter((name) => pattern.test(name)).sort((a, b) => b.localeCompare(a))
  return matched.slice(Math.max(0, keep))
}

async function pathExistsAsync(targetPath) {
  try {
    await fs.promises.access(targetPath, fs.constants.F_OK)
    return true
  } catch {
    return false
  }
}

async function writeDailyDatabaseBackupAtomic(db, backupsDir, dayKey) {
  const filename = `flowos-${dayKey}.db`
  const targetPath = path.join(backupsDir, filename)
  const suffix = `${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString('hex')}`
  const tmpPath = `${targetPath}.tmp.${suffix}`

  try {
    await sqliteBackup(db, tmpPath)
    await fs.promises.rename(tmpPath, targetPath)
    return { filename, targetPath }
  } catch (err) {
    await removeFileIfExistsAsync(tmpPath)
    throw err
  }
}

function resolveTargetWorkspaceId(db, preferredId) {
  if (preferredId) {
    const row = db.prepare('SELECT id FROM workspaces WHERE id = ?').get(preferredId)
    if (row) return row.id
  }
  const metaRow = db.prepare('SELECT value FROM meta WHERE key = ?').get('activeWorkspaceId')
  if (metaRow) {
    const activeId = parseJson(metaRow.value, null)
    if (typeof activeId === 'string' && activeId) {
      const exists = db.prepare('SELECT id FROM workspaces WHERE id = ?').get(activeId)
      if (exists) return exists.id
    }
  }
  const first = db.prepare('SELECT id FROM workspaces ORDER BY isDemo ASC, createdAt ASC LIMIT 1').get()
  return first?.id ?? null
}

function readBackupState(db) {
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(BACKUP_STATE_META_KEY)
  const parsed = row ? parseJson(row.value, null) : null
  if (!parsed || typeof parsed !== 'object') {
    return {
      lastBackupAt: null,
      lastHash: null,
      lastDailyFilename: null,
      lastDbFilename: null,
      lastWorkspaceId: null,
      lastError: null,
    }
  }
  return {
    lastBackupAt: parsed.lastBackupAt ?? null,
    lastHash: parsed.lastHash ?? null,
    lastDailyFilename: parsed.lastDailyFilename ?? null,
    lastDbFilename: parsed.lastDbFilename ?? null,
    lastWorkspaceId: parsed.lastWorkspaceId ?? null,
    lastError: parsed.lastError ?? null,
  }
}

function writeBackupState(db, nextState) {
  db.prepare(
    'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  ).run(BACKUP_STATE_META_KEY, JSON.stringify(nextState))
}

/**
 * Create the server-side debounced auto-backup manager.
 */
export function createAutoBackupManager({
  db,
  dataDir,
  debounceMs = AUTO_BACKUP_DEBOUNCE_MS,
  minIntervalMs,
  maxDailyBackups = MAX_DAILY_BACKUPS,
  enabled = true,
  todayKeyFn = () => formatLocalDayKey(),
  onBackupWritten = null,
}) {
  const backupsDir = path.resolve(dataDir, 'backups')
  const effectiveMinIntervalMs =
    minIntervalMs !== undefined
      ? Math.max(0, Number(minIntervalMs) || 0)
      : debounceMs >= 1000
        ? AUTO_BACKUP_MIN_INTERVAL_MS
        : 0
  let pendingTimer = null
  let pendingWorkspaceId = null
  let inFlightPromise = null
  let lastAutoWriteAtMs = 0
  let disposed = false

  function getStatus() {
    const state = readBackupState(db)
    return {
      enabled,
      debounceMs,
      minIntervalMs: effectiveMinIntervalMs,
      maxDailyBackups,
      backupsDir,
      isBackingUp: Boolean(inFlightPromise),
      hasPending: Boolean(pendingTimer),
      ...state,
    }
  }

  function clearPending() {
    if (pendingTimer) {
      clearTimeout(pendingTimer)
      pendingTimer = null
    }
    pendingWorkspaceId = null
  }

  async function executeBackup({ force = false, workspaceId = null } = {}) {
    if (disposed) return { status: 'disposed' }
    const targetWsId = resolveTargetWorkspaceId(db, workspaceId)
    if (!targetWsId) {
      return { status: 'no_workspace' }
    }

    const bundle = buildWorkspaceExportBundle(db, targetWsId)
    if (!bundle) {
      return { status: 'no_workspace' }
    }

    // Single compact serialization + direct hash from the same buffer (halves peak RAM)
    const jsonBuf = Buffer.from(JSON.stringify(bundle), 'utf8')
    const hash = hashSerializedBundle(jsonBuf, bundle.exportedAt)
    const prev = readBackupState(db)
    const dayKey = todayKeyFn()
    const dailyJsonFilename = `flowos-${dayKey}.json`
    const latestPath = path.join(backupsDir, LATEST_BACKUP_FILENAME)
    const dailyJsonPath = path.join(backupsDir, dailyJsonFilename)

    if (!force && prev.lastHash === hash && prev.lastWorkspaceId === targetWsId) {
      const [latestExists, dailyExists] = await Promise.all([
        pathExistsAsync(latestPath),
        pathExistsAsync(dailyJsonPath),
      ])
      if (latestExists && dailyExists) {
        return { status: 'unchanged', hash, workspaceId: targetWsId }
      }
    }

    try {
      await fs.promises.mkdir(backupsDir, { recursive: true })

      await writeFileAtomic(latestPath, jsonBuf)
      await writeFileAtomic(dailyJsonPath, jsonBuf)
      const dbBackup = await writeDailyDatabaseBackupAtomic(db, backupsDir, dayKey)

      const existingFiles = await fs.promises.readdir(backupsDir)
      const jsonToPrune = selectBackupsToPrune(existingFiles, DAILY_JSON_RE, maxDailyBackups)
      const dbToPrune = selectBackupsToPrune(existingFiles, DAILY_DB_RE, maxDailyBackups)
      let pruned = 0
      for (const oldName of [...jsonToPrune, ...dbToPrune]) {
        if (await removeFileIfExistsAsync(path.join(backupsDir, oldName))) {
          pruned += 1
        }
      }

      lastAutoWriteAtMs = Date.now()
      const timestamp = new Date(lastAutoWriteAtMs).toISOString()
      writeBackupState(db, {
        lastBackupAt: timestamp,
        lastHash: hash,
        lastDailyFilename: dailyJsonFilename,
        lastDbFilename: dbBackup.filename,
        lastWorkspaceId: targetWsId,
        lastError: null,
      })
      onBackupWritten?.()

      return {
        status: 'written',
        workspaceId: targetWsId,
        latestPath,
        dailyPath: dailyJsonPath,
        dbPath: dbBackup.targetPath,
        dailyFilename: dailyJsonFilename,
        dbFilename: dbBackup.filename,
        bytes: jsonBuf.length,
        pruned,
        timestamp,
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      try {
        writeBackupState(db, {
          ...prev,
          lastError: msg,
        })
      } catch {
        // Ignore meta error when db is closing
      }
      return { status: 'error', error: msg }
    }
  }

  async function runNow(opts = {}) {
    clearPending()
    const prevRun = inFlightPromise
    let currentRun
    currentRun = (async () => {
      if (prevRun) {
        try {
          await prevRun
        } catch {
          // Ignore previous run errors before executing next queued backup
        }
      }
      return executeBackup(opts)
    })().finally(() => {
      if (inFlightPromise === currentRun) {
        inFlightPromise = null
      }
    })
    inFlightPromise = currentRun
    return currentRun
  }

  function schedule(workspaceId = null) {
    if (!enabled || disposed) return
    if (pendingTimer) {
      clearTimeout(pendingTimer)
    }
    if (workspaceId) {
      pendingWorkspaceId = workspaceId
    }
    const elapsedSinceWrite = lastAutoWriteAtMs > 0 ? Date.now() - lastAutoWriteAtMs : effectiveMinIntervalMs
    const cooldownRemaining = Math.max(0, effectiveMinIntervalMs - elapsedSinceWrite)
    const delay = Math.max(debounceMs, cooldownRemaining)

    pendingTimer = setTimeout(() => {
      const targetWsId = pendingWorkspaceId
      pendingTimer = null
      pendingWorkspaceId = null

      if (!enabled || disposed) return
      const currentElapsed = lastAutoWriteAtMs > 0 ? Date.now() - lastAutoWriteAtMs : effectiveMinIntervalMs
      const remaining = Math.max(0, effectiveMinIntervalMs - currentElapsed)
      if (remaining > 0) {
        schedule(targetWsId)
        return
      }
      void runNow({ force: false, workspaceId: targetWsId })
    }, delay)
    if (typeof pendingTimer.unref === 'function') {
      pendingTimer.unref()
    }
  }

  async function dispose() {
    disposed = true
    clearPending()
    if (inFlightPromise) {
      try {
        await inFlightPromise
      } catch {
        // Ignore errors during shutdown
      }
    }
  }

  return {
    backupsDir,
    getStatus,
    runNow,
    schedule,
    dispose,
  }
}
