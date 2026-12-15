import { useMemo, useState } from 'react'
import {
  CalendarDots,
  CheckCircle,
  Circle,
  Flag,
  MagnifyingGlass,
  Plus,
  X,
} from '@phosphor-icons/react'
import { QuickAddDialog } from '@/components/tasks/QuickAddDialog'
import { TaskEditorModal } from '@/components/tasks/TaskEditorModal'
import { TaskTableView } from '@/components/tasks/TaskTableView'
import {
  Button,
  Card,
  CardBody,
  CardHeader,
  ConfirmDialog,
  EmptyState,
  IconButton,
  Input,
  JalaliDatePicker,
  ProgressBar,
  SegmentedControl,
  toast,
} from '@/components/ui'
import { useT } from '@/i18n'
import type { ProjectStats } from '@/services/progress'
import { projectRepo } from '@/storage/projectRepo'
import { taskRepo } from '@/storage/taskRepo'
import type { ID, Priority, Project, Task, TaskStatus } from '@/types'
import { formatDate } from '@/utils/date'
import { newId } from '@/utils/id'

/**
 * Tasks & Milestones tab for ProjectDetailPage.
 */
export function ProjectTasksTab({
  project,
  tasks,
  stats,
  quickAddOpen,
  onOpenQuickAdd,
  onCloseQuickAdd,
}: {
  project: Project
  tasks: Task[]
  stats: ProjectStats | null
  quickAddOpen: boolean
  onOpenQuickAdd: () => void
  onCloseQuickAdd: () => void
}) {
  const t = useT()
  const [editingId, setEditingId] = useState<ID | null>(null)
  const [deleting, setDeleting] = useState<Task | null>(null)
  const [milestoneTitle, setMilestoneTitle] = useState('')
  const [milestoneDueDate, setMilestoneDueDate] = useState('')
  const [taskSearch, setTaskSearch] = useState('')
  const [taskView, setTaskView] = useState<'open' | 'all'>('open')

  const visibleTasks = useMemo(() => {
    let list =
      taskView === 'open'
        ? tasks.filter((item) => item.status !== 'completed' && item.status !== 'cancelled')
        : tasks

    if (taskSearch.trim()) {
      const q = taskSearch.trim().toLowerCase()
      list = list.filter(
        (item) => item.title.toLowerCase().includes(q) || item.notes?.toLowerCase().includes(q),
      )
    }

    return list
  }, [tasks, taskView, taskSearch])

  const projectById = useMemo(() => new Map([[project.id, project]]), [project])

  const subtasksByParent = useMemo(() => {
    const map = new Map<ID, Task[]>()
    for (const item of tasks) {
      if (item.parentTaskId) {
        const list = map.get(item.parentTaskId)
        if (list) list.push(item)
        else map.set(item.parentTaskId, [item])
      }
    }
    return map
  }, [tasks])

  async function toggle(task: Task) {
    const next = await taskRepo.toggleComplete(task.id)
    if (next?.status === 'completed') toast.success(t('toastCompleted', { title: next.title }))
  }

  async function handleStatusChange(task: Task, nextStatus: TaskStatus) {
    if (task.status === nextStatus) return
    const updated = await taskRepo.setStatus(task.id, nextStatus)
    if (updated?.status === 'completed') toast.success(t('toastCompleted', { title: updated.title }))
  }

  async function handlePriorityChange(task: Task, nextPriority: Priority) {
    if (task.priority === nextPriority) return
    await taskRepo.update(task.id, { priority: nextPriority })
  }

  async function confirmDelete() {
    if (!deleting) return
    const target = deleting
    const impact = await taskRepo.remove(target.id)
    toast.warning(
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

  async function addMilestone() {
    if (!milestoneTitle.trim()) return
    const milestonesList = Array.isArray(project.milestones) ? project.milestones : []
    await projectRepo.setMilestones(project.id, [
      ...milestonesList,
      {
        id: newId(),
        title: milestoneTitle.trim(),
        completed: false,
        dueDate: milestoneDueDate ? new Date(`${milestoneDueDate}T12:00:00`).toISOString() : null,
        completedAt: null,
        order: milestonesList.length,
      },
    ])
    setMilestoneTitle('')
    setMilestoneDueDate('')
    toast.success(t('projectDetailMilestoneAdded'))
  }

  const milestonesList = Array.isArray(project.milestones) ? project.milestones : []

  return (
    <>
      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_270px]">
        {/* ---------------------------------------------------------- tasks -- */}
        <Card className="min-w-0">
          <CardHeader
            title={t('projectDetailTasksTitle')}
            description={t('projectDetailTasksShown', { n: visibleTasks.length })}
            icon={<Flag className="size-4" />}
            actions={
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative w-36 sm:w-48">
                  <MagnifyingGlass className="pointer-events-none absolute start-2 top-1/2 size-3 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    value={taskSearch}
                    onChange={(e) => setTaskSearch(e.target.value)}
                    placeholder={t('projectDetailTasksSearchPlaceholder')}
                    className="h-7 ps-7 pe-6 text-xs"
                  />
                  {taskSearch ? (
                    <button
                      type="button"
                      onClick={() => setTaskSearch('')}
                      className="absolute end-1.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                    >
                      <X className="size-3" />
                    </button>
                  ) : null}
                </div>
                <SegmentedControl
                  value={taskView}
                  options={[
                    { value: 'open', label: t('projectDetailTasksViewOpen') },
                    { value: 'all', label: t('projectDetailTasksViewAll') },
                  ]}
                  onChange={setTaskView}
                />
              </div>
            }
          />
          {visibleTasks.length === 0 ? (
            <CardBody>
              <EmptyState
                icon={<Flag className="size-6" />}
                title={
                  taskSearch
                    ? t('projectDetailTasksEmptySearch')
                    : t('projectDetailTasksEmptyDefault')
                }
                description={
                  taskSearch
                    ? t('projectDetailTasksEmptySearchDesc')
                    : t('projectDetailTasksEmptyDefaultDesc')
                }
                action={
                  taskSearch ? (
                    <Button variant="outline" size="sm" onClick={() => setTaskSearch('')}>
                      {t('projectDetailClearSearch')}
                    </Button>
                  ) : (
                    <Button variant="primary" onClick={onOpenQuickAdd}>
                      <Plus className="size-4" />
                      {t('projectDetailAddTask')}
                    </Button>
                  )
                }
              />
            </CardBody>
          ) : (
            <TaskTableView
              groups={[{ key: 'all', label: '', count: visibleTasks.length, tasks: visibleTasks }]}
              projectById={projectById}
              subtasksByParent={subtasksByParent}
              hideProjectColumn
              onToggle={toggle}
              onStatusChange={handleStatusChange}
              onPriorityChange={handlePriorityChange}
              onOpen={(item) => setEditingId(item.id)}
              onDelete={setDeleting}
            />
          )}
        </Card>

        {/* ----------------------------------------------------- milestones -- */}
        <Card className="min-w-0 text-xs">
          <CardHeader
            title={t('projectDetailMilestonesTitle')}
            description={
              milestonesList.length === 0
                ? t('projectDetailMilestonesNone')
                : t('projectDetailMilestonesDone', {
                    done: milestonesList.filter((m) => m.completed).length,
                    total: milestonesList.length,
                  })
            }
            icon={<CheckCircle className="size-4" />}
          />
          {milestonesList.length > 0 ? (
            <div className="border-b border-border px-3.5 py-2.5">
              <ProgressBar value={stats?.milestoneProgress ?? 0} color={project.color} />
            </div>
          ) : null}

          <div className="divide-y divide-border">
            {milestonesList.map((milestone) => {
              const isOverdue =
                !milestone.completed &&
                milestone.dueDate &&
                new Date(milestone.dueDate) < new Date()

              return (
                <div key={milestone.id} className="flex items-center gap-2 px-3.5 py-2">
                  <button
                    type="button"
                    aria-label={
                      milestone.completed
                        ? t('projectDetailMilestoneReopenAria')
                        : t('projectDetailMilestoneCompleteAria')
                    }
                    onClick={() => void projectRepo.toggleMilestone(project.id, milestone.id)}
                    className="shrink-0 cursor-pointer text-muted-foreground transition-colors hover:text-accent"
                  >
                    {milestone.completed ? (
                      <CheckCircle className="size-4 text-emerald-400" />
                    ) : (
                      <Circle className="size-4" />
                    )}
                  </button>
                  <div className="min-w-0 flex-1">
                    <span
                      className={
                        milestone.completed
                          ? 'block truncate text-xs text-muted-foreground line-through'
                          : 'block truncate text-xs'
                      }
                    >
                      {milestone.title}
                    </span>
                    {milestone.dueDate ? (
                      <div className="mt-0.5 flex items-center gap-1 text-[11px] text-muted-foreground">
                        <CalendarDots className="size-3" />
                        <span className={isOverdue ? 'font-medium text-rose-400' : ''}>
                          {t('projectsDue', { date: formatDate(milestone.dueDate) })}
                          {isOverdue ? ` ${t('projectsDueOverdue')}` : ''}
                        </span>
                      </div>
                    ) : null}
                  </div>
                  <IconButton
                    label={t('projectDetailMilestoneRemoveAria')}
                    onClick={() =>
                      void projectRepo.setMilestones(
                        project.id,
                        milestonesList.filter((m) => m.id !== milestone.id),
                      )
                    }
                  >
                    <X className="size-3.5" />
                  </IconButton>
                </div>
              )
            })}
          </div>

          {/* Add Milestone Form with Jalali Date Picker */}
          <div className="flex flex-col gap-2 border-t border-border bg-muted/20 p-3.5">
            <Input
              value={milestoneTitle}
              placeholder={t('projectDetailMilestonePlaceholder')}
              className="h-8 text-xs"
              onChange={(e) => setMilestoneTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void addMilestone()
              }}
            />
            <div className="flex items-center gap-2">
              <div className="min-w-0 flex-1">
                <JalaliDatePicker
                  value={milestoneDueDate}
                  placeholder={t('projectDetailMilestoneDateOptional')}
                  onChange={(v) => setMilestoneDueDate(v)}
                />
              </div>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void addMilestone()}
                disabled={!milestoneTitle.trim()}
              >
                {t('projectDetailMilestoneAddBtn')}
              </Button>
            </div>
          </div>
        </Card>
      </div>

      <QuickAddDialog
        open={quickAddOpen}
        onClose={onCloseQuickAdd}
        defaultProjectId={project.id}
      />
      <TaskEditorModal taskId={editingId} open={editingId != null} onClose={() => setEditingId(null)} />
      <ConfirmDialog
        open={deleting != null}
        onClose={() => setDeleting(null)}
        onConfirm={confirmDelete}
        title={t('projectDetailDeleteTaskTitle')}
        message={deleting ? t('projectDetailDeleteTaskMsg', { title: deleting.title }) : null}
      />
    </>
  )
}
