import { ArrowCounterClockwise, CalendarDots, CaretDown, PencilSimple, Trash } from '@phosphor-icons/react'
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react'
import {
  clearSavedColumnWidths,
  clampColumnWidth,
  computeColumnAutoFitWidth,
  computeInitialColumnWidths,
  loadSavedColumnWidths,
  saveColumnWidths,
  TASK_TABLE_COLUMN_SPECS,
  type ColumnWidthMeasureContext,
  type TaskTableColumnId,
} from '@/components/tasks/taskTableColumns'
import { Badge, IconButton, Select, TagBadge } from '@/components/ui'
import { CLOSED_TASK_STATUSES, PRIORITY_CLASS, TASK_STATUS_CLASS } from '@/config/constants'
import { priorityLabel, taskStatusLabel, useI18n, useT } from '@/i18n'
import { isTaskOverdue } from '@/services/progress'
import {
  PRIORITIES,
  TASK_STATUSES,
  type ID,
  type Priority,
  type Project,
  type Task,
  type TaskStatus,
} from '@/types'
import { cn } from '@/utils/cn'
import { formatDate, formatDuration } from '@/utils/date'
import { toPersianDigits } from '@/utils/jalali'

const EMPTY_SUBTASKS: Task[] = []
const MAX_VISIBLE_SUBTASKS = 2
const STATUS_SAFE_MIN_WIDTH = 148
const PRIORITY_SAFE_MIN_WIDTH = 96

const FLEX_COLUMN_WEIGHTS: Partial<Record<TaskTableColumnId, number>> = {
  title: 5,
  subtasks: 3,
  tags: 2,
}

/**
 * Computes initial column widths and distributes any extra container width across
 * flexible columns (title, subtasks, tags) so the table fills 100% of its card width
 * while keeping safe minimums for status and priority selectors.
 */
function computeBalancedInitialColumnWidths(
  visibleColumns: TaskTableColumnId[],
  context: ColumnWidthMeasureContext,
  containerWidth: number,
): Record<TaskTableColumnId, number> {
  const widths = { ...computeInitialColumnWidths(visibleColumns, context, containerWidth) }

  if (visibleColumns.includes('status')) {
    widths.status = Math.max(
      widths.status,
      TASK_TABLE_COLUMN_SPECS.status.minWidth,
      STATUS_SAFE_MIN_WIDTH,
    )
  }
  if (visibleColumns.includes('priority')) {
    widths.priority = Math.max(
      widths.priority,
      TASK_TABLE_COLUMN_SPECS.priority.minWidth,
      PRIORITY_SAFE_MIN_WIDTH,
    )
  }

  if (containerWidth <= 0) return widths

  const currentTotal = visibleColumns.reduce((sum, col) => sum + widths[col], 0)
  let remaining = containerWidth - currentTotal
  if (remaining <= 0) return widths

  const flexCols = visibleColumns.filter((col) => (FLEX_COLUMN_WEIGHTS[col] ?? 0) > 0)
  if (flexCols.length === 0) return widths

  const totalWeight = flexCols.reduce((sum, col) => sum + (FLEX_COLUMN_WEIGHTS[col] ?? 0), 0)
  if (totalWeight <= 0) return widths

  // Phase 1: fill up to each flexible column's spec maxWidth proportionally
  let phase1Used = 0
  for (const col of flexCols) {
    const weight = FLEX_COLUMN_WEIGHTS[col] ?? 0
    const room = Math.max(0, TASK_TABLE_COLUMN_SPECS[col].maxWidth - widths[col])
    if (room <= 0) continue
    const share = Math.min(room, Math.floor((remaining * weight) / totalWeight))
    if (share > 0) {
      widths[col] += share
      phase1Used += share
    }
  }
  remaining -= phase1Used

  // Phase 2: distribute any leftover space across flexible columns so total === containerWidth
  if (remaining > 0) {
    let phase2Used = 0
    for (const col of flexCols) {
      const weight = FLEX_COLUMN_WEIGHTS[col] ?? 0
      const share = Math.floor((remaining * weight) / totalWeight)
      if (share > 0) {
        widths[col] += share
        phase2Used += share
      }
    }
    const roundingRemainder = remaining - phase2Used
    if (roundingRemainder > 0) {
      const primaryCol = flexCols.includes('title') ? 'title' : flexCols[0]
      widths[primaryCol] += roundingRemainder
    }
  }

  return widths
}

function formatDueDate(iso: string, language: string) {
  const formatted = formatDate(iso, 'yyyy/MM/dd')
  return language === 'fa' ? toPersianDigits(formatted) : formatted
}

function formatCount(n: number, language: string): string {
  return language === 'fa' ? toPersianDigits(n) : String(n)
}

export interface TaskTableGroup {
  key: string
  label: string
  color?: string | null
  count: number
  tasks: Task[]
  description?: string | null
  dueDate?: string | null
  isOverdue?: boolean
  progress?: { done: number; total: number; percent: number } | null
  onEditGroup?: () => void
  editGroupLabel?: string
  droppable?: boolean
}

export interface TaskTableViewProps {
  groups: TaskTableGroup[]
  storageKey?: string
  toolbarStart?: ReactNode
  collapsedGroups?: Set<string>
  onToggleGroupCollapse?: (key: string) => void
  onDropTaskToGroup?: (taskId: ID, targetGroupKey: string) => void | Promise<void>
  emptyDropHint?: string
  projectById: Map<ID, Project>
  metadataCounts?: {
    subtasks: Map<ID, { total: number; completed: number }>
    attachments: Map<ID, number>
  }
  subtasksByParent?: Map<ID, Task[]>
  selectedIds?: Set<ID>
  onSelectChange?: (task: Task, selected: boolean) => void
  hideProjectColumn?: boolean
  compact?: boolean
  hideResetToolbar?: boolean
  resetTrigger?: number
  onToggle: (task: Task) => void
  onStatusChange: (task: Task, status: TaskStatus) => void
  onPriorityChange: (task: Task, priority: Priority) => void
  onOpen: (task: Task) => void
  onDelete?: (task: Task) => void
}

type FlatTableRow =
  | { kind: 'group'; key: string; group: TaskTableGroup; isCollapsed: boolean }
  | { kind: 'empty'; key: string; group: TaskTableGroup }
  | { kind: 'task'; key: string; groupKey: string; task: Task }

/**
 * Unified Excel-like tabular task view with fixed-locked resizable columns,
 * RTL-aware column dragging, double-click auto-fit, per-page localStorage persistence,
 * sticky opaque header, single scroll flow, and milestone group headers with D&D.
 */
export function TaskTableView({
  groups,
  storageKey = 'default',
  toolbarStart,
  collapsedGroups,
  onToggleGroupCollapse,
  onDropTaskToGroup,
  emptyDropHint,
  projectById,
  metadataCounts: _metadataCounts,
  subtasksByParent,
  selectedIds,
  onSelectChange,
  hideProjectColumn = false,
  compact = false,
  hideResetToolbar = false,
  resetTrigger,
  onToggle,
  onStatusChange,
  onPriorityChange,
  onOpen,
  onDelete,
}: TaskTableViewProps) {
  const t = useT()
  const language = useI18n((s) => s.language)
  const [internalCollapsedGroups, setInternalCollapsedGroups] = useState<Set<string>>(new Set())
  const effectiveCollapsedGroups = collapsedGroups ?? internalCollapsedGroups
  const handleToggleGroupCollapse = useCallback(
    (key: string) => {
      if (onToggleGroupCollapse) {
        onToggleGroupCollapse(key)
        return
      }
      setInternalCollapsedGroups((prev) => {
        const next = new Set(prev)
        if (next.has(key)) next.delete(key)
        else next.add(key)
        return next
      })
    },
    [onToggleGroupCollapse],
  )

  const showBulkSelect = Boolean(onSelectChange)
  const showSubtasksColumn = !compact
  const showProjectColumn = !hideProjectColumn
  const showTagsColumn = !compact

  const visibleColumns = useMemo<TaskTableColumnId[]>(() => {
    const cols: TaskTableColumnId[] = []
    if (showBulkSelect) cols.push('select')
    cols.push('done', 'title')
    if (showSubtasksColumn) cols.push('subtasks')
    cols.push('status', 'priority')
    if (showProjectColumn) cols.push('project')
    cols.push('dueDate')
    if (showTagsColumn) cols.push('tags')
    cols.push('estimate', 'actions')
    return cols
  }, [showBulkSelect, showSubtasksColumn, showProjectColumn, showTagsColumn])

  const colCount = visibleColumns.length

  const headers = useMemo<Record<TaskTableColumnId, string>>(
    () => ({
      select: t('bulkSelectAll'),
      done: t('tasksTableColDone'),
      title: t('tasksTableColTitle'),
      subtasks: t('tasksTableColSubtasks'),
      status: t('tasksTableColStatus'),
      priority: t('tasksTableColPriority'),
      project: t('tasksTableColProject'),
      dueDate: t('tasksTableColDueDate'),
      tags: t('tasksTableColTags'),
      estimate: t('tasksTableColEstimate'),
      actions: t('tasksTableColActions'),
    }),
    [t],
  )

  const allGroupTasks = useMemo(() => {
    const list: Task[] = []
    for (const g of groups) {
      for (const item of g.tasks) list.push(item)
    }
    return list
  }, [groups])

  const measureContext = useMemo<ColumnWidthMeasureContext>(
    () => ({
      headers,
      tasks: allGroupTasks,
      projectById,
      subtasksByParent,
      language,
      hasDelete: Boolean(onDelete),
      formatSubtasksMore: (n: number) =>
        t('tasksSubtasksMore', { n: formatCount(n, language) }),
    }),
    [headers, allGroupTasks, projectById, subtasksByParent, language, onDelete, t],
  )

  const measureContextRef = useRef(measureContext)
  measureContextRef.current = measureContext

  const visibleColumnsRef = useRef(visibleColumns)
  visibleColumnsRef.current = visibleColumns

  const scrollContainerRef = useRef<HTMLDivElement>(null)
  const [containerWidth, setContainerWidth] = useState(0)
  const [resizingCol, setResizingCol] = useState<TaskTableColumnId | null>(null)
  const resizeCleanupRef = useRef<(() => void) | null>(null)
  const initialLockedRef = useRef(false)
  const prevStorageKeyRef = useRef(storageKey)
  const prevResetTriggerRef = useRef(resetTrigger)

  const [columnWidths, setColumnWidths] = useState<Record<TaskTableColumnId, number>>(() => {
    const computed = computeBalancedInitialColumnWidths(visibleColumns, measureContext, 0)
    const saved = loadSavedColumnWidths(storageKey)
    if (saved) {
      initialLockedRef.current = true
      return { ...computed, ...saved }
    }
    return computed
  })

  const columnWidthsRef = useRef(columnWidths)
  columnWidthsRef.current = columnWidths

  // Sync when storageKey changes
  useEffect(() => {
    if (prevStorageKeyRef.current === storageKey) return
    prevStorageKeyRef.current = storageKey
    const saved = loadSavedColumnWidths(storageKey)
    if (saved) {
      initialLockedRef.current = true
      setColumnWidths((prev) => ({ ...prev, ...saved }))
    } else {
      initialLockedRef.current = false
      const width = scrollContainerRef.current?.clientWidth ?? 0
      const fresh = computeBalancedInitialColumnWidths(
        visibleColumnsRef.current,
        measureContextRef.current,
        width,
      )
      setColumnWidths(fresh)
      if (width > 0) initialLockedRef.current = true
    }
  }, [storageKey])

  // Lock initial widths once container width is measurable (if no saved widths exist)
  useLayoutEffect(() => {
    const el = scrollContainerRef.current
    if (!el) return
    const width = el.clientWidth
    if (width > 0) {
      setContainerWidth(width)
      if (!initialLockedRef.current) {
        const saved = loadSavedColumnWidths(storageKey)
        if (!saved) {
          setColumnWidths(
            computeBalancedInitialColumnWidths(
              visibleColumnsRef.current,
              measureContextRef.current,
              width,
            ),
          )
        }
        initialLockedRef.current = true
      }
    }
  }, [storageKey])

  // Track container width changes for horizontal overflow detection without mutating locked column widths
  useEffect(() => {
    const el = scrollContainerRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const nextW = Math.round(entry.contentRect.width || el.clientWidth)
        setContainerWidth((prev) => (prev === nextW ? prev : nextW))
        if (nextW > 0 && !initialLockedRef.current) {
          const saved = loadSavedColumnWidths(storageKey)
          if (!saved) {
            setColumnWidths(
              computeBalancedInitialColumnWidths(
                visibleColumnsRef.current,
                measureContextRef.current,
                nextW,
              ),
            )
          }
          initialLockedRef.current = true
        }
      }
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [storageKey])

  // Clean up any active column resize listeners if unmounted mid-drag
  useEffect(() => {
    return () => {
      resizeCleanupRef.current?.()
    }
  }, [])

  const handleColumnResizeStart = useCallback(
    (col: TaskTableColumnId, event: ReactPointerEvent<HTMLDivElement>) => {
      if (event.button !== 0) return
      event.preventDefault()
      event.stopPropagation()

      resizeCleanupRef.current?.()

      const startX = event.clientX
      const startWidth = columnWidthsRef.current[col]
      const containerEl = scrollContainerRef.current
      const isRtl =
        document.documentElement.dir === 'rtl' ||
        (containerEl ? getComputedStyle(containerEl).direction === 'rtl' : false)

      let latestWidths = columnWidthsRef.current
      setResizingCol(col)

      const onPointerMove = (moveEvent: PointerEvent) => {
        const delta = isRtl ? startX - moveEvent.clientX : moveEvent.clientX - startX
        const nextWidth = clampColumnWidth(col, startWidth + delta)
        if (latestWidths[col] === nextWidth) return
        latestWidths = { ...latestWidths, [col]: nextWidth }
        columnWidthsRef.current = latestWidths
        setColumnWidths(latestWidths)
      }

      const cleanup = () => {
        window.removeEventListener('pointermove', onPointerMove)
        window.removeEventListener('pointerup', onPointerUp)
        window.removeEventListener('pointercancel', onPointerUp)
        resizeCleanupRef.current = null
        setResizingCol(null)
      }

      const onPointerUp = () => {
        cleanup()
        initialLockedRef.current = true
        saveColumnWidths(storageKey, latestWidths)
      }

      resizeCleanupRef.current = cleanup
      window.addEventListener('pointermove', onPointerMove)
      window.addEventListener('pointerup', onPointerUp)
      window.addEventListener('pointercancel', onPointerUp)
    },
    [storageKey],
  )

  const handleColumnAutoFit = useCallback(
    (col: TaskTableColumnId, event: React.MouseEvent<HTMLDivElement>) => {
      event.preventDefault()
      event.stopPropagation()
      const fitted = computeColumnAutoFitWidth(col, measureContextRef.current)
      const nextWidths = { ...columnWidthsRef.current, [col]: fitted }
      columnWidthsRef.current = nextWidths
      initialLockedRef.current = true
      setColumnWidths(nextWidths)
      saveColumnWidths(storageKey, nextWidths)
    },
    [storageKey],
  )

  const handleResetColumnWidths = useCallback(() => {
    clearSavedColumnWidths(storageKey)
    const width = scrollContainerRef.current?.clientWidth ?? 0
    const fresh = computeBalancedInitialColumnWidths(
      visibleColumnsRef.current,
      measureContextRef.current,
      width,
    )
    columnWidthsRef.current = fresh
    initialLockedRef.current = true
    setColumnWidths(fresh)
  }, [storageKey])

  useEffect(() => {
    if (resetTrigger === undefined || prevResetTriggerRef.current === resetTrigger) return
    prevResetTriggerRef.current = resetTrigger
    handleResetColumnWidths()
  }, [resetTrigger, handleResetColumnWidths])

  const draggingTaskIdRef = useRef<ID | null>(null)
  const [dragOverGroupKey, setDragOverGroupKey] = useState<string | null>(null)
  const dragEnabled = Boolean(onDropTaskToGroup)

  const handleDragStartTask = useCallback((taskId: ID, e: DragEvent<HTMLTableRowElement>) => {
    draggingTaskIdRef.current = taskId
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = 'move'
      e.dataTransfer.setData('text/plain', taskId)
    }
  }, [])

  const handleDragEndTask = useCallback(() => {
    draggingTaskIdRef.current = null
    setDragOverGroupKey(null)
  }, [])

  const handleDragOverGroup = useCallback(
    (groupKey: string, e: DragEvent<HTMLTableRowElement>) => {
      if (!dragEnabled) return
      e.preventDefault()
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
      setDragOverGroupKey((prev) => (prev === groupKey ? prev : groupKey))
    },
    [dragEnabled],
  )

  const handleDragLeaveGroup = useCallback((groupKey: string, e: DragEvent<HTMLTableRowElement>) => {
    const nextTarget = e.relatedTarget as Node | null
    if (nextTarget && e.currentTarget.contains(nextTarget)) return
    setDragOverGroupKey((prev) => (prev === groupKey ? null : prev))
  }, [])

  const handleDropOnGroup = useCallback(
    (groupKey: string, e: DragEvent<HTMLTableRowElement>) => {
      if (!onDropTaskToGroup) return
      e.preventDefault()
      const taskId = e.dataTransfer?.getData('text/plain') || draggingTaskIdRef.current
      draggingTaskIdRef.current = null
      setDragOverGroupKey(null)
      if (taskId) {
        void onDropTaskToGroup(taskId, groupKey)
      }
    },
    [onDropTaskToGroup],
  )

  const flatRows = useMemo<FlatTableRow[]>(() => {
    const rows: FlatTableRow[] = []
    for (const group of groups) {
      const isCollapsed = effectiveCollapsedGroups.has(group.key)
      if (group.label) {
        rows.push({
          kind: 'group',
          key: `group:${group.key}`,
          group,
          isCollapsed,
        })
      }
      if (!isCollapsed) {
        if (group.tasks.length === 0 && group.droppable) {
          rows.push({
            kind: 'empty',
            key: `empty:${group.key}`,
            group,
          })
        } else {
          for (const task of group.tasks) {
            rows.push({
              kind: 'task',
              key: `task:${group.key}:${task.id}`,
              groupKey: group.key,
              task,
            })
          }
        }
      }
    }
    return rows
  }, [groups, effectiveCollapsedGroups])

  const totalTableWidth = useMemo(
    () => visibleColumns.reduce((sum, col) => sum + columnWidths[col], 0),
    [visibleColumns, columnWidths],
  )

  const isHorizontallyOverflowing = containerWidth > 0 && totalTableWidth > containerWidth + 1
  const cellPad = 'px-2 py-1.5'

  const renderResizeHandle = (col: TaskTableColumnId) => {
    const spec = TASK_TABLE_COLUMN_SPECS[col]
    const active = resizingCol === col
    return (
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={t('tasksTableResizeColAria', { column: headers[col] })}
        aria-valuenow={columnWidths[col]}
        aria-valuemin={spec.minWidth}
        aria-valuemax={spec.maxWidth}
        title={t('tasksTableResizeColHint')}
        data-col-resizer={col}
        onPointerDown={(e) => handleColumnResizeStart(col, e)}
        onDoubleClick={(e) => handleColumnAutoFit(col, e)}
        className={cn(
          'group/resizer absolute inset-y-0 end-0 z-10 flex w-2 cursor-col-resize touch-none select-none items-center justify-center',
        )}
      >
        <span
          className={cn(
            'h-4 w-0.5 rounded-full transition-colors',
            active
              ? 'bg-accent'
              : 'bg-transparent group-hover/resizer:bg-accent/70',
          )}
        />
      </div>
    )
  }

  const thStyle = (col: TaskTableColumnId) => ({
    width: `${columnWidths[col]}px`,
    minWidth: `${TASK_TABLE_COLUMN_SPECS[col].minWidth}px`,
  })

  return (
    <div className={cn('w-full min-w-0', resizingCol && 'select-none')}>
      {/* Compact Table Utility Bar */}
      {!hideResetToolbar ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/50 bg-muted/25 px-3 py-1.5">
          <div className="min-w-0 flex-1">{toolbarStart}</div>
          <button
            type="button"
            onClick={handleResetColumnWidths}
            className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg px-2 py-1 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground"
          >
            <ArrowCounterClockwise className="size-3" />
            <span>{t('tasksTableResetWidths')}</span>
          </button>
        </div>
      ) : null}

      <div
        ref={scrollContainerRef}
        className={cn(
          'relative w-full',
          compact
            ? 'max-h-80 overflow-auto'
            : isHorizontallyOverflowing
              ? 'overflow-x-auto'
              : 'overflow-x-clip',
        )}
      >
        <table
          className="w-full table-fixed border-collapse text-xs"
          style={{ width: `${totalTableWidth}px` }}
        >
          <colgroup>
            {visibleColumns.map((col) => (
              <col key={col} style={{ width: `${columnWidths[col]}px` }} />
            ))}
          </colgroup>

          <thead className="sticky top-0 z-20 bg-muted shadow-[0_1px_0_0_var(--color-border)]">
            <tr className="border-b border-border text-muted-foreground">
              {showBulkSelect ? (
                <th
                  aria-label={t('bulkSelectAll')}
                  style={thStyle('select')}
                  className={cn('relative overflow-hidden border-e border-border/60 text-center font-semibold', cellPad)}
                >
                  <span className="sr-only">{t('bulkSelectAll')}</span>
                  {renderResizeHandle('select')}
                </th>
              ) : null}

              <th
                aria-label={headers.done}
                style={thStyle('done')}
                className={cn('relative overflow-hidden border-e border-border/60 text-center font-semibold whitespace-nowrap', cellPad)}
              >
                <span className="block truncate">{t('tasksTableColDone')}</span>
                {renderResizeHandle('done')}
              </th>

              <th
                aria-label={headers.title}
                style={thStyle('title')}
                className={cn('relative overflow-hidden border-e border-border/60 text-start font-semibold whitespace-nowrap', cellPad)}
              >
                <span className="block truncate">{t('tasksTableColTitle')}</span>
                {renderResizeHandle('title')}
              </th>

              {showSubtasksColumn ? (
                <th
                  aria-label={headers.subtasks}
                  style={thStyle('subtasks')}
                  className={cn('relative overflow-hidden border-e border-border/60 text-start font-semibold whitespace-nowrap', cellPad)}
                >
                  <span className="block truncate">{t('tasksTableColSubtasks')}</span>
                  {renderResizeHandle('subtasks')}
                </th>
              ) : null}

              <th
                aria-label={headers.status}
                style={thStyle('status')}
                className={cn('relative min-w-[148px] overflow-hidden border-e border-border/60 text-start font-semibold whitespace-nowrap', cellPad)}
              >
                <span className="block truncate">{t('tasksTableColStatus')}</span>
                {renderResizeHandle('status')}
              </th>

              <th
                aria-label={headers.priority}
                style={thStyle('priority')}
                className={cn('relative min-w-[96px] overflow-hidden border-e border-border/60 text-start font-semibold whitespace-nowrap', cellPad)}
              >
                <span className="block truncate">{t('tasksTableColPriority')}</span>
                {renderResizeHandle('priority')}
              </th>

              {showProjectColumn ? (
                <th
                  aria-label={headers.project}
                  style={thStyle('project')}
                  className={cn('relative overflow-hidden border-e border-border/60 text-start font-semibold whitespace-nowrap', cellPad)}
                >
                  <span className="block truncate">{t('tasksTableColProject')}</span>
                  {renderResizeHandle('project')}
                </th>
              ) : null}

              <th
                aria-label={headers.dueDate}
                style={thStyle('dueDate')}
                className={cn('relative overflow-hidden border-e border-border/60 text-start font-semibold whitespace-nowrap', cellPad)}
              >
                <span className="block truncate">{t('tasksTableColDueDate')}</span>
                {renderResizeHandle('dueDate')}
              </th>

              {showTagsColumn ? (
                <th
                  aria-label={headers.tags}
                  style={thStyle('tags')}
                  className={cn('relative overflow-hidden border-e border-border/60 text-start font-semibold whitespace-nowrap', cellPad)}
                >
                  <span className="block truncate">{t('tasksTableColTags')}</span>
                  {renderResizeHandle('tags')}
                </th>
              ) : null}

              <th
                aria-label={headers.estimate}
                style={thStyle('estimate')}
                className={cn('relative overflow-hidden border-e border-border/60 text-start font-semibold whitespace-nowrap', cellPad)}
              >
                <span className="block truncate">{t('tasksTableColEstimate')}</span>
                {renderResizeHandle('estimate')}
              </th>

              <th
                aria-label={headers.actions}
                style={thStyle('actions')}
                className={cn('relative overflow-hidden text-center font-semibold whitespace-nowrap', cellPad)}
              >
                <span className="block truncate">{t('tasksTableColActions')}</span>
                {renderResizeHandle('actions')}
              </th>
            </tr>
          </thead>

          <tbody className="divide-y divide-border/60">
            {flatRows.map((row) =>
              row.kind === 'group' ? (
                <TaskGroupRow
                  key={row.key}
                  group={row.group}
                  isCollapsed={row.isCollapsed}
                  colCount={colCount}
                  language={language}
                  dragEnabled={dragEnabled}
                  isDragOver={dragOverGroupKey === row.group.key}
                  onToggleCollapse={handleToggleGroupCollapse}
                  onDragOverGroup={handleDragOverGroup}
                  onDragLeaveGroup={handleDragLeaveGroup}
                  onDropOnGroup={handleDropOnGroup}
                />
              ) : row.kind === 'empty' ? (
                <tr
                  key={row.key}
                  data-group-drop={row.group.key}
                  onDragOver={dragEnabled ? (e) => handleDragOverGroup(row.group.key, e) : undefined}
                  onDragLeave={dragEnabled ? (e) => handleDragLeaveGroup(row.group.key, e) : undefined}
                  onDrop={dragEnabled ? (e) => handleDropOnGroup(row.group.key, e) : undefined}
                  className={cn(
                    'transition-colors',
                    dragOverGroupKey === row.group.key ? 'bg-accent/10' : 'bg-transparent',
                  )}
                >
                  <td colSpan={colCount} className="px-4 py-2.5 text-center text-[11px] text-muted-foreground">
                    {emptyDropHint ?? '—'}
                  </td>
                </tr>
              ) : (
                <TaskTableRow
                  key={row.key}
                  groupKey={row.groupKey}
                  task={row.task}
                  project={row.task.projectId ? projectById.get(row.task.projectId) : undefined}
                  subtaskList={subtasksByParent?.get(row.task.id) ?? EMPTY_SUBTASKS}
                  isSelected={Boolean(selectedIds?.has(row.task.id))}
                  showBulkSelect={showBulkSelect}
                  showSubtasksColumn={showSubtasksColumn}
                  showProjectColumn={showProjectColumn}
                  showTagsColumn={showTagsColumn}
                  cellPad={cellPad}
                  language={language}
                  dragEnabled={dragEnabled}
                  onDragStartTask={handleDragStartTask}
                  onDragEndTask={handleDragEndTask}
                  onDragOverGroup={handleDragOverGroup}
                  onDragLeaveGroup={handleDragLeaveGroup}
                  onDropOnGroup={handleDropOnGroup}
                  onSelectChange={onSelectChange}
                  onToggle={onToggle}
                  onStatusChange={onStatusChange}
                  onPriorityChange={onPriorityChange}
                  onOpen={onOpen}
                  onDelete={onDelete}
                />
              ),
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function MiniProgressRing({
  percent,
  color,
  size = 22,
  strokeWidth = 3,
}: {
  percent: number
  color?: string | null
  size?: number
  strokeWidth?: number
}) {
  const radius = (size - strokeWidth) / 2
  const circumference = 2 * Math.PI * radius
  const clamped = Math.max(0, Math.min(100, percent))
  const offset = circumference * (1 - clamped / 100)
  const stroke = clamped >= 100 ? '#10b981' : color || 'var(--color-accent)'

  return (
    <svg width={size} height={size} className="-rotate-90 shrink-0" aria-hidden="true">
      <circle
        cx={size / 2}
        cy={size / 2}
        r={radius}
        fill="none"
        strokeWidth={strokeWidth}
        className="stroke-muted/80"
      />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={radius}
        fill="none"
        strokeWidth={strokeWidth}
        stroke={stroke}
        strokeLinecap="round"
        strokeDasharray={circumference}
        strokeDashoffset={offset}
        style={{ transition: 'stroke-dashoffset 350ms ease' }}
      />
    </svg>
  )
}

interface TaskGroupRowProps {
  group: TaskTableGroup
  isCollapsed: boolean
  colCount: number
  language: string
  dragEnabled: boolean
  isDragOver: boolean
  onToggleCollapse: (key: string) => void
  onDragOverGroup: (groupKey: string, e: DragEvent<HTMLTableRowElement>) => void
  onDragLeaveGroup: (groupKey: string, e: DragEvent<HTMLTableRowElement>) => void
  onDropOnGroup: (groupKey: string, e: DragEvent<HTMLTableRowElement>) => void
}

const TaskGroupRow = memo(function TaskGroupRow({
  group,
  isCollapsed,
  colCount,
  language,
  dragEnabled,
  isDragOver,
  onToggleCollapse,
  onDragOverGroup,
  onDragLeaveGroup,
  onDropOnGroup,
}: TaskGroupRowProps) {
  const rowBgStyle = group.color
    ? {
        backgroundColor: isDragOver ? `${group.color}28` : `${group.color}14`,
        borderInlineStart: `3px solid ${group.color}`,
      }
    : undefined

  return (
    <tr
      data-group-header={group.key}
      onDragOver={dragEnabled ? (e) => onDragOverGroup(group.key, e) : undefined}
      onDragLeave={dragEnabled ? (e) => onDragLeaveGroup(group.key, e) : undefined}
      onDrop={dragEnabled ? (e) => onDropOnGroup(group.key, e) : undefined}
      style={rowBgStyle}
      className={cn(
        'transition-colors',
        !group.color && (isDragOver ? 'bg-accent/15' : 'bg-muted/40'),
        isDragOver && 'ring-1 ring-inset ring-accent/60',
      )}
    >
      <td colSpan={colCount} className="p-0">
        <div className="flex w-full items-center gap-2 px-3 py-2">
          <button
            type="button"
            onClick={() => onToggleCollapse(group.key)}
            aria-expanded={!isCollapsed}
            className="flex min-w-0 flex-1 cursor-pointer items-center justify-between gap-3 rounded-lg px-1 py-0.5 text-start text-xs font-semibold text-foreground transition-colors hover:bg-black/5 dark:hover:bg-white/[0.04]"
          >
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
              <div className="flex min-w-0 items-center gap-2">
                <CaretDown
                  className={cn(
                    'size-3.5 shrink-0 text-muted-foreground transition-transform',
                    isCollapsed ? '-rotate-90 rtl:rotate-90' : '',
                  )}
                />
                {group.color ? (
                  <span
                    className="size-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: group.color }}
                  />
                ) : null}
                <span className="truncate">{group.label}</span>
                {!group.progress ? (
                  <span className="rounded-full bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground tabular-nums">
                    {formatCount(group.count, language)}
                  </span>
                ) : null}
              </div>

              {group.progress ? (
                <div className="flex shrink-0 items-center gap-1.5">
                  <MiniProgressRing
                    percent={group.progress.percent}
                    color={group.color}
                  />
                  <span className="text-[11px] font-medium tabular-nums text-foreground/90">
                    {formatCount(group.progress.percent, language)}
                    {language === 'fa' ? '٪' : '%'}
                  </span>
                  <span className="rounded-full bg-muted/75 px-1.5 py-0.5 text-[10px] font-normal tabular-nums text-muted-foreground">
                    {formatCount(group.progress.done, language)}/{formatCount(group.progress.total, language)}
                  </span>
                </div>
              ) : null}

              {group.dueDate ? (
                <span
                  className={cn(
                    'inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-normal tabular-nums',
                    group.isOverdue
                      ? 'border border-rose-500/25 bg-rose-500/10 font-medium text-rose-500 dark:text-rose-400'
                      : 'text-muted-foreground',
                  )}
                >
                  <CalendarDots className="size-3 shrink-0" />
                  {formatDueDate(group.dueDate, language)}
                </span>
              ) : null}

              {group.description ? (
                <span
                  dir="auto"
                  title={group.description}
                  className="max-w-md truncate text-[11px] font-normal text-muted-foreground"
                >
                  {group.description}
                </span>
              ) : null}
            </div>
          </button>

          {group.onEditGroup ? (
            <IconButton
              label={group.editGroupLabel ?? 'Edit'}
              onClick={group.onEditGroup}
              className="shrink-0"
            >
              <PencilSimple className="size-3.5" />
            </IconButton>
          ) : null}
        </div>
      </td>
    </tr>
  )
})

interface TaskTableRowProps {
  groupKey: string
  task: Task
  project?: Project
  subtaskList: Task[]
  isSelected: boolean
  showBulkSelect: boolean
  showSubtasksColumn: boolean
  showProjectColumn: boolean
  showTagsColumn: boolean
  cellPad: string
  language: string
  dragEnabled: boolean
  onDragStartTask: (taskId: ID, e: DragEvent<HTMLTableRowElement>) => void
  onDragEndTask: () => void
  onDragOverGroup: (groupKey: string, e: DragEvent<HTMLTableRowElement>) => void
  onDragLeaveGroup: (groupKey: string, e: DragEvent<HTMLTableRowElement>) => void
  onDropOnGroup: (groupKey: string, e: DragEvent<HTMLTableRowElement>) => void
  onSelectChange?: (task: Task, selected: boolean) => void
  onToggle: (task: Task) => void
  onStatusChange: (task: Task, status: TaskStatus) => void
  onPriorityChange: (task: Task, priority: Priority) => void
  onOpen: (task: Task) => void
  onDelete?: (task: Task) => void
}

const TaskTableRow = memo(function TaskTableRow({
  groupKey,
  task,
  project,
  subtaskList,
  isSelected,
  showBulkSelect,
  showSubtasksColumn,
  showProjectColumn,
  showTagsColumn,
  cellPad,
  language,
  dragEnabled,
  onDragStartTask,
  onDragEndTask,
  onDragOverGroup,
  onDragLeaveGroup,
  onDropOnGroup,
  onSelectChange,
  onToggle,
  onStatusChange,
  onPriorityChange,
  onOpen,
  onDelete,
}: TaskTableRowProps) {
  const t = useT()
  const closed = CLOSED_TASK_STATUSES.includes(task.status)
  const overdue = isTaskOverdue(task)
  const extraSubtasksCount = Math.max(0, subtaskList.length - MAX_VISIBLE_SUBTASKS)

  return (
    <tr
      draggable={dragEnabled}
      onDragStart={dragEnabled ? (e) => onDragStartTask(task.id, e) : undefined}
      onDragEnd={dragEnabled ? onDragEndTask : undefined}
      onDragOver={dragEnabled ? (e) => onDragOverGroup(groupKey, e) : undefined}
      onDragLeave={dragEnabled ? (e) => onDragLeaveGroup(groupKey, e) : undefined}
      onDrop={dragEnabled ? (e) => onDropOnGroup(groupKey, e) : undefined}
      className={cn(
        'transition-colors hover:bg-muted/30',
        dragEnabled && 'cursor-grab active:cursor-grabbing',
        closed && 'bg-muted/20 opacity-70',
        isSelected && 'bg-accent/10',
      )}
    >
      {showBulkSelect ? (
        <td className={cn('overflow-hidden border-e border-border/50 text-center', cellPad)}>
          <input
            type="checkbox"
            aria-label={t('taskSelect', { title: task.title })}
            checked={isSelected}
            onChange={(e) => onSelectChange?.(task, e.target.checked)}
            className="size-3.5 cursor-pointer rounded border-input accent-[var(--color-accent)]"
          />
        </td>
      ) : null}

      {/* Done / Complete Checkbox */}
      <td className={cn('overflow-hidden border-e border-border/50 text-center', cellPad)}>
        <div className="flex items-center justify-center">
          <button
            type="button"
            role="checkbox"
            aria-checked={task.status === 'completed'}
            aria-label={
              task.status === 'completed'
                ? t('taskReopen', { title: task.title })
                : t('taskComplete', { title: task.title })
            }
            onClick={() => onToggle(task)}
            className={cn(
              'flex size-4 cursor-pointer items-center justify-center rounded-full border-2 transition-colors',
              task.status === 'completed'
                ? 'border-emerald-500 bg-emerald-500'
                : 'border-muted-foreground/40 hover:border-accent',
            )}
          >
            {task.status === 'completed' ? (
              <svg viewBox="0 0 12 12" className="size-2.5 text-white" fill="none">
                <path
                  d="M2 6.5 4.5 9 10 3"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            ) : null}
          </button>
        </div>
      </td>

      {/* Title */}
      <td className={cn('overflow-hidden border-e border-border/50', cellPad)}>
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            onClick={() => onOpen(task)}
            dir="auto"
            title={task.title}
            className={cn(
              'min-w-0 max-w-full truncate text-start text-xs font-medium transition-colors hover:text-accent cursor-pointer',
              closed && 'line-through text-muted-foreground',
            )}
          >
            {task.title}
          </button>
        </div>
      </td>

      {/* Subtasks list (capped at 2 items + "+N more" indicator) */}
      {showSubtasksColumn ? (
        <td className={cn('overflow-hidden border-e border-border/50 align-middle', cellPad)}>
          {subtaskList.length > 0 ? (
            <div className="flex min-w-0 flex-col gap-0.5">
              {subtaskList.slice(0, MAX_VISIBLE_SUBTASKS).map((sub) => {
                const subDone = sub.status === 'completed'
                return (
                  <button
                    key={sub.id}
                    type="button"
                    onClick={() => onOpen(sub)}
                    dir="auto"
                    title={sub.title}
                    className={cn(
                      'flex min-w-0 max-w-full cursor-pointer items-center gap-1.5 text-start text-[11px] leading-4 transition-colors hover:text-accent',
                      subDone ? 'text-muted-foreground line-through' : 'text-foreground/90',
                    )}
                  >
                    <span
                      className={cn(
                        'size-1.5 shrink-0 rounded-full',
                        subDone ? 'bg-emerald-500' : 'bg-muted-foreground/50',
                      )}
                    />
                    <span className="truncate">{sub.title}</span>
                  </button>
                )
              })}
              {extraSubtasksCount > 0 ? (
                <button
                  type="button"
                  onClick={() => onOpen(task)}
                  className="mt-0.5 inline-flex w-fit cursor-pointer items-center rounded-md bg-muted/70 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-accent"
                >
                  {t('tasksSubtasksMore', { n: formatCount(extraSubtasksCount, language) })}
                </button>
              ) : null}
            </div>
          ) : (
            <span className="text-muted-foreground">—</span>
          )}
        </td>
      ) : null}

      {/* Inline Status Selector */}
      <td className={cn('min-w-[148px] whitespace-nowrap border-e border-border/50', cellPad)}>
        <Select
          aria-label={t('tasksTableStatusAria', { title: task.title })}
          value={task.status}
          onChange={(e) => onStatusChange(task, e.target.value as TaskStatus)}
          className="h-7 w-full text-xs"
          controlClassName={cn(
            'rounded-full px-2.5 text-xs font-medium whitespace-nowrap',
            TASK_STATUS_CLASS[task.status],
          )}
        >
          {TASK_STATUSES.map((s) => (
            <option key={s} value={s}>
              {taskStatusLabel(s)}
            </option>
          ))}
        </Select>
      </td>

      {/* Inline Priority Selector */}
      <td className={cn('min-w-[96px] whitespace-nowrap border-e border-border/50', cellPad)}>
        <Select
          aria-label={t('tasksTablePriorityAria', { title: task.title })}
          value={task.priority}
          onChange={(e) => onPriorityChange(task, e.target.value as Priority)}
          className="h-7 w-full text-xs"
          controlClassName={cn(
            'rounded-full px-1.5 text-xs font-medium whitespace-nowrap',
            PRIORITY_CLASS[task.priority],
          )}
        >
          {PRIORITIES.map((p) => (
            <option key={p} value={p}>
              {priorityLabel(p)}
            </option>
          ))}
        </Select>
      </td>

      {/* Project */}
      {showProjectColumn ? (
        <td className={cn('overflow-hidden truncate border-e border-border/50', cellPad)}>
          {project ? (
            <div className="flex min-w-0 items-center gap-1.5">
              <span
                className="size-2 shrink-0 rounded-full"
                style={{ backgroundColor: project.color }}
              />
              <span className="truncate text-foreground" title={project.name}>
                {project.name}
              </span>
            </div>
          ) : (
            <span className="text-muted-foreground">—</span>
          )}
        </td>
      ) : null}

      {/* Due Date (Jalali in fa, Gregorian in en) */}
      <td className={cn('overflow-hidden whitespace-nowrap border-e border-border/50 tabular-nums', cellPad)}>
        {task.dueDate ? (
          <span
            title={new Date(task.dueDate).toLocaleString()}
            className={cn(
              'block truncate',
              overdue
                ? 'inline-flex max-w-full items-center rounded-md border border-rose-500/25 bg-rose-500/10 px-1.5 py-0.5 font-semibold text-rose-500 dark:text-rose-400'
                : 'text-foreground',
            )}
          >
            {formatDueDate(task.dueDate, language)}
          </span>
        ) : (
          <span className="text-muted-foreground">—</span>
        )}
      </td>

      {/* Tags */}
      {showTagsColumn ? (
        <td className={cn('overflow-hidden border-e border-border/50', cellPad)}>
          {task.tags.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1">
              {task.tags.slice(0, 2).map((tag) => (
                <TagBadge key={tag} tag={tag} className="px-1.5 py-0.5 text-[11px]" />
              ))}
              {task.tags.length > 2 ? (
                <Badge className="px-1.5 py-0.5 text-[11px]">+{task.tags.length - 2}</Badge>
              ) : null}
            </div>
          ) : (
            <span className="text-muted-foreground">—</span>
          )}
        </td>
      ) : null}

      {/* Estimated Duration */}
      <td className={cn('overflow-hidden whitespace-nowrap border-e border-border/50 tabular-nums text-muted-foreground', cellPad)}>
        {task.estimatedDuration ? (
          <span className="block truncate text-foreground">
            {formatDuration(task.estimatedDuration, { compact: true })}
          </span>
        ) : (
          '—'
        )}
      </td>

      {/* Actions */}
      <td className={cn('overflow-hidden whitespace-nowrap', cellPad)}>
        <div className="flex items-center justify-center gap-0.5">
          <IconButton
            label={t('taskEdit')}
            onClick={() => onOpen(task)}
          >
            <PencilSimple className="size-3.5" />
          </IconButton>
          {onDelete ? (
            <IconButton
              label={t('cDelete')}
              onClick={() => onDelete(task)}
            >
              <Trash className="size-3.5 text-rose-400" />
            </IconButton>
          ) : null}
        </div>
      </td>
    </tr>
  )
})
