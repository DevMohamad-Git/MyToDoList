import { useCallback, useMemo, useState } from 'react'
import {
  Flag,
  MagnifyingGlass,
  Plus,
  X,
} from '@phosphor-icons/react'
import { MilestoneEditorModal } from '@/components/projects/MilestoneEditorModal'
import { QuickAddDialog } from '@/components/tasks/QuickAddDialog'
import { TaskEditorModal } from '@/components/tasks/TaskEditorModal'
import { TaskTableView, type TaskTableGroup } from '@/components/tasks/TaskTableView'
import {
  Button,
  Card,
  CardBody,
  CardHeader,
  ConfirmDialog,
  EmptyState,
  Input,
  SegmentedControl,
  toast,
} from '@/components/ui'
import { ENTITY_COLORS } from '@/config/constants'
import { useT } from '@/i18n'
import type { ProjectStats } from '@/services/progress'
import { taskRepo } from '@/storage/taskRepo'
import type { ID, Milestone, Priority, Project, Task, TaskStatus } from '@/types'
import { fireConfetti } from '@/utils/confetti'

const NO_MILESTONE_GROUP_KEY = '__no_milestone__'

/**
 * Tasks & Milestones tab for ProjectDetailPage.
 */
export function ProjectTasksTab({
  project,
  tasks,
  stats: _stats,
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
  const [taskSearch, setTaskSearch] = useState('')
  const [taskView, setTaskView] = useState<'open' | 'all' | 'milestone'>('open')
  const [milestoneModal, setMilestoneModal] = useState<{
    open: boolean
    milestone: Milestone | null
  }>({ open: false, milestone: null })

  const topLevelTasks = useMemo(
    () => tasks.filter((item) => !item.parentTaskId && !item.archived),
    [tasks],
  )

  const visibleTasks = useMemo(() => {
    let list =
      taskView === 'open'
        ? topLevelTasks.filter((item) => item.status !== 'completed' && item.status !== 'cancelled')
        : topLevelTasks

    if (taskSearch.trim()) {
      const q = taskSearch.trim().toLowerCase()
      list = list.filter(
        (item) =>
          item.title.toLowerCase().includes(q) ||
          item.description?.toLowerCase().includes(q) ||
          item.notes?.toLowerCase().includes(q),
      )
    }

    return list
  }, [topLevelTasks, taskView, taskSearch])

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

  const milestonesList = useMemo(
    () =>
      Array.isArray(project.milestones)
        ? [...project.milestones].sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
        : [],
    [project.milestones],
  )

  const celebrateIfMilestoneComplete = useCallback(
    (milestoneId: ID | null | undefined, completingTaskId: ID) => {
      if (!milestoneId) return
      const msTasks = topLevelTasks.filter((item) => item.milestoneId === milestoneId)
      if (msTasks.length === 0) return
      const otherDone = msTasks.filter(
        (item) => item.id !== completingTaskId && item.status === 'completed',
      ).length
      if (otherDone + 1 === msTasks.length) {
        fireConfetti(90)
      }
    },
    [topLevelTasks],
  )

  const tableGroups = useMemo<TaskTableGroup[]>(() => {
    if (taskView !== 'milestone') {
      return [{ key: 'all', label: '', count: visibleTasks.length, tasks: visibleTasks }]
    }

    const milestoneIds = new Set(milestonesList.map((m) => m.id))
    const allByMs = new Map<string, Task[]>()
    for (const item of topLevelTasks) {
      const key =
        item.milestoneId && milestoneIds.has(item.milestoneId)
          ? item.milestoneId
          : NO_MILESTONE_GROUP_KEY
      const bucket = allByMs.get(key)
      if (bucket) bucket.push(item)
      else allByMs.set(key, [item])
    }

    const visibleByMs = new Map<string, Task[]>()
    for (const item of visibleTasks) {
      const key =
        item.milestoneId && milestoneIds.has(item.milestoneId)
          ? item.milestoneId
          : NO_MILESTONE_GROUP_KEY
      const bucket = visibleByMs.get(key)
      if (bucket) bucket.push(item)
      else visibleByMs.set(key, [item])
    }

    const now = new Date()
    const groups: TaskTableGroup[] = milestonesList.map((m, index) => {
      const allGroupTasks = allByMs.get(m.id) ?? []
      const groupTasks = visibleByMs.get(m.id) ?? []
      const total = allGroupTasks.length
      const done = allGroupTasks.filter((item) => item.status === 'completed').length
      const percent = total === 0 ? 0 : Math.round((done / total) * 100)
      const isOverdue = Boolean(
        m.dueDate && percent < 100 && !m.completed && new Date(m.dueDate) < now,
      )
      return {
        key: m.id,
        label: m.title,
        color: m.color || project.color || ENTITY_COLORS[index % ENTITY_COLORS.length],
        count: groupTasks.length,
        tasks: groupTasks,
        description: m.description?.trim() || null,
        dueDate: m.dueDate,
        isOverdue,
        progress: { done, total, percent },
        onEditGroup: () => setMilestoneModal({ open: true, milestone: m }),
        editGroupLabel: t('projectDetailMilestoneEditAria'),
        droppable: true,
      }
    })

    const unassigned = visibleByMs.get(NO_MILESTONE_GROUP_KEY) ?? []
    groups.push({
      key: NO_MILESTONE_GROUP_KEY,
      label: t('projectDetailMilestoneUnassigned'),
      color: null,
      count: unassigned.length,
      tasks: unassigned,
      droppable: true,
    })

    return groups
  }, [taskView, visibleTasks, milestonesList, topLevelTasks, project.color, t])

  async function toggle(task: Task) {
    const wasCompleted = task.status === 'completed'
    const next = await taskRepo.toggleComplete(task.id)
    if (next?.status === 'completed') {
      toast.success(t('toastCompleted', { title: next.title }))
      if (!wasCompleted) {
        celebrateIfMilestoneComplete(task.milestoneId, task.id)
      }
    }
  }

  async function handleStatusChange(task: Task, nextStatus: TaskStatus) {
    if (task.status === nextStatus) return
    const wasCompleted = task.status === 'completed'
    const updated = await taskRepo.setStatus(task.id, nextStatus)
    if (updated?.status === 'completed') {
      toast.success(t('toastCompleted', { title: updated.title }))
      if (!wasCompleted) {
        celebrateIfMilestoneComplete(task.milestoneId, task.id)
      }
    }
  }

  async function handlePriorityChange(task: Task, nextPriority: Priority) {
    if (task.priority === nextPriority) return
    await taskRepo.update(task.id, { priority: nextPriority })
  }

  async function handleDropTaskToGroup(taskId: ID, targetGroupKey: string) {
    const task = tasks.find((item) => item.id === taskId)
    if (!task) return
    const nextMilestoneId = targetGroupKey === NO_MILESTONE_GROUP_KEY ? null : targetGroupKey
    if ((task.milestoneId ?? null) === nextMilestoneId) return
    await taskRepo.update(task.id, { milestoneId: nextMilestoneId })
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

  const showTable =
    taskView === 'milestone'
      ? taskSearch.trim()
        ? visibleTasks.length > 0
        : milestonesList.length > 0 || visibleTasks.length > 0
      : visibleTasks.length > 0

  return (
    <>
      <Card className="w-full min-w-0">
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
                  { value: 'milestone', label: t('projectDetailTasksViewMilestone') },
                ]}
                onChange={setTaskView}
              />
              <Button
                variant="outline"
                size="sm"
                aria-label={t('projectDetailAddMilestoneAria')}
                onClick={() => setMilestoneModal({ open: true, milestone: null })}
              >
                <Plus className="size-3.5" />
                {t('projectDetailAddMilestoneBtn')}
              </Button>
            </div>
          }
        />
        {!showTable ? (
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
            storageKey="project-tasks"
            groups={tableGroups}
            projectById={projectById}
            subtasksByParent={subtasksByParent}
            hideProjectColumn
            onDropTaskToGroup={taskView === 'milestone' ? handleDropTaskToGroup : undefined}
            emptyDropHint={t('projectDetailMilestoneEmptyDropHint')}
            onToggle={toggle}
            onStatusChange={handleStatusChange}
            onPriorityChange={handlePriorityChange}
            onOpen={(item) => setEditingId(item.id)}
            onDelete={setDeleting}
          />
        )}
      </Card>

      <QuickAddDialog
        open={quickAddOpen}
        onClose={onCloseQuickAdd}
        defaultProjectId={project.id}
      />
      <TaskEditorModal
        taskId={editingId}
        open={editingId != null}
        onClose={() => setEditingId(null)}
        onTaskSaved={(before, after) => {
          if (
            before.status !== 'completed' &&
            after.status === 'completed' &&
            after.projectId === project.id
          ) {
            celebrateIfMilestoneComplete(after.milestoneId, after.id)
          }
        }}
      />
      <MilestoneEditorModal
        open={milestoneModal.open}
        project={project}
        milestone={milestoneModal.milestone}
        onClose={() => setMilestoneModal({ open: false, milestone: null })}
      />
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
