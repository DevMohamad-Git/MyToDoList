import { CaretDown, PencilSimple, Trash } from '@phosphor-icons/react'
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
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

const TABLE_VIRTUALIZE_THRESHOLD = 50
const ESTIMATED_GROUP_ROW_HEIGHT = 36
const ESTIMATED_TASK_ROW_HEIGHT = 48
const TABLE_OVERSCAN = 8
const DEFAULT_VIEWPORT_HEIGHT = 560
const EMPTY_SUBTASKS: Task[] = []

function formatDueDate(iso: string, language: string) {
  const formatted = formatDate(iso, 'yyyy/MM/dd')
  return language === 'fa' ? toPersianDigits(formatted) : formatted
}

export interface TaskTableGroup {
  key: string
  label: string
  color?: string | null
  count: number
  tasks: Task[]
}

export interface TaskTableViewProps {
  groups: TaskTableGroup[]
  collapsedGroups?: Set<string>
  onToggleGroupCollapse?: (key: string) => void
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
  onToggle: (task: Task) => void
  onStatusChange: (task: Task, status: TaskStatus) => void
  onPriorityChange: (task: Task, priority: Priority) => void
  onOpen: (task: Task) => void
  onDelete?: (task: Task) => void
}

type FlatTableRow =
  | { kind: 'group'; key: string; group: TaskTableGroup; isCollapsed: boolean }
  | { kind: 'task'; key: string; task: Task }

/**
 * Excel-like tabular task view with sticky headers, hairline grid borders,
 * RTL/LTR logical spacing, Jalali/Gregorian due dates, direct inline
 * status & priority editing, and automatic windowing for large task lists.
 */
export function TaskTableView({
  groups,
  collapsedGroups,
  onToggleGroupCollapse,
  projectById,
  metadataCounts: _metadataCounts,
  subtasksByParent,
  selectedIds,
  onSelectChange,
  hideProjectColumn = false,
  compact = false,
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
  const colCount =
    7 +
    (showBulkSelect ? 1 : 0) +
    (showSubtasksColumn ? 1 : 0) +
    (showProjectColumn ? 1 : 0) +
    (showTagsColumn ? 1 : 0)
  const [expandedSubtaskCells, setExpandedSubtaskCells] = useState<Set<ID>>(new Set())

  const toggleSubtaskCell = useCallback((taskId: ID) => {
    setExpandedSubtaskCells((prev) => {
      const next = new Set(prev)
      if (next.has(taskId)) next.delete(taskId)
      else next.add(taskId)
      return next
    })
  }, [])

  const scrollContainerRef = useRef<HTMLDivElement>(null)
  const rowObserverRef = useRef<ResizeObserver | null>(null)
  const rowElementsRef = useRef<Map<string, HTMLTableRowElement>>(new Map())
  const keyByElementRef = useRef<WeakMap<Element, string>>(new WeakMap())

  const [scrollTop, setScrollTop] = useState(0)
  const [viewportHeight, setViewportHeight] = useState(DEFAULT_VIEWPORT_HEIGHT)
  const [measuredHeights, setMeasuredHeights] = useState<Record<string, number>>({})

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
        for (const task of group.tasks) {
          rows.push({
            kind: 'task',
            key: `task:${task.id}`,
            task,
          })
        }
      }
    }
    return rows
  }, [groups, effectiveCollapsedGroups])

  const isVirtualized = flatRows.length >= TABLE_VIRTUALIZE_THRESHOLD

  useEffect(() => {
    if (!isVirtualized) {
      setScrollTop(0)
      rowObserverRef.current = null
      return
    }

    const el = scrollContainerRef.current
    if (!el) return

    setViewportHeight(el.clientHeight || DEFAULT_VIEWPORT_HEIGHT)
    setScrollTop(el.scrollTop)

    let scrollRafId: number | null = null
    const handleScroll = () => {
      if (scrollRafId !== null) return
      scrollRafId = requestAnimationFrame(() => {
        scrollRafId = null
        setScrollTop(el.scrollTop)
      })
    }

    el.addEventListener('scroll', handleScroll, { passive: true })

    let containerObserver: ResizeObserver | null = null
    let rowObserver: ResizeObserver | null = null
    let rafId: number | null = null
    const pendingUpdates = new Map<string, number>()

    const flushPendingHeights = () => {
      rafId = null
      if (pendingUpdates.size === 0) return
      const snapshot = new Map(pendingUpdates)
      pendingUpdates.clear()
      setMeasuredHeights((prev) => {
        let changed = false
        const next = { ...prev }
        for (const [k, h] of snapshot) {
          if (Math.abs((prev[k] ?? 0) - h) > 0.5) {
            next[k] = h
            changed = true
          }
        }
        return changed ? next : prev
      })
    }

    if (typeof ResizeObserver !== 'undefined') {
      containerObserver = new ResizeObserver((entries) => {
        for (const entry of entries) {
          setViewportHeight(entry.contentRect.height || DEFAULT_VIEWPORT_HEIGHT)
        }
      })
      containerObserver.observe(el)

      rowObserver = new ResizeObserver((entries) => {
        for (const entry of entries) {
          const key = keyByElementRef.current.get(entry.target)
          if (!key) continue
          const targetEl = entry.target as HTMLElement
          const h = Math.ceil(targetEl.offsetHeight || entry.contentRect.height)
          if (h > 0) pendingUpdates.set(key, h)
        }
        if (pendingUpdates.size > 0 && rafId === null) {
          rafId = requestAnimationFrame(flushPendingHeights)
        }
      })
      rowObserverRef.current = rowObserver

      for (const [key, node] of rowElementsRef.current) {
        rowObserver.observe(node)
        if (node.offsetHeight > 0) {
          pendingUpdates.set(key, Math.ceil(node.offsetHeight))
        }
      }
      if (pendingUpdates.size > 0 && rafId === null) {
        rafId = requestAnimationFrame(flushPendingHeights)
      }
    }

    return () => {
      el.removeEventListener('scroll', handleScroll)
      if (scrollRafId !== null) cancelAnimationFrame(scrollRafId)
      containerObserver?.disconnect()
      rowObserver?.disconnect()
      rowObserverRef.current = null
      if (rafId !== null) cancelAnimationFrame(rafId)
    }
  }, [isVirtualized])

  // Prune stale measured heights when rows are filtered/removed
  useEffect(() => {
    const activeKeys = new Set(flatRows.map((r) => r.key))
    setMeasuredHeights((prev) => {
      let hasStale = false
      for (const k of Object.keys(prev)) {
        if (!activeKeys.has(k)) {
          hasStale = true
          break
        }
      }
      if (!hasStale) return prev
      const next: Record<string, number> = {}
      for (const k of activeKeys) {
        if (prev[k] !== undefined) next[k] = prev[k]
      }
      return next
    })
  }, [flatRows])

  const setRowRef = useCallback((key: string, node: HTMLTableRowElement | null) => {
    const prevNode = rowElementsRef.current.get(key)
    if (prevNode && prevNode !== node) {
      rowObserverRef.current?.unobserve(prevNode)
      rowElementsRef.current.delete(key)
    }
    if (node) {
      keyByElementRef.current.set(node, key)
      rowElementsRef.current.set(key, node)
      rowObserverRef.current?.observe(node)
    }
  }, [])

  const { offsets, totalHeight } = useMemo(() => {
    const off = new Float64Array(flatRows.length + 1)
    for (let i = 0; i < flatRows.length; i++) {
      const row = flatRows[i]
      const fallback = row.kind === 'group' ? ESTIMATED_GROUP_ROW_HEIGHT : ESTIMATED_TASK_ROW_HEIGHT
      const h = measuredHeights[row.key] ?? fallback
      off[i + 1] = off[i] + h
    }
    return { offsets: off, totalHeight: off[flatRows.length] ?? 0 }
  }, [flatRows, measuredHeights])

  const cellPad = 'px-2 py-1.5'

  let visibleRows = flatRows
  let topSpacerHeight = 0
  let bottomSpacerHeight = 0

  if (isVirtualized && flatRows.length > 0) {
    const totalCount = flatRows.length
    const effectiveScrollTop = Math.min(scrollTop, Math.max(0, totalHeight - viewportHeight))

    let lo = 0
    let hi = totalCount - 1
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (offsets[mid + 1] <= effectiveScrollTop) lo = mid + 1
      else hi = mid
    }
    const rawStart = lo

    let rawEnd = rawStart
    const targetBottom = effectiveScrollTop + viewportHeight
    while (rawEnd < totalCount && offsets[rawEnd] < targetBottom) {
      rawEnd++
    }

    const startIndex = Math.max(0, rawStart - TABLE_OVERSCAN)
    const endIndex = Math.min(totalCount, rawEnd + TABLE_OVERSCAN)

    visibleRows = flatRows.slice(startIndex, endIndex)
    topSpacerHeight = offsets[startIndex] ?? 0
    bottomSpacerHeight = Math.max(0, totalHeight - (offsets[endIndex] ?? totalHeight))
  }

  return (
    <div
      ref={scrollContainerRef}
      className={cn(
        'relative overflow-x-auto',
        isVirtualized && (compact ? 'max-h-80 overflow-y-auto' : 'max-h-[72vh] overflow-y-auto'),
      )}
    >
      <table className="min-w-max w-full border-collapse text-xs">
        <thead className="sticky top-0 z-10 bg-muted">
          <tr className="border-b border-border text-muted-foreground">
            {showBulkSelect ? (
              <th className={cn('w-[34px] min-w-[34px] border-e border-border/60 text-center font-semibold', cellPad)}>
                <span className="sr-only">{t('bulkSelectAll')}</span>
              </th>
            ) : null}
            <th className={cn('w-[34px] min-w-[34px] border-e border-border/60 text-center font-semibold whitespace-nowrap', cellPad)}>
              {t('tasksTableColDone')}
            </th>
            <th className={cn('min-w-[155px] max-w-[230px] border-e border-border/60 text-start font-semibold whitespace-nowrap', cellPad)}>
              {t('tasksTableColTitle')}
            </th>
            {showSubtasksColumn ? (
              <th className={cn('w-[130px] min-w-[120px] max-w-[145px] border-e border-border/60 text-start font-semibold whitespace-nowrap', cellPad)}>
                {t('tasksTableColSubtasks')}
              </th>
            ) : null}
            <th className={cn('w-[116px] min-w-[116px] border-e border-border/60 text-start font-semibold whitespace-nowrap', cellPad)}>
              {t('tasksTableColStatus')}
            </th>
            <th className={cn('w-[84px] min-w-[84px] border-e border-border/60 text-start font-semibold whitespace-nowrap', cellPad)}>
              {t('tasksTableColPriority')}
            </th>
            {showProjectColumn ? (
              <th className={cn('w-[100px] min-w-[90px] max-w-[115px] border-e border-border/60 text-start font-semibold whitespace-nowrap', cellPad)}>
                {t('tasksTableColProject')}
              </th>
            ) : null}
            <th className={cn('w-[86px] min-w-[86px] border-e border-border/60 text-start font-semibold whitespace-nowrap', cellPad)}>
              {t('tasksTableColDueDate')}
            </th>
            {showTagsColumn ? (
              <th className={cn('w-[92px] min-w-[84px] max-w-[108px] border-e border-border/60 text-start font-semibold whitespace-nowrap', cellPad)}>
                {t('tasksTableColTags')}
              </th>
            ) : null}
            <th className={cn('w-[62px] min-w-[62px] border-e border-border/60 text-start font-semibold whitespace-nowrap', cellPad)}>
              {t('tasksTableColEstimate')}
            </th>
            <th className={cn('w-[60px] min-w-[60px] text-center font-semibold whitespace-nowrap', cellPad)}>
              {t('tasksTableColActions')}
            </th>
          </tr>
        </thead>

        <tbody className="divide-y divide-border/60">
          {topSpacerHeight > 0 ? (
            <tr aria-hidden="true" data-virtual-spacer="top" className="border-0 pointer-events-none">
              <td colSpan={colCount} style={{ height: `${topSpacerHeight}px`, padding: 0, border: 0 }} />
            </tr>
          ) : null}

          {visibleRows.map((row) =>
            row.kind === 'group' ? (
              <TaskGroupRow
                key={row.key}
                rowKey={row.key}
                group={row.group}
                isCollapsed={row.isCollapsed}
                colCount={colCount}
                isVirtualized={isVirtualized}
                setRowRef={setRowRef}
                onToggleCollapse={handleToggleGroupCollapse}
              />
            ) : (
              <TaskTableRow
                key={row.key}
                rowKey={row.key}
                task={row.task}
                project={row.task.projectId ? projectById.get(row.task.projectId) : undefined}
                subtaskList={subtasksByParent?.get(row.task.id) ?? EMPTY_SUBTASKS}
                isSubtasksExpanded={expandedSubtaskCells.has(row.task.id)}
                isSelected={Boolean(selectedIds?.has(row.task.id))}
                showBulkSelect={showBulkSelect}
                showSubtasksColumn={showSubtasksColumn}
                showProjectColumn={showProjectColumn}
                showTagsColumn={showTagsColumn}
                cellPad={cellPad}
                language={language}
                isVirtualized={isVirtualized}
                setRowRef={setRowRef}
                onToggleSubtaskCell={toggleSubtaskCell}
                onSelectChange={onSelectChange}
                onToggle={onToggle}
                onStatusChange={onStatusChange}
                onPriorityChange={onPriorityChange}
                onOpen={onOpen}
                onDelete={onDelete}
              />
            ),
          )}

          {bottomSpacerHeight > 0 ? (
            <tr aria-hidden="true" data-virtual-spacer="bottom" className="border-0 pointer-events-none">
              <td colSpan={colCount} style={{ height: `${bottomSpacerHeight}px`, padding: 0, border: 0 }} />
            </tr>
          ) : null}
        </tbody>
      </table>
    </div>
  )
}

interface TaskGroupRowProps {
  rowKey: string
  group: TaskTableGroup
  isCollapsed: boolean
  colCount: number
  isVirtualized: boolean
  setRowRef: (key: string, node: HTMLTableRowElement | null) => void
  onToggleCollapse: (key: string) => void
}

const TaskGroupRow = memo(function TaskGroupRow({
  rowKey,
  group,
  isCollapsed,
  colCount,
  isVirtualized,
  setRowRef,
  onToggleCollapse,
}: TaskGroupRowProps) {
  return (
    <tr
      ref={isVirtualized ? (node) => setRowRef(rowKey, node) : undefined}
      className="bg-muted/40"
    >
      <td colSpan={colCount} className="p-0">
        <button
          type="button"
          onClick={() => onToggleCollapse(group.key)}
          className="flex w-full cursor-pointer items-center justify-between px-3.5 py-2 text-xs font-semibold text-foreground transition-colors hover:bg-muted/70"
        >
          <div className="flex items-center gap-2">
            {group.color ? (
              <span
                className="size-2 rounded-full"
                style={{ backgroundColor: group.color }}
              />
            ) : null}
            <span>{group.label}</span>
            <span className="rounded-full bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
              {group.count}
            </span>
          </div>
          <CaretDown
            className={cn(
              'size-3.5 text-muted-foreground transition-transform',
              isCollapsed ? '-rotate-90 rtl:rotate-90' : '',
            )}
          />
        </button>
      </td>
    </tr>
  )
})

interface TaskTableRowProps {
  rowKey: string
  task: Task
  project?: Project
  subtaskList: Task[]
  isSubtasksExpanded: boolean
  isSelected: boolean
  showBulkSelect: boolean
  showSubtasksColumn: boolean
  showProjectColumn: boolean
  showTagsColumn: boolean
  cellPad: string
  language: string
  isVirtualized: boolean
  setRowRef: (key: string, node: HTMLTableRowElement | null) => void
  onToggleSubtaskCell: (taskId: ID) => void
  onSelectChange?: (task: Task, selected: boolean) => void
  onToggle: (task: Task) => void
  onStatusChange: (task: Task, status: TaskStatus) => void
  onPriorityChange: (task: Task, priority: Priority) => void
  onOpen: (task: Task) => void
  onDelete?: (task: Task) => void
}

const TaskTableRow = memo(function TaskTableRow({
  rowKey,
  task,
  project,
  subtaskList,
  isSubtasksExpanded,
  isSelected,
  showBulkSelect,
  showSubtasksColumn,
  showProjectColumn,
  showTagsColumn,
  cellPad,
  language,
  isVirtualized,
  setRowRef,
  onToggleSubtaskCell,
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

  return (
    <tr
      ref={isVirtualized ? (node) => setRowRef(rowKey, node) : undefined}
      className={cn(
        'transition-colors hover:bg-muted/30',
        closed && 'bg-muted/20 opacity-70',
        isSelected && 'bg-accent/10',
      )}
    >
      {showBulkSelect ? (
        <td className={cn('w-[34px] min-w-[34px] border-e border-border/50 text-center', cellPad)}>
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
      <td className={cn('w-[34px] min-w-[34px] border-e border-border/50 text-center', cellPad)}>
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
      <td className={cn('min-w-[155px] max-w-[230px] border-e border-border/50', cellPad)}>
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            onClick={() => onOpen(task)}
            dir="auto"
            title={task.title}
            className={cn(
              'truncate text-start text-xs font-medium transition-colors hover:text-accent cursor-pointer',
              closed && 'line-through text-muted-foreground',
            )}
          >
            {task.title}
          </button>
        </div>
      </td>

      {/* Subtasks list (without numeric counter) */}
      {showSubtasksColumn ? (
        <td className={cn('w-[130px] min-w-[120px] max-w-[145px] border-e border-border/50 align-middle', cellPad)}>
          {subtaskList.length > 0 ? (
            <div className="flex min-w-0 flex-col gap-1">
              <div className="flex flex-col gap-0.5">
                {(isSubtasksExpanded ? subtaskList : subtaskList.slice(0, 3)).map((sub) => {
                  const subDone = sub.status === 'completed'
                  return (
                    <button
                      key={sub.id}
                      type="button"
                      onClick={() => onOpen(sub)}
                      dir="auto"
                      title={sub.title}
                      className={cn(
                        'flex min-w-0 cursor-pointer items-center gap-1.5 text-start text-[11px] leading-4 transition-colors hover:text-accent',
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
              </div>
              {subtaskList.length > 3 ? (
                <button
                  type="button"
                  onClick={() => onToggleSubtaskCell(task.id)}
                  className="w-fit cursor-pointer text-[10px] font-medium text-accent hover:underline"
                >
                  {isSubtasksExpanded ? t('tasksCollapseSubtasks') : t('tasksExpandSubtasks')}
                </button>
              ) : null}
            </div>
          ) : (
            <span className="text-muted-foreground">—</span>
          )}
        </td>
      ) : null}

      {/* Inline Status Selector */}
      <td className={cn('w-[116px] min-w-[116px] whitespace-nowrap border-e border-border/50', cellPad)}>
        <Select
          aria-label={t('tasksTableStatusAria', { title: task.title })}
          value={task.status}
          onChange={(e) => onStatusChange(task, e.target.value as TaskStatus)}
          className="h-7 w-full text-xs"
          controlClassName={cn(
            'rounded-full px-1.5 text-xs font-medium whitespace-nowrap',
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

      {/* Inline Priority Selector (no colored dot) */}
      <td className={cn('w-[84px] min-w-[84px] whitespace-nowrap border-e border-border/50', cellPad)}>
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
        <td className={cn('w-[100px] min-w-[90px] max-w-[115px] border-e border-border/50', cellPad)}>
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
      <td className={cn('w-[86px] min-w-[86px] whitespace-nowrap border-e border-border/50 tabular-nums', cellPad)}>
        {task.dueDate ? (
          <span
            title={new Date(task.dueDate).toLocaleString()}
            className={cn(
              overdue
                ? 'inline-flex items-center rounded-md border border-rose-500/25 bg-rose-500/10 px-1.5 py-0.5 font-semibold text-rose-500 dark:text-rose-400'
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
        <td className={cn('w-[92px] min-w-[84px] max-w-[108px] border-e border-border/50', cellPad)}>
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
      <td className={cn('w-[62px] min-w-[62px] whitespace-nowrap border-e border-border/50 tabular-nums text-muted-foreground', cellPad)}>
        {task.estimatedDuration ? (
          <span className="text-foreground">
            {formatDuration(task.estimatedDuration, { compact: true })}
          </span>
        ) : (
          '—'
        )}
      </td>

      {/* Actions */}
      <td className={cn('w-[60px] min-w-[60px] whitespace-nowrap', cellPad)}>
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
