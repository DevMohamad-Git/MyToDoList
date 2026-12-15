import {
  ArrowDownLeft,
  ArrowUpRight,
  ArrowsDownUp,
  CalendarBlank,
  CheckCircle,
  Circle,
  ClockCounterClockwise,
  DotsThree,
  ListChecks,
  MagnifyingGlass,
  PencilSimple,
  Plus,
  Repeat,
  Target,
  Trash,
  TrendUp,
  Wallet,
  X,
} from '@phosphor-icons/react'
import { memo, useEffect, useMemo, useState } from 'react'
import {
  Badge,
  Button,
  Card,
  CardBody,
  ConfirmDialog,
  DEFAULT_TOMAN_QUICK_AMOUNTS,
  EmptyState,
  Field,
  IconButton,
  Input,
  JalaliDatePicker,
  LoadingState,
  Menu,
  Modal,
  OptionSelect,
  PageHeader,
  ProgressBar,
  SegmentedControl,
  Select,
  StatTile,
  Textarea,
  TomanInput,
  toast,
} from '@/components/ui'
import { parseTomanAmount } from '@/utils/currency'
import { ENTITY_COLORS } from '@/config/constants'
import { useGoalsData } from '@/hooks/useGoalsData'
import { goalStatusLabel, priorityLabel, useT } from '@/i18n'
import { goalRepo } from '@/storage/goalRepo'
import { taskRepo } from '@/storage/taskRepo'
import { useWorkspaceId } from '@/stores/workspace'
import {
  GOAL_STATUSES,
  PRIORITIES,
  type FinancialTransaction,
  type Goal,
  type GoalStatus,
  type GoalTargetType,
  type Habit,
  type Priority,
  type Task,
} from '@/types'
import { cn } from '@/utils/cn'
import { formatDate, fromDateInput, nowISO, toDayKey, toISO } from '@/utils/date'
import { newId } from '@/utils/id'

type GoalView = 'active' | 'achieved' | 'all'
type SortBy = 'order' | 'deadline' | 'progress' | 'priority' | 'title'

export function GoalsPage() {
  const t = useT()
  const workspaceId = useWorkspaceId()

  const { loading, data } = useGoalsData(workspaceId)

  // Filters & State
  const [view, setView] = useState<GoalView>('active')
  const [search, setSearch] = useState('')
  const [priorityFilter, setPriorityFilter] = useState<Priority | 'all'>('all')
  const [healthFilter, setHealthFilter] = useState<'all' | 'on_track' | 'off_track'>('all')
  const [sortBy, setSortBy] = useState<SortBy>('order')

  // Modals state
  const [createOpen, setCreateOpen] = useState(false)
  const [editingGoal, setEditingGoal] = useState<Goal | null>(null)
  const [tasksModalGoal, setTasksModalGoal] = useState<Goal | null>(null)
  const [txModalGoal, setTxModalGoal] = useState<Goal | null>(null)
  const [historyModalGoal, setHistoryModalGoal] = useState<Goal | null>(null)
  const [deleting, setDeleting] = useState<Goal | null>(null)

  const activeHistoryGoal = useMemo(
    () =>
      historyModalGoal
        ? (data?.goals.find((g) => g.id === historyModalGoal.id) ?? historyModalGoal)
        : null,
    [historyModalGoal, data?.goals],
  )

  const projects = data?.projects ?? []
  const habits = data?.habits ?? []
  const projectsById = data?.projectsById ?? new Map()
  const habitsById = data?.habitsById ?? new Map()
  const statsById = data?.statsById ?? new Map()
  const tasksByGoalId = data?.tasksByGoalId ?? new Map()
  const portfolioSummary = data?.portfolioSummary

  const filteredGoals = useMemo(() => {
    if (!data) return []
    let list = data.goals

    // 1. View filter
    if (view === 'active') {
      list = list.filter((g) => g.status === 'active')
    } else if (view === 'achieved') {
      list = list.filter((g) => g.status === 'achieved')
    }

    // 2. Search filter
    if (search.trim()) {
      const q = search.toLowerCase().trim()
      list = list.filter(
        (g) =>
          g.title.toLowerCase().includes(q) ||
          (g.description && g.description.toLowerCase().includes(q)),
      )
    }

    // 3. Priority filter
    if (priorityFilter !== 'all') {
      list = list.filter((g) => g.priority === priorityFilter)
    }

    // 4. Health filter
    if (healthFilter !== 'all') {
      list = list.filter((g) => {
        const stats = statsById.get(g.id)
        if (!stats) return true
        return healthFilter === 'on_track' ? stats.onTrack : !stats.onTrack
      })
    }

    // 5. Sorting
    const priorityWeights: Record<Priority, number> = {
      critical: 4,
      high: 3,
      medium: 2,
      low: 1,
    }

    return [...list].sort((a, b) => {
      if (sortBy === 'deadline') {
        if (!a.deadline) return 1
        if (!b.deadline) return -1
        return a.deadline.localeCompare(b.deadline)
      }
      if (sortBy === 'progress') {
        const pA = statsById.get(a.id)?.progress ?? 0
        const pB = statsById.get(b.id)?.progress ?? 0
        return pB - pA
      }
      if (sortBy === 'priority') {
        return priorityWeights[b.priority] - priorityWeights[a.priority]
      }
      if (sortBy === 'title') {
        return a.title.localeCompare(b.title)
      }
      return a.order - b.order
    })
  }, [data, view, search, priorityFilter, healthFilter, sortBy, statsById])

  async function confirmDelete() {
    if (!deleting) return
    await goalRepo.remove(deleting.id)
    toast.success(t('goalsToastDeleted', { title: deleting.title }))
    setDeleting(null)
  }

  return (
    <>
      <PageHeader
        title={t('goalsTitle')}
        description={t('goalsDesc')}
        actions={
          <Button variant="primary" onClick={() => setCreateOpen(true)}>
            <Plus className="size-4" />
            {t('goalsNewGoal')}
          </Button>
        }
      />

      {/* ------------------------------------------------ Portfolio Header -- */}
      {portfolioSummary && portfolioSummary.total > 0 && (
        <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <StatTile
            label={t('goalsStatActive')}
            value={<span dir="ltr">{portfolioSummary.active}</span>}
            hint={t('goalsStatAvgProgress', { p: portfolioSummary.avgProgress })}
            icon={<Target className="size-4" />}
          />
          <StatTile
            label={t('goalsStatHealth')}
            value={
              <span dir="ltr">
                {portfolioSummary.onTrack}/{portfolioSummary.active}
              </span>
            }
            hint={t('goalsStatOnTrackCount', {
              on: portfolioSummary.onTrack,
              off: portfolioSummary.offTrack,
            })}
            tone={portfolioSummary.offTrack > 0 ? 'warning' : 'default'}
            icon={<TrendUp className="size-4" />}
          />
          <StatTile
            label={t('goalsStatMilestones')}
            value={
              <span dir="ltr">
                {portfolioSummary.completedMilestones}/{portfolioSummary.totalMilestones}
              </span>
            }
            hint={t('goalsStatMilestonesRatio', {
              done: portfolioSummary.completedMilestones,
              total: portfolioSummary.totalMilestones,
            })}
            icon={<CheckCircle className="size-4" />}
          />
          <StatTile
            label={t('goalsStatExecution')}
            value={
              <span dir="ltr">
                {portfolioSummary.completedTasks}/{portfolioSummary.totalTasks}
              </span>
            }
            hint={t('goalsStatTasksRatio', {
              done: portfolioSummary.completedTasks,
              total: portfolioSummary.totalTasks,
            })}
            icon={<ListChecks className="size-4" />}
          />
        </div>
      )}

      {/* ------------------------------------------------ Filters & Search -- */}
      <Card className="mb-4 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <SegmentedControl
            value={view}
            options={[
              { value: 'active', label: t('goalsViewActive') },
              { value: 'achieved', label: t('goalsViewAchieved') },
              { value: 'all', label: t('goalsViewAll') },
            ]}
            onChange={setView}
          />

          <div className="relative min-w-44 flex-1">
            <MagnifyingGlass className="pointer-events-none absolute top-1/2 start-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('goalsSearchPlaceholder')}
              className="h-8 w-full rounded-lg border border-input bg-background pe-2 ps-8 text-sm placeholder:text-muted-foreground/70 focus:border-accent focus:outline-none"
            />
          </div>

          <OptionSelect
            value={priorityFilter}
            onChange={setPriorityFilter}
            options={[
              { value: 'all', label: t('goalsFilterAllPriorities') },
              ...PRIORITIES.map((p) => ({ value: p, label: priorityLabel(p) })),
            ]}
            className="w-32"
          />

          <OptionSelect
            value={healthFilter}
            onChange={setHealthFilter}
            options={[
              { value: 'all', label: t('goalsFilterAllHealth') },
              { value: 'on_track', label: t('goalsFilterOnTrack') },
              { value: 'off_track', label: t('goalsFilterOffTrack') },
            ]}
            className="w-36"
          />

          <OptionSelect
            value={sortBy}
            onChange={setSortBy}
            options={[
              { value: 'order', label: t('goalsSortOrder') },
              { value: 'deadline', label: t('goalsSortDeadline') },
              { value: 'progress', label: t('goalsSortProgress') },
              { value: 'priority', label: t('goalsSortPriority') },
            ]}
            className="w-32"
          />
        </div>
      </Card>

      {/* ------------------------------------------------ Goals Grid List -- */}
      {loading ? (
        <LoadingState label={t('goalsLoading')} />
      ) : filteredGoals.length === 0 ? (
        <EmptyState
          icon={<Target className="size-8" />}
          title={t('goalsEmptyTitle')}
          description={t('goalsEmptyDesc')}
          action={
            <Button variant="primary" onClick={() => setCreateOpen(true)}>
              <Plus className="size-4" />
              {t('goalsNewGoal')}
            </Button>
          }
        />
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {filteredGoals.map((goal) => {
            const stats = statsById.get(goal.id)
            return (
              <GoalCard
                key={goal.id}
                goal={goal}
                stats={stats}
                projectsById={projectsById}
                habitsById={habitsById}
                onEdit={() => setEditingGoal(goal)}
                onDelete={() => setDeleting(goal)}
                onOpenTasks={() => setTasksModalGoal(goal)}
                onOpenTransaction={() => setTxModalGoal(goal)}
                onOpenHistory={() => setHistoryModalGoal(goal)}
              />
            )
          })}
        </div>
      )}

      {/* ------------------------------------------------ Modals -- */}
      <CreateGoalModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        projects={projects.map((p) => ({ id: p.id, name: p.name }))}
        habits={habits.map((h) => ({ id: h.id, title: h.title, color: h.color }))}
      />

      <EditGoalModal
        goal={editingGoal}
        open={editingGoal != null}
        onClose={() => setEditingGoal(null)}
        projects={projects.map((p) => ({ id: p.id, name: p.name }))}
        habits={habits.map((h) => ({ id: h.id, title: h.title, color: h.color }))}
      />

      <GoalTasksModal
        goal={tasksModalGoal}
        tasks={tasksModalGoal ? tasksByGoalId.get(tasksModalGoal.id) ?? [] : []}
        allWorkspaceTasks={data?.tasks ?? []}
        open={tasksModalGoal != null}
        onClose={() => setTasksModalGoal(null)}
      />

      <GoalTransactionModal
        goal={txModalGoal}
        open={txModalGoal != null}
        onClose={() => setTxModalGoal(null)}
      />

      <GoalHistoryModal
        goal={activeHistoryGoal}
        open={activeHistoryGoal != null}
        onClose={() => setHistoryModalGoal(null)}
      />

      <ConfirmDialog
        open={deleting != null}
        onClose={() => setDeleting(null)}
        onConfirm={confirmDelete}
        confirmLabel={t('cDelete')}
        cancelLabel={t('cCancel')}
        title={t('goalsDeleteConfirmTitle')}
        message={
          deleting ? (
            <>{t('goalsDeleteConfirmMsg', { title: deleting.title })}</>
          ) : null
        }
      />
    </>
  )
}

/* -------------------------------------------------------------------------- */
/* Goal Card Component (Memoized for high render performance)                 */
/* -------------------------------------------------------------------------- */

interface GoalCardProps {
  goal: Goal
  stats?: ReturnType<typeof import('@/services/progress').goalStats>
  projectsById: Map<string, import('@/types').Project>
  habitsById: Map<string, Habit>
  onEdit: () => void
  onDelete: () => void
  onOpenTasks: () => void
  onOpenTransaction: () => void
  onOpenHistory: () => void
}

const GoalCard = memo(function GoalCard({
  goal,
  stats,
  projectsById,
  habitsById,
  onEdit,
  onDelete,
  onOpenTasks,
  onOpenTransaction,
  onOpenHistory,
}: GoalCardProps) {
  const t = useT()

  const isFinancialOrMetric = goal.targetType === 'financial' || goal.targetType === 'metric'
  const unit = goal.unit || (goal.targetType === 'financial' ? 'تومان' : '')

  return (
    <Card className="flex flex-col justify-between transition-shadow hover:shadow-md">
      <div>
        <div className="flex items-start gap-2.5 border-b border-border p-4">
          <span
            className="mt-1 size-3 shrink-0 rounded-full shadow-sm"
            style={{ backgroundColor: goal.color }}
          />
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-sm font-semibold">{goal.title}</h2>
            {goal.description ? (
              <p className="mt-0.5 line-clamp-1 text-xs text-muted-foreground">
                {goal.description}
              </p>
            ) : null}
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
              <Badge>{priorityLabel(goal.priority)}</Badge>
              {goal.targetType && goal.targetType !== 'standard' ? (
                <Badge
                  className={cn(
                    goal.targetType === 'financial' && 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400',
                    goal.targetType === 'metric' && 'border-amber-500/30 bg-amber-500/10 text-amber-400',
                    goal.targetType === 'habit' && 'border-purple-500/30 bg-purple-500/10 text-purple-400',
                  )}
                >
                  {goal.targetType === 'financial' && <Wallet className="me-1 inline size-3" />}
                  {goal.targetType === 'metric' && <TrendUp className="me-1 inline size-3" />}
                  {goal.targetType === 'habit' && <Repeat className="me-1 inline size-3" />}
                  {goal.targetType === 'financial'
                    ? t('goalsTypeFinancial')
                    : goal.targetType === 'metric'
                      ? t('goalsTypeMetric')
                      : t('goalsTypeHabit')}
                </Badge>
              ) : null}
              {goal.status !== 'active' ? (
                <Badge>{goalStatusLabel(goal.status)}</Badge>
              ) : null}
              {goal.deadline ? (
                <Badge
                  className={cn(
                    stats?.onTrack === false &&
                      'border-rose-500/25 bg-rose-500/10 text-rose-400',
                  )}
                >
                  {stats?.daysRemaining != null
                    ? stats.daysRemaining >= 0
                      ? t('goalsDaysLeft', { n: stats.daysRemaining })
                      : t('goalsDaysOver', { n: Math.abs(stats.daysRemaining) })
                    : t('goalsDue', { date: formatDate(goal.deadline) })}
                </Badge>
              ) : null}
            </div>
          </div>
          <GoalMenu goal={goal} onEdit={onEdit} onDelete={onDelete} onOpenTasks={onOpenTasks} />
        </div>

        <CardBody>
          <div className="mb-1 flex items-baseline justify-between text-xs">
            <span className="text-muted-foreground">{t('goalsProgress')}</span>
            <span className="font-semibold tabular-nums">
              {Math.round(stats?.progress ?? 0)}%
            </span>
          </div>
          <ProgressBar value={stats?.progress ?? 0} color={goal.color} />

          {/* Financial / Metric Dedicated Tracker Box */}
          {isFinancialOrMetric && (
            <div className="mt-3 rounded-lg border border-border/80 bg-muted/20 p-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="flex items-center gap-1.5 font-medium text-foreground">
                  <Wallet className="size-3.5 text-accent" />
                  <span>{goal.targetType === 'financial' ? 'هدف مالی و پس‌انداز' : 'پیشرفت عددی'}</span>
                </span>
                <span className="font-mono font-semibold text-accent tabular-nums">
                  {(goal.currentAmount ?? 0).toLocaleString()} / {(goal.targetAmount ?? 0).toLocaleString()} {unit}
                </span>
              </div>
              <div className="mt-2.5 flex items-center gap-1.5">
                <Button
                  size="sm"
                  variant="secondary"
                  className="h-7 flex-1 gap-1 text-[11px]"
                  onClick={onOpenTransaction}
                >
                  <ArrowsDownUp className="size-3 text-emerald-500" />
                  <span>واریز / برداشت</span>
                </Button>
                {(goal.financialTransactions?.length ?? 0) > 0 && (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 gap-1 px-2 text-[11px] text-muted-foreground hover:text-foreground"
                    onClick={onOpenHistory}
                  >
                    <ClockCounterClockwise className="size-3" />
                    <span>{goal.financialTransactions?.length} تراکنش</span>
                  </Button>
                )}
              </div>
            </div>
          )}

          {/* 3-Column Metrics with Interactive Tasks Box */}
          <div className="mt-3.5 grid grid-cols-3 gap-2 text-center text-xs">
            <div className="rounded-lg bg-muted/30 p-1.5">
              <div className="text-sm font-semibold tabular-nums">
                {stats?.completedMilestones ?? 0}/{stats?.totalMilestones ?? 0}
              </div>
              <div className="text-[10px] text-muted-foreground">{t('goalsMilestones')}</div>
            </div>
            <button
              type="button"
              onClick={onOpenTasks}
              className="group rounded-lg bg-muted/30 p-1.5 transition-colors hover:bg-accent/10"
              title={t('goalsTasksModalTitle', { title: goal.title })}
            >
              <div className="text-sm font-semibold tabular-nums group-hover:text-accent">
                {stats?.completedLinkedTasks ?? 0}/{stats?.linkedTasks ?? 0}
              </div>
              <div className="text-[10px] text-muted-foreground group-hover:text-accent">
                {t('goalsTasks')}
              </div>
            </button>
            <div className="rounded-lg bg-muted/30 p-1.5">
              <div className="text-sm font-semibold tabular-nums">
                {stats?.linkedProjects ?? 0}
              </div>
              <div className="text-[10px] text-muted-foreground">{t('goalsProjects')}</div>
            </div>
          </div>

          {/* Linked Habits Pills */}
          {(goal.linkedHabitIds?.length ?? 0) > 0 ? (
            <div className="mt-3">
              <div className="mb-1 text-[10px] font-medium text-muted-foreground">{t('goalsFieldLinkedHabits')}:</div>
              <div className="flex flex-wrap gap-1.5">
                {goal.linkedHabitIds!.map((hid) => {
                  const habit = habitsById.get(hid)
                  if (!habit) return null
                  return (
                    <Badge
                      key={hid}
                      className="border-transparent text-[11px] gap-1"
                      style={{ backgroundColor: `${habit.color}20`, color: habit.color }}
                    >
                      <Repeat className="size-3" />
                      <span>{habit.title}</span>
                    </Badge>
                  )
                })}
              </div>
            </div>
          ) : null}

          {/* Projects Pills */}
          {goal.linkedProjectIds.length > 0 ? (
            <div className="mt-3 flex flex-wrap gap-1.5">
              {goal.linkedProjectIds.map((pid) => {
                const project = projectsById.get(pid)
                if (!project) return null
                return (
                  <Badge
                    key={pid}
                    className="border-transparent text-[11px]"
                    style={{ backgroundColor: `${project.color}20`, color: project.color }}
                  >
                    {project.name}
                  </Badge>
                )
              })}
            </div>
          ) : null}

          {/* Goal-Specific Milestones / Actions heading */}
          <div className="mt-3.5 mb-1 text-[10px] font-medium text-muted-foreground">
            {t('goalsMilestonesHeading')}
          </div>

          {/* Milestones list with optional due dates */}
          {goal.milestones.length > 0 ? (
            <div className="mt-1 divide-y divide-border rounded-lg border border-border">
              {goal.milestones.map((milestone) => (
                <div key={milestone.id} className="flex items-center gap-2 px-2.5 py-1.5">
                  <button
                    type="button"
                    aria-label={
                      milestone.completed
                        ? t('goalsReopenMilestone')
                        : t('goalsCompleteMilestone')
                    }
                    onClick={() => void goalRepo.toggleMilestone(goal.id, milestone.id)}
                    className="shrink-0 text-muted-foreground transition-colors hover:text-accent"
                  >
                    {milestone.completed ? (
                      <CheckCircle className="size-3.5 text-emerald-400" />
                    ) : (
                      <Circle className="size-3.5" />
                    )}
                  </button>
                  <span
                    className={cn(
                      'min-w-0 flex-1 truncate text-xs',
                      milestone.completed && 'text-muted-foreground line-through',
                    )}
                  >
                    {milestone.title}
                  </span>
                  {milestone.dueDate ? (
                    <span className="shrink-0 text-[10px] text-muted-foreground">
                      {formatDate(milestone.dueDate)}
                    </span>
                  ) : null}
                  <IconButton
                    label={t('goalsRemoveMilestone')}
                    onClick={() =>
                      void goalRepo.setMilestones(
                        goal.id,
                        goal.milestones.filter((m) => m.id !== milestone.id),
                      )
                    }
                  >
                    <X className="size-3" />
                  </IconButton>
                </div>
              ))}
            </div>
          ) : null}

          <NewMilestoneRow goalId={goal.id} />
        </CardBody>
      </div>
    </Card>
  )
})

/* -------------------------------------------------------------------------- */
/* Goal Menu                                                                  */
/* -------------------------------------------------------------------------- */

function GoalMenu({
  goal,
  onEdit,
  onDelete,
  onOpenTasks,
}: {
  goal: Goal
  onEdit: () => void
  onDelete: () => void
  onOpenTasks: () => void
}) {
  const t = useT()
  return (
    <div className="flex shrink-0 items-center gap-1.5">
      <Select
        value={goal.status}
        aria-label={t('goalsGoalStatus')}
        className="h-7 w-28 text-xs"
        onChange={(e) => void goalRepo.update(goal.id, { status: e.target.value as GoalStatus })}
      >
        {GOAL_STATUSES.map((s) => (
          <option key={s} value={s}>
            {goalStatusLabel(s)}
          </option>
        ))}
      </Select>
      <Menu
        trigger={
          <IconButton label={t('goalsActions')} className="text-muted-foreground">
            <DotsThree className="size-4" />
          </IconButton>
        }
        items={[
          {
            label: t('goalsEditGoal'),
            icon: <PencilSimple className="size-3.5" />,
            onSelect: onEdit,
          },
          {
            label: t('goalsTasks'),
            icon: <ListChecks className="size-3.5" />,
            onSelect: onOpenTasks,
          },
          {
            label: t('goalsDeleteGoal'),
            icon: <X className="size-3.5" />,
            danger: true,
            onSelect: onDelete,
          },
        ]}
      />
    </div>
  )
}

/* -------------------------------------------------------------------------- */
/* New Milestone Row (With optional due date support)                         */
/* -------------------------------------------------------------------------- */

function NewMilestoneRow({ goalId }: { goalId: string }) {
  const t = useT()
  const [title, setTitle] = useState('')
  const [dueDate, setDueDate] = useState('')
  const [showDatePicker, setShowDatePicker] = useState(false)

  async function add() {
    if (!title.trim()) return
    const goal = await goalRepo.get(goalId)
    if (!goal) return
    await goalRepo.setMilestones(goalId, [
      ...goal.milestones,
      {
        id: newId(),
        title: title.trim(),
        completed: false,
        dueDate: dueDate ? fromDateInput(dueDate) : null,
        completedAt: null,
        order: goal.milestones.length,
      },
    ])
    setTitle('')
    setDueDate('')
    setShowDatePicker(false)
  }

  return (
    <div className="mt-2.5 flex flex-col gap-1.5">
      <div className="flex gap-2">
        <Input
          value={title}
          placeholder={t('goalsAddMilestonePlaceholder')}
          className="h-8 flex-1 text-xs"
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void add()
          }}
        />
        <IconButton
          label={t('goalsMilestoneDateOptional')}
          className={cn(
            'size-8 rounded-lg border border-input transition-colors',
            dueDate ? 'border-accent text-accent' : 'text-muted-foreground',
          )}
          onClick={() => setShowDatePicker((prev) => !prev)}
        >
          <CalendarBlank className="size-3.5" />
        </IconButton>
        <Button variant="secondary" size="sm" onClick={() => void add()} disabled={!title.trim()}>
          {t('goalsAddMilestone')}
        </Button>
      </div>
      {showDatePicker && (
        <div className="flex items-center gap-2 rounded-lg border border-border bg-muted/40 p-1.5">
          <span className="text-[10px] text-muted-foreground">{t('goalsMilestoneDueDate')}:</span>
          <JalaliDatePicker value={dueDate} onChange={(v) => setDueDate(v)} className="h-7 flex-1 text-xs" />
          {dueDate && (
            <IconButton label={t('goalsClearDate')} onClick={() => setDueDate('')}>
              <X className="size-3" />
            </IconButton>
          )}
        </div>
      )}
    </div>
  )
}

/* -------------------------------------------------------------------------- */
/* Create Goal Modal                                                          */
/* -------------------------------------------------------------------------- */

export function CreateGoalModal({
  open,
  onClose,
  projects,
  habits = [],
}: {
  open: boolean
  onClose: () => void
  projects: { id: string; name: string }[]
  habits?: { id: string; title: string; color: string }[]
}) {
  const t = useT()
  const workspaceId = useWorkspaceId()
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [targetType, setTargetType] = useState<GoalTargetType>('standard')
  const [targetAmount, setTargetAmount] = useState('')
  const [currentAmount, setCurrentAmount] = useState('')
  const [unit, setUnit] = useState('تومان')
  const [priority, setPriority] = useState<Priority>('high')
  const [deadline, setDeadline] = useState('')
  const [color, setColor] = useState(ENTITY_COLORS[1])
  const [linkedProjects, setLinkedProjects] = useState<string[]>([])
  const [linkedHabits, setLinkedHabits] = useState<string[]>([])
  const [busy, setBusy] = useState(false)

  const isFinancial = targetType === 'financial'
  const isMetric = targetType === 'metric'
  const isAmountBased = isFinancial || isMetric

  async function submit() {
    if (!title.trim()) return
    setBusy(true)
    try {
      const parsedTarget = isAmountBased && targetAmount ? Number(targetAmount.replace(/,/g, '')) : null
      const parsedCurrent = isAmountBased && currentAmount ? Number(currentAmount.replace(/,/g, '')) : 0
      const initialTransactions: FinancialTransaction[] = []
      if (isFinancial && parsedCurrent > 0) {
        initialTransactions.push({
          id: newId(),
          type: 'deposit',
          amount: parsedCurrent,
          date: nowISO(),
          note: 'موجودی اولیه',
        })
      }

      const goal = await goalRepo.create(workspaceId, {
        title: title.trim(),
        description: description.trim(),
        priority,
        color,
        deadline: deadline ? fromDateInput(deadline) : null,
        targetType,
        targetAmount: parsedTarget,
        currentAmount: parsedCurrent,
        unit: isAmountBased ? unit.trim() || (isFinancial ? 'تومان' : '') : undefined,
        financialTransactions: initialTransactions,
        linkedProjectIds: linkedProjects,
        linkedHabitIds: linkedHabits,
      })

      for (const projectId of linkedProjects) await goalRepo.linkProject(goal.id, projectId)
      for (const habitId of linkedHabits) await goalRepo.linkHabit(goal.id, habitId)

      toast.success(t('goalsToastCreated'))
      setTitle('')
      setDescription('')
      setTargetType('standard')
      setTargetAmount('')
      setCurrentAmount('')
      setUnit('تومان')
      setDeadline('')
      setLinkedProjects([])
      setLinkedHabits([])
      onClose()
    } catch (error) {
      toast.error((error as Error).message || t('goalsToastCreateError'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('goalsNewGoalModalTitle')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            {t('cCancel')}
          </Button>
          <Button variant="primary" onClick={() => void submit()} disabled={busy || !title.trim()}>
            {t('goalsCreateGoal')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <Field label={t('goalsFieldTitle')} required htmlFor="ng-title">
          <Input
            id="ng-title"
            autoFocus
            value={title}
            placeholder={isFinancial ? 'مثلاً: جمع کردن ۵۰ میلیون تومان در ۳ ماه' : t('goalsFieldTitlePlaceholder')}
            onChange={(e) => setTitle(e.target.value)}
          />
        </Field>

        <Field label={t('goalsFieldDescription')} htmlFor="ng-desc">
          <Textarea
            id="ng-desc"
            value={description}
            placeholder={t('goalsFieldDescPlaceholder')}
            onChange={(e) => setDescription(e.target.value)}
          />
        </Field>

        {/* Goal Type Selector */}
        <Field label={t('goalsFieldType')}>
          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
            <button
              type="button"
              onClick={() => {
                setTargetType('standard')
              }}
              className={cn(
                'flex flex-col items-center justify-center gap-1 rounded-lg border p-2 text-center text-xs transition-colors',
                targetType === 'standard'
                  ? 'border-accent bg-accent/10 font-semibold text-accent'
                  : 'border-border text-muted-foreground hover:bg-muted/30',
              )}
            >
              <Target className="size-3.5" />
              <span>{t('goalsTypeStandard')}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setTargetType('financial')
                if (!unit) setUnit('تومان')
              }}
              className={cn(
                'flex flex-col items-center justify-center gap-1 rounded-lg border p-2 text-center text-xs transition-colors',
                targetType === 'financial'
                  ? 'border-emerald-500 bg-emerald-500/10 font-semibold text-emerald-400'
                  : 'border-border text-muted-foreground hover:bg-muted/30',
              )}
            >
              <Wallet className="size-3.5" />
              <span>{t('goalsTypeFinancial')}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setTargetType('metric')
                if (unit === 'تومان') setUnit('')
              }}
              className={cn(
                'flex flex-col items-center justify-center gap-1 rounded-lg border p-2 text-center text-xs transition-colors',
                targetType === 'metric'
                  ? 'border-amber-500 bg-amber-500/10 font-semibold text-amber-400'
                  : 'border-border text-muted-foreground hover:bg-muted/30',
              )}
            >
              <TrendUp className="size-3.5" />
              <span>{t('goalsTypeMetric')}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setTargetType('habit')
              }}
              className={cn(
                'flex flex-col items-center justify-center gap-1 rounded-lg border p-2 text-center text-xs transition-colors',
                targetType === 'habit'
                  ? 'border-purple-500 bg-purple-500/10 font-semibold text-purple-400'
                  : 'border-border text-muted-foreground hover:bg-muted/30',
              )}
            >
              <Repeat className="size-3.5" />
              <span>{t('goalsTypeHabit')}</span>
            </button>
          </div>
        </Field>

        {/* Financial / Numeric Specific Inputs */}
        {isAmountBased && (
          <div className="grid gap-3 rounded-lg border border-border/80 bg-muted/20 p-3 sm:grid-cols-3">
            <Field label={t('goalsFieldTargetAmount')} required>
              <Input
                type="text"
                dir="ltr"
                value={targetAmount}
                placeholder={isFinancial ? '۵۰,۰۰۰,۰۰۰' : '۱۰۰'}
                className="h-8 font-mono text-xs tabular-nums"
                onChange={(e) => {
                  const raw = e.target.value.replace(/[^0-9]/g, '')
                  setTargetAmount(raw ? Number(raw).toLocaleString() : '')
                }}
              />
            </Field>

            <Field label={t('goalsFieldCurrentAmount')}>
              <Input
                type="text"
                dir="ltr"
                value={currentAmount}
                placeholder="۰"
                className="h-8 font-mono text-xs tabular-nums"
                onChange={(e) => {
                  const raw = e.target.value.replace(/[^0-9]/g, '')
                  setCurrentAmount(raw ? Number(raw).toLocaleString() : '')
                }}
              />
            </Field>

            <Field label={t('goalsFieldUnit')}>
              <Input
                value={unit}
                placeholder={isFinancial ? 'تومان' : 'کیلوگرم، صفحه...'}
                className="h-8 text-xs"
                onChange={(e) => setUnit(e.target.value)}
              />
            </Field>
          </div>
        )}

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('goalsFieldPriority')}>
            <OptionSelect
              value={priority}
              onChange={setPriority}
              options={PRIORITIES.map((p) => ({ value: p, label: priorityLabel(p) }))}
            />
          </Field>
          <Field label={t('goalsFieldDeadline')}>
            <JalaliDatePicker value={deadline} onChange={(v) => setDeadline(v)} />
          </Field>
        </div>

        {/* Linked Habits Chips */}
        <Field label={t('goalsFieldLinkedHabits')} hint={t('goalsFieldLinkedHabitsHint')}>
          {habits.length === 0 ? (
            <p className="text-xs text-muted-foreground">{t('goalsNoHabits')}</p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {habits.map((h) => {
                const selected = linkedHabits.includes(h.id)
                return (
                  <button
                    key={h.id}
                    type="button"
                    onClick={() =>
                      setLinkedHabits((cur) => (selected ? cur.filter((x) => x !== h.id) : [...cur, h.id]))
                    }
                    className={cn(
                      'flex items-center gap-1 rounded-md border px-2 py-1 text-xs transition-colors',
                      selected
                        ? 'border-purple-500 bg-purple-500/10 text-purple-400 font-medium'
                        : 'border-border text-muted-foreground hover:text-foreground',
                    )}
                  >
                    <Repeat className="size-3" />
                    <span>{h.title}</span>
                  </button>
                )
              })}
            </div>
          )}
        </Field>

        {/* Linked Projects Chips (Optional) */}
        <Field label={t('goalsFieldLinkedProjects')} hint={t('goalsFieldLinkedProjectsHint')}>
          {projects.length === 0 ? (
            <p className="text-xs text-muted-foreground">{t('goalsNoProjects')}</p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {projects.map((p) => {
                const selected = linkedProjects.includes(p.id)
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() =>
                      setLinkedProjects((cur) => (selected ? cur.filter((x) => x !== p.id) : [...cur, p.id]))
                    }
                    className={cn(
                      'rounded-md border px-2 py-1 text-xs transition-colors',
                      selected
                        ? 'border-accent bg-accent/10 text-accent font-medium'
                        : 'border-border text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {p.name}
                  </button>
                )
              })}
            </div>
          )}
        </Field>

        <Field label={t('goalsFieldColor')}>
          <div className="flex flex-wrap gap-1.5">
            {ENTITY_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                aria-label={t('goalsColorAria', { c })}
                onClick={() => setColor(c)}
                className="size-6 rounded-full border-2 transition-transform hover:scale-110"
                style={{
                  backgroundColor: c,
                  borderColor: color === c ? 'var(--color-foreground)' : 'transparent',
                }}
              />
            ))}
          </div>
        </Field>
      </div>
    </Modal>
  )
}

/* -------------------------------------------------------------------------- */
/* Edit Goal Modal (Full Edit Capability)                                     */
/* -------------------------------------------------------------------------- */

function EditGoalModal({
  goal,
  open,
  onClose,
  projects,
  habits,
}: {
  goal: Goal | null
  open: boolean
  onClose: () => void
  projects: { id: string; name: string }[]
  habits: { id: string; title: string; color: string }[]
}) {
  const t = useT()
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [targetType, setTargetType] = useState<GoalTargetType>('standard')
  const [targetAmount, setTargetAmount] = useState('')
  const [currentAmount, setCurrentAmount] = useState('')
  const [unit, setUnit] = useState('تومان')
  const [status, setStatus] = useState<GoalStatus>('active')
  const [priority, setPriority] = useState<Priority>('high')
  const [deadline, setDeadline] = useState('')
  const [color, setColor] = useState(ENTITY_COLORS[1])
  const [linkedProjects, setLinkedProjects] = useState<string[]>([])
  const [linkedHabits, setLinkedHabits] = useState<string[]>([])
  const [manualProgress, setManualProgress] = useState<string>('')
  const [busy, setBusy] = useState(false)

  const isFinancial = targetType === 'financial'
  const isMetric = targetType === 'metric'
  const isAmountBased = isFinancial || isMetric

  // Sync state whenever goal changes
  useEffect(() => {
    if (goal) {
      setTitle(goal.title)
      setDescription(goal.description ?? '')
      setTargetType(goal.targetType || 'standard')
      setTargetAmount(goal.targetAmount != null ? Number(goal.targetAmount).toLocaleString() : '')
      setCurrentAmount(goal.currentAmount != null ? Number(goal.currentAmount).toLocaleString() : '')
      setUnit(goal.unit || 'تومان')
      setStatus(goal.status)
      setPriority(goal.priority)
      setDeadline(goal.deadline ? toISO(new Date(goal.deadline)) : '')
      setColor(goal.color)
      setLinkedProjects(goal.linkedProjectIds ?? [])
      setLinkedHabits(goal.linkedHabitIds ?? [])
      setManualProgress(goal.manualProgress != null ? String(goal.manualProgress) : '')
    }
  }, [goal])

  if (!goal) return null

  async function submit() {
    if (!title.trim() || !goal) return
    setBusy(true)
    try {
      const parsedManual =
        manualProgress.trim() === '' ? null : Math.max(0, Math.min(100, Number(manualProgress)))
      const parsedTarget = isAmountBased && targetAmount ? Number(targetAmount.replace(/,/g, '')) : null
      const parsedCurrent = isAmountBased && currentAmount ? Number(currentAmount.replace(/,/g, '')) : 0

      await goalRepo.update(goal.id, {
        title: title.trim(),
        description: description.trim(),
        status,
        priority,
        color,
        deadline: deadline ? fromDateInput(deadline) : null,
        targetType,
        targetAmount: parsedTarget,
        currentAmount: parsedCurrent,
        unit: isAmountBased ? unit.trim() || (isFinancial ? 'تومان' : '') : undefined,
        linkedProjectIds: linkedProjects,
        linkedHabitIds: linkedHabits,
        manualProgress: Number.isFinite(parsedManual) ? parsedManual : null,
      })
      toast.success(t('goalsToastUpdated'))
      onClose()
    } catch (error) {
      toast.error((error as Error).message || t('goalsToastUpdateError'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('goalsEditGoalModalTitle')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            {t('cCancel')}
          </Button>
          <Button variant="primary" onClick={() => void submit()} disabled={busy || !title.trim()}>
            {t('goalsSaveGoal')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <Field label={t('goalsFieldTitle')} required htmlFor="eg-title">
          <Input
            id="eg-title"
            autoFocus
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </Field>
        <Field label={t('goalsFieldDescription')} htmlFor="eg-desc">
          <Textarea
            id="eg-desc"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </Field>

        {/* Goal Type Selector */}
        <Field label={t('goalsFieldType')}>
          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
            <button
              type="button"
              onClick={() => setTargetType('standard')}
              className={cn(
                'flex flex-col items-center justify-center gap-1 rounded-lg border p-2 text-center text-xs transition-colors',
                targetType === 'standard'
                  ? 'border-accent bg-accent/10 font-semibold text-accent'
                  : 'border-border text-muted-foreground hover:bg-muted/30',
              )}
            >
              <Target className="size-3.5" />
              <span>{t('goalsTypeStandard')}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setTargetType('financial')
                if (!unit) setUnit('تومان')
              }}
              className={cn(
                'flex flex-col items-center justify-center gap-1 rounded-lg border p-2 text-center text-xs transition-colors',
                targetType === 'financial'
                  ? 'border-emerald-500 bg-emerald-500/10 font-semibold text-emerald-400'
                  : 'border-border text-muted-foreground hover:bg-muted/30',
              )}
            >
              <Wallet className="size-3.5" />
              <span>{t('goalsTypeFinancial')}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setTargetType('metric')
                if (unit === 'تومان') setUnit('')
              }}
              className={cn(
                'flex flex-col items-center justify-center gap-1 rounded-lg border p-2 text-center text-xs transition-colors',
                targetType === 'metric'
                  ? 'border-amber-500 bg-amber-500/10 font-semibold text-amber-400'
                  : 'border-border text-muted-foreground hover:bg-muted/30',
              )}
            >
              <TrendUp className="size-3.5" />
              <span>{t('goalsTypeMetric')}</span>
            </button>
            <button
              type="button"
              onClick={() => setTargetType('habit')}
              className={cn(
                'flex flex-col items-center justify-center gap-1 rounded-lg border p-2 text-center text-xs transition-colors',
                targetType === 'habit'
                  ? 'border-purple-500 bg-purple-500/10 font-semibold text-purple-400'
                  : 'border-border text-muted-foreground hover:bg-muted/30',
              )}
            >
              <Repeat className="size-3.5" />
              <span>{t('goalsTypeHabit')}</span>
            </button>
          </div>
        </Field>

        {/* Financial / Numeric Specific Inputs */}
        {isAmountBased && (
          <div className="grid gap-3 rounded-lg border border-border/80 bg-muted/20 p-3 sm:grid-cols-3">
            <Field label={t('goalsFieldTargetAmount')} required>
              <Input
                type="text"
                dir="ltr"
                value={targetAmount}
                placeholder={isFinancial ? '۵۰,۰۰۰,۰۰۰' : '۱۰۰'}
                className="h-8 font-mono text-xs tabular-nums"
                onChange={(e) => {
                  const raw = e.target.value.replace(/[^0-9]/g, '')
                  setTargetAmount(raw ? Number(raw).toLocaleString() : '')
                }}
              />
            </Field>

            <Field label={t('goalsFieldCurrentAmount')}>
              <Input
                type="text"
                dir="ltr"
                value={currentAmount}
                placeholder="۰"
                className="h-8 font-mono text-xs tabular-nums"
                onChange={(e) => {
                  const raw = e.target.value.replace(/[^0-9]/g, '')
                  setCurrentAmount(raw ? Number(raw).toLocaleString() : '')
                }}
              />
            </Field>

            <Field label={t('goalsFieldUnit')}>
              <Input
                value={unit}
                placeholder={isFinancial ? 'تومان' : 'کیلوگرم، صفحه...'}
                className="h-8 text-xs"
                onChange={(e) => setUnit(e.target.value)}
              />
            </Field>
          </div>
        )}

        <div className="grid gap-3 sm:grid-cols-3">
          <Field label={t('goalsFieldStatus')}>
            <Select
              value={status}
              onChange={(e) => setStatus(e.target.value as GoalStatus)}
              className="h-9 w-full text-xs"
            >
              {GOAL_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {goalStatusLabel(s)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('goalsFieldPriority')}>
            <OptionSelect
              value={priority}
              onChange={setPriority}
              options={PRIORITIES.map((p) => ({ value: p, label: priorityLabel(p) }))}
            />
          </Field>
          <Field label={t('goalsFieldDeadline')}>
            <JalaliDatePicker value={deadline} onChange={(v) => setDeadline(v)} />
          </Field>
        </div>

        <Field
          label={t('goalsFieldManualProgress')}
          hint={t('goalsFieldManualProgressHint')}
        >
          <div className="flex items-center gap-2">
            <Input
              type="number"
              min={0}
              max={100}
              value={manualProgress}
              placeholder="0–100"
              className="h-8 w-28 text-xs tabular-nums"
              onChange={(e) => setManualProgress(e.target.value)}
            />
            {manualProgress && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setManualProgress('')}
                className="text-xs text-muted-foreground"
              >
                {t('goalsResetManualProgress')}
              </Button>
            )}
          </div>
        </Field>

        {/* Linked Habits Chips */}
        <Field label={t('goalsFieldLinkedHabits')} hint={t('goalsFieldLinkedHabitsHint')}>
          {habits.length === 0 ? (
            <p className="text-xs text-muted-foreground">{t('goalsNoHabits')}</p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {habits.map((h) => {
                const selected = linkedHabits.includes(h.id)
                return (
                  <button
                    key={h.id}
                    type="button"
                    onClick={() =>
                      setLinkedHabits((cur) => (selected ? cur.filter((x) => x !== h.id) : [...cur, h.id]))
                    }
                    className={cn(
                      'flex items-center gap-1 rounded-md border px-2 py-1 text-xs transition-colors',
                      selected
                        ? 'border-purple-500 bg-purple-500/10 text-purple-400 font-medium'
                        : 'border-border text-muted-foreground hover:text-foreground',
                    )}
                  >
                    <Repeat className="size-3" />
                    <span>{h.title}</span>
                  </button>
                )
              })}
            </div>
          )}
        </Field>

        {/* Linked Projects Chips (Optional) */}
        <Field label={t('goalsFieldLinkedProjects')} hint={t('goalsFieldLinkedProjectsHint')}>
          {projects.length === 0 ? (
            <p className="text-xs text-muted-foreground">{t('goalsNoProjects')}</p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {projects.map((p) => {
                const selected = linkedProjects.includes(p.id)
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() =>
                      setLinkedProjects((cur) => (selected ? cur.filter((x) => x !== p.id) : [...cur, p.id]))
                    }
                    className={cn(
                      'rounded-md border px-2 py-1 text-xs transition-colors',
                      selected
                        ? 'border-accent bg-accent/10 text-accent'
                        : 'border-border text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {p.name}
                  </button>
                )
              })}
            </div>
          )}
        </Field>

        <Field label={t('goalsFieldColor')}>
          <div className="flex flex-wrap gap-1.5">
            {ENTITY_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                aria-label={t('goalsColorAria', { c })}
                onClick={() => setColor(c)}
                className="size-6 rounded-full border-2 transition-transform hover:scale-110"
                style={{
                  backgroundColor: c,
                  borderColor: color === c ? 'var(--color-foreground)' : 'transparent',
                }}
              />
            ))}
          </div>
        </Field>
      </div>
    </Modal>
  )
}

/* -------------------------------------------------------------------------- */
/* Linked Tasks Modal (View & Link Tasks directly)                            */
/* -------------------------------------------------------------------------- */

function GoalTasksModal({
  goal,
  tasks,
  allWorkspaceTasks,
  open,
  onClose,
}: {
  goal: Goal | null
  tasks: Task[]
  allWorkspaceTasks: Task[]
  open: boolean
  onClose: () => void
}) {
  const t = useT()
  const workspaceId = useWorkspaceId()
  const [newTaskTitle, setNewTaskTitle] = useState('')
  const [selectedExistingId, setSelectedExistingId] = useState('')
  const [busy, setBusy] = useState(false)

  if (!goal) return null
  const currentGoal = goal

  // Eligible tasks to link (unlinked to this goal and not completed)
  const unlinkedCandidates = allWorkspaceTasks.filter(
    (tk) => tk.goalId !== currentGoal.id && !tk.archived && !['completed', 'cancelled'].includes(tk.status),
  )

  async function handleCreateTask() {
    if (!newTaskTitle.trim() || !currentGoal) return
    setBusy(true)
    try {
      await taskRepo.create(workspaceId, {
        title: newTaskTitle.trim(),
        goalId: currentGoal.id,
        status: 'planned',
      })
      toast.success(t('goalsToastTaskLinked'))
      setNewTaskTitle('')
    } finally {
      setBusy(false)
    }
  }

  async function handleLinkExisting() {
    if (!selectedExistingId || !currentGoal) return
    setBusy(true)
    try {
      await taskRepo.update(selectedExistingId, { goalId: currentGoal.id })
      toast.success(t('goalsToastTaskLinked'))
      setSelectedExistingId('')
    } finally {
      setBusy(false)
    }
  }

  async function handleUnlinkTask(taskId: string) {
    await taskRepo.update(taskId, { goalId: null })
    toast.success(t('goalsToastTaskUnlinked'))
  }

  const completedCount = tasks.filter((tk) => tk.status === 'completed').length

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('goalsTasksModalTitle', { title: currentGoal.title })}
      size="md"
      footer={
        <Button variant="secondary" onClick={onClose}>
          {t('cClose')}
        </Button>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="flex items-center justify-between text-xs text-muted-foreground">
          <span>{t('goalsTasksModalDesc')}</span>
          <span className="font-medium text-foreground">
            {t('goalsTasksModalLinkedCount', { done: completedCount, total: tasks.length })}
          </span>
        </div>

        {/* Quick Add New Task */}
        <div className="flex gap-2">
          <Input
            value={newTaskTitle}
            onChange={(e) => setNewTaskTitle(e.target.value)}
            placeholder={t('goalsTasksModalQuickAdd')}
            className="h-8 flex-1 text-xs"
            onKeyDown={(e) => {
              if (e.key === 'Enter') void handleCreateTask()
            }}
          />
          <Button
            size="sm"
            variant="primary"
            onClick={() => void handleCreateTask()}
            disabled={busy || !newTaskTitle.trim()}
          >
            <Plus className="size-3.5" />
            {t('cCreate')}
          </Button>
        </div>

        {/* Link Existing dropdown */}
        {unlinkedCandidates.length > 0 && (
          <div className="flex items-center gap-2">
            <Select
              value={selectedExistingId}
              onChange={(e) => setSelectedExistingId(e.target.value)}
              className="h-8 flex-1 text-xs"
            >
              <option value="">{t('goalsTasksModalLinkExisting')}</option>
              {unlinkedCandidates.slice(0, 50).map((tk) => (
                <option key={tk.id} value={tk.id}>
                  {tk.title}
                </option>
              ))}
            </Select>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => void handleLinkExisting()}
              disabled={busy || !selectedExistingId}
            >
              {t('goalsLinkTaskBtn')}
            </Button>
          </div>
        )}

        {/* Task Table */}
        {tasks.length === 0 ? (
          <p className="py-6 text-center text-xs text-muted-foreground">
            {t('goalsTasksModalEmpty')}
          </p>
        ) : (
          <div className="max-h-72 overflow-auto rounded-lg border border-border">
            <table className="w-full border-collapse text-xs">
              <thead className="sticky top-0 z-10 bg-muted/95 backdrop-blur-xs">
                <tr className="border-b border-border text-muted-foreground">
                  <th className="w-10 border-e border-border/60 px-2 py-2 text-center font-semibold">
                    {t('tasksTableColDone')}
                  </th>
                  <th className="min-w-[160px] border-e border-border/60 px-3 py-2 text-start font-semibold">
                    {t('tasksTableColTitle')}
                  </th>
                  <th className="w-24 border-e border-border/60 px-2.5 py-2 text-start font-semibold">
                    {t('tasksTableColPriority')}
                  </th>
                  <th className="w-24 border-e border-border/60 px-2.5 py-2 text-start font-semibold">
                    {t('tasksTableColDueDate')}
                  </th>
                  <th className="w-12 px-2 py-2 text-center font-semibold">
                    {t('tasksTableColActions')}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {tasks.map((task) => (
                  <tr key={task.id} className="transition-colors hover:bg-muted/30">
                    <td className="border-e border-border/50 px-2 py-1.5 text-center">
                      <button
                        type="button"
                        onClick={() => void taskRepo.toggleComplete(task.id)}
                        className="inline-flex cursor-pointer items-center justify-center text-muted-foreground transition-colors hover:text-accent"
                      >
                        {task.status === 'completed' ? (
                          <CheckCircle className="size-4 text-emerald-400" />
                        ) : (
                          <Circle className="size-4" />
                        )}
                      </button>
                    </td>
                    <td className="border-e border-border/50 px-3 py-1.5">
                      <span
                        className={cn(
                          'block truncate font-medium',
                          task.status === 'completed' && 'text-muted-foreground line-through',
                        )}
                      >
                        {task.title}
                      </span>
                    </td>
                    <td className="border-e border-border/50 px-2.5 py-1.5 whitespace-nowrap">
                      <Badge className="text-[10px]">{priorityLabel(task.priority)}</Badge>
                    </td>
                    <td className="border-e border-border/50 px-2.5 py-1.5 whitespace-nowrap tabular-nums text-muted-foreground">
                      {task.dueDate ? formatDate(task.dueDate) : '—'}
                    </td>
                    <td className="px-2 py-1.5 text-center">
                      <IconButton
                        label={t('goalsTasksModalDetach')}
                        onClick={() => void handleUnlinkTask(task.id)}
                        className="text-muted-foreground hover:text-rose-400"
                      >
                        <X className="size-3" />
                      </IconButton>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </Modal>
  )
}

/* -------------------------------------------------------------------------- */
/* Goal Financial Transaction Modal (Deposit & Withdrawal)                    */
/* -------------------------------------------------------------------------- */

function GoalTransactionModal({
  goal,
  open,
  onClose,
}: {
  goal: Goal | null
  open: boolean
  onClose: () => void
}) {
  const t = useT()
  const [type, setType] = useState<'deposit' | 'withdrawal'>('deposit')
  const [amount, setAmount] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)

  if (!goal) return null

  const unit = goal.unit || 'تومان'
  const current = goal.currentAmount ?? 0

  async function handleSubmit() {
    const cleanNum = parseTomanAmount(amount)
    if (!Number.isFinite(cleanNum) || cleanNum <= 0) {
      toast.error('لطفاً مبلغ معتبری وارد کنید.')
      return
    }
    setBusy(true)
    try {
      await goalRepo.addTransaction(goal!.id, {
        type,
        amount: cleanNum,
        note: note.trim(),
      })
      toast.success(
        type === 'deposit'
          ? `واریز ${cleanNum.toLocaleString()} ${unit} با موفقیت ثبت شد.`
          : `برداشت ${cleanNum.toLocaleString()} ${unit} با موفقیت ثبت شد.`,
      )
      setAmount('')
      setNote('')
      onClose()
    } catch (err) {
      toast.error((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('goalsTransactionModalTitle', { title: goal.title })}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            {t('cCancel')}
          </Button>
          <Button
            variant={type === 'deposit' ? 'primary' : 'danger'}
            onClick={() => void handleSubmit()}
            disabled={busy || !amount}
          >
            {type === 'deposit' ? t('goalsDepositAction') : t('goalsWithdrawalAction')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {/* Current status chip */}
        <div className="flex items-center justify-between rounded-lg bg-muted/40 p-3 text-xs">
          <span className="text-muted-foreground">{t('goalsFieldCurrentAmount')}:</span>
          <span className="font-mono font-semibold text-foreground">
            {current.toLocaleString()} {unit}
          </span>
        </div>

        {/* Deposit / Withdrawal segmented control */}
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => setType('deposit')}
            className={cn(
              'flex items-center justify-center gap-1.5 rounded-lg border p-2.5 text-xs font-semibold transition-all',
              type === 'deposit'
                ? 'border-emerald-500 bg-emerald-500/10 text-emerald-500 shadow-sm'
                : 'border-border text-muted-foreground hover:bg-muted/40',
            )}
          >
            <ArrowDownLeft className="size-4" />
            <span>{t('goalsDeposit')}</span>
          </button>
          <button
            type="button"
            onClick={() => setType('withdrawal')}
            className={cn(
              'flex items-center justify-center gap-1.5 rounded-lg border p-2.5 text-xs font-semibold transition-all',
              type === 'withdrawal'
                ? 'border-rose-500 bg-rose-500/10 text-rose-500 shadow-sm'
                : 'border-border text-muted-foreground hover:bg-muted/40',
            )}
          >
            <ArrowUpRight className="size-4" />
            <span>{t('goalsWithdrawal')}</span>
          </button>
        </div>

        {/* Amount Input */}
        <Field label={`${t('goalsTransactionAmount')} (${unit})`} required>
          <TomanInput
            autoFocus
            value={amount}
            onValueChange={setAmount}
            quickAmounts={DEFAULT_TOMAN_QUICK_AMOUNTS}
            quickAmountMode="set"
            placeholder="مثلاً: ۳۰,۰۰۰,۰۰۰"
            className="h-9 text-sm"
          />
        </Field>

        {/* Note Input */}
        <Field label={t('goalsTransactionNote')}>
          <Input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="مثلاً: حقوق ماهانه، پس‌انداز، برداشت اضطراری..."
            className="text-xs"
          />
        </Field>
      </div>
    </Modal>
  )
}

/* -------------------------------------------------------------------------- */
/* Goal Financial History Modal                                               */
/* -------------------------------------------------------------------------- */

export function GoalHistoryModal({
  goal,
  open,
  onClose,
}: {
  goal: Goal | null
  open: boolean
  onClose: () => void
}) {
  const t = useT()
  const [editingTxId, setEditingTxId] = useState<string | null>(null)
  const [editType, setEditType] = useState<'deposit' | 'withdrawal'>('deposit')
  const [editAmount, setEditAmount] = useState('')
  const [editNote, setEditNote] = useState('')
  const [editDate, setEditDate] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!open) {
      setEditingTxId(null)
      setBusy(false)
    }
  }, [open, goal?.id])

  if (!goal) return null

  const txs = [...(goal.financialTransactions ?? [])].reverse()
  const unit = goal.unit || 'تومان'

  function startEditing(tx: FinancialTransaction) {
    setEditingTxId(tx.id)
    setEditType(tx.type)
    setEditAmount(String(tx.amount))
    setEditNote(tx.note ?? '')
    setEditDate(toDayKey(tx.date))
  }

  async function saveEdit(tx: FinancialTransaction) {
    if (!goal) return
    const parsedAmount = parseTomanAmount(editAmount)
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      toast.error(t('goalsTransactionInvalidAmountToast'))
      return
    }

    const nextDate =
      editDate && editDate !== toDayKey(tx.date)
        ? new Date(`${editDate}T12:00:00`).toISOString()
        : tx.date

    setBusy(true)
    try {
      await goalRepo.updateFinancialTransaction(goal.id, tx.id, {
        type: editType,
        amount: parsedAmount,
        note: editNote,
        date: nextDate,
      })
      toast.success(t('goalsTransactionUpdatedToast'))
      setEditingTxId(null)
    } catch (error) {
      toast.error((error as Error).message || t('goalsTransactionUpdateErrorToast'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('goalsTransactionHistory')}
      footer={
        <Button variant="secondary" onClick={onClose}>
          {t('cClose')}
        </Button>
      }
    >
      <div className="flex flex-col gap-3">
        <div className="flex items-center justify-between text-xs text-muted-foreground">
          <span>
            {t('goalsTransactionTargetGoal')}{' '}
            <strong className="text-foreground">{goal.title}</strong>
          </span>
          <span>
            {t('goalsTransactionCurrentBalance')}{' '}
            <strong className="font-mono text-accent">
              {(goal.currentAmount ?? 0).toLocaleString()} {unit}
            </strong>
          </span>
        </div>

        {txs.length === 0 ? (
          <p className="py-6 text-center text-xs text-muted-foreground">
            {t('goalsNoTransactions')}
          </p>
        ) : (
          <div className="max-h-80 divide-y divide-border overflow-y-auto rounded-lg border border-border">
            {txs.map((tx) => {
              const isEditing = editingTxId === tx.id
              if (isEditing) {
                return (
                  <div key={tx.id} className="flex flex-col gap-2.5 bg-muted/20 p-3 text-xs">
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() => setEditType('deposit')}
                        disabled={busy}
                        className={cn(
                          'flex items-center justify-center gap-1 rounded-md border py-1.5 font-semibold transition-colors',
                          editType === 'deposit'
                            ? 'border-emerald-500 bg-emerald-500/10 text-emerald-500'
                            : 'border-border text-muted-foreground hover:bg-muted/40',
                        )}
                      >
                        <ArrowDownLeft className="size-3.5" />
                        <span>{t('goalsTransactionDepositLabel')}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditType('withdrawal')}
                        disabled={busy}
                        className={cn(
                          'flex items-center justify-center gap-1 rounded-md border py-1.5 font-semibold transition-colors',
                          editType === 'withdrawal'
                            ? 'border-rose-500 bg-rose-500/10 text-rose-500'
                            : 'border-border text-muted-foreground hover:bg-muted/40',
                        )}
                      >
                        <ArrowUpRight className="size-3.5" />
                        <span>{t('goalsTransactionWithdrawalLabel')}</span>
                      </button>
                    </div>

                    <div className="grid gap-2 sm:grid-cols-2">
                      <Field label={`${t('goalsTransactionAmount')} (${unit})`} required htmlFor={`tx-edit-amount-${tx.id}`}>
                        <Input
                          id={`tx-edit-amount-${tx.id}`}
                          type="text"
                          dir="ltr"
                          value={editAmount}
                          disabled={busy}
                          onChange={(e) => setEditAmount(e.target.value)}
                          className="h-8 font-mono text-xs tabular-nums"
                        />
                      </Field>
                      <Field label={t('goalsTransactionDate')}>
                        <JalaliDatePicker value={editDate} onChange={setEditDate} />
                      </Field>
                    </div>

                    <Field label={t('goalsTransactionNote')} htmlFor={`tx-edit-note-${tx.id}`}>
                      <Input
                        id={`tx-edit-note-${tx.id}`}
                        value={editNote}
                        disabled={busy}
                        onChange={(e) => setEditNote(e.target.value)}
                        placeholder={t('goalsTransactionNotePlaceholder')}
                        className="h-8 text-xs"
                      />
                    </Field>

                    <div className="flex items-center justify-end gap-2">
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={busy}
                        onClick={() => setEditingTxId(null)}
                      >
                        {t('cCancel')}
                      </Button>
                      <Button
                        variant="primary"
                        size="sm"
                        disabled={busy}
                        onClick={() => void saveEdit(tx)}
                      >
                        {t('goalsTransactionUpdateAction')}
                      </Button>
                    </div>
                  </div>
                )
              }

              return (
                <div key={tx.id} className="flex items-center justify-between p-2.5 text-xs">
                  <div className="flex items-center gap-2">
                    <div
                      className={cn(
                        'flex size-6 items-center justify-center rounded-full',
                        tx.type === 'deposit'
                          ? 'bg-emerald-500/10 text-emerald-500'
                          : 'bg-rose-500/10 text-rose-500',
                      )}
                    >
                      {tx.type === 'deposit' ? (
                        <ArrowDownLeft className="size-3.5" />
                      ) : (
                        <ArrowUpRight className="size-3.5" />
                      )}
                    </div>
                    <div>
                      <div className="font-semibold text-foreground">
                        {tx.type === 'deposit'
                          ? t('goalsTransactionDepositLabel')
                          : t('goalsTransactionWithdrawalLabel')}
                        {tx.note ? (
                          <span className="ms-1 font-normal text-muted-foreground">
                            — {tx.note}
                          </span>
                        ) : null}
                      </div>
                      <div className="text-[10px] text-muted-foreground">
                        {formatDate(tx.date)}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <span
                      className={cn(
                        'font-mono font-semibold tabular-nums',
                        tx.type === 'deposit' ? 'text-emerald-500' : 'text-rose-500',
                      )}
                    >
                      {tx.type === 'deposit' ? '+' : '-'}
                      {tx.amount.toLocaleString()} {unit}
                    </span>
                    <IconButton
                      label={t('goalsTransactionEdit')}
                      disabled={busy}
                      onClick={() => startEditing(tx)}
                    >
                      <PencilSimple className="size-3 text-muted-foreground hover:text-accent" />
                    </IconButton>
                    <IconButton
                      label={t('goalsTransactionDelete')}
                      disabled={busy}
                      onClick={async () => {
                        setBusy(true)
                        try {
                          await goalRepo.deleteTransaction(goal.id, tx.id)
                          toast.success(t('goalsTransactionDeletedToast'))
                        } finally {
                          setBusy(false)
                        }
                      }}
                    >
                      <Trash className="size-3 text-muted-foreground hover:text-rose-400" />
                    </IconButton>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </Modal>
  )
}
