import { useState, useMemo, useCallback, useEffect } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  ArrowSquareOut,
  ArrowsDownUp,
  CheckCircle,
  Clock,
  Folders,
  Kanban,
  MagnifyingGlass,
  Plus,
  Sparkle,
  SquaresFour,
  Warning,
  X,
} from '@phosphor-icons/react'
import {
  Button,
  EmptyState,
  Field,
  Input,
  JalaliDatePicker,
  LoadingState,
  Modal,
  PageHeader,
  SegmentedControl,
  Select,
  StatTile,
  Textarea,
  Toggle,
  toast,
} from '@/components/ui'
import { ENTITY_COLORS } from '@/config/constants'
import { useReactiveQuery } from '@/hooks/useReactiveQuery'
import { goalRepo } from '@/storage/goalRepo'
import { projectRepo } from '@/storage/projectRepo'
import { useWorkspaceId } from '@/stores/workspace'
import {
  PRIORITIES,
  PROJECT_STATUSES,
  PROJECT_TYPES,
  type Goal,
  type ID,
  type Priority,
  type Project,
  type ProjectStatus,
  type ProjectType,
} from '@/types'
import { cn } from '@/utils/cn'
import { formatDuration } from '@/utils/date'
import { byOrderThenCreated } from '@/utils/math'
import { useProjectsData } from '@/hooks/useProjectsData'
import { DeleteProjectDialog } from '@/components/projects/DeleteProjectDialog'
import { ProjectCard } from '@/components/projects/ProjectCard'
import { ProjectKanban } from '@/components/projects/ProjectKanban'
import { ProjectTypeIcon } from '@/components/projects/ProjectTypeBadge'
import { ErrorBoundary } from '@/components/layout/ErrorBoundary'
import { priorityLabel, projectStatusLabel, projectTypeLabel, useT } from '@/i18n'

type StatusFilter = 'active' | 'planning' | 'on_hold' | 'completed' | 'all'
type SortBy = 'order' | 'deadline_asc' | 'progress_desc' | 'progress_asc' | 'priority_desc' | 'name_asc'
type ViewMode = 'grid' | 'kanban'

const PRIORITY_ORDER: Record<string, number> = {
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
}

export function ProjectsPage() {
  return (
    <ErrorBoundary fallbackTitle="خطا در نمایش صفحه پروژه‌ها">
      <ProjectsPageContent />
    </ErrorBoundary>
  )
}

function ProjectsPageContent() {
  const t = useT()
  const navigate = useNavigate()
  const workspaceId = useWorkspaceId()
  const { loading, data } = useProjectsData(workspaceId)

  const [statusFilter, setStatusFilter] = useState<StatusFilter>('active')
  const [typeFilter, setTypeFilter] = useState<'all' | ProjectType>('all')
  const [healthFilter, setHealthFilter] = useState<'on_track' | 'needs_attention' | null>(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [sortBy, setSortBy] = useState<SortBy>('order')
  const [viewMode, setViewMode] = useState<ViewMode>('grid')

  const [createOpen, setCreateOpen] = useState(false)
  const [createDefaultStatus, setCreateDefaultStatus] = useState<ProjectStatus>('planning')
  const [deleting, setDeleting] = useState<Project | null>(null)

  const projects = data?.projects ?? []
  const statsById = data?.statsById ?? new Map()
  const goalsByProjectId = data?.goalsByProjectId ?? new Map()
  const summary = data?.portfolioSummary

  const deletingTaskCount = useMemo(
    () => (deleting ? (data?.tasks ?? []).filter((task) => task.projectId === deleting.id).length : 0),
    [deleting, data?.tasks],
  )

  // Filter and Sort projects
  const filteredAndSortedProjects = useMemo(() => {
    let result = [...projects]

    // Status filtering
    if (statusFilter === 'active') {
      result = result.filter(
        (p) => p && (p.status === 'active' || p.status === 'planning' || p.status === 'on_hold'),
      )
    } else if (statusFilter === 'planning') {
      result = result.filter((p) => p && p.status === 'planning')
    } else if (statusFilter === 'on_hold') {
      result = result.filter((p) => p && p.status === 'on_hold')
    } else if (statusFilter === 'completed') {
      result = result.filter((p) => p && p.status === 'completed')
    }

    // Project type filtering
    if (typeFilter !== 'all') {
      result = result.filter((p) => p && (p.projectType ?? 'personal') === typeFilter)
    }

    // Health filtering from interactive stat tiles
    if (healthFilter === 'on_track') {
      result = result.filter((p) => p && statsById.get(p.id)?.health === 'on_track')
    } else if (healthFilter === 'needs_attention') {
      result = result.filter((p) => {
        if (!p) return false
        const h = statsById.get(p.id)?.health
        return h === 'at_risk' || h === 'off_track'
      })
    }

    // Search query filtering
    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase()
      result = result.filter(
        (p) =>
          p &&
          ((p.name || '').toLowerCase().includes(q) ||
            (p.description || '').toLowerCase().includes(q) ||
            p.tags?.some((t) => (t || '').toLowerCase().includes(q))),
      )
    }

    // Sorting
    result.sort((a, b) => {
      if (!a) return 1
      if (!b) return -1
      if (sortBy === 'deadline_asc') {
        if (!a.deadline) return 1
        if (!b.deadline) return -1
        return (a.deadline || '').localeCompare(b.deadline || '')
      }
      if (sortBy === 'progress_desc') {
        const pA = statsById.get(a.id)?.progress ?? 0
        const pB = statsById.get(b.id)?.progress ?? 0
        return pB - pA
      }
      if (sortBy === 'progress_asc') {
        const pA = statsById.get(a.id)?.progress ?? 0
        const pB = statsById.get(b.id)?.progress ?? 0
        return pA - pB
      }
      if (sortBy === 'priority_desc') {
        return (PRIORITY_ORDER[b.priority] ?? 0) - (PRIORITY_ORDER[a.priority] ?? 0)
      }
      if (sortBy === 'name_asc') {
        return (a.name || '').localeCompare(b.name || '')
      }
      // 'order' default:
      return byOrderThenCreated(a, b)
    })

    return result
  }, [projects, statusFilter, typeFilter, healthFilter, searchQuery, sortBy, statsById])

  const handleMarkCompleted = useCallback(async (project: Project) => {
    await projectRepo.update(project.id, { status: 'completed' })
    toast.success(t('projectsToastCompleted', { name: project.name }))
  }, [t])

  const handleReopen = useCallback(async (project: Project) => {
    await projectRepo.update(project.id, { status: 'active' })
    toast.success(t('projectsToastReopened', { name: project.name }))
  }, [t])

  const handleStatusChange = useCallback(async (project: Project, nextStatus: ProjectStatus) => {
    await projectRepo.update(project.id, { status: nextStatus })
    toast.success(t('projectsToastMoved', { name: project.name, status: projectStatusLabel(nextStatus) }))
  }, [t])

  const handleNewProjectInStatus = useCallback((status: ProjectStatus) => {
    setCreateDefaultStatus(status)
    setCreateOpen(true)
  }, [])

  return (
    <>
      <PageHeader
        title={t('projectsTitle')}
        description={t('projectsDesc')}
        actions={
          <div className="flex items-center gap-2">
            <Link to={`/assistant?prompt=${encodeURIComponent('یک پروژه جدید با کارهاش برام بساز')}`}>
              <Button variant="secondary" className="gap-1.5 text-accent">
                <Sparkle className="size-4" />
                <span>{t('withAssistant')}</span>
              </Button>
            </Link>
            <Button
              variant="primary"
              onClick={() => {
                setCreateDefaultStatus('planning')
                setCreateOpen(true)
              }}
            >
              <Plus className="size-4" />
              {t('projectsNewProject')}
            </Button>
          </div>
        }
      />

      {/* Portfolio Health & Summary Bar */}
      {summary && summary.total > 0 ? (
        <div className="mb-6 grid items-stretch gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <StatTile
            label={t('projectsStatActive')}
            value={<span dir="ltr">{summary.active}</span>}
            icon={<Folders className="size-4 text-muted-foreground" />}
            hint={t('projectsStatActiveHint', { completed: summary.completed, total: summary.total })}
            onClick={healthFilter ? () => setHealthFilter(null) : undefined}
            title={healthFilter ? t('projectsClearHealthFilter') : undefined}
          />
          <StatTile
            label={t('projectsStatOnTrack')}
            value={<span dir="ltr">{summary.onTrack}</span>}
            icon={<CheckCircle className="size-4 text-emerald-500" />}
            tone={summary.onTrack > 0 ? 'accent' : 'default'}
            hint={t('projectsStatOnTrackHint')}
            onClick={() => setHealthFilter((prev) => (prev === 'on_track' ? null : 'on_track'))}
            active={healthFilter === 'on_track'}
            title={t('projectsFilterOnTrack')}
          />
          <StatTile
            label={t('projectsStatAttention')}
            value={<span dir="ltr">{(summary.atRisk || 0) + (summary.offTrack || 0)}</span>}
            icon={<Warning className="size-4 text-rose-500" />}
            tone={(summary.atRisk || 0) + (summary.offTrack || 0) > 0 ? 'danger' : 'default'}
            hint={t('projectsStatAttentionHint', { off: summary.offTrack || 0, risk: summary.atRisk || 0 })}
            onClick={() => setHealthFilter((prev) => (prev === 'needs_attention' ? null : 'needs_attention'))}
            active={healthFilter === 'needs_attention'}
            title={t('projectsFilterAttention')}
          />
          <StatTile
            label={t('projectsStatTracked')}
            value={formatDuration(summary.totalTrackedMinutes)}
            icon={<Clock className="size-4 text-blue-500" />}
            hint={
              <span className="flex items-center justify-between gap-1">
                <span>{t('projectsStatAvgProgress', { p: summary.avgProgress })}</span>
                <ArrowSquareOut className="size-3 shrink-0 opacity-60" />
              </span>
            }
            onClick={() => navigate('/analytics')}
            title={t('projectsViewAnalyticsHint')}
          />
        </div>
      ) : null}

      {/* Filter and Control Bar */}
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        {/* Left: View & Status Tabs */}
        <div className="flex flex-wrap items-center gap-2">
          <SegmentedControl
            value={statusFilter}
            options={[
              { value: 'active', label: t('projectsViewActive') },
              { value: 'planning', label: t('projectsViewPlanning') },
              { value: 'on_hold', label: t('projectsViewOnHold') },
              { value: 'completed', label: t('projectsViewCompleted') },
              { value: 'all', label: t('projectsViewAll') },
            ]}
            onChange={(val) => setStatusFilter(val as StatusFilter)}
          />

          {/* View Mode Toggle */}
          <div className="flex items-center rounded-lg border border-border bg-card p-0.5">
            <button
              type="button"
              onClick={() => setViewMode('grid')}
              className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                viewMode === 'grid'
                  ? 'bg-accent text-accent-foreground'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
              title={t('projectsViewGridTooltip')}
            >
              <SquaresFour className="size-3.5" />
              <span>{t('projectsViewGrid')}</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('kanban')}
              className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                viewMode === 'kanban'
                  ? 'bg-accent text-accent-foreground'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
              title={t('projectsViewBoardTooltip')}
            >
              <Kanban className="size-3.5" />
              <span>{t('projectsViewBoard')}</span>
            </button>
          </div>
        </div>

        {/* Right: Search, Health Filter Chip & Sort Controls */}
        <div className="flex flex-1 items-center gap-2 min-w-[280px]">
          {/* Active Health Filter Chip */}
          {healthFilter ? (
            <div className="flex items-center gap-1.5 rounded-lg border border-accent/40 bg-accent/10 px-2.5 py-1 text-xs font-medium text-accent shrink-0 animate-in fade-in">
              <span>
                {healthFilter === 'on_track' ? t('projectsStatOnTrack') : t('projectsStatAttention')}
              </span>
              <button
                type="button"
                onClick={() => setHealthFilter(null)}
                className="ms-0.5 rounded p-0.5 hover:bg-accent/20 hover:text-foreground transition-colors cursor-pointer"
                title={t('projectsClearHealthFilter')}
              >
                <X className="size-3" />
              </button>
            </div>
          ) : null}

          {/* Expanded Search Box */}
          <div className="relative flex-1 min-w-[180px]">
            <MagnifyingGlass className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t('projectsSearchPlaceholder')}
              className="h-9 w-full ps-9 pe-8 text-xs bg-muted/20 focus:bg-background transition-colors"
            />
            {searchQuery ? (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute end-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground p-0.5 cursor-pointer"
              >
                <X className="size-3.5" />
              </button>
            ) : null}
          </div>

          {/* Project Type Filter */}
          <Select
            value={typeFilter}
            aria-label={t('projectsFieldType')}
            onChange={(e) => setTypeFilter(e.target.value as 'all' | ProjectType)}
            className="h-9 w-auto min-w-32 text-xs shrink-0"
          >
            <option value="all">{t('projectsFilterTypeAll')}</option>
            {PROJECT_TYPES.map((pt) => (
              <option key={pt} value={pt}>
                {projectTypeLabel(pt)}
              </option>
            ))}
          </Select>

          {/* Sort Dropdown */}
          <div className="flex items-center gap-1.5 shrink-0">
            <ArrowsDownUp className="size-3.5 text-muted-foreground" />
            <Select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortBy)}
              className="h-9 w-auto min-w-36 text-xs"
            >
              <option value="order">{t('projectsSortOrder')}</option>
              <option value="deadline_asc">{t('projectsSortDeadline')}</option>
              <option value="progress_desc">{t('projectsSortProgressDesc')}</option>
              <option value="progress_asc">{t('projectsSortProgressAsc')}</option>
              <option value="priority_desc">{t('projectsSortPriority')}</option>
              <option value="name_asc">{t('projectsSortName')}</option>
            </Select>
          </div>
        </div>
      </div>

      {/* Main Content Area */}
      {loading ? (
        <LoadingState label={t('projectsLoading')} />
      ) : filteredAndSortedProjects.length === 0 && viewMode === 'grid' ? (
        <EmptyState
          icon={<Folders className="size-8" />}
          title={
            searchQuery
              ? t('projectsEmptySearch')
              : statusFilter === 'completed'
                ? t('projectsEmptyCompleted')
                : t('projectsEmptyDefault')
          }
          description={t('projectsEmptyDesc')}
          action={
            searchQuery ? (
              <Button variant="outline" onClick={() => setSearchQuery('')}>
                {t('projectsClearSearch')}
              </Button>
            ) : (
              <Button
                variant="primary"
                onClick={() => {
                  setCreateDefaultStatus('planning')
                  setCreateOpen(true)
                }}
              >
                <Plus className="size-4" />
                {t('projectsNewProject')}
              </Button>
            )
          }
        />
      ) : viewMode === 'kanban' ? (
        <ProjectKanban
          projects={filteredAndSortedProjects}
          statsById={statsById}
          goalsByProjectId={goalsByProjectId}
          onStatusChange={handleStatusChange}
          onNewProjectInStatus={handleNewProjectInStatus}
        />
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {filteredAndSortedProjects.map((project) => (
            <ProjectCard
              key={project.id}
              project={project}
              stats={statsById.get(project.id)}
              linkedGoals={goalsByProjectId.get(project.id)}
              onMarkCompleted={handleMarkCompleted}
              onReopen={handleReopen}
              onDelete={setDeleting}
            />
          ))}
        </div>
      )}

      {/* Creation Modal */}
      <CreateProjectModal
        open={createOpen}
        defaultStatus={createDefaultStatus}
        goals={data?.goals}
        onClose={() => setCreateOpen(false)}
      />

      {/* Safe Deletion Dialog */}
      <DeleteProjectDialog
        project={deleting}
        taskCount={deletingTaskCount}
        open={deleting != null}
        onClose={() => setDeleting(null)}
      />
    </>
  )
}

export function CreateProjectModal({
  open,
  defaultStatus = 'planning',
  goals: goalsProp,
  onClose,
}: {
  open: boolean
  defaultStatus?: ProjectStatus
  goals?: Goal[]
  onClose: () => void
}) {
  const t = useT()
  const workspaceId = useWorkspaceId()
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [color, setColor] = useState(ENTITY_COLORS[0])
  const [status, setStatus] = useState<ProjectStatus>(defaultStatus)
  const [priority, setPriority] = useState<Priority>('medium')
  const [projectType, setProjectType] = useState<ProjectType>('personal')
  const [hasFinance, setHasFinance] = useState(false)
  const [financeManuallyToggled, setFinanceManuallyToggled] = useState(false)
  const [deadline, setDeadline] = useState('')
  const [selectedGoalIds, setSelectedGoalIds] = useState<ID[]>([])
  const [busy, setBusy] = useState(false)

  const queriedGoals = useReactiveQuery(
    () => (open && goalsProp === undefined && workspaceId ? goalRepo.list(workspaceId, ['active']) : []),
    [workspaceId, open, goalsProp],
    undefined,
    { entities: ['goal'], workspaceId },
  )

  const activeGoals = useMemo(
    () => (goalsProp ?? queriedGoals ?? []).filter((g) => g.status === 'active'),
    [goalsProp, queriedGoals],
  )

  // Sync defaults when modal opens
  useEffect(() => {
    if (open) {
      setStatus(defaultStatus)
      setPriority('medium')
      setProjectType('personal')
      setHasFinance(false)
      setFinanceManuallyToggled(false)
      setSelectedGoalIds([])
    }
  }, [open, defaultStatus])

  function handleTypeChange(nextType: ProjectType) {
    setProjectType(nextType)
    if (!financeManuallyToggled) {
      setHasFinance(nextType === 'client')
    }
  }

  async function submit() {
    if (!name.trim()) return
    setBusy(true)
    try {
      const created = await projectRepo.create(workspaceId, {
        name: name.trim(),
        description: description.trim(),
        color,
        status,
        priority,
        projectType,
        hasFinance,
        deadline: deadline ? new Date(`${deadline}T12:00:00`).toISOString() : null,
      })
      if (selectedGoalIds.length > 0) {
        await Promise.all(selectedGoalIds.map((goalId) => goalRepo.linkProject(goalId, created.id)))
      }
      toast.success(t('projectsToastCreated'))
      setName('')
      setDescription('')
      setStatus(defaultStatus)
      setPriority('medium')
      setProjectType('personal')
      setHasFinance(false)
      setFinanceManuallyToggled(false)
      setDeadline('')
      setSelectedGoalIds([])
      onClose()
    } catch (error) {
      toast.error((error as Error).message || t('projectsToastCreateError'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('projectsNewProject')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            {t('cCancel')}
          </Button>
          <Button variant="primary" onClick={() => void submit()} disabled={busy || !name.trim()}>
            {t('projectsCreateProject')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <Field label={t('projectsFieldName')} required htmlFor="np-name">
          <Input
            id="np-name"
            autoFocus
            value={name}
            placeholder={t('projectsFieldNamePlaceholder')}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        <Field label={t('projectsFieldDescription')} htmlFor="np-desc">
          <Textarea
            id="np-desc"
            value={description}
            placeholder={t('projectsFieldDescPlaceholder')}
            onChange={(e) => setDescription(e.target.value)}
          />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('projectsFieldType')}>
            <div className="grid grid-cols-3 gap-1.5" role="group" aria-label={t('projectsFieldType')}>
              {PROJECT_TYPES.map((pt) => {
                const selected = projectType === pt
                return (
                  <button
                    key={pt}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => handleTypeChange(pt)}
                    className={cn(
                      'flex items-center justify-center gap-1.5 rounded-lg border px-2 py-2 text-xs font-medium transition-colors cursor-pointer',
                      selected
                        ? 'border-accent bg-accent/12 text-accent'
                        : 'border-border text-muted-foreground hover:text-foreground hover:bg-muted/40',
                    )}
                  >
                    <ProjectTypeIcon type={pt} className="size-3.5 shrink-0" />
                    <span className="truncate">{projectTypeLabel(pt)}</span>
                  </button>
                )
              })}
            </div>
          </Field>
          <div className="flex items-center rounded-lg border border-border/70 bg-muted/20 px-3 py-2">
            <Toggle
              checked={hasFinance}
              onChange={(checked) => {
                setFinanceManuallyToggled(true)
                setHasFinance(checked)
              }}
              label={t('projectsFieldHasFinance')}
              description={t('projectsFieldHasFinanceDesc')}
              className="w-full py-0"
            />
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label={t('projectsFieldStatus')} htmlFor="np-status">
            <Select
              id="np-status"
              value={status}
              onChange={(e) => setStatus(e.target.value as ProjectStatus)}
            >
              {PROJECT_STATUSES.filter((s) => s !== 'archived').map((s) => (
                <option key={s} value={s}>
                  {projectStatusLabel(s)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('projectsFieldPriority')} htmlFor="np-priority">
            <Select
              id="np-priority"
              value={priority}
              onChange={(e) => setPriority(e.target.value as Priority)}
            >
              {PRIORITIES.map((p) => (
                <option key={p} value={p}>
                  {priorityLabel(p)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('projectsFieldDeadline')}>
            <JalaliDatePicker value={deadline} onChange={(v) => setDeadline(v)} />
          </Field>
        </div>
        <Field label={t('projectsFieldLinkedGoals')} hint={t('projectsFieldLinkedGoalsHint')}>
          {activeGoals.length === 0 ? (
            <p className="text-xs text-muted-foreground">{t('projectsNoActiveGoals')}</p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {activeGoals.map((goal) => {
                const selected = selectedGoalIds.includes(goal.id)
                return (
                  <button
                    key={goal.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() =>
                      setSelectedGoalIds((cur) =>
                        selected ? cur.filter((id) => id !== goal.id) : [...cur, goal.id],
                      )
                    }
                    className={cn(
                      'rounded-md border px-2.5 py-1 text-xs transition-colors',
                      selected
                        ? 'border-accent bg-accent/10 font-medium text-accent'
                        : 'border-border text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {goal.title}
                  </button>
                )
              })}
            </div>
          )}
        </Field>
        <Field label={t('projectsFieldColour')}>
          <div className="flex flex-wrap gap-1.5">
            {ENTITY_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                aria-label={t('projectsFieldColourAria', { c })}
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
