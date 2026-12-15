import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowLeft,
  ArrowSquareOut,
  CalendarDots,
  CheckCircle,
  Clock,
  ClockCounterClockwise,
  CurrencyDollar,
  Flag,
  LinkSimple,
  ListChecks,
  NotePencil,
  Sparkle,
  Target,
  Timer,
  Warning,
} from '@phosphor-icons/react'
import { LinkIconGlyph } from '@/components/projects/ProjectDocsTab'
import {
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  ProgressBar,
} from '@/components/ui'
import { useReactiveQuery } from '@/hooks/useReactiveQuery'
import { useI18n, useT, type TranslationKey } from '@/i18n'
import type { ProjectHubTab } from '@/pages/ProjectDetailPage'
import type { ProjectHealth, ProjectStats } from '@/services/progress'
import {
  calculateProjectHourlyRates,
  computeProjectFinanceSummary,
  isInstallmentOverdue,
} from '@/services/projectFinance'
import { activityRepo } from '@/storage/activityRepo'
import { projectDocsRepo } from '@/storage/projectDocsRepo'
import { projectFinanceRepo } from '@/storage/projectFinanceRepo'
import type {
  ActivityRecord,
  ActivityType,
  Goal,
  Milestone,
  Project,
  ProjectInstallment,
  Task,
} from '@/types'
import { cn } from '@/utils/cn'
import { formatToman } from '@/utils/currency'
import {
  formatDate,
  formatDuration,
  formatRelativeDay,
  toPersianDigits,
} from '@/utils/date'

const OVERVIEW_FINANCE_ENTITIES = ['projectInstallment', 'projectExpense'] as const
const OVERVIEW_LINK_ENTITIES = ['projectLink'] as const
const OVERVIEW_ACTIVITY_ENTITIES = ['activity'] as const

const HEALTH_STYLE: Record<ProjectHealth, { key: TranslationKey; badgeClass: string }> = {
  on_track: {
    key: 'projectReportHealthOnTrack',
    badgeClass: 'border-emerald-500/30 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300',
  },
  at_risk: {
    key: 'projectReportHealthAtRisk',
    badgeClass: 'border-amber-500/30 bg-amber-500/12 text-amber-700 dark:text-amber-300',
  },
  off_track: {
    key: 'projectReportHealthOffTrack',
    badgeClass: 'border-rose-500/30 bg-rose-500/12 text-rose-700 dark:text-rose-300',
  },
  done: {
    key: 'projectReportHealthDone',
    badgeClass: 'border-sky-500/30 bg-sky-500/12 text-sky-700 dark:text-sky-300',
  },
  idle: {
    key: 'projectReportHealthIdle',
    badgeClass: 'border-border/70 bg-muted/60 text-muted-foreground',
  },
}

function getHealthReason(
  project: Project,
  stats: ProjectStats,
  now: Date,
  t: (key: TranslationKey, vars?: Record<string, string | number>) => string,
  formatNum: (n: number | string) => string,
): string {
  if (stats.health === 'done') return t('projectOverviewHealthReasonDone')
  if (stats.health === 'idle') {
    if (project.status === 'archived' || project.status === 'on_hold') {
      return t('projectOverviewHealthReasonIdleHold')
    }
    return t('projectOverviewHealthReasonIdleNoTasks')
  }
  if (stats.health === 'off_track' || stats.health === 'at_risk') {
    if (stats.overdueTasks > 0 && stats.blockedTasks > 0) {
      return t('projectOverviewHealthReasonOverdue', {
        n: formatNum(stats.overdueTasks),
        b: formatNum(stats.blockedTasks),
      })
    }
    if (stats.overdueTasks > 0) {
      return t('projectOverviewHealthReasonOverdueOnly', { n: formatNum(stats.overdueTasks) })
    }
    if (stats.blockedTasks > 0) {
      return t('projectOverviewHealthReasonBlockedOnly', { b: formatNum(stats.blockedTasks) })
    }
    if (project.deadline && new Date(project.deadline) < now) {
      return t('projectOverviewHealthReasonPastDeadline')
    }
    return t('projectOverviewHealthReasonBehindSchedule')
  }
  return t('projectOverviewHealthReasonOnTrack')
}

function pickNextInstallment(installments: readonly ProjectInstallment[]): ProjectInstallment | null {
  const pending = installments.filter((i) => i.status === 'pending')
  if (pending.length === 0) return null
  const withDate = pending
    .filter((i) => Boolean(i.dueDate))
    .sort((a, b) => new Date(a.dueDate!).getTime() - new Date(b.dueDate!).getTime())
  if (withDate.length > 0) return withDate[0]
  return pending[0]
}

function formatRelativeActivityTime(
  iso: string,
  now: Date,
  t: (key: TranslationKey, vars?: Record<string, string | number>) => string,
  formatNum: (n: number | string) => string,
): string {
  const diffMs = Math.max(0, now.getTime() - new Date(iso).getTime())
  const mins = Math.floor(diffMs / 60_000)
  if (mins < 1) return t('projectOverviewJustNow')
  if (mins < 60) return t('projectOverviewMinutesAgo', { n: formatNum(mins) })
  const hours = Math.floor(mins / 60)
  if (hours < 24) return t('projectOverviewHoursAgo', { n: formatNum(hours) })
  const days = Math.floor(hours / 24)
  if (days <= 7) return t('projectOverviewDaysAgo', { n: formatNum(days) })
  return formatDate(iso)
}

function ActivityTypeIcon({ type }: { type: ActivityType }) {
  switch (type) {
    case 'installment_added':
    case 'installment_received':
    case 'expense_added':
      return <CurrencyDollar className="size-3.5 text-emerald-500" />
    case 'project_link_added':
      return <LinkSimple className="size-3.5 text-sky-500" />
    case 'project_note_added':
      return <NotePencil className="size-3.5 text-amber-500" />
    case 'task_completed':
    case 'project_completed':
      return <CheckCircle className="size-3.5 text-emerald-500" />
    case 'time_logged':
    case 'focus_completed':
      return <Timer className="size-3.5 text-accent" />
    default:
      return <Sparkle className="size-3.5 text-muted-foreground" />
  }
}

export interface ProjectOverviewTabProps {
  project: Project
  tasks: Task[]
  stats: ProjectStats
  actualMinutes: number
  linkedGoals: Goal[]
  onNavigateTab: (tab: ProjectHubTab) => void
}

export function ProjectOverviewTab({
  project,
  tasks,
  stats,
  actualMinutes,
  linkedGoals,
  onNavigateTab,
}: ProjectOverviewTabProps) {
  const t = useT()
  const language = useI18n((s) => s.language)
  const formatNum = (n: number | string) =>
    language === 'fa' ? toPersianDigits(n) : String(n)

  const financeData = useReactiveQuery(
    async () => {
      if (!project.hasFinance) return { installments: [], expenses: [] }
      const [installments, expenses] = await Promise.all([
        projectFinanceRepo.listInstallments(project.workspaceId, project.id),
        projectFinanceRepo.listExpenses(project.workspaceId, project.id),
      ])
      return { installments, expenses }
    },
    [project.workspaceId, project.id, project.hasFinance],
    undefined,
    { entities: OVERVIEW_FINANCE_ENTITIES, workspaceId: project.workspaceId },
  )

  const rawLinks = useReactiveQuery(
    () => projectDocsRepo.listLinks(project.workspaceId, project.id),
    [project.workspaceId, project.id],
    [],
    { entities: OVERVIEW_LINK_ENTITIES, workspaceId: project.workspaceId },
  )
  const links = useMemo(() => rawLinks ?? [], [rawLinks])

  const taskIdsKey = useMemo(() => tasks.map((task) => task.id).join(','), [tasks])

  const recentActivity =
    useReactiveQuery(
      async () => {
        const taskIdSet = new Set(tasks.map((task) => task.id))
        const [projectEvents, workspaceRecent] = await Promise.all([
          activityRepo.forEntity(project.workspaceId, project.id),
          activityRepo.recent(project.workspaceId, 120),
        ])
        const byId = new Map<string, ActivityRecord>()
        for (const ev of projectEvents) {
          byId.set(ev.id, ev)
        }
        for (const ev of workspaceRecent) {
          if (ev.entityId === project.id || taskIdSet.has(ev.entityId)) {
            byId.set(ev.id, ev)
          }
        }
        return Array.from(byId.values())
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
          .slice(0, 8)
      },
      [project.workspaceId, project.id, taskIdsKey],
      [],
      { entities: OVERVIEW_ACTIVITY_ENTITIES, workspaceId: project.workspaceId },
    ) ?? []

  const installments = useMemo(() => financeData?.installments ?? [], [financeData])
  const expenses = useMemo(() => financeData?.expenses ?? [], [financeData])

  const financeSummary = useMemo(
    () =>
      project.hasFinance
        ? computeProjectFinanceSummary(project, installments, expenses)
        : null,
    [project, installments, expenses],
  )

  const hourlyRates = useMemo(
    () =>
      financeSummary
        ? calculateProjectHourlyRates(
            financeSummary.receivedAmount,
            financeSummary.totalExpenses,
            actualMinutes,
          )
        : null,
    [financeSummary, actualMinutes],
  )

  const nextInstallment = useMemo(
    () => (project.hasFinance ? pickNextInstallment(installments) : null),
    [project.hasFinance, installments],
  )

  const milestones: Milestone[] = useMemo(
    () =>
      (Array.isArray(project.milestones) ? [...project.milestones] : []).sort(
        (a, b) => a.order - b.order,
      ),
    [project.milestones],
  )
  const nextMilestone = useMemo(
    () => milestones.find((m) => !m.completed) ?? null,
    [milestones],
  )

  const pinnedLinks = useMemo(() => links.slice(0, 5), [links])
  const now = new Date()
  const healthMeta = HEALTH_STYLE[stats.health]
  const healthReason = getHealthReason(project, stats, now, t, formatNum)

  const timeRatioPct =
    stats.estimatedMinutes > 0
      ? Math.min(100, Math.round((actualMinutes / stats.estimatedMinutes) * 100))
      : actualMinutes > 0
        ? 100
        : 0
  const isOverEstimate =
    stats.estimatedMinutes > 0 && actualMinutes > stats.estimatedMinutes

  return (
    <div className="space-y-4">
      {linkedGoals.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-border/70 bg-card/70 p-3 text-xs">
          <span className="flex items-center gap-1.5 font-medium text-foreground">
            <Target className="size-3.5 text-accent" />
            {linkedGoals.length > 1 ? t('projectDetailLinkedGoals') : t('projectDetailLinkedGoal')}
          </span>
          {linkedGoals.map((g) => (
            <Link
              key={g.id}
              to="/goals"
              className="inline-flex items-center gap-1.5 rounded-md border border-border bg-muted/40 px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:border-accent hover:text-accent"
            >
              <span className="size-2 rounded-full" style={{ backgroundColor: g.color }} />
              <span className="font-medium">{g.title}</span>
            </Link>
          ))}
        </div>
      ) : null}

      {/* Bento Grid */}
      <div className="grid gap-4 lg:grid-cols-12">
        {/* 1. Status, Progress & Health Card */}
        <Card className={cn(project.hasFinance ? 'lg:col-span-6' : 'lg:col-span-7')}>
          <CardHeader
            title={t('projectOverviewStatusTitle')}
            icon={<ListChecks className="size-4" />}
            actions={
              <Badge className={healthMeta.badgeClass}>{t(healthMeta.key)}</Badge>
            }
          />
          <CardBody className="space-y-4">
            <div className="space-y-2">
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-xs text-muted-foreground">
                  {t('projectOverviewTasksCompleted', {
                    done: formatNum(stats.completedTasks),
                    total: formatNum(stats.totalTasks),
                  })}
                </span>
                <span className="text-xl font-bold text-foreground tabular-nums" dir="ltr">
                  {`${formatNum(Math.round(stats.progress))}%`}
                </span>
              </div>
              <ProgressBar value={stats.progress} color={project.color} height="lg" />
            </div>

            <div className="rounded-2xl border border-border/60 bg-muted/35 px-3.5 py-2.5 text-xs text-muted-foreground">
              {healthReason}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/50 pt-3 text-xs">
              <div className="flex items-center gap-1.5 text-muted-foreground">
                <CalendarDots className="size-4 shrink-0 text-accent" />
                {project.deadline ? (
                  <span>
                    {t('projectsDue', { date: formatDate(project.deadline) })} ·{' '}
                    <span
                      className={cn(
                        'font-medium',
                        new Date(project.deadline) < now && project.status !== 'completed'
                          ? 'text-rose-500'
                          : 'text-foreground',
                      )}
                    >
                      {formatRelativeDay(project.deadline, now)}
                    </span>
                  </span>
                ) : (
                  <span>{t('projectOverviewNoDeadline')}</span>
                )}
              </div>
              <Button variant="ghost" size="sm" onClick={() => onNavigateTab('tasks')}>
                {t('projectOverviewGoToTasks')}
                <ArrowLeft className="size-3.5 ltr:rotate-180" />
              </Button>
            </div>
          </CardBody>
        </Card>

        {/* 2. Finance Summary & Next Installment (only when hasFinance === true) */}
        {project.hasFinance && financeSummary ? (
          <Card className="lg:col-span-6">
            <CardHeader
              title={t('projectOverviewFinanceTitle')}
              icon={<CurrencyDollar className="size-4" />}
              actions={
                <Button variant="secondary" size="sm" onClick={() => onNavigateTab('finance')}>
                  {t('projectOverviewManageFinanceBtn')}
                </Button>
              }
            />
            <CardBody className="space-y-4">
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                <div className="rounded-xl border border-border/60 bg-muted/30 px-3 py-2">
                  <div className="text-[11px] text-muted-foreground">
                    {t('projectFinanceStatContract')}
                  </div>
                  <div className="mt-0.5 text-xs font-bold tabular-nums" dir="ltr">
                    {financeSummary.contractAmount != null
                      ? formatToman(financeSummary.contractAmount, { withUnit: true })
                      : '—'}
                  </div>
                </div>
                <div className="rounded-xl border border-border/60 bg-muted/30 px-3 py-2">
                  <div className="text-[11px] text-muted-foreground">
                    {t('projectFinanceStatReceived')}
                  </div>
                  <div className="mt-0.5 text-xs font-bold text-accent tabular-nums" dir="ltr">
                    {formatToman(financeSummary.receivedAmount, { withUnit: true })}
                  </div>
                </div>
                <div className="rounded-xl border border-border/60 bg-muted/30 px-3 py-2">
                  <div className="text-[11px] text-muted-foreground">
                    {t('projectFinanceStatRemaining')}
                  </div>
                  <div className="mt-0.5 text-xs font-bold tabular-nums" dir="ltr">
                    {financeSummary.contractAmount != null
                      ? formatToman(financeSummary.remainingAmount, { withUnit: true })
                      : '—'}
                  </div>
                </div>
                <div className="rounded-xl border border-border/60 bg-muted/30 px-3 py-2">
                  <div className="text-[11px] text-muted-foreground">
                    {t('projectFinanceStatExpenses')}
                  </div>
                  <div className="mt-0.5 text-xs font-bold tabular-nums" dir="ltr">
                    {formatToman(financeSummary.totalExpenses, { withUnit: true })}
                  </div>
                </div>
                <div className="col-span-2 rounded-xl border border-border/60 bg-muted/30 px-3 py-2 sm:col-span-2">
                  <div className="text-[11px] text-muted-foreground">
                    {t('projectFinanceStatNetProfit')}
                  </div>
                  <div
                    className={cn(
                      'mt-0.5 text-xs font-bold tabular-nums',
                      financeSummary.netProfit < 0
                        ? 'text-rose-500'
                        : financeSummary.netProfit > 0
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-foreground',
                    )}
                    dir="ltr"
                  >
                    {formatToman(financeSummary.netProfit, { withUnit: true })}
                  </div>
                </div>
              </div>

              {/* Next Installment Highlight */}
              <div
                className={cn(
                  'rounded-2xl border px-3.5 py-2.5',
                  nextInstallment && isInstallmentOverdue(nextInstallment, now)
                    ? 'border-rose-500/35 bg-rose-500/10'
                    : 'border-accent/25 bg-accent/8',
                )}
              >
                <div className="flex items-center justify-between gap-2 text-[11px] font-medium text-muted-foreground">
                  <span>{t('projectOverviewNextInstallment')}</span>
                  {nextInstallment && isInstallmentOverdue(nextInstallment, now) ? (
                    <span className="inline-flex items-center gap-1 text-rose-500">
                      <Warning className="size-3.5" />
                      {formatRelativeDay(nextInstallment.dueDate!, now)}
                    </span>
                  ) : nextInstallment?.dueDate ? (
                    <span>{formatRelativeDay(nextInstallment.dueDate, now)}</span>
                  ) : null}
                </div>
                {nextInstallment ? (
                  <div className="mt-1 flex flex-wrap items-baseline justify-between gap-2">
                    <span className="text-sm font-semibold text-foreground">
                      {nextInstallment.title}
                    </span>
                    <div className="flex items-baseline gap-2 text-xs">
                      <span className="font-mono font-bold text-foreground tabular-nums" dir="ltr">
                        {formatToman(nextInstallment.amount, { withUnit: true })}
                      </span>
                      {nextInstallment.dueDate ? (
                        <span className="text-muted-foreground">
                          ({formatDate(nextInstallment.dueDate)})
                        </span>
                      ) : null}
                    </div>
                  </div>
                ) : (
                  <p className="mt-1 text-xs text-muted-foreground">
                    {t('projectOverviewNoPendingInstallment')}
                  </p>
                )}
              </div>
            </CardBody>
          </Card>
        ) : null}

        {/* 3. Time Summary & Hourly Rate */}
        <Card className={cn(project.hasFinance ? 'lg:col-span-6' : 'lg:col-span-5')}>
          <CardHeader
            title={t('projectOverviewTimeTitle')}
            icon={<Clock className="size-4" />}
          />
          <CardBody className="space-y-4">
            {stats.estimatedMinutes > 0 || actualMinutes > 0 ? (
              <div className="space-y-2.5">
                <div className="grid grid-cols-2 gap-2.5 text-xs">
                  <div className="rounded-xl border border-border/60 bg-muted/30 px-3 py-2">
                    <div className="text-[11px] text-muted-foreground">
                      {t('projectOverviewTimeEstimated')}
                    </div>
                    <div className="mt-0.5 font-semibold text-foreground">
                      {formatDuration(stats.estimatedMinutes)}
                    </div>
                  </div>
                  <div className="rounded-xl border border-border/60 bg-muted/30 px-3 py-2">
                    <div className="text-[11px] text-muted-foreground">
                      {t('projectOverviewTimeActual')}
                    </div>
                    <div className="mt-0.5 font-semibold text-accent">
                      {formatDuration(actualMinutes)}
                    </div>
                  </div>
                </div>
                <ProgressBar
                  value={timeRatioPct}
                  barClassName={isOverEstimate ? 'bg-rose-500' : undefined}
                  height="md"
                />
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                  <span>
                    {t('projectOverviewTimeRemaining')}:{' '}
                    <strong className="text-foreground">
                      {formatDuration(stats.remainingEstimateMinutes)}
                    </strong>
                  </span>
                  <span>
                    {stats.estimateAccuracy !== null
                      ? t('projectDetailStatAccuracy', {
                          p: formatNum(Math.round(stats.estimateAccuracy * 100)),
                        })
                      : t('projectDetailStatNoAccuracy')}
                  </span>
                </div>
              </div>
            ) : !project.hasFinance ? (
              <p className="text-xs leading-relaxed text-muted-foreground">
                {t('projectOverviewTimeEmptyHint')}
              </p>
            ) : null}

            {project.hasFinance && hourlyRates ? (
              <div className="rounded-2xl border border-border/60 bg-muted/30 px-3.5 py-3">
                <div className="text-[11px] font-medium text-muted-foreground">
                  {t('projectFinanceHourlyRateTitle')}
                </div>
                {hourlyRates.status === 'ready' &&
                hourlyRates.grossHourlyRate !== null &&
                hourlyRates.netHourlyRate !== null ? (
                  <>
                    <div className="mt-1.5 flex flex-wrap items-baseline gap-x-4 gap-y-1">
                      <div className="flex items-baseline gap-1.5">
                        <span className="text-xs text-muted-foreground">
                          {t('projectFinanceGrossHourlyRate')}:
                        </span>
                        <span className="text-sm font-bold text-foreground tabular-nums" dir="ltr">
                          {t('projectFinanceHourlyRateUnit', {
                            amount: formatToman(hourlyRates.grossHourlyRate, { withUnit: true }),
                          })}
                        </span>
                      </div>
                      <div className="flex items-baseline gap-1.5">
                        <span className="text-xs text-muted-foreground">
                          {t('projectFinanceNetHourlyRate')}:
                        </span>
                        <span
                          className={cn(
                            'text-xs font-semibold tabular-nums',
                            hourlyRates.netHourlyRate < 0
                              ? 'text-rose-500'
                              : hourlyRates.netHourlyRate > 0
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-foreground',
                          )}
                          dir="ltr"
                        >
                          {t('projectFinanceHourlyRateUnit', {
                            amount: formatToman(hourlyRates.netHourlyRate, { withUnit: true }),
                          })}
                        </span>
                      </div>
                    </div>
                    <p className="mt-1 text-[11px] text-muted-foreground">
                      {t('projectFinanceHourlyRateHint')}
                    </p>
                  </>
                ) : hourlyRates.status === 'too_short' ? (
                  <p className="mt-1 text-xs text-amber-600 dark:text-amber-400">
                    {t('projectFinanceHourlyRateTooShort')}
                  </p>
                ) : (
                  <p className="mt-1 text-xs text-muted-foreground">
                    — · {t('projectFinanceHourlyRateNoTime')}
                  </p>
                )}
              </div>
            ) : null}
          </CardBody>
        </Card>

        {/* 4. Milestones & Pinned Links */}
        <Card className={cn(project.hasFinance ? 'lg:col-span-6' : 'lg:col-span-6')}>
          <CardHeader
            title={t('projectOverviewMilestonesLinksTitle')}
            icon={<Flag className="size-4" />}
          />
          <CardBody className="space-y-4">
            {/* Milestones */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-medium text-foreground">{t('projectDetailMilestonesTitle')}</span>
                <div className="flex items-center gap-2">
                  <span className="text-muted-foreground tabular-nums">
                    {stats.totalMilestones > 0
                      ? t('projectDetailMilestonesDone', {
                          done: formatNum(stats.completedMilestones),
                          total: formatNum(stats.totalMilestones),
                        })
                      : t('projectDetailMilestonesNone')}
                  </span>
                  <Button variant="ghost" size="sm" onClick={() => onNavigateTab('tasks')}>
                    {t('projectTabTasks')}
                  </Button>
                </div>
              </div>
              {stats.totalMilestones > 0 ? (
                <ProgressBar value={stats.milestoneProgress} height="sm" />
              ) : null}
              {nextMilestone ? (
                <div className="flex items-center justify-between gap-2 rounded-xl border border-border/60 bg-muted/30 px-3 py-2 text-xs">
                  <div className="flex min-w-0 items-center gap-2">
                    <Flag className="size-3.5 shrink-0 text-accent" />
                    <span className="truncate font-medium text-foreground">
                      {t('projectOverviewNextMilestone')}: {nextMilestone.title}
                    </span>
                  </div>
                  {nextMilestone.dueDate ? (
                    <span className="shrink-0 text-muted-foreground">
                      {formatDate(nextMilestone.dueDate)}
                    </span>
                  ) : null}
                </div>
              ) : stats.totalMilestones > 0 ? (
                <p className="text-xs text-emerald-600 dark:text-emerald-400">
                  {t('projectOverviewAllMilestonesDone')}
                </p>
              ) : (
                <p className="text-xs text-muted-foreground">{t('projectOverviewNoMilestones')}</p>
              )}
            </div>

            {/* Pinned Links */}
            <div className="space-y-2 border-t border-border/50 pt-3">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-medium text-foreground">{t('projectOverviewPinnedLinks')}</span>
                <Button variant="ghost" size="sm" onClick={() => onNavigateTab('docs')}>
                  {t('projectOverviewGoToDocs')}
                </Button>
              </div>
              {pinnedLinks.length > 0 ? (
                <div className="flex flex-wrap gap-2">
                  {pinnedLinks.map((link) => (
                    <a
                      key={link.id}
                      href={link.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-border/70 bg-muted/45 px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:border-accent hover:text-accent"
                    >
                      <LinkIconGlyph icon={link.icon} className="size-3.5 shrink-0 text-accent" />
                      <span className="truncate">{link.title}</span>
                      <ArrowSquareOut className="size-3 shrink-0 opacity-60" />
                    </a>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">{t('projectOverviewNoLinks')}</p>
              )}
            </div>
          </CardBody>
        </Card>

        {/* 5. Recent Project Activity */}
        <Card className={cn(project.hasFinance ? 'lg:col-span-12' : 'lg:col-span-6')}>
          <CardHeader
            title={t('projectOverviewActivityTitle')}
            icon={<ClockCounterClockwise className="size-4" />}
          />
          {recentActivity.length === 0 ? (
            <CardBody>
              <p className="text-xs text-muted-foreground">{t('projectOverviewActivityEmpty')}</p>
            </CardBody>
          ) : (
            <div className="divide-y divide-border/50">
              {recentActivity.map((act) => (
                <div
                  key={act.id}
                  className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-muted/60">
                      <ActivityTypeIcon type={act.type} />
                    </span>
                    <span className="truncate text-foreground">{act.summary}</span>
                  </div>
                  <span className="shrink-0 text-[11px] text-muted-foreground">
                    {formatRelativeActivityTime(act.createdAt, now, t, formatNum)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    </div>
  )
}
