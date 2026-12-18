import { taskStatusLabel, priorityLabel } from '@/i18n'
import { PRIORITIES, TASK_STATUSES, type ID, type Project, type Task } from '@/types'
import { formatDate, formatDuration } from '@/utils/date'
import { toPersianDigits } from '@/utils/jalali'

export type TaskTableColumnId =
  | 'select'
  | 'done'
  | 'title'
  | 'subtasks'
  | 'status'
  | 'priority'
  | 'project'
  | 'dueDate'
  | 'tags'
  | 'estimate'
  | 'actions'

export interface ColumnSpec {
  minWidth: number
  maxWidth: number
  initialMaxWidth: number
  defaultWidth: number
}

export const TASK_TABLE_COLUMN_SPECS: Record<TaskTableColumnId, ColumnSpec> = {
  select: { minWidth: 38, maxWidth: 64, initialMaxWidth: 44, defaultWidth: 38 },
  done: { minWidth: 52, maxWidth: 96, initialMaxWidth: 64, defaultWidth: 56 },
  title: { minWidth: 180, maxWidth: 640, initialMaxWidth: 380, defaultWidth: 240 },
  subtasks: { minWidth: 150, maxWidth: 480, initialMaxWidth: 280, defaultWidth: 190 },
  // Safe minimum widths ensure labels like "زمان‌بندی‌شده", "صندوق ورودی", and "متوسط"/"Critical" never clip.
  status: { minWidth: 148, maxWidth: 260, initialMaxWidth: 190, defaultWidth: 152 },
  priority: { minWidth: 96, maxWidth: 190, initialMaxWidth: 130, defaultWidth: 102 },
  project: { minWidth: 110, maxWidth: 320, initialMaxWidth: 210, defaultWidth: 136 },
  dueDate: { minWidth: 98, maxWidth: 200, initialMaxWidth: 140, defaultWidth: 108 },
  tags: { minWidth: 100, maxWidth: 320, initialMaxWidth: 220, defaultWidth: 132 },
  estimate: { minWidth: 88, maxWidth: 180, initialMaxWidth: 130, defaultWidth: 94 },
  actions: { minWidth: 72, maxWidth: 140, initialMaxWidth: 96, defaultWidth: 76 },
}

export const ALL_TASK_TABLE_COLUMN_IDS: TaskTableColumnId[] = [
  'select',
  'done',
  'title',
  'subtasks',
  'status',
  'priority',
  'project',
  'dueDate',
  'tags',
  'estimate',
  'actions',
]

export const COLUMN_WIDTHS_STORAGE_PREFIX = 'flowos.taskTable.widths.'

export function getDefaultColumnWidths(): Record<TaskTableColumnId, number> {
  return {
    select: TASK_TABLE_COLUMN_SPECS.select.defaultWidth,
    done: TASK_TABLE_COLUMN_SPECS.done.defaultWidth,
    title: TASK_TABLE_COLUMN_SPECS.title.defaultWidth,
    subtasks: TASK_TABLE_COLUMN_SPECS.subtasks.defaultWidth,
    status: TASK_TABLE_COLUMN_SPECS.status.defaultWidth,
    priority: TASK_TABLE_COLUMN_SPECS.priority.defaultWidth,
    project: TASK_TABLE_COLUMN_SPECS.project.defaultWidth,
    dueDate: TASK_TABLE_COLUMN_SPECS.dueDate.defaultWidth,
    tags: TASK_TABLE_COLUMN_SPECS.tags.defaultWidth,
    estimate: TASK_TABLE_COLUMN_SPECS.estimate.defaultWidth,
    actions: TASK_TABLE_COLUMN_SPECS.actions.defaultWidth,
  }
}

export function clampColumnWidth(col: TaskTableColumnId, width: number, maxOverride?: number): number {
  const spec = TASK_TABLE_COLUMN_SPECS[col]
  const upper = maxOverride !== undefined ? Math.min(spec.maxWidth, maxOverride) : spec.maxWidth
  const rounded = Math.round(width)
  return Math.max(spec.minWidth, Math.min(upper, rounded))
}

export function loadSavedColumnWidths(
  storageKey: string,
): Partial<Record<TaskTableColumnId, number>> | null {
  try {
    const raw = localStorage.getItem(`${COLUMN_WIDTHS_STORAGE_PREFIX}${storageKey}`)
    if (!raw) return null
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
    const record = parsed as Record<string, unknown>
    const result: Partial<Record<TaskTableColumnId, number>> = {}
    for (const col of ALL_TASK_TABLE_COLUMN_IDS) {
      const val = record[col]
      if (typeof val === 'number' && Number.isFinite(val)) {
        result[col] = clampColumnWidth(col, val)
      }
    }
    return Object.keys(result).length > 0 ? result : null
  } catch {
    return null
  }
}

export function saveColumnWidths(
  storageKey: string,
  widths: Record<TaskTableColumnId, number>,
): void {
  try {
    localStorage.setItem(`${COLUMN_WIDTHS_STORAGE_PREFIX}${storageKey}`, JSON.stringify(widths))
  } catch {
    // Ignore storage errors (private browsing / quota exceeded)
  }
}

export function clearSavedColumnWidths(storageKey: string): void {
  try {
    localStorage.removeItem(`${COLUMN_WIDTHS_STORAGE_PREFIX}${storageKey}`)
  } catch {
    // Ignore storage errors
  }
}

let cachedMeasureCtx: CanvasRenderingContext2D | null | undefined

function getMeasureContext(): CanvasRenderingContext2D | null {
  if (cachedMeasureCtx !== undefined) return cachedMeasureCtx
  if (typeof document === 'undefined') {
    cachedMeasureCtx = null
    return null
  }
  try {
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d')
    if (ctx) {
      ctx.font =
        "500 12px Vazirmatn, ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif"
    }
    cachedMeasureCtx = ctx
  } catch {
    cachedMeasureCtx = null
  }
  return cachedMeasureCtx
}

/** Measures rendered width in px at 12px table font size with deterministic jsdom fallback. */
export function measureTextWidth(text: string): number {
  if (!text) return 0
  const ctx = getMeasureContext()
  if (ctx) {
    return Math.ceil(ctx.measureText(text).width)
  }
  let width = 0
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code === 32) width += 3.5
    else if (code > 127) width += 7.2
    else if (code >= 65 && code <= 90) width += 7.8
    else width += 6.5
  }
  return Math.ceil(width)
}

function formatDueDateLabel(iso: string, language: string): string {
  const formatted = formatDate(iso, 'yyyy/MM/dd')
  return language === 'fa' ? toPersianDigits(formatted) : formatted
}

export interface ColumnWidthMeasureContext {
  headers: Record<TaskTableColumnId, string>
  tasks: Task[]
  projectById: Map<ID, Project>
  subtasksByParent?: Map<ID, Task[]>
  language: string
  hasDelete: boolean
  formatSubtasksMore: (n: number) => string
}

const EMPTY_SUBTASKS: Task[] = []

/**
 * Computes the ideal Excel-like auto-fit width for a single column from its
 * header title and the longest current row content, clamped to [minWidth, maxWidth].
 */
export function computeColumnAutoFitWidth(
  col: TaskTableColumnId,
  ctx: ColumnWidthMeasureContext,
  maxOverride?: number,
): number {
  const headerText = ctx.headers[col] ?? ''
  const headerWidth = headerText ? measureTextWidth(headerText) + 26 : 0
  let contentMax = 0

  switch (col) {
    case 'select':
      contentMax = 38
      break

    case 'done':
      contentMax = 36
      break

    case 'title':
      for (const task of ctx.tasks) {
        const w = measureTextWidth(task.title) + 24
        if (w > contentMax) contentMax = w
      }
      break

    case 'subtasks':
      for (const task of ctx.tasks) {
        const subs = ctx.subtasksByParent?.get(task.id) ?? EMPTY_SUBTASKS
        for (const sub of subs.slice(0, 2)) {
          const w = measureTextWidth(sub.title) + 30
          if (w > contentMax) contentMax = w
        }
        if (subs.length > 2) {
          const moreW = measureTextWidth(ctx.formatSubtasksMore(subs.length - 2)) + 24
          if (moreW > contentMax) contentMax = moreW
        }
      }
      break

    case 'status':
      for (const status of TASK_STATUSES) {
        const w = measureTextWidth(taskStatusLabel(status)) + 52
        if (w > contentMax) contentMax = w
      }
      break

    case 'priority':
      for (const priority of PRIORITIES) {
        const w = measureTextWidth(priorityLabel(priority)) + 48
        if (w > contentMax) contentMax = w
      }
      break

    case 'project':
      for (const task of ctx.tasks) {
        if (!task.projectId) continue
        const proj = ctx.projectById.get(task.projectId)
        if (!proj) continue
        const w = measureTextWidth(proj.name) + 34
        if (w > contentMax) contentMax = w
      }
      break

    case 'dueDate':
      for (const task of ctx.tasks) {
        if (!task.dueDate) continue
        const w = measureTextWidth(formatDueDateLabel(task.dueDate, ctx.language)) + 24
        if (w > contentMax) contentMax = w
      }
      break

    case 'tags':
      for (const task of ctx.tasks) {
        if (task.tags.length === 0) continue
        let rowWidth = 20
        const shown = task.tags.slice(0, 2)
        for (let i = 0; i < shown.length; i++) {
          rowWidth += measureTextWidth(`#${shown[i]}`) + 18
          if (i > 0) rowWidth += 4
        }
        if (task.tags.length > 2) {
          rowWidth += 4 + measureTextWidth(`+${task.tags.length - 2}`) + 16
        }
        if (rowWidth > contentMax) contentMax = rowWidth
      }
      break

    case 'estimate':
      for (const task of ctx.tasks) {
        if (!task.estimatedDuration) continue
        const dur = formatDuration(task.estimatedDuration, { compact: true })
        const w = measureTextWidth(dur) + 24
        if (w > contentMax) contentMax = w
      }
      break

    case 'actions':
      contentMax = ctx.hasDelete ? 76 : 48
      break
  }

  return clampColumnWidth(col, Math.max(headerWidth, contentMax), maxOverride)
}

/**
 * Computes initial column widths from headers and current rows, then expands
 * `title` and `subtasks` to fill any remaining available container width.
 */
export function computeInitialColumnWidths(
  visibleColumns: TaskTableColumnId[],
  ctx: ColumnWidthMeasureContext,
  availableContainerWidth = 0,
): Record<TaskTableColumnId, number> {
  const widths = getDefaultColumnWidths()

  for (const col of visibleColumns) {
    const spec = TASK_TABLE_COLUMN_SPECS[col]
    widths[col] = computeColumnAutoFitWidth(col, ctx, spec.initialMaxWidth)
  }

  if (availableContainerWidth > 0) {
    const currentTotal = visibleColumns.reduce((sum, col) => sum + widths[col], 0)
    const extra = availableContainerWidth - currentTotal
    if (extra > 0) {
      const hasSubtasks = visibleColumns.includes('subtasks')
      if (hasSubtasks) {
        const titleShare = Math.round(extra * 0.6)
        const subtasksShare = extra - titleShare
        const nextTitle = clampColumnWidth('title', widths.title + titleShare)
        const titleUsed = nextTitle - widths.title
        const nextSubtasks = clampColumnWidth(
          'subtasks',
          widths.subtasks + subtasksShare + Math.max(0, titleShare - titleUsed),
        )
        const subtasksUsed = nextSubtasks - widths.subtasks
        widths.title = clampColumnWidth(
          'title',
          nextTitle + Math.max(0, extra - titleUsed - subtasksUsed),
        )
        widths.subtasks = nextSubtasks
      } else if (visibleColumns.includes('title')) {
        widths.title = clampColumnWidth('title', widths.title + extra)
      }
    }
  }

  return widths
}
