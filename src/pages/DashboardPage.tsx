import {
  ArrowCounterClockwise,
  ArrowRight,
  CalendarDots,
  CaretDown,
  Check,
  CheckCircle,
  CheckSquare,
  Flame,
  Folders,
  NotePencil,
  Pause,
  Play,
  Plus,
  Repeat,
  Sparkle,
  Stop,
  Target,
  Timer,
  Tray,
  TrendDown,
  TrendUp,
  Warning,
  X,
} from '@phosphor-icons/react'
import { addDays, subDays } from 'date-fns'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { QuickAddDialog } from '@/components/tasks/QuickAddDialog'
import { TaskEditorModal } from '@/components/tasks/TaskEditorModal'
import { TaskTableView } from '@/components/tasks/TaskTableView'
import {
  Button,
  Card,
  CardBody,
  CardHeader,
  EmptyState,
  LoadingState,
  Menu,
  PriorityDot,
  ProgressBar,
  ScoreRing,
  StatusBadge,
  toast,
  type MenuItem,
} from '@/components/ui'
import { CLOSED_TASK_STATUSES } from '@/config/constants'
import { useCurrentDay } from '@/hooks/useCurrentDay'
import { useSnapshot } from '@/hooks/useSnapshot'
import { intlLocale, priorityLabel, ratingLabel, useI18n, useT } from '@/i18n'
import { CreateGoalModal } from '@/pages/GoalsPage'
import { HabitModal } from '@/pages/HabitsPage'
import { CreateProjectModal } from '@/pages/ProjectsPage'
import { DashboardInstallmentsCard } from '@/components/projects/DashboardInstallmentsCard'
import { buildAnalyticsIndex, buildDashboardSummary, dayScoreSeries, scoreTrend } from '@/services/analytics'
import { SEVERITY_CLASS, SEVERITY_TEXT, buildRecommendations } from '@/services/recommendations'
import { habitRepo } from '@/storage/habitRepo'
import { taskRepo } from '@/storage/taskRepo'
import { getPhaseMinutes, useFocusStore } from '@/stores/focusStore'
import { useWorkspace } from '@/stores/workspace'
import type { ID, Priority, Task, TaskStatus, WorkspaceSettings } from '@/types'
import { cn } from '@/utils/cn'
import {
  dayKeysBetween,
  formatDate,
  formatDuration,
  formatTimer,
  fromDayKey,
  toDayKey,
  toPersianDigits,
  todayKey,
} from '@/utils/date'
import { formatJalali, toJalaliParts } from '@/utils/jalali'

/**
 * Dashboard — Bento Liquid Glass overview answering "what should I do right now,
 * and how am I doing?".
 *
 * Everything derives from one workspace snapshot so numbers never disagree.
 * Heavy analytics derivations are memoized and isolated from 1-second focus ticks.
 */

/**
 * Isolated active focus session banner so 1-second timer ticks only re-render
 * this banner instead of the entire DashboardPage tree.
 */
function ActiveFocusBanner({
  workspaceId,
  settings,
}: {
  workspaceId: ID
  settings: WorkspaceSettings
}) {
  const t = useT()
  const focusRunning = useFocusStore((s) => s.running)
  const focusElapsed = useFocusStore((s) => s.elapsedSeconds)
  const focusMode = useFocusStore((s) => s.mode)
  const focusPhase = useFocusStore((s) => s.phase)
  const focusCycle = useFocusStore((s) => s.cycle)
  const focusCountdown = useFocusStore((s) => s.countdownMinutes)
  const focusTaskTitle = useFocusStore((s) => s.taskTitle)
  const startFocus = useFocusStore((s) => s.start)
  const pauseFocus = useFocusStore((s) => s.pause)
  const stopFocus = useFocusStore((s) => s.stop)

  if (!focusRunning && focusElapsed === 0) return null

  const focusTotal = getPhaseMinutes(focusMode, focusPhase, focusCountdown, settings.pomodoro) * 60
  const focusRemaining =
    focusMode === 'stopwatch' ? focusElapsed : Math.max(0, focusTotal - focusElapsed)

  return (
    <div className="liquid-glass-dark mb-4 flex flex-wrap items-center justify-between gap-3 rounded-3xl p-4 transition-all">
      <div className="flex items-center gap-3">
        <div
          className={cn(
            'flex size-10 shrink-0 items-center justify-center rounded-2xl text-white shadow-sm',
            focusRunning ? 'animate-pulse bg-[#8499C6]' : 'bg-white/15',
          )}
        >
          <Timer weight="duotone" className="size-5" />
        </div>
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold tracking-wide text-[#A5B8E4]">
              {t('dashActiveFocusSession')}
            </span>
            <span className="rounded-full bg-white/15 px-2.5 py-0.5 text-[10px] font-medium text-white">
              {focusPhase === 'work'
                ? t('focusPhaseWork', { cycle: focusCycle })
                : focusPhase === 'short_break'
                  ? t('focusPhaseShortBreak')
                  : t('focusPhaseLongBreak')}
            </span>
          </div>
          <div className="mt-0.5 truncate text-sm font-medium text-white">
            {focusTaskTitle || t('focusGeneralSession')}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="text-2xl font-bold tabular-nums text-white" dir="ltr">
          {formatTimer(focusRemaining)}
        </div>
        <div className="flex items-center gap-1.5">
          {focusRunning ? (
            <Button
              variant="secondary"
              size="sm"
              className="border-white/20 bg-white/15 text-white hover:bg-white/25"
              onClick={() => pauseFocus()}
            >
              <Pause weight="fill" className="size-3.5" />
              {t('dashPauseFocus')}
            </Button>
          ) : (
            <Button
              variant="primary"
              size="sm"
              className="bg-white text-[#262A32] hover:bg-white/90"
              onClick={() => startFocus(workspaceId, settings)}
            >
              <Play weight="fill" className="size-3.5" />
              {t('dashResumeFocus')}
            </Button>
          )}
          <Button
            variant="ghost"
            size="sm"
            className="text-white/80 hover:bg-white/15 hover:text-white"
            onClick={() => void stopFocus(workspaceId, settings)}
            title={t('dashStopFocus')}
          >
            <Stop weight="fill" className="size-3.5" />
            {t('dashStopFocus')}
          </Button>
          <Link to="/focus">
            <Button
              variant="ghost"
              size="sm"
              className="text-white/85 hover:bg-white/15 hover:text-white"
            >
              {t('focusTitle')}
              <ArrowRight weight="regular" className="size-3.5 rtl:rotate-180" />
            </Button>
          </Link>
        </div>
      </div>
    </div>
  )
}

export function DashboardPage() {
  const t = useT()
  const language = useI18n((s) => s.language)
  const navigate = useNavigate()
  const workspace = useWorkspace()
  const snapshot = useSnapshot()
  const [editingId, setEditingId] = useState<ID | null>(null)
  const [quickAddOpen, setQuickAddOpen] = useState(false)
  const [createProjectOpen, setCreateProjectOpen] = useState(false)
  const [createGoalOpen, setCreateGoalOpen] = useState(false)
  const [createHabitOpen, setCreateHabitOpen] = useState(false)
  const [selectedUpcomingDay, setSelectedUpcomingDay] = useState<string | null>(null)
  const [upcomingExpandedAll, setUpcomingExpandedAll] = useState(false)
  const [upcomingResetTrigger, setUpcomingResetTrigger] = useState(0)

  const formatNum = useCallback(
    (n: number | string) => (language === 'fa' ? toPersianDigits(n) : String(n)),
    [language],
  )

  // Daily Scratchpad persisted in localStorage
  const currentTodayKey = useCurrentDay()
  const scratchpadKey = `flowos_scratchpad_${workspace.id}_${currentTodayKey}`
  const [bannerDismissed, setBannerDismissed] = useState(() => {
    if (typeof window === 'undefined') return false
    return sessionStorage.getItem('flowos_dismissed_assistant_banner') === '1'
  })
  const [scratchpadState, setScratchpadState] = useState(() => ({
    key: scratchpadKey,
    text: typeof window === 'undefined' ? '' : (localStorage.getItem(scratchpadKey) ?? ''),
  }))

  useEffect(() => {
    setScratchpadState({
      key: scratchpadKey,
      text: typeof window === 'undefined' ? '' : (localStorage.getItem(scratchpadKey) ?? ''),
    })
  }, [scratchpadKey])

  const scratchpad =
    scratchpadState.key === scratchpadKey
      ? scratchpadState.text
      : typeof window === 'undefined'
        ? ''
        : (localStorage.getItem(scratchpadKey) ?? '')

  const handleScratchpadChange = useCallback(
    (text: string) => {
      setScratchpadState({ key: scratchpadKey, text })
      if (typeof window !== 'undefined') {
        localStorage.setItem(scratchpadKey, text)
      }
    },
    [scratchpadKey],
  )

  const toggle = useCallback(
    async (task: Task) => {
      const next = await taskRepo.toggleComplete(task.id)
      if (next?.status === 'completed') toast.success(t('toastCompleted', { title: next.title }))
    },
    [t],
  )

  const openEditor = useCallback((task: Task) => setEditingId(task.id), [])

  const handleStatusChange = useCallback(
    async (task: Task, nextStatus: TaskStatus) => {
      if (task.status === nextStatus) return
      const updated = await taskRepo.setStatus(task.id, nextStatus)
      if (updated?.status === 'completed') {
        toast.success(t('toastCompleted', { title: updated.title }))
      }
    },
    [t],
  )

  const handlePriorityChange = useCallback(async (task: Task, nextPriority: Priority) => {
    if (task.priority === nextPriority) return
    await taskRepo.update(task.id, { priority: nextPriority })
  }, [])

  // Memoized heavy analytics derivation — runs ONLY when snapshot changes
  const memoizedData = useMemo(() => {
    if (!snapshot || (snapshot.tasks.length === 0 && snapshot.projects.length === 0)) {
      return null
    }

    const liveNow = new Date()
    const now = toDayKey(liveNow) === currentTodayKey ? liveNow : fromDayKey(currentTodayKey)
    const analyticsContext = buildAnalyticsIndex(snapshot)
    const summary = buildDashboardSummary(snapshot, now, analyticsContext)
    const recommendations = buildRecommendations(snapshot, now, analyticsContext).slice(0, 4)
    const projectById = new Map(snapshot.projects.map((p) => [p.id, p]))
    const subtasksByParent = new Map<ID, Task[]>()
    for (const item of snapshot.tasks) {
      if (!item.parentTaskId || item.archived) continue
      const list = subtasksByParent.get(item.parentTaskId)
      if (list) list.push(item)
      else subtasksByParent.set(item.parentTaskId, [item])
    }
    for (const list of subtasksByParent.values()) {
      list.sort((a, b) => a.order - b.order)
    }
    const trend = scoreTrend(
      dayScoreSeries(snapshot, dayKeysBetween(subDays(now, 13), now), now, analyticsContext),
    )

    // 7-day capsule mini-bars from real workspace workload/completions
    const recent7DaysKeys = dayKeysBetween(subDays(now, 6), now)
    const recentBarsRaw = recent7DaysKeys.map((key) => {
      const dayTasks = analyticsContext.workloadByDay.get(key) ?? []
      const completed = dayTasks.filter((item) => item.status === 'completed').length
      return {
        key,
        completed,
        total: dayTasks.length,
        value: completed > 0 ? completed : dayTasks.length,
      }
    })
    const maxBarValue = Math.max(1, ...recentBarsRaw.map((b) => b.value))
    const recent7Bars = recentBarsRaw.map((b) => ({
      ...b,
      pct: b.value === 0 ? 16 : Math.max(24, Math.round((b.value / maxBarValue) * 100)),
      hasCompleted: b.completed > 0,
    }))

    const yesterdayDelta =
      summary.yesterdayScore != null && !summary.today.score.noData
        ? Math.round(summary.today.score.score - summary.yesterdayScore)
        : null

    return {
      now,
      summary,
      recommendations,
      projectById,
      subtasksByParent,
      trend,
      yesterdayDelta,
      recent7Bars,
    }
  }, [snapshot, currentTodayKey])

  // Enhanced next 7 days model for the header calendar strip and expandable list
  const upcomingDays = useMemo(() => {
    const list: {
      key: string
      date: Date
      dayName: string
      shortLabel: string
      dayNumber: string
      count: number
      tasks: Task[]
      isTomorrow: boolean
    }[] = []

    const upcomingTasks = memoizedData?.summary.upcoming ?? []
    const baseNow = memoizedData?.now ?? new Date()

    for (let i = 1; i <= 7; i++) {
      const d = addDays(baseNow, i)
      const k = toDayKey(d)
      const dayTasks = upcomingTasks.filter((task) => task.dueDate && toDayKey(task.dueDate) === k)
      const parts = toJalaliParts(d)
      const dayName =
        language === 'fa'
          ? formatJalali(d, 'EEEE')
          : d.toLocaleDateString(intlLocale(), { weekday: 'long' })
      const shortLabel =
        language === 'fa'
          ? formatJalali(d, 'EEE')
          : d.toLocaleDateString(intlLocale(), { weekday: 'short' })
      const dayNumber = language === 'fa' ? toPersianDigits(parts.day) : String(d.getDate())

      list.push({
        key: k,
        date: d,
        dayName,
        shortLabel,
        dayNumber,
        count: dayTasks.length,
        tasks: dayTasks,
        isTomorrow: i === 1,
      })
    }
    return list
  }, [memoizedData?.summary.upcoming, memoizedData?.now, language])

  const displayedUpcomingGroups = useMemo(() => {
    if (selectedUpcomingDay) {
      return upcomingDays.filter((d) => d.key === selectedUpcomingDay)
    }
    if (upcomingExpandedAll) {
      return upcomingDays.filter((d) => d.tasks.length > 0)
    }
    return []
  }, [upcomingDays, selectedUpcomingDay, upcomingExpandedAll])

  if (!snapshot) return <LoadingState label={t('dashBuilding')} />

  if (snapshot.tasks.length === 0 && snapshot.projects.length === 0) {
    return (
      <>
        <div className="mb-6">
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
            <span>{t('dashWelcomeTitle', { name: workspace.name })}</span>
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">{t('dashWelcomeDesc')}</p>
        </div>
        <EmptyState
          icon={<CheckCircle weight="duotone" className="size-7 text-[#8499C6]" />}
          title={t('dashEmptyTitle')}
          description={t('dashEmptyDesc')}
          action={
            <div className="flex flex-wrap items-center justify-center gap-3">
              <Button variant="primary" onClick={() => setQuickAddOpen(true)}>
                <Plus weight="bold" className="size-4" />
                {t('shellNewTask')}
              </Button>
              <Button variant="secondary" onClick={() => navigate('/projects')}>
                <Folders weight="duotone" className="size-4" />
                {t('dashAllProjects')}
              </Button>
            </div>
          }
        />
        <QuickAddDialog open={quickAddOpen} onClose={() => setQuickAddOpen(false)} />
      </>
    )
  }

  if (!memoizedData) return null

  const {
    now,
    summary,
    recommendations,
    projectById,
    subtasksByParent,
    trend,
    yesterdayDelta,
    recent7Bars,
  } = memoizedData

  const todayCompletionPct =
    summary.today.workload.length > 0
      ? Math.round((summary.today.completed.length / summary.today.workload.length) * 100)
      : 0

  const quickActions: MenuItem[] = [
    {
      label: (
        <span className="flex items-center gap-2">
          <CheckSquare weight="duotone" className="size-4 text-accent" />
          <span>{t('dashNewTask')}</span>
          <kbd className="ms-auto rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-normal text-muted-foreground">
            N
          </kbd>
        </span>
      ),
      onSelect: () => setQuickAddOpen(true),
    },
    {
      label: (
        <span className="flex items-center gap-2">
          <Folders weight="duotone" className="size-4 text-accent" />
          <span>{t('dashNewProject')}</span>
        </span>
      ),
      onSelect: () => setCreateProjectOpen(true),
    },
    {
      label: (
        <span className="flex items-center gap-2">
          <Target weight="duotone" className="size-4 text-accent" />
          <span>{t('dashNewGoal')}</span>
        </span>
      ),
      onSelect: () => setCreateGoalOpen(true),
    },
    {
      label: (
        <span className="flex items-center gap-2">
          <Repeat weight="duotone" className="size-4 text-accent" />
          <span>{t('dashNewHabit')}</span>
        </span>
      ),
      onSelect: () => setCreateHabitOpen(true),
    },
    {
      separated: true,
      label: (
        <span className="flex items-center gap-2">
          <Timer weight="duotone" className="size-4 text-accent" />
          <span>{t('dashStartFocusSession')}</span>
        </span>
      ),
      onSelect: () => {
        const focus = useFocusStore.getState()
        if (!focus.running) {
          focus.start(workspace.id, workspace.settings)
        }
      },
    },
  ]

  const isUpcomingPanelOpen = selectedUpcomingDay !== null || upcomingExpandedAll
  const hasDisplayedUpcomingTasks =
    displayedUpcomingGroups.length > 0 && displayedUpcomingGroups.some((g) => g.tasks.length > 0)
  const selectedUpcomingMatch = selectedUpcomingDay
    ? upcomingDays.find((d) => d.key === selectedUpcomingDay)
    : undefined
  const upcomingPanelTitle = selectedUpcomingMatch
    ? language === 'fa'
      ? formatJalali(selectedUpcomingMatch.date, 'EEEE d MMMM')
      : selectedUpcomingMatch.date.toLocaleDateString(intlLocale(), {
          weekday: 'long',
          day: 'numeric',
          month: 'long',
        })
    : t('dashNext7')
  const upcomingDeadlineLabel =
    summary.upcoming.length === 0
      ? t('dashNoDeadlinesWeek')
      : summary.upcoming.length === 1
        ? t('dashDeadline1', { n: formatNum(1) })
        : t('dashDeadlineN', { n: formatNum(summary.upcoming.length) })

  return (
    <>
      {/* ----------------------------------------- 1. Greeting + Quick Actions -- */}
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
            <span>{t('dashGreetingLead')}</span>{' '}
            <span style={{ color: 'var(--pastel-blue)' }}>{t('dashTitle')}</span>
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {now.toLocaleDateString(intlLocale(), {
              weekday: 'long',
              day: 'numeric',
              month: 'long',
            })}
          </p>
        </div>

        <Menu
          align="right"
          trigger={
            <Button variant="secondary" size="sm" className="gap-1.5">
              <Plus weight="bold" className="size-3.5" />
              <span>{t('dashQuickActions')}</span>
              <CaretDown weight="regular" className="size-3 opacity-70" />
            </Button>
          }
          items={quickActions}
        />
      </div>

      {/* ---------------------------------- quiet assistant suggestion banner -- */}
      {!bannerDismissed && (
        <div className="liquid-glass mb-4 flex items-center justify-between gap-3 rounded-3xl px-4 py-2.5 text-xs text-foreground">
          <div className="flex min-w-0 items-center gap-2.5">
            <Sparkle weight="duotone" className="size-4 shrink-0 text-[#8499C6]" />
            <span className="truncate font-medium">{t('dashAssistantSuggest')}</span>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Link to="/assistant?prompt=%D8%A7%D9%85%D8%B1%D9%88%D8%B2%D9%85%20%D8%B1%D9%88%20%D8%A8%D8%B1%D9%86%D8%A7%D9%85%D9%87%E2%80%8C%D8%B1%DB%8C%D8%B2%DB%8C%20%DA%A9%D9%86">
              <Button size="sm" variant="secondary" className="h-7 px-3 text-[11px] text-accent">
                {t('dashAssistantAction')}
              </Button>
            </Link>
            <button
              type="button"
              onClick={() => {
                setBannerDismissed(true)
                if (typeof window !== 'undefined') {
                  sessionStorage.setItem('flowos_dismissed_assistant_banner', '1')
                }
              }}
              className="cursor-pointer rounded-full p-1 text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
              aria-label={t('cClose')}
              title={t('cClose')}
            >
              <X weight="regular" className="size-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* ------------------------------------------- 2. active focus banner -- */}
      <ActiveFocusBanner workspaceId={workspace.id} settings={workspace.settings} />

      {/* ---------------------------- 3. Row 1: 5-card Bento Stats Grid -- */}
      <div className="mb-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
        {/* 1. Open Tasks + 7-day pastel blue capsule bar chart */}
        <Card className="flex min-w-0 flex-col justify-between p-4 xl:p-5">
          <div>
            <div className="flex items-start justify-between gap-2">
              <span className="text-xs font-medium text-muted-foreground">{t('dashOpenTasks')}</span>
              <Tray weight="duotone" className="size-4 shrink-0 text-[#8499C6]" />
            </div>
            <div className="mt-2 text-2xl font-bold tabular-nums sm:text-3xl">
              {formatNum(summary.taskTotals.open)}
            </div>
            <div className="mt-1 text-xs text-muted-foreground">
              {t('dashInInbox', { n: formatNum(summary.taskTotals.inbox) })}
            </div>
          </div>

          <div
            className="mt-4 flex h-9 items-end gap-1.5"
            aria-label={t('dashRecent7Activity')}
            title={t('dashRecent7Activity')}
          >
            {recent7Bars.map((bar) => (
              <div
                key={bar.key}
                className="flex h-full flex-1 items-end rounded-full bg-[#8499C6]/15 p-0.5"
                title={t('dashBarTooltip', { date: bar.key, count: formatNum(bar.completed) })}
              >
                <div
                  className="w-full rounded-full transition-all duration-300"
                  style={{
                    height: `${bar.pct}%`,
                    backgroundColor: 'var(--pastel-blue)',
                    opacity: bar.hasCompleted ? 1 : 0.45,
                  }}
                />
              </div>
            ))}
          </div>
        </Card>

        {/* 2. Overdue */}
        <Card className="flex min-w-0 flex-col justify-between p-4 xl:p-5">
          <div>
            <div className="flex items-start justify-between gap-2">
              <span className="text-xs font-medium text-muted-foreground">{t('dashOverdue')}</span>
              <Warning
                weight="duotone"
                className={cn(
                  'size-4 shrink-0',
                  summary.taskTotals.overdue > 0 ? 'text-[#DF8A7E]' : 'text-muted-foreground',
                )}
              />
            </div>
            <div
              className={cn(
                'mt-2 text-2xl font-bold tabular-nums sm:text-3xl',
                summary.taskTotals.overdue > 0
                  ? 'text-[#D66F61] dark:text-[#DF8A7E]'
                  : 'text-foreground',
              )}
            >
              {formatNum(summary.taskTotals.overdue)}
            </div>
          </div>

          <div className="mt-4">
            {summary.taskTotals.overdue > 0 ? (
              <Link
                to="/tasks?filter=overdue"
                className="inline-flex items-center gap-1.5 rounded-full bg-[#DF8A7E]/18 px-3 py-1 text-xs font-medium text-rose-700 transition-colors hover:bg-[#DF8A7E]/28 dark:text-rose-300"
              >
                <span>{t('dashPastDeadlineN', { n: formatNum(summary.taskTotals.overdue) })}</span>
                <ArrowRight weight="regular" className="size-3 rtl:rotate-180" />
              </Link>
            ) : (
              <span className="inline-flex items-center rounded-full bg-[#8BB89E]/18 px-3 py-1 text-xs font-medium text-emerald-700 dark:text-emerald-300">
                {summary.taskTotals.blocked > 0
                  ? t('dashBlockedN', { n: formatNum(summary.taskTotals.blocked) })
                  : t('dashNothingLate')}
              </span>
            )}
          </div>
        </Card>

        {/* 3. Completed Today */}
        <Card className="flex min-w-0 flex-col justify-between p-4 xl:p-5">
          <div>
            <div className="flex items-start justify-between gap-2">
              <span className="text-xs font-medium text-muted-foreground">
                {t('dashCompletedToday')}
              </span>
              <CheckCircle weight="duotone" className="size-4 shrink-0 text-[#8BB89E]" />
            </div>
            <div className="mt-2 flex items-baseline gap-1.5">
              <span className="text-2xl font-bold tabular-nums text-emerald-700 dark:text-[#8BB89E] sm:text-3xl">
                {formatNum(summary.today.completed.length)}
              </span>
              <span className="text-xs text-muted-foreground">
                {t('dashOfWorkload', { n: formatNum(summary.today.workload.length) })}
              </span>
            </div>
          </div>

          <div className="mt-4 space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-muted-foreground">
              <span>{t('dashToday')}</span>
              <span className="font-semibold tabular-nums" dir="ltr">
                {todayCompletionPct}%
              </span>
            </div>
            <ProgressBar value={todayCompletionPct} height="md" color="var(--pastel-sage)" />
          </div>
        </Card>

        {/* 4. Today's Focus — Featured Blue-Violet Gradient Glass Card */}
        <div className="liquid-glass-focus flex min-w-0 flex-col justify-between rounded-3xl p-4 transition-all duration-200 xl:p-5">
          <div>
            <div className="flex items-start justify-between gap-2">
              <span className="text-xs font-medium text-white/85">{t('dashFocusToday')}</span>
              <Timer weight="duotone" className="size-4 shrink-0 text-white" />
            </div>
            <div className="mt-2 text-2xl font-bold tabular-nums text-white sm:text-3xl">
              {formatDuration(summary.today.focusMinutes)}
            </div>
            <div className="mt-1 text-xs text-white/80">
              {t('dashTarget', { d: formatDuration(workspace.settings.planning.dailyFocusTarget) })}
            </div>
          </div>

          <div className="mt-4">
            <Link
              to="/focus"
              className="inline-flex items-center gap-1.5 rounded-full bg-white px-4 py-1.5 text-xs font-semibold text-[#262A32] shadow-sm transition-all duration-150 hover:bg-white/90 active:scale-[0.98]"
            >
              <Play weight="fill" className="size-3" />
              <span>{t('dashStartFocus')}</span>
            </Link>
          </div>
        </div>

        {/* 5. Today's Score */}
        <Card className="flex min-w-0 flex-col justify-between p-4 xl:p-5">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate text-xs font-medium text-muted-foreground">
              {t('dashTodaysScore')}
            </span>
            <Link
              to="/analytics"
              className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-[#6C82B5] hover:underline dark:text-[#9BB0DD]"
            >
              {trend.direction === 'up' ? (
                <TrendUp weight="bold" className="size-3 text-emerald-600 dark:text-emerald-400" />
              ) : trend.direction === 'down' ? (
                <TrendDown weight="bold" className="size-3 text-rose-600 dark:text-rose-400" />
              ) : null}
              <span>{t('dashTrend14')}</span>
              <ArrowRight weight="regular" className="size-2.5 rtl:rotate-180" />
            </Link>
          </div>

          <div className="mt-2 flex items-center gap-3">
            <ScoreRing
              score={summary.today.score.score}
              rating={summary.today.rating}
              size={60}
              strokeWidth={5.5}
            />
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-bold leading-snug text-foreground sm:text-base">
                {ratingLabel(summary.today.rating)}
              </div>
              <div className="mt-1 text-xs text-muted-foreground">
                {yesterdayDelta != null ? (
                  <span
                    className={cn(
                      'font-medium',
                      yesterdayDelta > 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : yesterdayDelta < 0
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-muted-foreground',
                    )}
                  >
                    {t('dashVsYesterday', {
                      n: `${yesterdayDelta > 0 ? '+' : ''}${formatNum(yesterdayDelta)}`,
                    })}
                  </span>
                ) : (
                  <span className="text-[11px]">
                    {t('dashDayStreak', { n: formatNum(summary.streak.current) })}
                  </span>
                )}
              </div>
            </div>
          </div>
        </Card>
      </div>

      {/* ---------------------------- 4. Row 2: 3 + 2 Bento aligned with Row 1 (5 cols) -- */}
      <div className="mb-4 grid grid-cols-1 gap-4 lg:grid-cols-5">
        {/* Column 1 (Cols 1-3: aligns with Open Tasks .. Completed Today): Today's Schedule */}
        <Card className="flex min-w-0 flex-col overflow-hidden lg:col-span-3">
          <CardHeader
            title={t('dashTodaysPlan')}
            description={
              summary.todayScheduled.length === 0
                ? t('dashNothingScheduled')
                : t('dashScheduledN', {
                    n: summary.todayScheduled.length,
                    d: formatDuration(summary.today.scheduledMinutes),
                  })
            }
            icon={<CalendarDots weight="duotone" className="size-4 text-[#8499C6]" />}
            actions={
              <Link to="/planner">
                <Button size="sm" variant="secondary">
                  {t('dashPlanner')}
                </Button>
              </Link>
            }
          />
          {summary.todayScheduled.length === 0 ? (
            <CardBody className="flex flex-1 flex-col items-center justify-center py-8 text-center">
              <div className="mb-3 flex size-11 items-center justify-center rounded-full bg-[#8499C6]/15 text-[#8499C6]">
                <CalendarDots weight="duotone" className="size-5" />
              </div>
              <p className="text-xs leading-relaxed text-muted-foreground">
                {t('dashNothingOnCalendar')}
              </p>
              <Link to="/planner" className="mt-3">
                <Button size="sm" variant="outline">
                  {t('dashPlanner')}
                </Button>
              </Link>
            </CardBody>
          ) : (
            <div className="max-h-72 flex-1 overflow-auto sm:max-h-80">
              <table className="w-full min-w-[540px] border-collapse text-xs">
                <thead className="sticky top-0 z-10 bg-muted/95 backdrop-blur-xs">
                  <tr className="border-b border-border text-muted-foreground">
                    <th className="w-10 border-e border-border/60 px-2 py-2 text-center font-semibold">
                      {t('tasksTableColDone')}
                    </th>
                    <th className="min-w-[150px] border-e border-border/60 px-3 py-2 text-start font-semibold">
                      {t('tasksTableColTitle')}
                    </th>
                    <th className="w-28 border-e border-border/60 px-2.5 py-2 text-start font-semibold">
                      {t('tasksTableColProject')}
                    </th>
                    <th className="w-24 border-e border-border/60 px-2.5 py-2 text-start font-semibold">
                      {t('tasksTableColPriority')}
                    </th>
                    <th className="w-24 border-e border-border/60 px-2.5 py-2 text-start font-semibold">
                      {t('teTabTime')}
                    </th>
                    <th className="w-24 px-2.5 py-2 text-start font-semibold">
                      {t('tasksTableColStatus')}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/55">
                  {summary.todayScheduled.map((task) => {
                    const closed = CLOSED_TASK_STATUSES.includes(task.status)
                    const project = task.projectId ? projectById.get(task.projectId) : undefined
                    const timeText = task.startDate
                      ? formatNum(formatDate(task.startDate, 'HH:mm'))
                      : task.estimatedDuration
                        ? formatDuration(task.estimatedDuration, { compact: true })
                        : null

                    return (
                      <tr
                        key={task.id}
                        className={cn(
                          'transition-colors hover:bg-muted/30',
                          closed && 'bg-muted/20 opacity-70',
                        )}
                      >
                        <td className="border-e border-border/50 px-2 py-2 text-center">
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
                              onClick={() => void toggle(task)}
                              className={cn(
                                'flex size-4 cursor-pointer items-center justify-center rounded-full border-2 transition-colors',
                                task.status === 'completed'
                                  ? 'border-emerald-500 bg-emerald-500 text-white'
                                  : 'border-muted-foreground/40 hover:border-accent',
                              )}
                            >
                              {task.status === 'completed' ? (
                                <Check weight="bold" className="size-2.5" />
                              ) : null}
                            </button>
                          </div>
                        </td>
                        <td className="border-e border-border/50 px-3 py-2">
                          <button
                            type="button"
                            onClick={() => openEditor(task)}
                            dir="auto"
                            title={task.title}
                            className={cn(
                              'block max-w-full cursor-pointer truncate text-start font-medium transition-colors hover:text-accent',
                              closed && 'text-muted-foreground line-through',
                            )}
                          >
                            {task.title}
                          </button>
                        </td>
                        <td className="border-e border-border/50 px-2.5 py-2">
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
                        <td className="border-e border-border/50 px-2.5 py-2 whitespace-nowrap">
                          <div className="flex items-center gap-1.5">
                            <PriorityDot priority={task.priority} />
                            <span className="text-foreground">{priorityLabel(task.priority)}</span>
                          </div>
                        </td>
                        <td className="border-e border-border/50 px-2.5 py-2 whitespace-nowrap tabular-nums text-muted-foreground">
                          {timeText ? (
                            <span className="text-foreground">{timeText}</span>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td className="px-2.5 py-2 whitespace-nowrap">
                          <StatusBadge status={task.status} />
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        {/* Column 2 (Cols 4-5: aligns with Focus Today .. Today's Score): Quick Overview */}
        <Card className="flex min-w-0 flex-col overflow-hidden lg:col-span-2">
          <CardHeader
            title={t('dashQuickOverview')}
            icon={<Sparkle weight="duotone" className="size-4 text-[#8499C6]" />}
          />
          <div className="grid flex-1 grid-cols-1 gap-1.5 p-2.5 md:grid-cols-3">
            {/* Sub-card 1: Active Projects */}
            <div className="flex min-w-0 flex-col rounded-2xl border border-border/50 bg-white/45 p-2 dark:bg-white/[0.04]">
              <div className="mb-2 flex items-center justify-between gap-1.5">
                <div className="flex min-w-0 items-center gap-1">
                  <Folders weight="duotone" className="size-3.5 shrink-0 text-[#8499C6]" />
                  <span className="truncate text-[11px] font-semibold text-foreground">
                    {t('dashActiveProjects')}
                  </span>
                </div>
                <Link
                  to="/projects"
                  className="shrink-0 text-[10px] font-medium text-muted-foreground hover:text-foreground"
                >
                  {t('dashAllProjects')}
                </Link>
              </div>

              {summary.activeProjects.length === 0 ? (
                <div className="flex flex-1 items-center justify-center py-4 text-center">
                  <p className="text-xs text-muted-foreground">{t('dashNoActiveProjects')}</p>
                </div>
              ) : (
                <div className="max-h-48 space-y-1.5 overflow-y-auto pe-0.5">
                  {summary.activeProjects.slice(0, 6).map(({ project, stats }) => (
                    <Link
                      key={project.id}
                      to={`/projects/${project.id}`}
                      className="block rounded-xl p-1 transition-colors hover:bg-muted/50"
                    >
                      <div className="flex items-center gap-1.5">
                        <span
                          className="size-2 shrink-0 rounded-full"
                          style={{ backgroundColor: project.color }}
                        />
                        <span className="min-w-0 flex-1 truncate text-xs font-medium text-foreground">
                          {project.name}
                        </span>
                        <span
                          className="shrink-0 text-[10px] font-medium tabular-nums text-muted-foreground"
                          dir="ltr"
                        >
                          {Math.round(stats.progress)}%
                        </span>
                      </div>
                      <ProgressBar
                        className="mt-1"
                        value={stats.progress}
                        height="sm"
                        color="var(--pastel-blue)"
                      />
                    </Link>
                  ))}
                </div>
              )}
            </div>

            {/* Sub-card 2: Goals */}
            <div className="flex min-w-0 flex-col rounded-2xl border border-border/50 bg-white/45 p-2 dark:bg-white/[0.04]">
              <div className="mb-2 flex items-center justify-between gap-1.5">
                <div className="flex min-w-0 items-center gap-1">
                  <Target weight="duotone" className="size-3.5 shrink-0 text-[#8499C6]" />
                  <span className="truncate text-[11px] font-semibold text-foreground">
                    {t('dashGoals')}
                  </span>
                </div>
                <Link
                  to="/goals"
                  className="shrink-0 text-[10px] font-medium text-muted-foreground hover:text-foreground"
                >
                  {t('cAll')}
                </Link>
              </div>

              {summary.activeGoals.length === 0 ? (
                <div className="flex flex-1 items-center justify-center py-4 text-center">
                  <p className="text-xs text-muted-foreground">{t('dashNoActiveGoals')}</p>
                </div>
              ) : (
                <div className="max-h-48 space-y-1.5 overflow-y-auto pe-0.5">
                  {summary.activeGoals.slice(0, 6).map(({ goal, stats }) => (
                    <div key={goal.id} className="rounded-xl p-1">
                      <div className="flex items-center gap-1.5">
                        <span
                          className="size-2 shrink-0 rounded-full"
                          style={{ backgroundColor: goal.color }}
                        />
                        <span className="min-w-0 flex-1 truncate text-xs font-medium text-foreground">
                          {goal.title}
                        </span>
                        <span
                          className="shrink-0 text-[10px] font-medium tabular-nums text-muted-foreground"
                          dir="ltr"
                        >
                          {Math.round(stats.progress)}%
                        </span>
                      </div>
                      <ProgressBar
                        className="mt-1"
                        value={stats.progress}
                        height="sm"
                        color={goal.color}
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Sub-card 3: Habits Today */}
            <div className="flex min-w-0 flex-col rounded-2xl border border-border/50 bg-white/45 p-2 dark:bg-white/[0.04]">
              <div className="mb-2 flex items-center justify-between gap-1.5">
                <div className="flex min-w-0 items-center gap-1">
                  <Flame weight="duotone" className="size-3.5 shrink-0 text-[#DF8A7E]" />
                  <span className="truncate text-[11px] font-semibold text-foreground">
                    {t('dashHabitsToday')}
                  </span>
                  <span className="shrink-0 rounded-full bg-muted/80 px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-muted-foreground">
                    {t('dashHabitsDone', {
                      done: summary.habitsToday.filter((h) => h.count >= h.target).length,
                      total: summary.habitsToday.length,
                    })}
                  </span>
                </div>
                <Link
                  to="/habits"
                  className="shrink-0 text-[10px] font-medium text-muted-foreground hover:text-foreground"
                >
                  {t('cAll')}
                </Link>
              </div>

              {summary.habitsToday.length === 0 ? (
                <div className="flex flex-1 items-center justify-center py-4 text-center">
                  <p className="text-xs text-muted-foreground">{t('dashNoHabits')}</p>
                </div>
              ) : (
                <div className="max-h-48 space-y-1 overflow-y-auto pe-0.5">
                  {summary.habitsToday.map(({ habit, count, target, streak }) => {
                    const completed = count >= target
                    return (
                      <button
                        key={habit.id}
                        type="button"
                        onClick={() => void habitRepo.cycle(workspace.id, habit.id, todayKey(), target)}
                        className="flex w-full cursor-pointer items-center gap-1.5 rounded-xl px-1.5 py-1.5 text-start transition-colors hover:bg-muted/50 active:scale-[0.99]"
                      >
                        <span
                          className={cn(
                            'flex size-4 shrink-0 items-center justify-center rounded-full border-2 transition-all',
                            completed ? 'border-transparent text-white' : 'border-muted-foreground/40',
                          )}
                          style={completed ? { backgroundColor: habit.color } : undefined}
                        >
                          {completed ? <Check weight="bold" className="size-2.5" /> : null}
                        </span>
                        <span className="min-w-0 flex-1 truncate text-xs font-medium text-foreground">
                          {habit.title}
                        </span>
                        {target > 1 ? (
                          <span className="shrink-0 text-[10px] tabular-nums text-muted-foreground">
                            {formatNum(count)}/{formatNum(target)}
                          </span>
                        ) : null}
                        {streak > 0 ? (
                          <span className="inline-flex shrink-0 items-center gap-0.5 text-[10px] font-medium text-muted-foreground tabular-nums">
                            <Flame weight="fill" className="size-2.5 text-[#DF8A7E]" />
                            {formatNum(streak)}
                          </span>
                        ) : null}
                      </button>
                    )
                  })}
                </div>
              )}
            </div>
          </div>
        </Card>
      </div>

      {/* ------------------------- 5. Row 3: Next 7 Days Full-Width Strip -- */}
      <Card className="mb-4 overflow-hidden">
        <div className="flex flex-col gap-2.5 p-3 sm:flex-row sm:items-center sm:gap-3 sm:px-4 sm:py-2.5">
          <button
            type="button"
            onClick={() => {
              setSelectedUpcomingDay(null)
              setUpcomingExpandedAll((prev) => !prev)
            }}
            className={cn(
              'inline-flex shrink-0 cursor-pointer items-center gap-1.5 self-start rounded-full px-3 py-1.5 text-xs font-semibold transition-colors sm:self-auto',
              upcomingExpandedAll && !selectedUpcomingDay
                ? 'bg-accent text-accent-foreground'
                : 'text-foreground hover:bg-muted/60',
            )}
            title={t('dashNext7')}
          >
            <CalendarDots
              weight="duotone"
              className={cn(
                'size-4 shrink-0',
                upcomingExpandedAll && !selectedUpcomingDay ? 'text-current' : 'text-[#8499C6]',
              )}
            />
            <span>{t('dashNext7')}</span>
            {summary.upcoming.length > 0 ? (
              <span
                className={cn(
                  'rounded-full px-1.5 py-0.5 text-[10px] font-bold tabular-nums',
                  upcomingExpandedAll && !selectedUpcomingDay
                    ? 'bg-white/25 text-white'
                    : 'bg-[#8499C6]/20 text-foreground',
                )}
              >
                {formatNum(summary.upcoming.length)}
              </span>
            ) : null}
          </button>

          <div className="grid min-w-0 flex-1 grid-cols-7 gap-1 sm:gap-1.5">
            {upcomingDays.map((day) => {
              const isSelected = selectedUpcomingDay === day.key
              const hasTasks = day.count > 0
              return (
                <button
                  key={day.key}
                  type="button"
                  onClick={() => {
                    setUpcomingExpandedAll(false)
                    setSelectedUpcomingDay(isSelected ? null : day.key)
                  }}
                  title={`${day.dayName} ${day.dayNumber}${hasTasks ? ` (${formatNum(day.count)})` : ''}`}
                  className={cn(
                    'relative flex min-w-0 cursor-pointer flex-col items-center justify-center rounded-2xl px-1.5 py-1.5 text-center transition-all duration-150 sm:rounded-full sm:px-2',
                    isSelected
                      ? 'bg-accent text-accent-foreground shadow-xs'
                      : hasTasks
                        ? 'bg-white/65 text-foreground hover:bg-white/90 dark:bg-white/10 dark:hover:bg-white/18'
                        : 'text-muted-foreground hover:bg-muted/55 hover:text-foreground',
                  )}
                >
                  <span className="max-w-full truncate text-[10px] leading-none font-medium opacity-85">
                    {day.isTomorrow ? t('dTomorrow') : day.shortLabel}
                  </span>
                  <span className="mt-0.5 text-xs leading-none font-bold tabular-nums">
                    {day.dayNumber}
                  </span>
                  {hasTasks ? (
                    <span
                      className="mt-0.5 size-1.5 rounded-full"
                      style={{
                        backgroundColor: isSelected ? '#ffffff' : 'var(--pastel-coral)',
                      }}
                    />
                  ) : (
                    <span className="mt-0.5 size-1.5 opacity-0" />
                  )}
                </button>
              )
            })}
          </div>
        </div>

        {isUpcomingPanelOpen ? (
          <div className="border-t border-border/60">
            <div className="flex items-center justify-between gap-3 border-b border-border/50 bg-muted/20 px-4 py-2">
              <div className="flex min-w-0 items-center gap-2">
                <CalendarDots weight="duotone" className="size-4 shrink-0 text-[#8499C6]" />
                <span className="truncate text-xs font-semibold text-foreground">
                  {upcomingPanelTitle}
                </span>
                <span className="shrink-0 rounded-full bg-muted/75 px-2 py-0.5 text-[11px] font-medium text-muted-foreground tabular-nums">
                  {upcomingDeadlineLabel}
                </span>
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                {selectedUpcomingDay ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 px-2 text-xs"
                    onClick={() => {
                      setSelectedUpcomingDay(null)
                      setUpcomingExpandedAll(true)
                    }}
                  >
                    {t('cAll')}
                  </Button>
                ) : null}
                {hasDisplayedUpcomingTasks ? (
                  <button
                    type="button"
                    onClick={() => setUpcomingResetTrigger((n) => n + 1)}
                    className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg px-2 py-1 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground"
                  >
                    <ArrowCounterClockwise className="size-3" />
                    <span>{t('tasksTableResetWidths')}</span>
                  </button>
                ) : null}
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={t('cClose')}
                  onClick={() => {
                    setSelectedUpcomingDay(null)
                    setUpcomingExpandedAll(false)
                  }}
                >
                  <X weight="regular" className="size-4" />
                </Button>
              </div>
            </div>
            {!hasDisplayedUpcomingTasks ? (
              <CardBody className="py-6 text-center">
                <p className="text-xs text-muted-foreground">{t('dashNothingScheduled')}</p>
              </CardBody>
            ) : (
              <TaskTableView
                storageKey="dashboard-upcoming-v2"
                groups={displayedUpcomingGroups
                  .filter((g) => g.tasks.length > 0)
                  .map((group) => {
                    const dayTitle =
                      language === 'fa'
                        ? formatJalali(group.date, 'EEEE d MMMM')
                        : group.date.toLocaleDateString(intlLocale(), {
                            weekday: 'long',
                            day: 'numeric',
                            month: 'long',
                          })
                    return {
                      key: group.key,
                      label: group.isTomorrow ? `${dayTitle} (${t('dTomorrow')})` : dayTitle,
                      count: group.count,
                      tasks: group.tasks,
                    }
                  })}
                projectById={projectById}
                subtasksByParent={subtasksByParent}
                hideResetToolbar
                resetTrigger={upcomingResetTrigger}
                onToggle={toggle}
                onStatusChange={handleStatusChange}
                onPriorityChange={handlePriorityChange}
                onOpen={openEditor}
              />
            )}
          </div>
        ) : null}
      </Card>

      {/* -------------------------------- 5. Row 3: Smart Recommendations -- */}
      <Card className="mb-4">
        <CardHeader
          title={
            <div className="flex items-center gap-2">
              <span className="font-semibold">{t('dashRecommendations')}</span>
              {recommendations.length > 0 && (
                <span className="rounded-full bg-[#8499C6]/18 px-2 py-0.5 text-[10px] font-semibold tabular-nums text-foreground">
                  {formatNum(recommendations.length)}
                </span>
              )}
            </div>
          }
          description={t('dashFromYourData')}
          icon={<Sparkle weight="duotone" className="size-4 text-[#8499C6]" />}
        />
        {recommendations.length === 0 ? (
          <CardBody>
            <p className="text-sm text-muted-foreground">{t('dashAllClear')}</p>
          </CardBody>
        ) : (
          <div className="grid grid-cols-1 gap-3 p-4 md:grid-cols-2 xl:grid-cols-4">
            {recommendations.map((rec) => (
              <div
                key={rec.id}
                className={cn(
                  'flex min-w-0 flex-col justify-between overflow-hidden rounded-3xl border p-4 backdrop-blur-xs transition-all duration-150 hover:shadow-md',
                  SEVERITY_CLASS[rec.severity],
                )}
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <h3 className={cn('break-words text-sm font-semibold', SEVERITY_TEXT[rec.severity])}>
                      {rec.title}
                    </h3>
                    <div className="mt-0.5 shrink-0">
                      {rec.severity === 'critical' ? (
                        <Warning weight="duotone" className="size-4 text-rose-600 dark:text-rose-400" />
                      ) : rec.severity === 'warning' ? (
                        <Warning weight="duotone" className="size-4 text-amber-700 dark:text-amber-300" />
                      ) : rec.severity === 'positive' ? (
                        <CheckCircle weight="duotone" className="size-4 text-emerald-700 dark:text-emerald-400" />
                      ) : (
                        <Sparkle weight="duotone" className="size-4 text-[#8499C6]" />
                      )}
                    </div>
                  </div>
                  <p className="mt-1.5 break-words text-xs leading-relaxed text-foreground/80">
                    {rec.detail}
                  </p>
                  <p className="mt-1.5 break-words text-[11px] leading-relaxed text-muted-foreground">
                    {rec.evidence}
                  </p>
                </div>
                {rec.action && (
                  <Link
                    to={rec.action.to}
                    className="mt-3 inline-flex w-fit items-center gap-1 rounded-full bg-white/55 px-2.5 py-1 text-xs font-semibold text-foreground transition-colors hover:bg-white/85 dark:bg-white/10 dark:hover:bg-white/20"
                  >
                    <span>{rec.action.label}</span>
                    <ArrowRight weight="regular" className="size-3 rtl:rotate-180" />
                  </Link>
                )}
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* -------------------------------------- 6. Row 4: Project Installments (conditional) -- */}
      <DashboardInstallmentsCard
        projects={snapshot.projects}
        installments={snapshot.projectInstallments ?? []}
        now={now}
      />

      {/* -------------------------------------- 7. Row 5: Daily Scratchpad -- */}
      <Card className="mb-4">
        <CardHeader
          title={t('dashQuickNotes')}
          description={now.toLocaleDateString(intlLocale(), {
            month: 'short',
            day: 'numeric',
          })}
          icon={<NotePencil weight="duotone" className="size-4 text-[#8499C6]" />}
        />
        <CardBody className="p-4">
          <textarea
            key={scratchpadKey}
            value={scratchpad}
            onChange={(e) => handleScratchpadChange(e.target.value)}
            placeholder={t('dashQuickNotesPlaceholder')}
            rows={3}
            className="w-full resize-none rounded-2xl border border-border/65 bg-white/45 p-3.5 text-sm leading-relaxed text-foreground backdrop-blur-xs transition-all duration-150 placeholder:text-muted-foreground/65 focus:border-accent focus:bg-white/80 focus:ring-3 focus:ring-accent/20 focus:outline-none dark:bg-white/[0.04] dark:focus:bg-white/[0.08]"
          />
        </CardBody>
      </Card>

      <TaskEditorModal
        taskId={editingId}
        open={editingId != null}
        onClose={() => setEditingId(null)}
      />

      <QuickAddDialog open={quickAddOpen} onClose={() => setQuickAddOpen(false)} />

      <CreateProjectModal
        open={createProjectOpen}
        onClose={() => setCreateProjectOpen(false)}
      />

      <CreateGoalModal
        open={createGoalOpen}
        onClose={() => setCreateGoalOpen(false)}
        projects={snapshot?.projects.map((p) => ({ id: p.id, name: p.name })) ?? []}
      />

      <HabitModal
        open={createHabitOpen}
        onClose={() => setCreateHabitOpen(false)}
        habit={null}
      />
    </>
  )
}
