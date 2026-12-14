import { useReactiveQuery } from '@/hooks/useReactiveQuery'
import {
  ArrowCounterClockwise,
  CaretDown,
  FunnelSimple,
  List,
  MagnifyingGlass,
  Plus,
  ShieldWarning,
  SlidersHorizontal,
  Sparkle,
  Stack,
  Table,
  Tray,
  X,
} from '@phosphor-icons/react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { QuickAddDialog } from '@/components/tasks/QuickAddDialog'
import { TaskBatchBar } from '@/components/tasks/TaskBatchBar'
import { TaskEditorModal } from '@/components/tasks/TaskEditorModal'
import { TaskInlineAdd } from '@/components/tasks/TaskInlineAdd'
import { TaskNestedSubtasks } from '@/components/tasks/TaskNestedSubtasks'
import { TaskRow } from '@/components/tasks/TaskRow'
import { TaskTableView } from '@/components/tasks/TaskTableView'
import { VirtualTaskList } from '@/components/tasks/VirtualTaskList'
import {
  groupTaskList,
  sortTaskList,
  type GroupByMode,
  type SortByMode,
} from '@/components/tasks/taskGrouping'
import {
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  LoadingState,
  OptionSelect,
  SegmentedControl,
  toast,
} from '@/components/ui'
import { CLOSED_TASK_STATUSES } from '@/config/constants'
import { TASKS_PAGE_CONFIG } from '@/config/tasksPageConfig'
import { useCurrentDay } from '@/hooks/useCurrentDay'
import { useDebounce } from '@/hooks/useDebounce'
import { fromDayKey } from '@/utils/date'
import { priorityLabel, useT, type TranslationKey } from '@/i18n'
import { attachmentRepo } from '@/storage/attachmentRepo'
import { projectRepo } from '@/storage/projectRepo'
import {
  filterTasks,
  taskRepo,
  type DeletedTaskSnapshot,
  type TaskFilter,
} from '@/storage/taskRepo'
import { useWorkspaceId } from '@/stores/workspace'
import {
  PRIORITIES,
  type Attachment,
  type ID,
  type Priority,
  type Task,
  type TaskStatus,
} from '@/types'
import { cn } from '@/utils/cn'

/**
 * Tasks Page — The centralized task management hub of FlowOS.
 * Incorporates three modular phases:
 *  - Phase 1: Quick wins (Debounced search, '/' focus shortcut, workspace stats, counts, undo toasts)
 *  - Phase 2: Performance (Indexed compound query optimization, smooth Virtual List)
 *  - Phase 3: Power UX (Batch actions, Group By, Sort By, Nested collapsible subtasks, shortcuts)
 *
 * Each phase can be isolated or rolled back in `src/config/tasksPageConfig.ts`.
 */

type StatusView = 'open' | 'today' | 'overdue' | 'inbox' | 'blocked' | 'completed' | 'all'
type TaskViewMode = 'list' | 'table'

const TASKS_VIEW_MODE_STORAGE_KEY = 'flowos.tasks.viewMode'

function readTaskViewMode(): TaskViewMode {
  if (typeof window === 'undefined') return 'list'
  try {
    return localStorage.getItem(TASKS_VIEW_MODE_STORAGE_KEY) === 'table' ? 'table' : 'list'
  } catch {
    return 'list'
  }
}

const STATUS_VIEW_KEY: Record<StatusView, TranslationKey> = {
  open: 'filterOpen',
  today: 'filterToday',
  overdue: 'filterOverdue',
  inbox: 'filterInbox',
  blocked: 'filterBlocked',
  completed: 'filterDone',
  all: 'filterAll',
}

export function TasksPage() {
  const t = useT()
  const workspaceId = useWorkspaceId()
  const today = useCurrentDay()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const searchInputRef = useRef<HTMLInputElement>(null)

  // Primary filter & view mode state
  const [viewMode, setViewMode] = useState<TaskViewMode>(readTaskViewMode)
  const [statusView, setStatusView] = useState<StatusView>('open')
  const [search, setSearch] = useState('')
  const debouncedSearch = useDebounce(
    search,
    TASKS_PAGE_CONFIG.phase1QuickWins ? 200 : 0,
  )
  const [projectId, setProjectId] = useState<string>('')
  const [priority, setPriority] = useState<Priority | ''>('')
  const [tag, setTag] = useState<string>('')

  // Phase 3 state: Grouping & Sorting
  const [groupBy, setGroupBy] = useState<GroupByMode>('none')
  const [sortBy, setSortBy] = useState<SortByMode>('order')
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set())
  const [expandedSubtasks, setExpandedSubtasks] = useState<Set<ID>>(new Set())

  // Multi-selection state for Phase 3 Batch Actions
  const [selectedIds, setSelectedIds] = useState<Set<ID>>(new Set())

  // Modals & Dialogs
  const [quickAddOpen, setQuickAddOpen] = useState(false)
  const [editingId, setEditingId] = useState<ID | null>(null)
  const [deleting, setDeleting] = useState<Task | null>(null)
  const [bulkDeleting, setBulkDeleting] = useState<Task[] | null>(null)

  // Deep link handling: /tasks?filter=inbox or /tasks?task=<id>
  useEffect(() => {
    const requested = searchParams.get('filter') as StatusView | null
    const requestedTaskId = searchParams.get('task')
    let handled = false
    if (
      requested &&
      ['open', 'today', 'overdue', 'inbox', 'blocked', 'completed', 'all'].includes(requested)
    ) {
      setStatusView(requested)
      handled = true
    }
    if (requestedTaskId) {
      setEditingId(requestedTaskId)
      handled = true
    }
    if (handled) {
      setSearchParams({}, { replace: true })
    }
  }, [searchParams, setSearchParams])

  // Phase 1: Page keyboard shortcuts ('/' to search, 'Escape' to clear; 'n' is handled globally in AppShell)
  useEffect(() => {
    if (!TASKS_PAGE_CONFIG.phase1QuickWins) return

    function handleKeyDown(e: KeyboardEvent) {
      const activeEl = document.activeElement
      const isInputActive =
        activeEl?.tagName === 'INPUT' ||
        activeEl?.tagName === 'TEXTAREA' ||
        (activeEl as HTMLElement)?.isContentEditable

      if (e.key === '/' && !isInputActive) {
        e.preventDefault()
        searchInputRef.current?.focus()
        searchInputRef.current?.select()
      } else if (e.key === 'Escape' && document.activeElement === searchInputRef.current) {
        if (search) {
          setSearch('')
        } else {
          searchInputRef.current?.blur()
        }
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [search])

  // Reactive queries via storage layer (single shared read for tasks + attachments)
  const projects =
    useReactiveQuery(
      () => projectRepo.list(workspaceId),
      [workspaceId],
      undefined,
      { entities: ['project'], workspaceId },
    ) ?? []

  const workspaceTasks = useReactiveQuery(
    () => taskRepo.allForWorkspace(workspaceId),
    [workspaceId],
    undefined,
    { entities: ['task'], workspaceId },
  )

  const workspaceAttachments = useReactiveQuery(
    () => attachmentRepo.forWorkspace(workspaceId),
    [workspaceId],
    [] as Attachment[],
    { entities: ['attachment'], workspaceId },
  )

  const tags = useMemo(() => {
    if (!workspaceTasks) return []
    const set = new Set<string>()
    for (const task of workspaceTasks) {
      for (const tagName of task.tags) set.add(tagName)
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b))
  }, [workspaceTasks])

  // Phase 1: Real workspace-level stats (not scoped to temporary UI filters)
  const globalCounts = useMemo(() => {
    if (!workspaceTasks) return undefined
    const now = new Date()
    let inbox = 0
    let blocked = 0
    let overdue = 0
    let open = 0
    for (const task of workspaceTasks) {
      if (task.archived) continue
      const isClosed = CLOSED_TASK_STATUSES.includes(task.status)
      if (!isClosed) open++
      if (task.status === 'inbox') inbox++
      if (task.status === 'blocked') blocked++
      if (!isClosed && task.dueDate && new Date(task.dueDate) < now) overdue++
    }
    return { inbox, blocked, overdue, open, total: workspaceTasks.length }
  }, [workspaceTasks])

  // Phase 1: Subtask and attachment metadata counts without N+1 queries
  const metadataCounts = useMemo(() => {
    if (!workspaceTasks) return undefined
    const subtasks = new Map<ID, { total: number; completed: number }>()
    for (const task of workspaceTasks) {
      if (task.parentTaskId) {
        const current = subtasks.get(task.parentTaskId) ?? { total: 0, completed: 0 }
        current.total++
        if (task.status === 'completed') current.completed++
        subtasks.set(task.parentTaskId, current)
      }
    }
    const attachments = new Map<ID, number>()
    for (const att of workspaceAttachments) {
      if (att.taskId) {
        attachments.set(att.taskId, (attachments.get(att.taskId) ?? 0) + 1)
      }
    }
    return { subtasks, attachments }
  }, [workspaceTasks, workspaceAttachments])

  // Memoized query filter
  const filter: TaskFilter = useMemo(() => {
    const activeSearch = TASKS_PAGE_CONFIG.phase1QuickWins ? debouncedSearch : search
    const base: TaskFilter = {
      // In Phase 3, when nested subtasks are enabled, show top-level tasks to prevent visual clutter
      includeSubtasks: !TASKS_PAGE_CONFIG.phase3PowerFeatures,
      includeArchived: statusView === 'all',
    }

    if (activeSearch.trim()) base.search = activeSearch.trim()
    if (projectId) base.projectId = projectId
    if (priority) base.priority = [priority]
    if (tag) base.tags = [tag]

    switch (statusView) {
      case 'open':
        base.status = ['inbox', 'planned', 'in_progress', 'blocked']
        break
      case 'today': {
        const start = fromDayKey(today)
        base.status = ['inbox', 'planned', 'in_progress', 'blocked']
        base.dueBefore = new Date(start.getTime() + 86_400_000).toISOString()
        break
      }
      case 'overdue':
        base.overdue = true
        break
      case 'inbox':
        base.status = ['inbox']
        break
      case 'blocked':
        base.status = ['blocked']
        break
      case 'completed':
        base.status = ['completed']
        break
      case 'all':
        break
    }
    return base
  }, [statusView, debouncedSearch, search, projectId, priority, tag, today])

  const rawTasks = useMemo(
    () => (workspaceTasks ? filterTasks(workspaceTasks, filter) : undefined),
    [workspaceTasks, filter],
  )

  // Phase 3: Sort tasks
  const sortedTasks = useMemo(() => {
    if (!rawTasks) return []
    if (!TASKS_PAGE_CONFIG.phase3PowerFeatures) return rawTasks
    return sortTaskList(rawTasks, sortBy)
  }, [rawTasks, sortBy])

  // Phase 3: Group tasks
  const groupedTasks = useMemo(() => {
    if (!TASKS_PAGE_CONFIG.phase3PowerFeatures) {
      return [{ key: 'all', label: '', count: sortedTasks.length, tasks: sortedTasks }]
    }
    return groupTaskList(sortedTasks, groupBy, projects, t)
  }, [sortedTasks, groupBy, projects, t, today])

  const projectById = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects])

  // Toggle complete with Undo support (Phase 1)
  async function toggle(task: Task) {
    const next = await taskRepo.toggleComplete(task.id)
    if (next?.status === 'completed') {
      toast.success(t('toastCompleted', { title: next.title }), {
        label: t('toastUndo'),
        onClick: () => {
          void taskRepo.toggleComplete(next.id)
        },
      })
    }
  }

  async function handleStatusChange(task: Task, nextStatus: TaskStatus) {
    if (task.status === nextStatus) return
    const updated = await taskRepo.setStatus(task.id, nextStatus)
    if (updated?.status === 'completed') {
      toast.success(t('toastCompleted', { title: updated.title }), {
        label: t('toastUndo'),
        onClick: () => {
          void taskRepo.toggleComplete(updated.id)
        },
      })
    }
  }

  async function handlePriorityChange(task: Task, nextPriority: Priority) {
    if (task.priority === nextPriority) return
    await taskRepo.update(task.id, { priority: nextPriority })
  }

  function handleChangeViewMode(nextMode: TaskViewMode) {
    setViewMode(nextMode)
    try {
      localStorage.setItem(TASKS_VIEW_MODE_STORAGE_KEY, nextMode)
    } catch {
      // Ignore storage errors
    }
  }

  async function duplicate(task: Task) {
    await taskRepo.duplicate(task.id)
    toast.success(t('toastTaskDuplicated'))
  }

  // Delete task with Undo support (Phase 1)
  async function confirmDelete() {
    if (!deleting) return
    const target = deleting
    const impact = await taskRepo.remove(target.id)

    // Remove from multi-selection if present
    setSelectedIds((prev) => {
      const next = new Set(prev)
      next.delete(target.id)
      return next
    })

    toast.success(
      impact.tasks > 1
        ? t('toastDeletedSubtasks', { title: target.title, n: impact.tasks - 1 })
        : t('toastDeleted', { title: target.title }),
      {
        label: t('toastUndo'),
        onClick: () => {
          void taskRepo.restore(impact.snapshot ?? target).then(() => {
            toast.success(t('toastRestored', { title: target.title }))
          })
        },
      },
    )
    setDeleting(null)
  }

  // Phase 3: Batch action handlers
  function handleSelectTask(task: Task, selected: boolean) {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (selected) next.add(task.id)
      else next.delete(task.id)
      return next
    })
  }

  function handleSelectAll() {
    if (!sortedTasks) return
    if (selectedIds.size === sortedTasks.length) {
      setSelectedIds(new Set())
    } else {
      setSelectedIds(new Set(sortedTasks.map((t) => t.id)))
    }
  }

  async function handleBulkComplete() {
    const ids = Array.from(selectedIds)
    if (ids.length === 0) return

    for (const id of ids) {
      await taskRepo.setStatus(id, 'completed')
    }
    toast.success(t('toastBulkCompleted', { n: ids.length }))
    setSelectedIds(new Set())
  }

  async function handleBulkSetPriority(newPriority: Priority) {
    const ids = Array.from(selectedIds)
    if (ids.length === 0) return

    await taskRepo.updateMany(ids, { priority: newPriority })
    toast.success(t('toastBulkPriority', { n: ids.length }))
    setSelectedIds(new Set())
  }

  async function handleBulkMoveProject(newProjectId: string | null) {
    const ids = Array.from(selectedIds)
    if (ids.length === 0) return

    await taskRepo.updateMany(ids, { projectId: newProjectId })
    toast.success(t('toastBulkProject', { n: ids.length }))
    setSelectedIds(new Set())
  }

  async function handleConfirmBulkDelete() {
    if (!bulkDeleting) return
    const items = bulkDeleting
    const snapshots: Array<Task | DeletedTaskSnapshot> = []
    for (const item of items) {
      const impact = await taskRepo.remove(item.id)
      if (impact.tasks > 0) {
        snapshots.push(impact.snapshot ?? item)
      }
    }
    toast.success(t('toastBulkDeleted', { n: items.length }), {
      label: t('toastUndo'),
      onClick: () => {
        void (async () => {
          for (let i = snapshots.length - 1; i >= 0; i--) {
            await taskRepo.restore(snapshots[i])
          }
          toast.success(
            t('toastRestored', {
              title: items.length === 1 ? items[0].title : `${items.length}`,
            }),
          )
        })()
      },
    })
    setSelectedIds(new Set())
    setBulkDeleting(null)
  }

  function toggleExpandSubtasks(taskId: ID) {
    setExpandedSubtasks((prev) => {
      const next = new Set(prev)
      if (next.has(taskId)) next.delete(taskId)
      else next.add(taskId)
      return next
    })
  }

  function toggleGroupCollapse(groupKey: string) {
    setCollapsedGroups((prev) => {
      const next = new Set(prev)
      if (next.has(groupKey)) next.delete(groupKey)
      else next.add(groupKey)
      return next
    })
  }

  const openCount =
    sortedTasks?.filter((t) => t.status !== 'completed' && t.status !== 'cancelled').length ?? 0

  const hasActiveFilters = Boolean(
    search.trim() ||
    statusView !== 'open' ||
    projectId ||
    priority ||
    tag ||
    groupBy !== 'none' ||
    sortBy !== 'order'
  )

  function handleResetFilters() {
    setSearch('')
    setStatusView('open')
    setProjectId('')
    setPriority('')
    setTag('')
    setGroupBy('none')
    setSortBy('order')
  }

  return (
    <>
      {/* Top Header with Centered Wide Search Bar */}
      <div className="mb-5 flex flex-col md:flex-row items-center justify-between gap-4">
        <div className="shrink-0 text-start w-full md:w-auto">
          <h1 className="text-xl font-bold tracking-tight text-foreground">{t('tasksTitle')}</h1>
          <p className="mt-0.5 text-xs text-muted-foreground">{t('tasksDesc')}</p>
        </div>

        {/* Centered Large Search Bar */}
        <div className="w-full flex-1 md:max-w-3xl md:mx-4">
          <div className="relative w-full">
            <MagnifyingGlass className="pointer-events-none absolute top-1/2 start-3.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <input
              ref={searchInputRef}
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('tasksSearchPlaceholder')}
              className="h-10 w-full rounded-xl border border-border/80 bg-card pe-10 ps-10 text-sm shadow-xs placeholder:text-muted-foreground/70 transition-all focus:border-accent focus:bg-background focus:outline-none focus:ring-2 focus:ring-accent/20"
            />
            {search ? (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="absolute top-1/2 end-2.5 -translate-y-1/2 rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer transition-colors"
                title={t('tasksClearSearchBtn')}
              >
                <X className="size-4" />
              </button>
            ) : (
              <kbd className="pointer-events-none absolute top-1/2 end-3 -translate-y-1/2 hidden sm:inline-flex items-center rounded-md border border-border/80 bg-muted/60 px-1.5 py-0.5 text-[10px] font-mono text-muted-foreground shadow-2xs">
                /
              </kbd>
            )}
          </div>
        </div>

        {/* Balanced status indicator on the end */}
        <div className="hidden md:flex items-center justify-end shrink-0 min-w-24 text-xs text-muted-foreground">
          {sortedTasks && sortedTasks.length > 0 ? (
            <span className="rounded-full bg-muted/60 px-2.5 py-1 text-[11px] font-medium text-muted-foreground">
              {openCount} {t('filterOpen')}
            </span>
          ) : null}
        </div>
      </div>

      {/* 3 Compact Horizontal KPI Cards */}
      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        {/* Card 1: Showing (Open) */}
        <div
          role="button"
          tabIndex={0}
          onClick={() => setStatusView((prev) => (prev === 'open' ? 'all' : 'open'))}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault()
              setStatusView((prev) => (prev === 'open' ? 'all' : 'open'))
            }
          }}
          className={cn(
            'flex items-center justify-between rounded-card border bg-card p-3.5 transition-all cursor-pointer select-none',
            'hover:border-blue-500/40 hover:bg-blue-500/[0.02]',
            statusView === 'open'
              ? 'border-blue-500/60 bg-blue-500/[0.06] ring-2 ring-blue-500/25 shadow-xs'
              : 'border-border',
          )}
        >
          <div className="min-w-0">
            <span className="text-xs font-semibold text-foreground">
              {t('tasksShowing')}
            </span>
            <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
              {t('tasksOpenInView', { n: openCount })}
            </p>
          </div>
          <div className="flex items-center gap-2.5 shrink-0">
            <span className="text-xl font-bold tabular-nums text-foreground" dir="ltr">
              {sortedTasks?.length ?? '…'}
            </span>
            <div className="flex size-8 items-center justify-center rounded-lg bg-blue-500/10 text-blue-500 dark:bg-blue-400/15 dark:text-blue-400">
              <FunnelSimple className="size-4" />
            </div>
          </div>
        </div>

        {/* Card 2: Inbox */}
        <div
          role="button"
          tabIndex={0}
          onClick={() => setStatusView((prev) => (prev === 'inbox' ? 'open' : 'inbox'))}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault()
              setStatusView((prev) => (prev === 'inbox' ? 'open' : 'inbox'))
            }
          }}
          className={cn(
            'flex items-center justify-between rounded-card border bg-card p-3.5 transition-all cursor-pointer select-none',
            'hover:border-amber-500/40 hover:bg-amber-500/[0.02]',
            statusView === 'inbox'
              ? 'border-amber-500/60 bg-amber-500/[0.06] ring-2 ring-amber-500/25 shadow-xs'
              : 'border-border',
          )}
        >
          <div className="min-w-0">
            <span className="text-xs font-semibold text-foreground">
              {t('tasksInbox')}
            </span>
            <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
              {t('tasksUnprocessed')}
            </p>
          </div>
          <div className="flex items-center gap-2.5 shrink-0">
            <span className="text-xl font-bold tabular-nums text-foreground" dir="ltr">
              {TASKS_PAGE_CONFIG.phase1QuickWins
                ? (globalCounts?.inbox ?? 0)
                : (sortedTasks?.filter((task) => task.status === 'inbox').length ?? 0)}
            </span>
            <div className="flex size-8 items-center justify-center rounded-lg bg-amber-500/10 text-amber-500 dark:bg-amber-400/15 dark:text-amber-400">
              <Tray className="size-4" />
            </div>
          </div>
        </div>

        {/* Card 3: Blocked */}
        <div
          role="button"
          tabIndex={0}
          onClick={() => setStatusView((prev) => (prev === 'blocked' ? 'open' : 'blocked'))}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault()
              setStatusView((prev) => (prev === 'blocked' ? 'open' : 'blocked'))
            }
          }}
          className={cn(
            'flex items-center justify-between rounded-card border bg-card p-3.5 transition-all cursor-pointer select-none',
            'hover:border-rose-500/40 hover:bg-rose-500/[0.02]',
            statusView === 'blocked'
              ? 'border-rose-500/60 bg-rose-500/[0.06] ring-2 ring-rose-500/25 shadow-xs'
              : 'border-border',
          )}
        >
          <div className="min-w-0">
            <span className="text-xs font-semibold text-foreground">
              {t('tasksBlocked')}
            </span>
            <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
              {t('tasksWaitingOn')}
            </p>
          </div>
          <div className="flex items-center gap-2.5 shrink-0">
            <span
              className={cn(
                'text-xl font-bold tabular-nums',
                (TASKS_PAGE_CONFIG.phase1QuickWins
                  ? (globalCounts?.blocked ?? 0)
                  : (sortedTasks?.filter((task) => task.status === 'blocked').length ?? 0)) > 0
                  ? 'text-rose-500 dark:text-rose-400'
                  : 'text-foreground',
              )}
              dir="ltr"
            >
              {TASKS_PAGE_CONFIG.phase1QuickWins
                ? (globalCounts?.blocked ?? 0)
                : (sortedTasks?.filter((task) => task.status === 'blocked').length ?? 0)}
            </span>
            <div className="flex size-8 items-center justify-center rounded-lg bg-rose-500/10 text-rose-500 dark:bg-rose-400/15 dark:text-rose-400">
              <ShieldWarning className="size-4" />
            </div>
          </div>
        </div>
      </div>

      {/* Main Single-Row Filter & Control Toolbar */}
      <Card className="mb-4 p-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          {/* Start: Status views Segmented Control + List/Table View Switcher */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="no-scrollbar overflow-x-auto">
              <SegmentedControl
                value={statusView}
                options={(Object.keys(STATUS_VIEW_KEY) as StatusView[]).map((view) => ({
                  value: view,
                  label: t(STATUS_VIEW_KEY[view]),
                }))}
                onChange={setStatusView}
              />
            </div>

            <div
              role="group"
              aria-label={t('tasksViewModeAria')}
              className="flex items-center rounded-lg border border-border bg-card p-0.5"
            >
              <button
                type="button"
                aria-pressed={viewMode === 'list'}
                onClick={() => handleChangeViewMode('list')}
                className={cn(
                  'flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer',
                  viewMode === 'list'
                    ? 'bg-accent text-accent-foreground'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                <List className="size-3.5" />
                <span>{t('tasksViewList')}</span>
              </button>
              <button
                type="button"
                aria-pressed={viewMode === 'table'}
                onClick={() => handleChangeViewMode('table')}
                className={cn(
                  'flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer',
                  viewMode === 'table'
                    ? 'bg-accent text-accent-foreground'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                <Table className="size-3.5" />
                <span>{t('tasksViewTable')}</span>
              </button>
            </div>
          </div>

          {/* End: Filters, Grouping, Sorting, Reset */}
          <div className="flex flex-wrap items-center gap-2">
            <OptionSelect
              value={projectId}
              placeholder={t('tasksAllProjects')}
              onChange={setProjectId}
              options={projects.map((p) => ({ value: p.id, label: p.name }))}
              className="h-8 w-36 text-xs"
            />
            <OptionSelect
              value={priority}
              placeholder={t('tasksAnyPriority')}
              onChange={setPriority}
              options={PRIORITIES.map((p) => ({ value: p, label: priorityLabel(p) }))}
              className="h-8 w-28 text-xs"
            />
            <OptionSelect
              value={tag}
              placeholder={t('tasksAnyTag')}
              onChange={setTag}
              options={tags.map((tag) => ({ value: tag, label: `#${tag}` }))}
              className="h-8 w-28 text-xs"
            />

            {TASKS_PAGE_CONFIG.phase3PowerFeatures ? (
              <>
                <div className="hidden sm:block h-4 w-px bg-border/60 mx-0.5" />
                <div className="flex items-center gap-1">
                  <Stack className="size-3.5 text-muted-foreground" />
                  <OptionSelect<GroupByMode>
                    value={groupBy}
                    onChange={setGroupBy}
                    options={[
                      { value: 'none', label: t('groupByNone') },
                      { value: 'project', label: t('groupByProject') },
                      { value: 'priority', label: t('groupByPriority') },
                      { value: 'dueDate', label: t('groupByDueDate') },
                    ]}
                    className="h-8 w-32 text-xs"
                  />
                </div>
                <div className="flex items-center gap-1">
                  <SlidersHorizontal className="size-3.5 text-muted-foreground" />
                  <OptionSelect<SortByMode>
                    value={sortBy}
                    onChange={setSortBy}
                    options={[
                      { value: 'order', label: t('sortByOrder') },
                      { value: 'dueDate', label: t('sortByDueDate') },
                      { value: 'priority', label: t('sortByPriority') },
                      { value: 'title', label: t('sortByTitle') },
                      { value: 'createdAt', label: t('sortByCreated') },
                    ]}
                    className="h-8 w-30 text-xs"
                  />
                </div>
              </>
            ) : null}

            {hasActiveFilters ? (
              <Button
                variant="ghost"
                size="sm"
                onClick={handleResetFilters}
                className="h-8 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground cursor-pointer"
                title={t('tasksResetFilters')}
              >
                <ArrowCounterClockwise className="size-3" />
                <span className="hidden sm:inline">{t('tasksResetFilters')}</span>
              </Button>
            ) : null}

            {TASKS_PAGE_CONFIG.phase3PowerFeatures && sortedTasks.length > 0 ? (
              <Button
                variant={selectedIds.size > 0 ? 'secondary' : 'ghost'}
                size="sm"
                onClick={handleSelectAll}
                className={cn(
                  'h-8 text-xs px-2 cursor-pointer',
                  selectedIds.size > 0 ? 'font-semibold text-accent' : 'text-muted-foreground',
                )}
                title={
                  selectedIds.size === sortedTasks.length
                    ? t('bulkDeselectAll')
                    : t('bulkSelectAll')
                }
              >
                {selectedIds.size === sortedTasks.length
                  ? t('bulkDeselectAll')
                  : selectedIds.size > 0
                    ? t('bulkSelected', { n: selectedIds.size })
                    : t('bulkSelectAll')}
              </Button>
            ) : null}

            <Link to="/assistant?prompt=%DA%A9%D8%A7%D8%B1%D9%87%D8%A7%DB%8C%20%D8%A8%D8%A7%D8%B2%20%D9%85%D9%86%20%D8%B1%D9%88%20%D8%A8%D8%B1%D8%B1%D8%B3%DB%8C%20%DA%A9%D9%86">
              <Button size="sm" variant="secondary" className="h-8 gap-1.5 text-xs text-accent">
                <Sparkle className="size-3.5" />
                <span className="hidden sm:inline">{t('withAssistant')}</span>
              </Button>
            </Link>
          </div>
        </div>
      </Card>

      {/* Task List / Virtualized Container */}
      <Card className="overflow-hidden">
        {/* Inline Quick Add permanently at top of list */}
        <TaskInlineAdd
          workspaceId={workspaceId}
          defaultProjectId={projectId || null}
          currentStatusView={statusView}
        />

        {!rawTasks ? (
          <LoadingState label={t('tasksLoading')} />
        ) : sortedTasks.length === 0 ? (
          <EmptyState
            icon={<FunnelSimple className="size-8" />}
            title={t('tasksNoMatch')}
            description={t('tasksNoMatchDesc')}
            action={
              <Button variant="primary" onClick={() => setQuickAddOpen(true)}>
                <Plus className="size-4" />
                {t('shellNewTask')}
              </Button>
            }
          />
        ) : viewMode === 'table' ? (
          <TaskTableView
            groups={groupedTasks}
            collapsedGroups={collapsedGroups}
            onToggleGroupCollapse={toggleGroupCollapse}
            projectById={projectById}
            metadataCounts={metadataCounts}
            selectedIds={TASKS_PAGE_CONFIG.phase3PowerFeatures ? selectedIds : undefined}
            onSelectChange={TASKS_PAGE_CONFIG.phase3PowerFeatures ? handleSelectTask : undefined}
            onToggle={toggle}
            onStatusChange={handleStatusChange}
            onPriorityChange={handlePriorityChange}
            onOpen={(task) => setEditingId(task.id)}
            onDelete={setDeleting}
          />
        ) : (
          <div className="divide-y divide-border/40">
            {groupedTasks.map((group) => {
              const isGroupCollapsed = collapsedGroups.has(group.key)
              return (
                <div key={group.key}>
                  {group.label ? (
                    <button
                      type="button"
                      onClick={() => toggleGroupCollapse(group.key)}
                      className="flex w-full items-center justify-between bg-muted/40 px-3.5 py-2 text-xs font-semibold text-foreground transition-colors hover:bg-muted/70 cursor-pointer"
                    >
                      <div className="flex items-center gap-2">
                        {group.color ? (
                          <span
                            className="size-2 rounded-full"
                            style={{ backgroundColor: group.color }}
                          />
                        ) : null}
                        <span>{group.label}</span>
                        <span className="rounded-full bg-muted px-1.5 py-0.2 text-[10px] text-muted-foreground">
                          {group.count}
                        </span>
                      </div>
                      <CaretDown
                        className={cn(
                          'size-3.5 text-muted-foreground transition-transform',
                          isGroupCollapsed ? '-rotate-90' : '',
                        )}
                      />
                    </button>
                  ) : null}

                  {!isGroupCollapsed ? (
                    <VirtualTaskList
                      items={group.tasks}
                      getItemKey={(task) => task.id}
                      enabled={TASKS_PAGE_CONFIG.phase2Performance}
                      renderItem={(task) => {
                        const subInfo = metadataCounts?.subtasks.get(task.id)
                        const attCount = metadataCounts?.attachments.get(task.id)
                        const isExpanded = expandedSubtasks.has(task.id)

                        return (
                          <div key={task.id}>
                            <TaskRow
                              task={task}
                              project={
                                task.projectId
                                  ? (projectById.get(task.projectId) ?? null)
                                  : null
                              }
                              subtaskCount={subInfo?.total}
                              completedSubtasks={subInfo?.completed}
                              attachmentCount={attCount}
                              selected={
                                TASKS_PAGE_CONFIG.phase3PowerFeatures
                                  ? selectedIds.has(task.id)
                                  : undefined
                              }
                              hasAnySelection={selectedIds.size > 0}
                              onSelectChange={
                                TASKS_PAGE_CONFIG.phase3PowerFeatures
                                  ? handleSelectTask
                                  : undefined
                              }
                              onToggle={toggle}
                              onOpen={(t) => setEditingId(t.id)}
                              onEdit={(t) => setEditingId(t.id)}
                              onDuplicate={duplicate}
                              onDelete={setDeleting}
                              onStartFocus={(t) => navigate(`/focus?task=${t.id}`)}
                              extra={
                                (subInfo?.total ?? 0) > 0 &&
                                TASKS_PAGE_CONFIG.phase3PowerFeatures ? (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation()
                                      toggleExpandSubtasks(task.id)
                                    }}
                                    className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-accent hover:bg-accent/10 transition-colors cursor-pointer"
                                    title={
                                      isExpanded
                                        ? t('tasksCollapseSubtasks')
                                        : t('tasksExpandSubtasks')
                                    }
                                  >
                                    <CaretDown
                                      className={cn(
                                        'size-3 transition-transform',
                                        isExpanded ? 'rotate-180' : '',
                                      )}
                                    />
                                    <span>
                                      {isExpanded
                                        ? t('tasksCollapseSubtasks')
                                        : t('tasksExpandSubtasks')}
                                    </span>
                                  </button>
                                ) : null
                              }
                            />

                            {/* Phase 3: Nested collapsible subtasks */}
                            {isExpanded && TASKS_PAGE_CONFIG.phase3PowerFeatures ? (
                              <TaskNestedSubtasks
                                parentTaskId={task.id}
                                workspaceId={workspaceId}
                                onToggle={toggle}
                                onOpen={(t) => setEditingId(t.id)}
                                onDelete={setDeleting}
                                onStartFocus={(t) => navigate(`/focus?task=${t.id}`)}
                              />
                            ) : null}
                          </div>
                        )
                      }}
                    />
                  ) : null}
                </div>
              )
            })}
          </div>
        )}
      </Card>

      {/* Phase 3: Floating Batch Operations Toolbar */}
      {TASKS_PAGE_CONFIG.phase3PowerFeatures ? (
        <TaskBatchBar
          selectedCount={selectedIds.size}
          projects={projects}
          onClearSelection={() => setSelectedIds(new Set())}
          onCompleteSelected={() => void handleBulkComplete()}
          onSetPrioritySelected={(p) => void handleBulkSetPriority(p)}
          onMoveProjectSelected={(pid) => void handleBulkMoveProject(pid)}
          onDeleteSelected={() => {
            const tasksToDelete = (sortedTasks ?? []).filter((t) => selectedIds.has(t.id))
            setBulkDeleting(tasksToDelete)
          }}
        />
      ) : null}

      <QuickAddDialog open={quickAddOpen} onClose={() => setQuickAddOpen(false)} />
      <TaskEditorModal
        mode="drawer"
        taskId={editingId}
        open={editingId != null}
        onClose={() => setEditingId(null)}
      />

      {/* Delete Confirmation Modal for Single Task */}
      <ConfirmDialog
        open={deleting != null}
        onClose={() => setDeleting(null)}
        onConfirm={confirmDelete}
        title={t('tasksDeleteTitle')}
        confirmLabel={t('cDelete')}
        cancelLabel={t('cCancel')}
        message={deleting ? t('tasksDeleteMsg', { title: deleting.title }) : null}
      />

      {/* Delete Confirmation Modal for Bulk Selection */}
      <ConfirmDialog
        open={bulkDeleting != null}
        onClose={() => setBulkDeleting(null)}
        onConfirm={handleConfirmBulkDelete}
        title={t('tasksDeleteTitle')}
        confirmLabel={t('cDelete')}
        cancelLabel={t('cCancel')}
        message={
          bulkDeleting
            ? t('toastBulkDeleted', { n: bulkDeleting.length }) +
              ' — ' +
              t('tasksDeleteMsg', { title: '…' })
            : null
        }
      />
    </>
  )
}
