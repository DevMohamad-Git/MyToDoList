import { apiPost, apiPut, runBatched, uploadAttachment } from '@/api/client'
import { db, SCHEMA_VERSION } from '@/database/db'
import {
  createGoal,
  createHabit,
  createProject,
  createTask,
} from '@/database/factories'
import { ACCENT_COLORS, defaultWorkspaceSettings, type AccentKey } from '@/config/constants'
import { useI18n, type Language } from '@/i18n'
import { activityRepo, logActivity } from '@/storage/activityRepo'
import { attachmentRepo } from '@/storage/attachmentRepo'
import { isServerStorage } from '@/storage/driver'
import { goalRepo } from '@/storage/goalRepo'
import { habitRepo } from '@/storage/habitRepo'
import { projectDocsRepo } from '@/storage/projectDocsRepo'
import { projectFinanceRepo } from '@/storage/projectFinanceRepo'
import { projectRepo } from '@/storage/projectRepo'
import { achievementRepo, reviewRepo } from '@/storage/reviewRepo'
import { taskRepo } from '@/storage/taskRepo'
import { focusRepo, timeRepo } from '@/storage/timeRepo'
import { workspaceRepo } from '@/storage/workspaceRepo'
import { computeRangeStats, loadSnapshot } from '@/services/analytics'
import { useAppearance, type ThemeMode } from '@/stores/appearance'
import type {
  ActivityRecord,
  Attachment,
  DailyReview,
  EarnedAchievement,
  FocusSession,
  Goal,
  Habit,
  HabitEntry,
  ID,
  Project,
  ProjectExpense,
  ProjectInstallment,
  ProjectLink,
  ProjectNote,
  Task,
  TimeEntry,
  WeeklyReview,
  Workspace,
} from '@/types'
import {
  ACTIVITY_TYPES,
  EXPENSE_CATEGORIES,
  FOCUS_MODES,
  FOCUS_REFLECTIONS,
  GOAL_STATUSES,
  HABIT_FREQUENCIES,
  INSTALLMENT_STATUSES,
  PRIORITIES,
  PROJECT_LINK_ICONS,
  PROJECT_NOTE_TYPES,
  PROJECT_STATUSES,
  PROJECT_TYPES,
  SESSION_TYPES,
  TASK_STATUSES,
} from '@/types'
import { nowISO, toDayKey } from '@/utils/date'
import { newId } from '@/utils/id'
import { normalizeSafeHttpUrl } from '@/utils/url'

/**
 * Workspace import / export.
 *
 * Format is a single self-describing JSON document. Attachment *bytes* are
 * optional (`includeAttachments`) because inlining base64 blobs can multiply the
 * file size by 1.37× and a workspace with videos would produce an unusable
 * export; metadata is always included so a restore can tell the user exactly
 * which files need re-attaching.
 *
 * Import is **validated then transactional**: nothing is written until the whole
 * document has passed validation, and ids are remapped so an import can never
 * collide with or overwrite existing records.
 */

export const EXPORT_FORMAT = 'flow-os.workspace'
export const EXPORT_VERSION = 1

export interface ExportPreferences {
  language?: Language
  appearance?: {
    theme: ThemeMode
    accent: AccentKey
    reducedMotion: boolean
    highPerformance: boolean
    fontSize: number
  }
  /** Legacy field accepted on import for backward compatibility; all pages are always enabled. */
  enabledModules?: Record<string, boolean>
}

export interface ExportBundle {
  format: typeof EXPORT_FORMAT
  version: number
  schemaVersion: number
  exportedAt: string
  appName: string
  workspace: Workspace
  projects: Project[]
  projectInstallments?: ProjectInstallment[]
  projectExpenses?: ProjectExpense[]
  projectLinks?: ProjectLink[]
  projectNotes?: ProjectNote[]
  tasks: Task[]
  goals: Goal[]
  habits: Habit[]
  habitEntries: HabitEntry[]
  timeEntries: TimeEntry[]
  focusSessions: FocusSession[]
  dailyReviews: DailyReview[]
  weeklyReviews: WeeklyReview[]
  achievements: EarnedAchievement[]
  activity: ActivityRecord[]
  /** Attachment metadata; `data` is present only when bytes were included. */
  attachments: (Attachment & { data?: string })[]
  /** Daily dashboard scratchpads keyed by DayKey (`yyyy-MM-dd`). */
  scratchpads?: Record<string, string>
  /** Global UI preferences (appearance, language, enabled sidebar modules). AI keys are never exported. */
  preferences?: ExportPreferences
  /** Informational snapshot so an export is readable without importing it. */
  statistics: {
    tasks: number
    completedTasks: number
    projects: number
    goals: number
    habits: number
    focusMinutes: number
    trackedMinutes: number
    attachmentBytes: number
    last30DayScore: number
  }
}

/* ------------------------------------------------------------------ export -- */

async function blobToBase64(blob: Blob): Promise<string> {
  const buffer =
    typeof blob.arrayBuffer === 'function'
      ? await blob.arrayBuffer()
      : await new Promise<ArrayBuffer>((resolve, reject) => {
          const reader = new FileReader()
          reader.onload = () => resolve(reader.result as ArrayBuffer)
          reader.onerror = () => reject(reader.error ?? new Error('Failed to read blob'))
          reader.readAsArrayBuffer(blob)
        })
  const bytes = new Uint8Array(buffer)
  // Chunked to avoid blowing the argument limit on large files.
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}

function base64ToBlob(data: string, mimeType: string): Blob {
  const binary = atob(data)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return new Blob([bytes], { type: mimeType })
}

function sanitizeWorkspaceForBundle(workspace: Workspace): Workspace {
  const defaults = defaultWorkspaceSettings()
  const rawSettings = workspace.settings
  return {
    id: workspace.id,
    name: workspace.name,
    description: workspace.description,
    color: workspace.color,
    icon: workspace.icon,
    isDemo: workspace.isDemo,
    // Pick only non-AI workspace settings so legacy AI/API key fields never leak into exports or snapshots.
    settings: {
      planning: rawSettings?.planning ?? defaults.planning,
      scoring: rawSettings?.scoring ?? defaults.scoring,
      pomodoro: rawSettings?.pomodoro ?? defaults.pomodoro,
      activityRetentionDays:
        typeof rawSettings?.activityRetentionDays === 'number' &&
        Number.isFinite(rawSettings.activityRetentionDays)
          ? rawSettings.activityRetentionDays
          : defaults.activityRetentionDays,
    },
    createdAt: workspace.createdAt,
    updatedAt: workspace.updatedAt,
  }
}

function collectWorkspaceScratchpads(workspaceId: ID): Record<string, string> {
  const out: Record<string, string> = {}
  if (typeof localStorage === 'undefined') return out
  const prefix = `flowos_scratchpad_${workspaceId}_`
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)
      if (!key || !key.startsWith(prefix)) continue
      const dayKey = key.slice(prefix.length)
      const value = localStorage.getItem(key)
      if (dayKey && typeof value === 'string' && value.length > 0) {
        out[dayKey] = value
      }
    }
  } catch {
    // Ignore storage access errors
  }
  return out
}

function collectAppPreferences(): ExportPreferences {
  const appearance = useAppearance.getState()
  const language = useI18n.getState().language
  return {
    language,
    appearance: {
      theme: appearance.theme,
      accent: appearance.accent,
      reducedMotion: appearance.reducedMotion,
      highPerformance: appearance.highPerformance,
      fontSize: appearance.fontSize,
    },
  }
}

export interface ExportOptions {
  includeAttachments?: boolean
  includeActivity?: boolean
}

export async function exportWorkspace(
  workspaceId: ID,
  options: ExportOptions = {},
): Promise<ExportBundle> {
  const rawWorkspace = await workspaceRepo.get(workspaceId)
  if (!rawWorkspace) throw new Error('Workspace not found.')
  const workspace = sanitizeWorkspaceForBundle(rawWorkspace)
  const serverMode = isServerStorage()

  const [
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
    attachmentRows,
  ] = serverMode
    ? await Promise.all([
        projectRepo.list(workspaceId),
        projectFinanceRepo.listInstallmentsForWorkspace(workspaceId),
        projectFinanceRepo.listExpensesForWorkspace(workspaceId),
        projectDocsRepo.listLinksForWorkspace(workspaceId),
        projectDocsRepo.listNotesForWorkspace(workspaceId),
        taskRepo.allForWorkspace(workspaceId),
        goalRepo.list(workspaceId),
        habitRepo.list(workspaceId, true),
        habitRepo.entries(workspaceId),
        timeRepo.forWorkspace(workspaceId),
        focusRepo.forWorkspace(workspaceId),
        reviewRepo.allDaily(workspaceId),
        reviewRepo.allWeekly(workspaceId),
        achievementRepo.list(workspaceId),
        options.includeActivity === false
          ? Promise.resolve([] as ActivityRecord[])
          : activityRepo.recent(workspaceId, 1000),
        attachmentRepo.forWorkspace(workspaceId),
      ])
    : await Promise.all([
        db.projects.where('workspaceId').equals(workspaceId).toArray(),
        db.projectInstallments.where('workspaceId').equals(workspaceId).toArray(),
        db.projectExpenses.where('workspaceId').equals(workspaceId).toArray(),
        db.projectLinks.where('workspaceId').equals(workspaceId).toArray(),
        db.projectNotes.where('workspaceId').equals(workspaceId).toArray(),
        db.tasks.where('workspaceId').equals(workspaceId).toArray(),
        db.goals.where('workspaceId').equals(workspaceId).toArray(),
        db.habits.where('workspaceId').equals(workspaceId).toArray(),
        db.habitEntries.where('workspaceId').equals(workspaceId).toArray(),
        db.timeEntries.where('workspaceId').equals(workspaceId).toArray(),
        db.focusSessions.where('workspaceId').equals(workspaceId).toArray(),
        db.dailyReviews.where('workspaceId').equals(workspaceId).toArray(),
        db.weeklyReviews.where('workspaceId').equals(workspaceId).toArray(),
        db.achievements.where('workspaceId').equals(workspaceId).toArray(),
        options.includeActivity === false
          ? Promise.resolve([] as ActivityRecord[])
          : db.activity.where('workspaceId').equals(workspaceId).toArray(),
        db.attachments.where('workspaceId').equals(workspaceId).toArray(),
      ])

  const attachments: (Attachment & { data?: string })[] = []
  for (const row of attachmentRows) {
    if (options.includeAttachments) {
      if (serverMode) {
        const resolved = await attachmentRepo.resolveBlob(row)
        attachments.push(resolved.ok ? { ...row, data: await blobToBase64(resolved.blob) } : { ...row })
      } else if (row.storage === 'indexeddb' && row.blobKey) {
        const blob = await db.blobs.get(row.blobKey)
        attachments.push(blob ? { ...row, data: await blobToBase64(blob.blob) } : { ...row })
      } else {
        attachments.push({ ...row })
      }
    } else {
      attachments.push({ ...row })
    }
  }

  const snapshot = await loadSnapshot(workspace)
  const last30 = Array.from({ length: 30 }, (_, i) => {
    const d = new Date()
    d.setDate(d.getDate() - (29 - i))
    return toDayKey(d)
  })
  const range = computeRangeStats(snapshot, last30)

  return {
    format: EXPORT_FORMAT,
    version: EXPORT_VERSION,
    schemaVersion: SCHEMA_VERSION,
    exportedAt: nowISO(),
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
    scratchpads: collectWorkspaceScratchpads(workspaceId),
    preferences: collectAppPreferences(),
    statistics: {
      tasks: tasks.length,
      completedTasks: tasks.filter((t) => t.status === 'completed').length,
      projects: projects.length,
      goals: goals.length,
      habits: habits.length,
      focusMinutes: focusSessions.reduce((a, s) => a + s.duration, 0),
      trackedMinutes: timeEntries.reduce((a, e) => a + e.duration, 0),
      attachmentBytes: attachmentRows.reduce((a, r) => a + r.size, 0),
      last30DayScore: range.score,
    },
  }
}

export function serializeBundle(bundle: ExportBundle): string {
  return JSON.stringify(bundle, null, 2)
}

/* -------------------------------------------------------------- validation -- */

export interface ValidationIssue {
  path: string
  message: string
  /** `error` blocks the import; `warning` is repaired and reported. */
  level: 'error' | 'warning'
}

export interface ValidationResult {
  valid: boolean
  issues: ValidationIssue[]
  bundle: ExportBundle | null
  summary: {
    workspaceName: string
    tasks: number
    projects: number
    goals: number
    habits: number
    attachments: number
    attachmentsWithData: number
    exportedAt: string | null
  } | null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

/**
 * Validate an untrusted document. Structural problems are errors; recoverable
 * field problems are warnings and get defaulted during normalisation. The goal is
 * that a slightly-off file still restores rather than being rejected outright,
 * while a genuinely wrong file never reaches the database.
 */
export function validateBundle(raw: unknown): ValidationResult {
  const issues: ValidationIssue[] = []
  const error = (path: string, message: string) => issues.push({ path, message, level: 'error' })
  const warn = (path: string, message: string) => issues.push({ path, message, level: 'warning' })

  if (!isRecord(raw)) {
    return {
      valid: false,
      issues: [{ path: '$', message: 'File does not contain a JSON object.', level: 'error' }],
      bundle: null,
      summary: null,
    }
  }

  if (raw.format !== EXPORT_FORMAT && raw.format !== 'momentum-os.workspace') {
    error('$.format', `Expected format “${EXPORT_FORMAT}” but found “${String(raw.format ?? 'nothing')}”. This does not look like a FlowOS export.`)
  }
  const version = typeof raw.version === 'number' ? raw.version : null
  if (version === null) {
    error('$.version', 'Missing export version.')
  } else if (version > EXPORT_VERSION) {
    error('$.version', `Export version ${version} is newer than this app supports (${EXPORT_VERSION}). Update FlowOS first.`)
  }

  if (!isRecord(raw.workspace)) {
    error('$.workspace', 'Missing workspace object.')
  } else if (typeof raw.workspace.name !== 'string' || !raw.workspace.name.trim()) {
    warn('$.workspace.name', 'Workspace name missing; it will be named “Imported workspace”.')
  }

  // Bail before per-record checks if the shape is fundamentally wrong.
  if (issues.some((i) => i.level === 'error')) {
    return { valid: false, issues, bundle: null, summary: null }
  }

  const workspaceRaw = raw.workspace as Record<string, unknown>
  const tasks = asArray(raw.tasks)
  const projects = asArray(raw.projects)
  const projectInstallments = asArray(raw.projectInstallments)
  const projectExpenses = asArray(raw.projectExpenses)
  const projectLinks = asArray(raw.projectLinks)
  const projectNotes = asArray(raw.projectNotes)
  const goals = asArray(raw.goals)
  const habits = asArray(raw.habits)
  const attachments = asArray(raw.attachments)

  const projectIds = new Set(projects.filter(isRecord).map((p) => String(p.id)))
  const goalIds = new Set(goals.filter(isRecord).map((g) => String(g.id)))
  const taskIds = new Set(tasks.filter(isRecord).map((t) => String(t.id)))

  tasks.forEach((task, index) => {
    if (!isRecord(task)) {
      warn(`$.tasks[${index}]`, 'Entry is not an object and will be skipped.')
      return
    }
    if (typeof task.id !== 'string') warn(`$.tasks[${index}].id`, 'Missing id; a new one will be generated.')
    if (typeof task.title !== 'string' || !task.title.trim())
      warn(`$.tasks[${index}].title`, 'Missing title; will import as “Untitled task”.')
    if (task.status !== undefined && !TASK_STATUSES.includes(task.status as never))
      warn(`$.tasks[${index}].status`, `Unknown status “${String(task.status)}”; defaulting to inbox.`)
    if (task.priority !== undefined && !PRIORITIES.includes(task.priority as never))
      warn(`$.tasks[${index}].priority`, `Unknown priority “${String(task.priority)}”; defaulting to medium.`)
    if (typeof task.projectId === 'string' && !projectIds.has(task.projectId))
      warn(`$.tasks[${index}].projectId`, 'References a project not present in this file; the link will be dropped.')
    if (typeof task.parentTaskId === 'string' && !taskIds.has(task.parentTaskId))
      warn(`$.tasks[${index}].parentTaskId`, 'References a missing parent task; the task will import at top level.')
    if (typeof task.goalId === 'string' && !goalIds.has(task.goalId))
      warn(`$.tasks[${index}].goalId`, 'References a goal not present in this file; the link will be dropped.')
  })

  projects.forEach((project, index) => {
    if (!isRecord(project)) {
      warn(`$.projects[${index}]`, 'Entry is not an object and will be skipped.')
      return
    }
    if (project.status !== undefined && !PROJECT_STATUSES.includes(project.status as never))
      warn(`$.projects[${index}].status`, `Unknown status “${String(project.status)}”; defaulting to active.`)
    if (project.projectType !== undefined && !PROJECT_TYPES.includes(project.projectType as never))
      warn(
        `$.projects[${index}].projectType`,
        `Unknown projectType “${String(project.projectType)}”; defaulting to personal.`,
      )
  })

  projectInstallments.forEach((inst, index) => {
    if (!isRecord(inst)) {
      warn(`$.projectInstallments[${index}]`, 'Entry is not an object and will be skipped.')
      return
    }
    if (typeof inst.projectId !== 'string' || !projectIds.has(inst.projectId)) {
      warn(`$.projectInstallments[${index}].projectId`, 'References a missing project and will be skipped.')
    }
  })

  projectExpenses.forEach((exp, index) => {
    if (!isRecord(exp)) {
      warn(`$.projectExpenses[${index}]`, 'Entry is not an object and will be skipped.')
      return
    }
    if (typeof exp.projectId !== 'string' || !projectIds.has(exp.projectId)) {
      warn(`$.projectExpenses[${index}].projectId`, 'References a missing project and will be skipped.')
    }
  })

  projectLinks.forEach((lnk, index) => {
    if (!isRecord(lnk)) {
      warn(`$.projectLinks[${index}]`, 'Entry is not an object and will be skipped.')
      return
    }
    if (typeof lnk.projectId !== 'string' || !projectIds.has(lnk.projectId)) {
      warn(`$.projectLinks[${index}].projectId`, 'References a missing project and will be skipped.')
    }
    if (typeof lnk.url !== 'string' || !normalizeSafeHttpUrl(lnk.url)) {
      warn(`$.projectLinks[${index}].url`, 'Invalid or unsafe URL and will be skipped.')
    }
  })

  projectNotes.forEach((nt, index) => {
    if (!isRecord(nt)) {
      warn(`$.projectNotes[${index}]`, 'Entry is not an object and will be skipped.')
      return
    }
    if (typeof nt.projectId !== 'string' || !projectIds.has(nt.projectId)) {
      warn(`$.projectNotes[${index}].projectId`, 'References a missing project and will be skipped.')
    }
  })

  goals.forEach((goal, index) => {
    if (isRecord(goal) && goal.status !== undefined && !GOAL_STATUSES.includes(goal.status as never))
      warn(`$.goals[${index}].status`, `Unknown status “${String(goal.status)}”; defaulting to active.`)
  })

  habits.forEach((habit, index) => {
    if (isRecord(habit) && habit.frequency !== undefined && !HABIT_FREQUENCIES.includes(habit.frequency as never))
      warn(`$.habits[${index}].frequency`, `Unknown frequency “${String(habit.frequency)}”; defaulting to daily.`)
  })

  const attachmentsWithData = attachments.filter((a) => isRecord(a) && typeof a.data === 'string').length
  const attachmentsWithoutData = attachments.length - attachmentsWithData
  if (attachmentsWithoutData > 0) {
    warn(
      '$.attachments',
      `${attachmentsWithoutData} attachment${attachmentsWithoutData === 1 ? '' : 's'} reference${attachmentsWithoutData === 1 ? 's' : ''} files whose contents are not in this export. Metadata will be imported but the files must be re-attached.`,
    )
  }

  const sanitizedWorkspace = sanitizeWorkspaceForBundle(workspaceRaw as unknown as Workspace)

  const scratchpads: Record<string, string> = {}
  if (isRecord(raw.scratchpads)) {
    for (const [k, v] of Object.entries(raw.scratchpads)) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(k) && typeof v === 'string') {
        scratchpads[k] = v
      }
    }
  }

  let preferences: ExportPreferences | undefined
  if (isRecord(raw.preferences)) {
    preferences = {}
    if (raw.preferences.language === 'en' || raw.preferences.language === 'fa') {
      preferences.language = raw.preferences.language
    }
    if (isRecord(raw.preferences.appearance)) {
      const a = raw.preferences.appearance
      const validAccents = new Set<string>(ACCENT_COLORS.map((c) => c.key))
      preferences.appearance = {
        theme: a.theme === 'light' || a.theme === 'dark' || a.theme === 'system' ? a.theme : 'system',
        accent: typeof a.accent === 'string' && validAccents.has(a.accent) ? (a.accent as AccentKey) : 'indigo',
        reducedMotion: Boolean(a.reducedMotion),
        highPerformance: Boolean(a.highPerformance),
        fontSize: typeof a.fontSize === 'number' && Number.isFinite(a.fontSize) ? a.fontSize : 16,
      }
    }
  }

  const bundle: ExportBundle = {
    format: EXPORT_FORMAT,
    version: version ?? EXPORT_VERSION,
    schemaVersion: typeof raw.schemaVersion === 'number' ? raw.schemaVersion : SCHEMA_VERSION,
    exportedAt: typeof raw.exportedAt === 'string' ? raw.exportedAt : nowISO(),
    appName: typeof raw.appName === 'string' ? raw.appName : 'FlowOS',
    workspace: sanitizedWorkspace,
    projects: projects.filter(isRecord) as unknown as Project[],
    projectInstallments: projectInstallments.filter(isRecord) as unknown as ProjectInstallment[],
    projectExpenses: projectExpenses.filter(isRecord) as unknown as ProjectExpense[],
    projectLinks: projectLinks.filter(isRecord) as unknown as ProjectLink[],
    projectNotes: projectNotes.filter(isRecord) as unknown as ProjectNote[],
    tasks: tasks.filter(isRecord) as unknown as Task[],
    goals: goals.filter(isRecord) as unknown as Goal[],
    habits: habits.filter(isRecord) as unknown as Habit[],
    habitEntries: asArray(raw.habitEntries).filter(isRecord) as unknown as HabitEntry[],
    timeEntries: asArray(raw.timeEntries).filter(isRecord) as unknown as TimeEntry[],
    focusSessions: asArray(raw.focusSessions).filter(isRecord) as unknown as FocusSession[],
    dailyReviews: asArray(raw.dailyReviews).filter(isRecord) as unknown as DailyReview[],
    weeklyReviews: asArray(raw.weeklyReviews).filter(isRecord) as unknown as WeeklyReview[],
    achievements: asArray(raw.achievements).filter(isRecord) as unknown as EarnedAchievement[],
    activity: asArray(raw.activity).filter(isRecord) as unknown as ActivityRecord[],
    attachments: attachments.filter(isRecord) as unknown as (Attachment & { data?: string })[],
    ...(Object.keys(scratchpads).length > 0 ? { scratchpads } : {}),
    ...(preferences ? { preferences } : {}),
    statistics: (isRecord(raw.statistics) ? raw.statistics : {}) as ExportBundle['statistics'],
  }

  return {
    valid: !issues.some((i) => i.level === 'error'),
    issues,
    bundle,
    summary: {
      workspaceName: typeof workspaceRaw.name === 'string' ? workspaceRaw.name : 'Imported workspace',
      tasks: bundle.tasks.length,
      projects: bundle.projects.length,
      goals: bundle.goals.length,
      habits: bundle.habits.length,
      attachments: bundle.attachments.length,
      attachmentsWithData,
      exportedAt: typeof raw.exportedAt === 'string' ? raw.exportedAt : null,
    },
  }
}

export function parseAndValidate(text: string): ValidationResult {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (e) {
    return {
      valid: false,
      issues: [{ path: '$', message: `File is not valid JSON: ${(e as Error).message}`, level: 'error' }],
      bundle: null,
      summary: null,
    }
  }
  return validateBundle(parsed)
}

/* ------------------------------------------------------------------ import -- */

export type ImportMode = 'new_workspace' | 'merge' | 'replace'

export interface ImportResult {
  workspaceId: ID
  workspaceName: string
  counts: Record<string, number>
  warnings: string[]
}

/**
 * Write a validated bundle into the database.
 *
 * - `new_workspace` (default, always safe): creates a fresh workspace.
 * - `merge`: adds the bundle's records into `targetWorkspaceId`, keeping existing data.
 * - `replace`: clears the target workspace's content first.
 *
 * All ids are remapped through a fresh id map, so importing the same file twice
 * produces two independent copies instead of silently overwriting anything.
 */
export async function importBundle(
  bundle: ExportBundle,
  mode: ImportMode = 'new_workspace',
  targetWorkspaceId?: ID,
): Promise<ImportResult> {
  const warnings: string[] = []
  const idMap = new Map<string, ID>()
  const remap = (oldId: string | null | undefined): ID | null => {
    if (!oldId) return null
    const existing = idMap.get(oldId)
    if (existing) return existing
    const fresh = newId()
    idMap.set(oldId, fresh)
    return fresh
  }

  let workspaceId: ID
  let workspaceName: string

  if (mode === 'new_workspace') {
    const source = bundle.workspace ?? {}
    const workspace = await workspaceRepo.create({
      name: (source.name || 'Imported workspace').slice(0, 80),
      description: source.description ?? '',
      color: source.color,
      icon: source.icon,
      isDemo: false,
      // Merge settings over defaults so a partial/old settings object cannot
      // produce a workspace with missing configuration, while ignoring any legacy AI keys.
      settings: {
        planning: { ...defaultWorkspaceSettings().planning, ...(source.settings?.planning ?? {}) },
        scoring: {
          weights: { ...defaultWorkspaceSettings().scoring.weights, ...(source.settings?.scoring?.weights ?? {}) },
          thresholds: {
            ...defaultWorkspaceSettings().scoring.thresholds,
            ...(source.settings?.scoring?.thresholds ?? {}),
          },
        },
        pomodoro: { ...defaultWorkspaceSettings().pomodoro, ...(source.settings?.pomodoro ?? {}) },
        activityRetentionDays:
          typeof source.settings?.activityRetentionDays === 'number' &&
          Number.isFinite(source.settings.activityRetentionDays)
            ? source.settings.activityRetentionDays
            : defaultWorkspaceSettings().activityRetentionDays,
      },
    })
    workspaceId = workspace.id
    workspaceName = workspace.name
  } else {
    if (!targetWorkspaceId) throw new Error('A target workspace is required for merge and replace.')
    const target = await workspaceRepo.get(targetWorkspaceId)
    if (!target) throw new Error('Target workspace no longer exists.')
    workspaceId = target.id
    workspaceName = target.name
    if (mode === 'replace') {
      await workspaceRepo.clearContent(workspaceId)
    }
  }

  // Pre-seed the id map so cross references resolve regardless of array order.
  for (const project of bundle.projects) if (project.id) remap(project.id)
  for (const task of bundle.tasks) if (task.id) remap(task.id)
  for (const goal of bundle.goals) if (goal.id) remap(goal.id)
  for (const habit of bundle.habits) if (habit.id) remap(habit.id)

  const milestoneIdMap = new Map<string, ID>()
  const projects: Project[] = bundle.projects.map((p) => {
    const nextProjectId = remap(p.id) ?? newId()
    const remappedMilestones = Array.isArray(p.milestones)
      ? p.milestones.map((m) => {
          const nextMid = newId()
          if (m?.id) milestoneIdMap.set(`${nextProjectId}:${m.id}`, nextMid)
          return {
            ...m,
            id: nextMid,
            ...(typeof m?.description === 'string' ? { description: m.description } : {}),
            ...(typeof m?.color === 'string' ? { color: m.color } : {}),
          }
        })
      : []
    const projectType = PROJECT_TYPES.includes(p.projectType) ? p.projectType : 'personal'
    return createProject(workspaceId, {
      ...p,
      id: nextProjectId,
      workspaceId,
      status: PROJECT_STATUSES.includes(p.status) ? p.status : 'active',
      priority: PRIORITIES.includes(p.priority) ? p.priority : 'medium',
      projectType,
      hasFinance: p.hasFinance !== undefined ? Boolean(p.hasFinance) : false,
      milestones: remappedMilestones,
      tags: Array.isArray(p.tags) ? p.tags : [],
    })
  })

  const knownProjectIds = new Set(projects.map((p) => p.id))

  const projectInstallments: ProjectInstallment[] = (bundle.projectInstallments ?? [])
    .map((inst) => {
      const mappedProject = inst.projectId ? idMap.get(inst.projectId) : null
      if (!mappedProject || !knownProjectIds.has(mappedProject)) return null
      const mappedMilestone = inst.milestoneId
        ? (milestoneIdMap.get(`${mappedProject}:${inst.milestoneId}`) ?? null)
        : null
      const amt = Math.max(0, Math.round(Number(inst.amount ?? 0)))
      return {
        id: newId(),
        workspaceId,
        projectId: mappedProject,
        title: typeof inst.title === 'string' && inst.title.trim() ? inst.title.trim() : 'Installment',
        amount: Number.isSafeInteger(amt) ? amt : 0,
        dueDate: typeof inst.dueDate === 'string' ? inst.dueDate : null,
        status: INSTALLMENT_STATUSES.includes(inst.status) ? inst.status : 'pending',
        receivedAt: typeof inst.receivedAt === 'string' ? inst.receivedAt : null,
        milestoneId: mappedMilestone,
        note: typeof inst.note === 'string' ? inst.note : '',
        order: Number.isFinite(inst.order) ? inst.order : 0,
        createdAt: typeof inst.createdAt === 'string' ? inst.createdAt : nowISO(),
        updatedAt: typeof inst.updatedAt === 'string' ? inst.updatedAt : nowISO(),
      } satisfies ProjectInstallment
    })
    .filter((x): x is ProjectInstallment => x !== null)

  const projectExpenses: ProjectExpense[] = (bundle.projectExpenses ?? [])
    .map((exp) => {
      const mappedProject = exp.projectId ? idMap.get(exp.projectId) : null
      if (!mappedProject || !knownProjectIds.has(mappedProject)) return null
      const amt = Math.max(0, Math.round(Number(exp.amount ?? 0)))
      return {
        id: newId(),
        workspaceId,
        projectId: mappedProject,
        amount: Number.isSafeInteger(amt) ? amt : 0,
        date: typeof exp.date === 'string' ? exp.date : nowISO(),
        description: typeof exp.description === 'string' ? exp.description : '',
        category: EXPENSE_CATEGORIES.includes(exp.category) ? exp.category : 'commute_misc',
        createdAt: typeof exp.createdAt === 'string' ? exp.createdAt : nowISO(),
        updatedAt: typeof exp.updatedAt === 'string' ? exp.updatedAt : nowISO(),
      } satisfies ProjectExpense
    })
    .filter((x): x is ProjectExpense => x !== null)

  const projectLinks: ProjectLink[] = (bundle.projectLinks ?? [])
    .map((lnk) => {
      const mappedProject = lnk.projectId ? idMap.get(lnk.projectId) : null
      if (!mappedProject || !knownProjectIds.has(mappedProject)) return null
      const safeUrl = typeof lnk.url === 'string' ? normalizeSafeHttpUrl(lnk.url) : null
      if (!safeUrl) return null
      const hostname = new URL(safeUrl).hostname
      return {
        id: newId(),
        workspaceId,
        projectId: mappedProject,
        title: typeof lnk.title === 'string' && lnk.title.trim() ? lnk.title.trim() : hostname,
        url: safeUrl,
        icon: PROJECT_LINK_ICONS.includes(lnk.icon) ? lnk.icon : 'globe',
        order: Number.isFinite(lnk.order) ? lnk.order : 0,
        createdAt: typeof lnk.createdAt === 'string' ? lnk.createdAt : nowISO(),
        updatedAt: typeof lnk.updatedAt === 'string' ? lnk.updatedAt : nowISO(),
      } satisfies ProjectLink
    })
    .filter((x): x is ProjectLink => x !== null)

  const projectNotes: ProjectNote[] = (bundle.projectNotes ?? [])
    .map((nt) => {
      const mappedProject = nt.projectId ? idMap.get(nt.projectId) : null
      if (!mappedProject || !knownProjectIds.has(mappedProject)) return null
      return {
        id: newId(),
        workspaceId,
        projectId: mappedProject,
        title: typeof nt.title === 'string' && nt.title.trim() ? nt.title.trim() : 'یادداشت',
        content: typeof nt.content === 'string' ? nt.content : '',
        noteType: PROJECT_NOTE_TYPES.includes(nt.noteType) ? nt.noteType : 'normal',
        noteDate: typeof nt.noteDate === 'string' ? nt.noteDate : nowISO(),
        pinned: Boolean(nt.pinned),
        createdAt: typeof nt.createdAt === 'string' ? nt.createdAt : nowISO(),
        updatedAt: typeof nt.updatedAt === 'string' ? nt.updatedAt : nowISO(),
      } satisfies ProjectNote
    })
    .filter((x): x is ProjectNote => x !== null)

  const habits: Habit[] = bundle.habits.map((h) =>
    createHabit(workspaceId, {
      ...h,
      id: remap(h.id) ?? newId(),
      workspaceId,
      frequency: HABIT_FREQUENCIES.includes(h.frequency) ? h.frequency : 'daily',
      target: Number.isFinite(h.target) && h.target > 0 ? h.target : 1,
      weekDays: Array.isArray(h.weekDays) ? h.weekDays : [],
    }),
  )
  const knownHabitIds = new Set(habits.map((h) => h.id))
  const goals: Goal[] = bundle.goals.map((g) =>
    createGoal(workspaceId, {
      ...g,
      id: remap(g.id) ?? newId(),
      workspaceId,
      status: GOAL_STATUSES.includes(g.status) ? g.status : 'active',
      priority: PRIORITIES.includes(g.priority) ? g.priority : 'high',
      milestones: Array.isArray(g.milestones) ? g.milestones.map((m) => ({ ...m, id: newId() })) : [],
      linkedProjectIds: (Array.isArray(g.linkedProjectIds) ? g.linkedProjectIds : [])
        .map((id) => idMap.get(id))
        .filter((id): id is ID => Boolean(id) && knownProjectIds.has(id!)),
      linkedHabitIds: (Array.isArray(g.linkedHabitIds) ? g.linkedHabitIds : [])
        .map((id) => idMap.get(id))
        .filter((id): id is ID => Boolean(id) && knownHabitIds.has(id!)),
    }),
  )
  const knownGoalIds = new Set(goals.map((g) => g.id))

  const tasks: Task[] = bundle.tasks.map((t) => {
    const mappedProject = t.projectId ? idMap.get(t.projectId) : null
    const validProjectId = mappedProject && knownProjectIds.has(mappedProject) ? mappedProject : null
    const mappedMilestone =
      validProjectId && t.milestoneId
        ? (milestoneIdMap.get(`${validProjectId}:${t.milestoneId}`) ?? null)
        : null
    const mappedParent = t.parentTaskId ? idMap.get(t.parentTaskId) : null
    const mappedGoal = t.goalId ? idMap.get(t.goalId) : null
    return createTask(workspaceId, {
      ...t,
      id: remap(t.id) ?? newId(),
      workspaceId,
      title: typeof t.title === 'string' && t.title.trim() ? t.title : 'Untitled task',
      status: TASK_STATUSES.includes(t.status) ? t.status : 'inbox',
      priority: PRIORITIES.includes(t.priority) ? t.priority : 'medium',
      projectId: validProjectId,
      milestoneId: mappedMilestone,
      parentTaskId: mappedParent ?? null,
      goalId: mappedGoal && knownGoalIds.has(mappedGoal) ? mappedGoal : null,
      tags: Array.isArray(t.tags) ? t.tags : [],
      links: Array.isArray(t.links) ? t.links.map((l) => ({ ...l, id: newId() })) : [],
      dependencies: (Array.isArray(t.dependencies) ? t.dependencies : [])
        .map((id) => idMap.get(id))
        .filter((id): id is ID => Boolean(id)),
      actualDuration: Number.isFinite(t.actualDuration) ? t.actualDuration : 0,
      scoreWeight: Number.isFinite(t.scoreWeight) ? t.scoreWeight : 1,
      archived: Boolean(t.archived),
      recurrenceSourceId: t.recurrenceSourceId ? (idMap.get(t.recurrenceSourceId) ?? null) : null,
    })
  })
  const knownTaskIds = new Set(tasks.map((t) => t.id))
  // Drop parent links whose target did not survive.
  for (const task of tasks) {
    if (task.parentTaskId && !knownTaskIds.has(task.parentTaskId)) task.parentTaskId = null
    task.dependencies = task.dependencies.filter((d) => knownTaskIds.has(d))
  }

  const habitEntries: HabitEntry[] = bundle.habitEntries
    .map((e) => ({
      id: newId(),
      workspaceId,
      habitId: (e.habitId ? idMap.get(e.habitId) : null) ?? '',
      day: typeof e.day === 'string' ? e.day : '',
      count: Number.isFinite(e.count) ? e.count : 1,
      note: typeof e.note === 'string' ? e.note : '',
      createdAt: typeof e.createdAt === 'string' ? e.createdAt : nowISO(),
    }))
    .filter((e) => e.habitId && knownHabitIds.has(e.habitId) && /^\d{4}-\d{2}-\d{2}$/.test(e.day))

  const timeEntries: TimeEntry[] = bundle.timeEntries
    .map((e) => {
      const startTime = typeof e.startTime === 'string' ? e.startTime : nowISO()
      const mappedTask = e.taskId ? idMap.get(e.taskId) : null
      const mappedProject = e.projectId ? idMap.get(e.projectId) : null
      return {
        id: newId(),
        workspaceId,
        taskId: mappedTask && knownTaskIds.has(mappedTask) ? mappedTask : null,
        projectId: mappedProject && knownProjectIds.has(mappedProject) ? mappedProject : null,
        startTime,
        endTime: typeof e.endTime === 'string' ? e.endTime : startTime,
        duration: Number.isFinite(e.duration) && e.duration >= 0 ? e.duration : 0,
        sessionType: SESSION_TYPES.includes(e.sessionType) ? e.sessionType : 'focus',
        note: typeof e.note === 'string' ? e.note : '',
        day: typeof e.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(e.day) ? e.day : toDayKey(startTime),
        createdAt: typeof e.createdAt === 'string' ? e.createdAt : nowISO(),
      }
    })
    .filter((e) => e.duration >= 0)

  const focusSessions: FocusSession[] = bundle.focusSessions.map((s) => {
    const startTime = typeof s.startTime === 'string' ? s.startTime : nowISO()
    const mappedTask = s.taskId ? idMap.get(s.taskId) : null
    const mappedProject = s.projectId ? idMap.get(s.projectId) : null
    return {
      id: newId(),
      workspaceId,
      taskId: mappedTask && knownTaskIds.has(mappedTask) ? mappedTask : null,
      projectId: mappedProject && knownProjectIds.has(mappedProject) ? mappedProject : null,
      startTime,
      endTime: typeof s.endTime === 'string' ? s.endTime : startTime,
      duration: Number.isFinite(s.duration) && s.duration >= 0 ? s.duration : 0,
      mode: FOCUS_MODES.includes(s.mode) ? s.mode : 'pomodoro',
      pomodoroCycle: Number.isFinite(s.pomodoroCycle) ? s.pomodoroCycle : null,
      plannedDuration: Number.isFinite(s.plannedDuration) ? s.plannedDuration : 0,
      completed: Boolean(s.completed),
      interruptions: Number.isFinite(s.interruptions) ? s.interruptions : 0,
      reflection: s.reflection && FOCUS_REFLECTIONS.includes(s.reflection) ? s.reflection : null,
      day: typeof s.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s.day) ? s.day : toDayKey(startTime),
      createdAt: typeof s.createdAt === 'string' ? s.createdAt : nowISO(),
    }
  })

  const dailyReviews: DailyReview[] = bundle.dailyReviews
    .filter((r) => typeof r.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.day))
    .map((r) => ({
      id: newId(),
      workspaceId,
      day: r.day,
      score: Number.isFinite(r.score) ? r.score : 0,
      completedTaskIds: (Array.isArray(r.completedTaskIds) ? r.completedTaskIds : [])
        .map((id) => idMap.get(id))
        .filter((id): id is ID => Boolean(id)),
      incompleteTaskIds: (Array.isArray(r.incompleteTaskIds) ? r.incompleteTaskIds : [])
        .map((id) => idMap.get(id))
        .filter((id): id is ID => Boolean(id)),
      selfRating: Number.isFinite(r.selfRating) ? r.selfRating : null,
      wentWell: typeof r.wentWell === 'string' ? r.wentWell : '',
      blockers: typeof r.blockers === 'string' ? r.blockers : '',
      improve: typeof r.improve === 'string' ? r.improve : '',
      notes: typeof r.notes === 'string' ? r.notes : '',
      createdAt: typeof r.createdAt === 'string' ? r.createdAt : nowISO(),
      updatedAt: nowISO(),
    }))

  const weeklyReviews: WeeklyReview[] = bundle.weeklyReviews
    .filter((r) => typeof r.weekStart === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.weekStart))
    .map((r) => ({
      id: newId(),
      workspaceId,
      weekStart: r.weekStart,
      score: Number.isFinite(r.score) ? r.score : 0,
      completionRate: Number.isFinite(r.completionRate) ? r.completionRate : 0,
      focusMinutes: Number.isFinite(r.focusMinutes) ? r.focusMinutes : 0,
      bestDay: typeof r.bestDay === 'string' ? r.bestDay : null,
      weakestDay: typeof r.weakestDay === 'string' ? r.weakestDay : null,
      highlights: typeof r.highlights === 'string' ? r.highlights : '',
      challenges: typeof r.challenges === 'string' ? r.challenges : '',
      nextWeekFocus: typeof r.nextWeekFocus === 'string' ? r.nextWeekFocus : '',
      notes: typeof r.notes === 'string' ? r.notes : '',
      aiAnalysis: typeof r.aiAnalysis === 'string' ? r.aiAnalysis : null,
      createdAt: typeof r.createdAt === 'string' ? r.createdAt : nowISO(),
      updatedAt: nowISO(),
    }))

  const achievements: EarnedAchievement[] = bundle.achievements
    .filter((a) => typeof a.achievementKey === 'string')
    .map((a) => ({
      id: newId(),
      workspaceId,
      achievementKey: a.achievementKey,
      earnedAt: typeof a.earnedAt === 'string' ? a.earnedAt : nowISO(),
      value: Number.isFinite(a.value) ? a.value : 0,
    }))

  const activity: ActivityRecord[] = bundle.activity
    .filter((a) => typeof a.summary === 'string')
    .map((a) => {
      const createdAt = typeof a.createdAt === 'string' ? a.createdAt : nowISO()
      return {
        id: newId(),
        workspaceId,
        type: ACTIVITY_TYPES.includes(a.type) ? a.type : 'task_updated',
        entityKind: a.entityKind ?? 'task',
        entityId: (a.entityId ? idMap.get(a.entityId) : null) ?? a.entityId ?? newId(),
        summary: a.summary,
        meta: typeof a.meta === 'object' && a.meta !== null ? a.meta : {},
        createdAt,
        day: typeof a.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(a.day) ? a.day : toDayKey(createdAt),
      }
    })

  // Attachments: restore bytes when present, otherwise keep the metadata and say so.
  const attachmentRows: Attachment[] = []
  const blobRows: { key: string; workspaceId: ID; blob: Blob }[] = []
  let restoredBytes = 0
  let metadataOnly = 0

  for (const a of bundle.attachments) {
    const mappedTask = a.taskId ? idMap.get(a.taskId) : null
    const mappedProject = a.projectId ? idMap.get(a.projectId) : null
    const id = newId()
    if (a.data) {
      try {
        const blob = base64ToBlob(a.data, a.mimeType || 'application/octet-stream')
        const blobKey = `blob-${id}`
        blobRows.push({ key: blobKey, workspaceId, blob })
        attachmentRows.push({
          id,
          workspaceId,
          taskId: mappedTask && knownTaskIds.has(mappedTask) ? mappedTask : null,
          projectId: mappedProject && knownProjectIds.has(mappedProject) ? mappedProject : null,
          filename: a.filename || 'file',
          mimeType: a.mimeType || 'application/octet-stream',
          size: blob.size,
          storage: 'indexeddb',
          blobKey,
          filePath: null,
          clientVisible: Boolean(a.clientVisible),
          createdAt: a.createdAt || nowISO(),
        })
        restoredBytes += blob.size
        continue
      } catch {
        warnings.push(`Attachment “${a.filename}” had unreadable embedded data and was imported as metadata only.`)
      }
    }
    metadataOnly++
    attachmentRows.push({
      id,
      workspaceId,
      taskId: mappedTask && knownTaskIds.has(mappedTask) ? mappedTask : null,
      projectId: mappedProject && knownProjectIds.has(mappedProject) ? mappedProject : null,
      filename: a.filename || 'file',
      mimeType: a.mimeType || 'application/octet-stream',
      size: Number.isFinite(a.size) ? a.size : 0,
      storage: a.storage === 'filesystem' ? 'filesystem' : 'indexeddb',
      blobKey: null,
      filePath: a.filePath ?? null,
      clientVisible: Boolean(a.clientVisible),
      createdAt: a.createdAt || nowISO(),
    })
  }

  if (metadataOnly > 0) {
    warnings.push(
      `${metadataOnly} attachment${metadataOnly === 1 ? '' : 's'} imported as metadata only — the file contents were not in the export. Re-attach them from the task view.`,
    )
  }

  if (isServerStorage()) {
    const ws = encodeURIComponent(workspaceId)

    await runBatched(
      [
        ...projects.map((p) => () => apiPost(`/api/workspaces/${ws}/projects`, p)),
        ...habits.map((h) => () => apiPost(`/api/workspaces/${ws}/habits`, h)),
        ...goals.map((g) => () => apiPost(`/api/workspaces/${ws}/goals`, g)),
      ],
      (fn) => fn(),
    )

    await runBatched(
      [
        ...projectInstallments.map((inst) => () =>
          apiPost(`/api/workspaces/${ws}/projects/${encodeURIComponent(inst.projectId)}/installments`, inst),
        ),
        ...projectExpenses.map((exp) => () =>
          apiPost(`/api/workspaces/${ws}/projects/${encodeURIComponent(exp.projectId)}/expenses`, exp),
        ),
        ...projectLinks.map((lnk) => () =>
          apiPost(`/api/workspaces/${ws}/projects/${encodeURIComponent(lnk.projectId)}/links`, lnk),
        ),
        ...projectNotes.map((nt) => () =>
          apiPost(`/api/workspaces/${ws}/projects/${encodeURIComponent(nt.projectId)}/notes`, nt),
        ),
      ],
      (fn) => fn(),
    )

    // Insert tasks in parent-before-child order to respect SQLite foreign keys.
    const taskDepth = new Map<ID, number>()
    const taskMap = new Map(tasks.map((t) => [t.id, t]))
    const computeDepth = (task: Task): number => {
      const cached = taskDepth.get(task.id)
      if (cached !== undefined) return cached
      let d = 0
      let cur: Task | undefined = task
      const seen = new Set<ID>()
      while (cur?.parentTaskId && !seen.has(cur.id)) {
        seen.add(cur.id)
        const parent = taskMap.get(cur.parentTaskId)
        if (!parent) break
        d++
        cur = parent
      }
      taskDepth.set(task.id, d)
      return d
    }
    const maxDepth = tasks.reduce((mx, t) => Math.max(mx, computeDepth(t)), 0)
    for (let depth = 0; depth <= maxDepth; depth++) {
      const layer = tasks.filter((t) => computeDepth(t) === depth)
      await runBatched(layer, (t) => apiPost(`/api/workspaces/${ws}/tasks`, t))
    }

    await runBatched(habitEntries, (he) => apiPost(`/api/workspaces/${ws}/habit-entries`, he))
    await runBatched(timeEntries, (te) => apiPost(`/api/workspaces/${ws}/time-entries`, te))
    await runBatched(focusSessions, (fs) => apiPost(`/api/workspaces/${ws}/focus-sessions`, fs))
    await runBatched(dailyReviews, (dr) =>
      apiPut(`/api/workspaces/${ws}/daily-reviews/${encodeURIComponent(dr.day)}`, dr),
    )
    await runBatched(weeklyReviews, (wr) =>
      apiPut(`/api/workspaces/${ws}/weekly-reviews/${encodeURIComponent(wr.weekStart)}`, wr),
    )
    await runBatched(achievements, (ach) =>
      apiPost(`/api/workspaces/${ws}/achievements`, {
        achievementKey: ach.achievementKey,
        value: ach.value,
        title: ach.achievementKey,
      }),
    )
    await runBatched(activity, (act) => apiPost(`/api/workspaces/${ws}/activity`, act))

    for (let i = 0; i < attachmentRows.length; i++) {
      const att = attachmentRows[i]
      const blobRow = blobRows.find((b) => b.key === att.blobKey)
      if (blobRow) {
        await uploadAttachment(workspaceId, {
          id: att.id,
          taskId: att.taskId,
          projectId: att.projectId,
          clientVisible: att.clientVisible,
          filename: att.filename,
          mimeType: att.mimeType,
          data: blobRow.blob,
        })
      }
    }
  } else {
    // Single transaction: either the whole workspace lands or nothing does.
    await db.transaction(
      'rw',
      [
        db.projects,
        db.projectInstallments,
        db.projectExpenses,
        db.projectLinks,
        db.projectNotes,
        db.tasks,
        db.goals,
        db.habits,
        db.habitEntries,
        db.timeEntries,
        db.focusSessions,
        db.dailyReviews,
        db.weeklyReviews,
        db.achievements,
        db.activity,
        db.attachments,
        db.blobs,
      ],
      async () => {
        if (projects.length) await db.projects.bulkAdd(projects)
        if (projectInstallments.length) await db.projectInstallments.bulkAdd(projectInstallments)
        if (projectExpenses.length) await db.projectExpenses.bulkAdd(projectExpenses)
        if (projectLinks.length) await db.projectLinks.bulkAdd(projectLinks)
        if (projectNotes.length) await db.projectNotes.bulkAdd(projectNotes)
        if (tasks.length) await db.tasks.bulkAdd(tasks)
        if (goals.length) await db.goals.bulkAdd(goals)
        if (habits.length) await db.habits.bulkAdd(habits)
        if (habitEntries.length) await db.habitEntries.bulkAdd(habitEntries)
        if (timeEntries.length) await db.timeEntries.bulkAdd(timeEntries)
        if (focusSessions.length) await db.focusSessions.bulkAdd(focusSessions)
        if (dailyReviews.length) await db.dailyReviews.bulkAdd(dailyReviews)
        if (weeklyReviews.length) await db.weeklyReviews.bulkAdd(weeklyReviews)
        if (achievements.length) await db.achievements.bulkAdd(achievements)
        if (activity.length) await db.activity.bulkAdd(activity)
        if (attachmentRows.length) await db.attachments.bulkAdd(attachmentRows)
        if (blobRows.length) await db.blobs.bulkAdd(blobRows)
      },
    )
  }

  await logActivity(
    workspaceId,
    'data_imported',
    'workspace',
    workspaceId,
    `Imported ${tasks.length} task(s), ${projects.length} project(s) from a ${bundle.appName} export`,
    { mode, restoredBytes },
  )

  // Restore workspace daily scratchpads in localStorage
  if (typeof localStorage !== 'undefined') {
    try {
      const prefix = `flowos_scratchpad_${workspaceId}_`
      if (mode === 'replace') {
        const toRemove: string[] = []
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i)
          if (k && k.startsWith(prefix)) toRemove.push(k)
        }
        for (const k of toRemove) localStorage.removeItem(k)
      }
      if (bundle.scratchpads) {
        for (const [dayKey, text] of Object.entries(bundle.scratchpads)) {
          if (!/^\d{4}-\d{2}-\d{2}$/.test(dayKey) || typeof text !== 'string') continue
          const targetKey = `${prefix}${dayKey}`
          if (mode === 'merge' && localStorage.getItem(targetKey)) continue
          localStorage.setItem(targetKey, text)
        }
      }
    } catch {
      // Ignore storage access errors
    }
  }

  // Restore UI preferences when creating a new workspace or replacing an existing one
  if ((mode === 'new_workspace' || mode === 'replace') && bundle.preferences) {
    const prefs = bundle.preferences
    if (prefs.language === 'en' || prefs.language === 'fa') {
      useI18n.getState().setLanguage(prefs.language)
    }
    if (prefs.appearance) {
      const appStore = useAppearance.getState()
      appStore.setTheme(prefs.appearance.theme)
      appStore.setAccent(prefs.appearance.accent)
      appStore.setReducedMotion(prefs.appearance.reducedMotion)
      appStore.setHighPerformance(prefs.appearance.highPerformance)
      appStore.setFontSize(prefs.appearance.fontSize)
    }
  }

  return {
    workspaceId,
    workspaceName,
    counts: {
      projects: projects.length,
      projectInstallments: projectInstallments.length,
      projectExpenses: projectExpenses.length,
      projectLinks: projectLinks.length,
      projectNotes: projectNotes.length,
      tasks: tasks.length,
      goals: goals.length,
      habits: habits.length,
      habitEntries: habitEntries.length,
      timeEntries: timeEntries.length,
      focusSessions: focusSessions.length,
      dailyReviews: dailyReviews.length,
      weeklyReviews: weeklyReviews.length,
      achievements: achievements.length,
      attachments: attachmentRows.length,
    },
    warnings,
  }
}

/** Filename for an export/backup, safe on every OS. */
export function exportFilename(workspaceName: string, kind: 'export' | 'backup' = 'export'): string {
  const slug = workspaceName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '')
    .slice(0, 40) || 'workspace'
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')
  return `flow-${slug}-${kind}-${stamp}.json`
}
