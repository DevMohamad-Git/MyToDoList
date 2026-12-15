import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import {
  ArrowLeft,
  CalendarDots,
  Copy,
  DownloadSimple,
  Plus,
  ShareNetwork,
  Target,
  Trash,
} from '@phosphor-icons/react'
import { DeleteProjectDialog } from '@/components/projects/DeleteProjectDialog'
import { ProjectDocsTab } from '@/components/projects/ProjectDocsTab'
import { ProjectFilesTab } from '@/components/projects/ProjectFilesTab'
import { ProjectFinanceTab } from '@/components/projects/ProjectFinanceTab'
import { ProjectReportTab } from '@/components/projects/ProjectReportTab'
import { ProjectTasksTab } from '@/components/projects/ProjectTasksTab'
import { ProjectTypeBadge, ProjectTypeIcon } from '@/components/projects/ProjectTypeBadge'
import {
  Badge,
  Button,
  Card,
  CardBody,
  EmptyState,
  Field,
  Input,
  JalaliDatePicker,
  LoadingState,
  Menu,
  Modal,
  OptionSelect,
  PageHeader,
  PriorityBadge,
  Select,
  StatTile,
  Tabs,
  Textarea,
  Toggle,
  toast,
  type TabDef,
} from '@/components/ui'
import {
  ENTITY_COLORS,
  PROJECT_STATUS_CLASS,
} from '@/config/constants'
import { useReactiveQuery } from '@/hooks/useReactiveQuery'
import { priorityLabel, projectStatusLabel, projectTypeLabel, useT } from '@/i18n'
import { projectStats } from '@/services/progress'
import { attachmentRepo } from '@/storage/attachmentRepo'
import { goalRepo } from '@/storage/goalRepo'
import { projectRepo } from '@/storage/projectRepo'
import { taskRepo } from '@/storage/taskRepo'
import { timeRepo } from '@/storage/timeRepo'
import { useWorkspaceId } from '@/stores/workspace'
import {
  PRIORITIES,
  PROJECT_STATUSES,
  PROJECT_TYPES,
  type ID,
  type Priority,
  type Project,
  type ProjectStatus,
  type ProjectType,
  type Task,
  type TimeEntry,
} from '@/types'
import { cn } from '@/utils/cn'
import { formatDate, formatDuration, fromDateInput } from '@/utils/date'
import { copyProjectSummary, downloadProjectSummary } from '@/utils/exportProject'

export type ProjectHubTab = 'overview' | 'tasks' | 'finance' | 'docs' | 'files' | 'report'

const VALID_TABS = new Set<ProjectHubTab>(['overview', 'tasks', 'finance', 'docs', 'files', 'report'])

/**
 * One project hub: overview, tasks & milestones, optional finance, docs, files, and reports.
 */
export function ProjectDetailPage() {
  const t = useT()
  const { projectId } = useParams<{ projectId: ID }>()
  const [searchParams, setSearchParams] = useSearchParams()
  const workspaceId = useWorkspaceId()
  const navigate = useNavigate()

  const [quickAddOpen, setQuickAddOpen] = useState(false)
  const [editOpen, setEditOpen] = useState(false)

  const project = useReactiveQuery(
    async () => (projectId ? ((await projectRepo.get(projectId)) ?? null) : null),
    [projectId],
    undefined,
    { entities: ['project'], workspaceId },
  )
  const tasks =
    useReactiveQuery(
      () =>
        projectId ? taskRepo.byProject(workspaceId, projectId) : Promise.resolve([] as Task[]),
      [workspaceId, projectId],
      undefined,
      { entities: ['task'], workspaceId },
    ) ?? []
  const rawTimeEntries = useReactiveQuery(
    async () => {
      if (!projectId) return [] as TimeEntry[]
      const all = await timeRepo.forWorkspace(workspaceId)
      return all.filter((entry) => entry.projectId === projectId)
    },
    [workspaceId, projectId],
    undefined,
    { entities: ['timeEntry'], workspaceId },
  )
  const timeEntries = useMemo(() => rawTimeEntries ?? [], [rawTimeEntries])
  const minutes = useMemo(
    () => timeEntries.reduce((acc, entry) => acc + Math.max(0, entry.duration || 0), 0),
    [timeEntries],
  )

  const goals =
    useReactiveQuery(
      () => goalRepo.list(workspaceId),
      [workspaceId],
      undefined,
      { entities: ['goal'], workspaceId },
    ) ?? []

  const projectAttachments =
    useReactiveQuery(
      () => (projectId ? attachmentRepo.forProject(projectId) : Promise.resolve([])),
      [projectId],
      undefined,
      { entities: ['attachment'], workspaceId },
    ) ?? []

  const linkedGoals = useMemo(
    () =>
      projectId
        ? goals.filter((g) => Array.isArray(g.linkedProjectIds) && g.linkedProjectIds.includes(projectId))
        : [],
    [goals, projectId],
  )

  const stats = useMemo(
    () => (project ? projectStats(project, tasks, minutes ?? 0) : null),
    [project, tasks, minutes],
  )

  const rawTabParam = searchParams.get('tab') as ProjectHubTab | null
  const requestedTab: ProjectHubTab =
    rawTabParam && VALID_TABS.has(rawTabParam) ? rawTabParam : 'overview'
  const financeEnabled = Boolean(project?.hasFinance)
  const activeTab: ProjectHubTab =
    requestedTab === 'finance' && project && !financeEnabled ? 'overview' : requestedTab

  useEffect(() => {
    if (!project) return
    if (rawTabParam === 'finance' && !project.hasFinance) {
      const next = new URLSearchParams(searchParams)
      next.set('tab', 'overview')
      setSearchParams(next, { replace: true })
    }
  }, [project, rawTabParam, searchParams, setSearchParams])

  function handleTabChange(nextTab: ProjectHubTab) {
    const next = new URLSearchParams(searchParams)
    next.set('tab', nextTab)
    setSearchParams(next, { replace: true })
  }

  const tabs: TabDef<ProjectHubTab>[] = useMemo(() => {
    const list: TabDef<ProjectHubTab>[] = [
      { value: 'overview', label: t('projectTabOverview') },
      { value: 'tasks', label: t('projectTabTasks'), count: tasks.length },
    ]
    if (financeEnabled) {
      list.push({ value: 'finance', label: t('projectTabFinance') })
    }
    list.push(
      { value: 'docs', label: t('projectTabDocs') },
      { value: 'files', label: t('projectTabFiles'), count: projectAttachments.length },
      { value: 'report', label: t('projectTabReport') },
    )
    return list
  }, [t, tasks.length, financeEnabled, projectAttachments.length])

  if (!projectId) return null
  if (project === undefined) return <LoadingState label={t('projectDetailLoading')} />
  if (project === null) {
    return (
      <EmptyState
        title={t('projectDetailNotFound')}
        description={t('projectDetailNotFoundDesc')}
        action={
          <Link to="/projects">
            <Button variant="outline">{t('projectDetailBackBtn')}</Button>
          </Link>
        }
      />
    )
  }

  return (
    <>
      <div className="mb-4 print:hidden">
        <Link
          to="/projects"
          className="inline-flex items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-accent"
        >
          <ArrowLeft className="size-3 rtl:rotate-180" />
          {t('projectDetailBack')}
        </Link>
      </div>

      <div className="print:hidden">
        <PageHeader
        title={
          <span className="flex items-center gap-2.5">
            <span className="size-3 rounded-full" style={{ backgroundColor: project.color }} />
            {project.name}
          </span>
        }
        description={project.description || undefined}
        actions={
          <div className="flex items-center gap-2">
            <Menu
              trigger={
                <Button variant="outline" size="sm" className="gap-1.5">
                  <ShareNetwork className="size-3.5" />
                  {t('projectDetailExport')}
                </Button>
              }
              items={[
                {
                  label: t('projectsCopyReport'),
                  icon: <Copy className="size-3.5" />,
                  onSelect: () => void copyProjectSummary(project, stats ?? undefined, tasks),
                },
                {
                  label: t('projectsDownloadReport'),
                  icon: <DownloadSimple className="size-3.5" />,
                  onSelect: () => downloadProjectSummary(project, stats ?? undefined, tasks),
                },
              ]}
            />
            <Button variant="outline" onClick={() => setEditOpen(true)}>
              {t('projectDetailEdit')}
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                if (activeTab !== 'tasks') {
                  handleTabChange('tasks')
                }
                setQuickAddOpen(true)
              }}
            >
              <Plus className="size-4" />
              {t('projectDetailAddTask')}
            </Button>
          </div>
        }
      >
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <Badge className={PROJECT_STATUS_CLASS[project.status]}>
            {projectStatusLabel(project.status)}
          </Badge>
          <ProjectTypeBadge projectType={project.projectType} />
          <PriorityBadge priority={project.priority} />
          {project.deadline ? (
            <Badge>
              <CalendarDots className="size-3" />
              {t('projectsDue', { date: formatDate(project.deadline) })}
            </Badge>
          ) : null}
        </div>
      </PageHeader>
      </div>

      {/* Hub Tab Bar */}
      <div className="mb-5 print:hidden">
        <Tabs value={activeTab} tabs={tabs} onChange={handleTabChange} />
      </div>

      {/* Tab Content */}
      {activeTab === 'overview' ? (
        <div className="space-y-4">
          {linkedGoals.length > 0 ? (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border/70 bg-card/70 p-3 text-xs">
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

          {stats ? (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
              <StatTile
                label={t('projectDetailStatProgress')}
                value={<span dir="ltr">{`${Math.round(stats.progress)}%`}</span>}
                tone="accent"
                hint={
                  stats.totalMilestones > 0
                    ? t('projectDetailStatProgressMilestones', {
                        done: stats.completedMilestones,
                        total: stats.totalMilestones,
                      })
                    : t('projectDetailStatProgressFromTasks')
                }
              />
              <StatTile
                label={t('projectDetailStatOpenTasks')}
                value={<span dir="ltr">{stats.openTasks}</span>}
                hint={t('projectDetailStatTotalTasks', { total: stats.totalTasks })}
              />
              <StatTile
                label={t('projectDetailStatOverdue')}
                value={<span dir="ltr">{stats.overdueTasks}</span>}
                tone={stats.overdueTasks > 0 ? 'danger' : 'default'}
                hint={
                  stats.blockedTasks > 0
                    ? t('projectDetailStatBlocked', { n: stats.blockedTasks })
                    : t('projectDetailStatNothingLate')
                }
              />
              <StatTile
                label={t('projectDetailStatRemaining')}
                value={formatDuration(stats.remainingEstimateMinutes)}
                hint={t('projectDetailStatTotalEstimate', {
                  total: formatDuration(stats.estimatedMinutes),
                })}
              />
              <StatTile
                label={t('projectDetailStatTracked')}
                value={formatDuration(minutes ?? 0)}
                hint={
                  stats.estimateAccuracy != null
                    ? t('projectDetailStatAccuracy', {
                        p: Math.round(stats.estimateAccuracy * 100),
                      })
                    : t('projectDetailStatNoAccuracy')
                }
              />
            </div>
          ) : null}

          <Card>
            <CardBody className="flex flex-wrap items-center justify-between gap-3 py-4">
              <div className="text-sm text-muted-foreground">
                {t('projectDetailTasksShown', { n: tasks.length })}
              </div>
              <Button variant="secondary" size="sm" onClick={() => handleTabChange('tasks')}>
                {t('projectOverviewGoToTasks')}
              </Button>
            </CardBody>
          </Card>
        </div>
      ) : null}

      {activeTab === 'tasks' ? (
        <ProjectTasksTab
          project={project}
          tasks={tasks}
          stats={stats}
          quickAddOpen={quickAddOpen}
          onOpenQuickAdd={() => setQuickAddOpen(true)}
          onCloseQuickAdd={() => setQuickAddOpen(false)}
        />
      ) : null}

      {activeTab === 'finance' && financeEnabled ? (
        <ProjectFinanceTab project={project} />
      ) : null}

      {activeTab === 'docs' ? (
        <ProjectDocsTab project={project} />
      ) : null}

      {activeTab === 'files' ? (
        <ProjectFilesTab project={project} tasks={tasks} />
      ) : null}

      {activeTab === 'report' ? (
        <ProjectReportTab project={project} tasks={tasks} timeEntries={timeEntries} />
      ) : null}

      <EditProjectModal
        open={editOpen}
        onClose={() => setEditOpen(false)}
        project={project}
        taskCount={tasks.length}
        onDone={() => navigate('/projects')}
      />
    </>
  )
}

function EditProjectModal({
  open,
  onClose,
  project,
  taskCount,
  onDone,
}: {
  open: boolean
  onClose: () => void
  project: Project
  taskCount: number
  onDone: () => void
}) {
  const t = useT()
  const [name, setName] = useState(project.name)
  const [description, setDescription] = useState(project.description)
  const [color, setColor] = useState(project.color)
  const [status, setStatus] = useState<ProjectStatus>(project.status)
  const [priority, setPriority] = useState<Priority>(project.priority)
  const [projectType, setProjectType] = useState<ProjectType>(project.projectType ?? 'personal')
  const [hasFinance, setHasFinance] = useState<boolean>(Boolean(project.hasFinance))
  const [clientName, setClientName] = useState(project.clientName ?? '')
  const [clientContact, setClientContact] = useState(project.clientContact ?? '')
  const [deadline, setDeadline] = useState(
    project.deadline ? formatDate(project.deadline, 'yyyy-MM-dd') : '',
  )
  const [busy, setBusy] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)

  useEffect(() => {
    if (open) {
      setName(project.name)
      setDescription(project.description)
      setColor(project.color)
      setStatus(project.status)
      setPriority(project.priority)
      setProjectType(project.projectType ?? 'personal')
      setHasFinance(Boolean(project.hasFinance))
      setClientName(project.clientName ?? '')
      setClientContact(project.clientContact ?? '')
      setDeadline(project.deadline ? formatDate(project.deadline, 'yyyy-MM-dd') : '')
    }
  }, [open, project])

  async function submit() {
    if (!name.trim()) return
    setBusy(true)
    try {
      await projectRepo.update(project.id, {
        name: name.trim(),
        description,
        color,
        status,
        priority,
        projectType,
        hasFinance,
        clientName: clientName.trim(),
        clientContact: clientContact.trim(),
        deadline: deadline ? fromDateInput(deadline) : null,
      })
      toast.success(t('projectsToastUpdated'))
      onClose()
    } catch (error) {
      toast.error((error as Error).message || t('projectsToastUpdateError'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        title={t('projectsEditProject')}
        footer={
          <>
            <Button
              variant="ghost"
              className="me-auto text-rose-400 hover:text-rose-300"
              onClick={() => setDeleteOpen(true)}
            >
              <Trash className="size-4" />
              {t('cDelete')}
            </Button>
            <Button variant="ghost" onClick={onClose} disabled={busy}>
              {t('cCancel')}
            </Button>
            <Button variant="primary" onClick={() => void submit()} disabled={busy || !name.trim()}>
              {t('projectsSaveProject')}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          <Field label={t('projectsFieldName')} required htmlFor="ep-name">
            <Input id="ep-name" value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label={t('projectsFieldDescription')} htmlFor="ep-desc">
            <Textarea
              id="ep-desc"
              value={description}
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
                      onClick={() => setProjectType(pt)}
                      className={cn(
                        'flex items-center justify-center gap-1.5 rounded-lg border px-2 py-2 text-xs font-medium transition-colors cursor-pointer',
                        selected
                          ? 'border-accent bg-accent/12 text-accent'
                          : 'border-border text-muted-foreground hover:bg-muted/40 hover:text-foreground',
                      )}
                    >
                      <ProjectTypeIcon type={pt} className="size-3.5 shrink-0" />
                      <span className="truncate">{projectTypeLabel(pt)}</span>
                    </button>
                  )
                })}
              </div>
            </Field>
            <div className="flex flex-col justify-center rounded-lg border border-border/70 bg-muted/20 px-3 py-2">
              <Toggle
                checked={hasFinance}
                onChange={setHasFinance}
                label={t('projectsFieldHasFinance')}
                description={t('projectsFieldHasFinanceDesc')}
                className="w-full py-0"
              />
              {!hasFinance ? (
                <p className="mt-1.5 text-[11px] leading-relaxed text-amber-600 dark:text-amber-400">
                  {t('projectsFieldHasFinanceHiddenHint')}
                </p>
              ) : null}
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t('projectsFieldClientName')} htmlFor="ep-client-name">
              <Input
                id="ep-client-name"
                value={clientName}
                placeholder={t('projectsFieldClientNamePlaceholder')}
                onChange={(e) => setClientName(e.target.value)}
              />
            </Field>
            <Field label={t('projectsFieldClientContact')} htmlFor="ep-client-contact">
              <Input
                id="ep-client-contact"
                value={clientContact}
                placeholder={t('projectsFieldClientContactPlaceholder')}
                onChange={(e) => setClientContact(e.target.value)}
              />
            </Field>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label={t('projectsFieldStatus')}>
              <Select
                value={status}
                onChange={(e) => setStatus(e.target.value as ProjectStatus)}
              >
                {PROJECT_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {projectStatusLabel(s)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('projectsFieldPriority')}>
              <OptionSelect
                value={priority}
                onChange={setPriority}
                options={PRIORITIES.map((p) => ({ value: p, label: priorityLabel(p) }))}
              />
            </Field>
            <Field label={t('projectsFieldDeadline')}>
              <JalaliDatePicker value={deadline} onChange={(v) => setDeadline(v)} />
            </Field>
          </div>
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

      <DeleteProjectDialog
        project={project}
        taskCount={taskCount}
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        onDeleted={onDone}
      />
    </>
  )
}
