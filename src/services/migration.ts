import { apiFetchRaw, apiGet, apiPost } from '@/api/client'
import { defaultWorkspaceSettings } from '@/config/constants'
import { db, openDatabase } from '@/database/db'
import { useI18n } from '@/i18n'
import {
  getStorageDriver,
  hasExplicitStorageDriverChoice,
  setStorageDriver,
} from '@/storage/driver'
import { useAppearance } from '@/stores/appearance'
import type { Attachment, ID, Workspace } from '@/types'

export interface MigrationCounts {
  workspaces: number
  projects: number
  tasks: number
  subtasks: number
  attachments: number
  timeEntries: number
  focusSessions: number
  goals: number
  habits: number
  habitEntries: number
  reviews: number
  activity: number
}

export type MigrationCountKey = keyof MigrationCounts

export const MIGRATION_ROW_LABELS: { key: MigrationCountKey; labelFa: string; labelEn: string }[] = [
  { key: 'workspaces', labelFa: 'فضای کاری', labelEn: 'Workspaces' },
  { key: 'projects', labelFa: 'پروژه', labelEn: 'Projects' },
  { key: 'tasks', labelFa: 'کار', labelEn: 'Tasks' },
  { key: 'subtasks', labelFa: 'زیرکار', labelEn: 'Subtasks' },
  { key: 'attachments', labelFa: 'پیوست', labelEn: 'Attachments' },
  { key: 'timeEntries', labelFa: 'زمان', labelEn: 'Time entries' },
  { key: 'focusSessions', labelFa: 'جلسه تمرکز', labelEn: 'Focus sessions' },
  { key: 'goals', labelFa: 'هدف', labelEn: 'Goals' },
  { key: 'habits', labelFa: 'عادت', labelEn: 'Habits' },
  { key: 'habitEntries', labelFa: 'ثبت عادت', labelEn: 'Habit logs' },
  { key: 'reviews', labelFa: 'مرور', labelEn: 'Reviews' },
  { key: 'activity', labelFa: 'لاگ فعالیت', labelEn: 'Activity logs' },
]

export interface MigrationComparisonRow {
  key: MigrationCountKey
  labelFa: string
  labelEn: string
  browserCount: number
  serverCount: number
  matched: boolean
}

export interface ServerMigrationStatus {
  ok: boolean
  dataDir: string
  isEmpty: boolean
  workspacesCount: number
  counts: MigrationCounts
}

export type StartupStorageResolution =
  | { action: 'ready_server' }
  | { action: 'switched_to_server'; dataDir: string }
  | {
      action: 'needs_migration'
      serverReachable: true
      dataDir: string
      browserCounts: MigrationCounts
    }
  | {
      action: 'stay_browser'
      serverReachable: boolean
      dataDir?: string
      serverHasData?: boolean
      canMigrate?: boolean
      browserCounts?: MigrationCounts
    }

export type MigrationStep = 'preparing' | 'backup' | 'importing' | 'attachments' | 'verifying' | 'done' | 'error'

export interface MigrationResult {
  ok: boolean
  allMatched: boolean
  backupFilename?: string
  backupPath?: string
  browserCounts: MigrationCounts
  serverCounts?: MigrationCounts
  comparison: MigrationComparisonRow[]
  error?: string
}

const MAX_INLINE_BACKUP_BLOB_BYTES = 28 * 1024 * 1024

function sanitizeWorkspace(workspace: Workspace): Workspace {
  const defaults = defaultWorkspaceSettings()
  const raw = workspace.settings
  return {
    id: workspace.id,
    name: workspace.name,
    description: workspace.description,
    color: workspace.color,
    icon: workspace.icon,
    isDemo: workspace.isDemo,
    settings: {
      planning: raw?.planning ?? defaults.planning,
      scoring: raw?.scoring ?? defaults.scoring,
      pomodoro: raw?.pomodoro ?? defaults.pomodoro,
      activityRetentionDays:
        typeof raw?.activityRetentionDays === 'number' && Number.isFinite(raw.activityRetentionDays)
          ? raw.activityRetentionDays
          : defaults.activityRetentionDays,
    },
    createdAt: workspace.createdAt,
    updatedAt: workspace.updatedAt,
  }
}

function collectScratchpadsMap(workspaceIds: Set<ID>): Record<string, Record<string, string>> {
  const result: Record<string, Record<string, string>> = {}
  if (typeof localStorage === 'undefined') return result
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)
      if (!key || !key.startsWith('flowos_scratchpad_')) continue
      const rest = key.slice('flowos_scratchpad_'.length)
      const lastUnderscore = rest.lastIndexOf('_')
      if (lastUnderscore <= 0) continue
      const wsId = rest.slice(0, lastUnderscore)
      const dayKey = rest.slice(lastUnderscore + 1)
      if (!workspaceIds.has(wsId) || !/^\d{4}-\d{2}-\d{2}$/.test(dayKey)) continue
      const value = localStorage.getItem(key)
      if (typeof value === 'string' && value.length > 0) {
        if (!result[wsId]) result[wsId] = {}
        result[wsId][dayKey] = value
      }
    }
  } catch {
    // Ignore storage read errors
  }
  return result
}

function collectSafePreferences() {
  const appearance = useAppearance.getState()
  const language = useI18n.getState().language
  let plannerNotificationsEnabled: boolean | null = null
  let sidebarMoreOpen: boolean | null = null

  if (typeof localStorage !== 'undefined') {
    try {
      const notifRaw = localStorage.getItem('flow_planner_notifications')
      if (notifRaw === 'true' || notifRaw === 'false') {
        plannerNotificationsEnabled = notifRaw === 'true'
      }
      const moreRaw = localStorage.getItem('flowos.sidebar.moreOpen')
      if (moreRaw === 'true' || moreRaw === 'false') {
        sidebarMoreOpen = moreRaw === 'true'
      }
    } catch {
      // Ignore storage access errors
    }
  }

  return {
    language,
    appearance: {
      theme: appearance.theme,
      accent: appearance.accent,
      reducedMotion: appearance.reducedMotion,
      highPerformance: appearance.highPerformance,
      fontSize: appearance.fontSize,
    },
    plannerNotificationsEnabled,
    sidebarMoreOpen,
  }
}

async function readBlobBytes(blob: Blob): Promise<Uint8Array> {
  const buffer =
    typeof blob.arrayBuffer === 'function'
      ? await blob.arrayBuffer()
      : await new Promise<ArrayBuffer>((resolve, reject) => {
          const reader = new FileReader()
          reader.onload = () => resolve(reader.result as ArrayBuffer)
          reader.onerror = () => reject(reader.error ?? new Error('Failed to read blob'))
          reader.readAsArrayBuffer(blob)
        })
  return new Uint8Array(buffer)
}

async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = await readBlobBytes(blob)
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}

/**
 * Read-only count of all entities currently stored in browser IndexedDB.
 */
export async function collectBrowserCounts(): Promise<MigrationCounts> {
  const opened = await openDatabase()
  if (!opened.ok) {
    return {
      workspaces: 0,
      projects: 0,
      tasks: 0,
      subtasks: 0,
      attachments: 0,
      timeEntries: 0,
      focusSessions: 0,
      goals: 0,
      habits: 0,
      habitEntries: 0,
      reviews: 0,
      activity: 0,
    }
  }

  const [
    workspaces,
    projects,
    allTasks,
    attachments,
    timeEntries,
    focusSessions,
    goals,
    habits,
    habitEntries,
    dailyReviews,
    weeklyReviews,
    activity,
  ] = await Promise.all([
    db.workspaces.count(),
    db.projects.count(),
    db.tasks.toArray(),
    db.attachments.count(),
    db.timeEntries.count(),
    db.focusSessions.count(),
    db.goals.count(),
    db.habits.count(),
    db.habitEntries.count(),
    db.dailyReviews.count(),
    db.weeklyReviews.count(),
    db.activity.count(),
  ])

  const subtasks = allTasks.filter((t) => Boolean(t.parentTaskId)).length
  const tasks = allTasks.length - subtasks

  return {
    workspaces,
    projects,
    tasks,
    subtasks,
    attachments,
    timeEntries,
    focusSessions,
    goals,
    habits,
    habitEntries,
    reviews: dailyReviews + weeklyReviews,
    activity,
  }
}

export async function fetchServerMigrationStatus(timeoutMs = 1500): Promise<ServerMigrationStatus | null> {
  try {
    return await apiGet<ServerMigrationStatus>('/api/migrate/status', {
      suppressConnectionError: true,
      timeoutMs,
    })
  } catch {
    return null
  }
}

export function buildComparisonRows(
  browserCounts: MigrationCounts,
  serverCounts: MigrationCounts,
): MigrationComparisonRow[] {
  return MIGRATION_ROW_LABELS.map((item) => {
    const browserCount = browserCounts[item.key] ?? 0
    const serverCount = serverCounts[item.key] ?? 0
    return {
      ...item,
      browserCount,
      serverCount,
      matched: browserCount === serverCount,
    }
  })
}

/**
 * Inspect server availability, server emptiness, and browser IndexedDB data at startup.
 * Never alters or deletes IndexedDB records.
 */
export async function detectStartupStorageState(): Promise<StartupStorageResolution> {
  if (getStorageDriver() === 'server') {
    return { action: 'ready_server' }
  }

  const explicitChoice = hasExplicitStorageDriverChoice()
  const serverStatus = await fetchServerMigrationStatus(1500)
  if (!serverStatus || !serverStatus.ok) {
    return { action: 'stay_browser', serverReachable: false }
  }

  const browserCounts = await collectBrowserCounts()
  const hasBrowserWorkspaces = browserCounts.workspaces > 0

  if (serverStatus.isEmpty) {
    if (hasBrowserWorkspaces) {
      if (!explicitChoice) {
        return {
          action: 'needs_migration',
          serverReachable: true,
          dataDir: serverStatus.dataDir,
          browserCounts,
        }
      }
      return {
        action: 'stay_browser',
        serverReachable: true,
        dataDir: serverStatus.dataDir,
        serverHasData: false,
        canMigrate: true,
        browserCounts,
      }
    }

    // Both server and IndexedDB are empty -> make server the primary storage driver cleanly.
    if (!explicitChoice) {
      setStorageDriver('server')
      return { action: 'switched_to_server', dataDir: serverStatus.dataDir }
    }
    return {
      action: 'stay_browser',
      serverReachable: true,
      dataDir: serverStatus.dataDir,
      serverHasData: false,
      canMigrate: false,
      browserCounts,
    }
  }

  // Server already has workspaces.
  if (!explicitChoice) {
    setStorageDriver('server')
    return { action: 'switched_to_server', dataDir: serverStatus.dataDir }
  }

  return {
    action: 'stay_browser',
    serverReachable: true,
    dataDir: serverStatus.dataDir,
    serverHasData: true,
    canMigrate: false,
    browserCounts,
  }
}

async function uploadMigratedAttachment(
  attachment: Attachment,
  workspaceId: ID,
  blob: Blob | null,
): Promise<void> {
  if (blob) {
    const query = new URLSearchParams()
    query.set('id', attachment.id)
    query.set('workspaceId', workspaceId)
    query.set('filename', attachment.filename || 'attachment.bin')
    if (attachment.taskId) query.set('taskId', attachment.taskId)
    if (attachment.projectId) query.set('projectId', attachment.projectId)
    if (attachment.createdAt) query.set('createdAt', attachment.createdAt)

    const bytes = await readBlobBytes(blob)
    const mimeType = attachment.mimeType || blob.type || 'application/octet-stream'

    const res = await apiFetchRaw(`/api/migrate/attachment?${query.toString()}`, {
      method: 'POST',
      headers: {
        'Content-Type': mimeType,
        'X-Filename': encodeURIComponent(attachment.filename || 'attachment.bin'),
      },
      body: bytes as unknown as BodyInit,
      timeoutMs: 60_000,
    })
    if (!res.ok) {
      const text = await res.text().catch(() => '')
      throw new Error(text || `Attachment upload failed (${res.status})`)
    }
    return
  }

  await apiPost('/api/migrate/attachment', {
    id: attachment.id,
    workspaceId,
    taskId: attachment.taskId,
    projectId: attachment.projectId,
    filename: attachment.filename,
    mimeType: attachment.mimeType,
    size: attachment.size,
    storage: attachment.storage,
    blobKey: attachment.blobKey,
    filePath: attachment.filePath,
    createdAt: attachment.createdAt,
  })
}

export interface MigrateOptions {
  onProgress?: (step: MigrationStep, detail?: string) => void
  /** Optional test hook to simulate mid-flight failures deterministically. */
  beforeAttachmentUpload?: (index: number, attachment: Attachment) => void | Promise<void>
}

/**
 * Non-destructive, idempotent browser (IndexedDB + localStorage) -> local server migration.
 *
 * 1. Reads all browser data read-only.
 * 2. Writes `backups/pre-migration-<date>.json` on the server (without API keys).
 * 3. Imports every workspace + entities + activity + scratchpads + preferences + meta.
 * 4. Uploads attachment binary blobs.
 * 5. Compares all 12 entity counts between browser and server.
 * 6. Switches active storage driver to `'server'` ONLY when all counts match 100%.
 *
 * Never deletes or mutates IndexedDB records.
 */
export async function migrateBrowserToServer(options: MigrateOptions = {}): Promise<MigrationResult> {
  const notify = options.onProgress ?? (() => {})
  let browserCounts = await collectBrowserCounts()
  let backupFilename: string | undefined
  let backupPath: string | undefined

  try {
    notify('preparing')
    const opened = await openDatabase()
    if (!opened.ok) {
      throw new Error(opened.message)
    }

    const [
      rawWorkspaces,
      allProjects,
      allTasks,
      allGoals,
      allHabits,
      allHabitEntries,
      allTimeEntries,
      allFocusSessions,
      allDailyReviews,
      allWeeklyReviews,
      allAchievements,
      allActivity,
      allAttachments,
      allBlobs,
      allMeta,
    ] = await Promise.all([
      db.workspaces.toArray(),
      db.projects.toArray(),
      db.tasks.toArray(),
      db.goals.toArray(),
      db.habits.toArray(),
      db.habitEntries.toArray(),
      db.timeEntries.toArray(),
      db.focusSessions.toArray(),
      db.dailyReviews.toArray(),
      db.weeklyReviews.toArray(),
      db.achievements.toArray(),
      db.activity.toArray(),
      db.attachments.toArray(),
      db.blobs.toArray(),
      db.meta.toArray(),
    ])

    const subtasksCount = allTasks.filter((t) => Boolean(t.parentTaskId)).length
    browserCounts = {
      workspaces: rawWorkspaces.length,
      projects: allProjects.length,
      tasks: allTasks.length - subtasksCount,
      subtasks: subtasksCount,
      attachments: allAttachments.length,
      timeEntries: allTimeEntries.length,
      focusSessions: allFocusSessions.length,
      goals: allGoals.length,
      habits: allHabits.length,
      habitEntries: allHabitEntries.length,
      reviews: allDailyReviews.length + allWeeklyReviews.length,
      activity: allActivity.length,
    }

    const wsIds = new Set(rawWorkspaces.map((w) => w.id))
    const scratchpadsByWs = collectScratchpadsMap(wsIds)
    const preferences = collectSafePreferences()
    const blobByKey = new Map(allBlobs.map((b) => [b.key, b]))
    const totalBlobBytes = allBlobs.reduce((acc, b) => acc + (b.blob?.size ?? 0), 0)
    const includeInlineBlobs = totalBlobBytes <= MAX_INLINE_BACKUP_BLOB_BYTES

    // 1. Write pre-migration JSON backup (strictly free of API keys)
    notify('backup')
    const backupWorkspaces = await Promise.all(
      rawWorkspaces.map(async (ws) => {
        const wsAtts = allAttachments.filter((a) => a.workspaceId === ws.id)
        const exportedAtts = await Promise.all(
          wsAtts.map(async (att) => {
            const blobRow = att.blobKey ? blobByKey.get(att.blobKey) : undefined
            if (includeInlineBlobs && blobRow?.blob) {
              return { ...att, data: await blobToBase64(blobRow.blob) }
            }
            return { ...att }
          }),
        )
        return {
          workspace: sanitizeWorkspace(ws),
          projects: allProjects.filter((p) => p.workspaceId === ws.id),
          tasks: allTasks.filter((t) => t.workspaceId === ws.id),
          goals: allGoals.filter((g) => g.workspaceId === ws.id),
          habits: allHabits.filter((h) => h.workspaceId === ws.id),
          habitEntries: allHabitEntries.filter((e) => e.workspaceId === ws.id),
          timeEntries: allTimeEntries.filter((e) => e.workspaceId === ws.id),
          focusSessions: allFocusSessions.filter((s) => s.workspaceId === ws.id),
          dailyReviews: allDailyReviews.filter((r) => r.workspaceId === ws.id),
          weeklyReviews: allWeeklyReviews.filter((r) => r.workspaceId === ws.id),
          achievements: allAchievements.filter((a) => a.workspaceId === ws.id),
          activity: allActivity.filter((a) => a.workspaceId === ws.id),
          attachments: exportedAtts,
          scratchpads: scratchpadsByWs[ws.id] ?? {},
        }
      }),
    )

    const backupRes = await apiPost<{
      ok: boolean
      filename: string
      path: string
      bytes: number
    }>('/api/migrate/backup', {
      format: 'flow-os.pre-migration',
      version: 1,
      createdAt: new Date().toISOString(),
      counts: browserCounts,
      preferences,
      meta: allMeta,
      workspaces: backupWorkspaces,
      attachmentsDataIncluded: includeInlineBlobs,
    })
    backupFilename = backupRes.filename
    backupPath = backupRes.path

    // 2. Import each workspace and its metadata/scratchpads/preferences
    notify('importing')
    const wsIdMap = new Map<ID, ID>()
    const entityIdMap = new Map<ID, ID>()
    const activeMeta = allMeta.find((m) => m.key === 'activeWorkspaceId')

    for (let i = 0; i < rawWorkspaces.length; i++) {
      const ws = rawWorkspaces[i]
      const wsMetaRows = allMeta.filter(
        (m) =>
          m.key.startsWith(`snapshot_${ws.id}_`) ||
          m.key.startsWith(`assistant_conv_${ws.id}_`),
      )

      // Add scratchpads and safe preferences into server meta so they survive across browsers too
      const wsScratchpads = scratchpadsByWs[ws.id] ?? {}
      const extraMeta = Object.entries(wsScratchpads).map(([dayKey, text]) => ({
        key: `scratchpad_${ws.id}_${dayKey}`,
        value: text,
      }))

      if (i === 0) {
        extraMeta.push({ key: 'app_preferences', value: preferences as unknown as string })
        if (activeMeta) {
          extraMeta.push({ key: activeMeta.key, value: activeMeta.value as string })
        }
      }

      const importRes = await apiPost<{
        ok: boolean
        workspaceId: ID
        idMap?: Record<string, string>
      }>('/api/migrate/import', {
        workspace: sanitizeWorkspace(ws),
        projects: allProjects.filter((p) => p.workspaceId === ws.id),
        tasks: allTasks.filter((t) => t.workspaceId === ws.id),
        goals: allGoals.filter((g) => g.workspaceId === ws.id),
        habits: allHabits.filter((h) => h.workspaceId === ws.id),
        habitEntries: allHabitEntries.filter((e) => e.workspaceId === ws.id),
        timeEntries: allTimeEntries.filter((e) => e.workspaceId === ws.id),
        focusSessions: allFocusSessions.filter((s) => s.workspaceId === ws.id),
        dailyReviews: allDailyReviews.filter((r) => r.workspaceId === ws.id),
        weeklyReviews: allWeeklyReviews.filter((r) => r.workspaceId === ws.id),
        achievements: allAchievements.filter((a) => a.workspaceId === ws.id),
        activity: allActivity.filter((a) => a.workspaceId === ws.id),
        meta: [...wsMetaRows, ...extraMeta],
      })

      wsIdMap.set(ws.id, importRes.workspaceId)
      if (importRes.idMap) {
        for (const [oldId, newId] of Object.entries(importRes.idMap)) {
          entityIdMap.set(oldId, newId)
        }
      }

      // If workspace ID needed safe remapping, also copy scratchpads under the mapped key
      if (importRes.workspaceId !== ws.id && typeof localStorage !== 'undefined') {
        for (const [dayKey, text] of Object.entries(wsScratchpads)) {
          try {
            localStorage.setItem(`flowos_scratchpad_${importRes.workspaceId}_${dayKey}`, text)
          } catch {
            // Ignore
          }
        }
      }
    }

    // Ensure activeWorkspaceId matches mapped ID if remapped
    if (activeMeta && typeof activeMeta.value === 'string') {
      const mappedActive = wsIdMap.get(activeMeta.value)
      if (mappedActive && mappedActive !== activeMeta.value) {
        await apiPost('/api/migrate/import', {
          workspace: sanitizeWorkspace(
            rawWorkspaces.find((w) => w.id === activeMeta.value) ?? rawWorkspaces[0],
          ),
          meta: [{ key: 'activeWorkspaceId', value: mappedActive }],
        })
      }
    }

    // 3. Upload attachment blobs & metadata
    notify('attachments')
    for (let i = 0; i < allAttachments.length; i++) {
      const att = allAttachments[i]
      if (options.beforeAttachmentUpload) {
        await options.beforeAttachmentUpload(i, att)
      }
      const targetWsId = wsIdMap.get(att.workspaceId) ?? att.workspaceId
      const mappedAtt: Attachment = {
        ...att,
        taskId: att.taskId ? (entityIdMap.get(att.taskId) ?? att.taskId) : null,
        projectId: att.projectId ? (entityIdMap.get(att.projectId) ?? att.projectId) : null,
      }
      const blobRow = att.blobKey ? blobByKey.get(att.blobKey) : undefined
      await uploadMigratedAttachment(mappedAtt, targetWsId, blobRow?.blob ?? null)
    }

    // 4. Verify record counts against server
    notify('verifying')
    const serverStatus = await fetchServerMigrationStatus(5000)
    if (!serverStatus || !serverStatus.ok) {
      throw new Error('پاسخی از سرور برای تأیید تعداد رکوردها دریافت نشد.')
    }

    const comparison = buildComparisonRows(browserCounts, serverStatus.counts)
    const allMatched = comparison.every((row) => row.matched)

    if (!allMatched) {
      notify('error')
      return {
        ok: false,
        allMatched: false,
        backupFilename,
        backupPath,
        browserCounts,
        serverCounts: serverStatus.counts,
        comparison,
        error:
          'تعداد برخی رکوردها پس از انتقال با داده‌های مرورگر برابر نیست. حالت برنامه روی مرورگر باقی ماند تا بتوانید دوباره تلاش کنید.',
      }
    }

    // 5. All counts matched 100% -> make server the active primary storage driver
    setStorageDriver('server')
    notify('done')
    return {
      ok: true,
      allMatched: true,
      backupFilename,
      backupPath,
      browserCounts,
      serverCounts: serverStatus.counts,
      comparison,
    }
  } catch (err) {
    const rawMsg =
      err instanceof Error
        ? err.message
        : typeof (err as { message?: unknown })?.message === 'string'
          ? (err as { message: string }).message
          : typeof err === 'string'
            ? err
            : ''
    const message = rawMsg || 'خطا در انتقال داده‌ها به سرور محلی'
    notify('error', message)
    return {
      ok: false,
      allMatched: false,
      backupFilename,
      backupPath,
      browserCounts,
      comparison: [],
      error: message,
    }
  }
}
