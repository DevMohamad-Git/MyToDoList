import { Plus } from '@phosphor-icons/react'
import { useMemo, useState } from 'react'
import { Card, PriorityDot } from '@/components/ui'
import { CLOSED_TASK_STATUSES } from '@/config/constants'
import { useT } from '@/i18n'
import { effectiveDuration } from '@/services/planner'
import type { DayKey, ID, PlanningSettings, Project, Task } from '@/types'
import { cn } from '@/utils/cn'
import { formatClock, formatDayLabel, formatDuration, toDayKey } from '@/utils/date'
import { groupTasksByCalendarDays } from './plannerCalendarUtils'

export interface PlannerWeekViewProps {
  weekDays: DayKey[]
  selectedDay: DayKey
  today: DayKey
  tasks: Task[]
  projectById: Map<ID, Project>
  planningSettings: PlanningSettings
  onSelectDay: (day: DayKey) => void
  onToggleTask: (task: Task) => void
  onEditTask: (taskId: ID) => void
  onQuickAddDay: (day: DayKey) => void
  onMoveTaskToDay?: (taskId: ID, sourceDay: DayKey, targetDay: DayKey) => void
}

/**
 * 7-column weekly planner view respecting `planning.weekStartsOn`.
 * Supports drag-and-drop between days to reschedule tasks and shift their
 * scheduled/due dates, alongside quick completion and day drilldown.
 */
export function PlannerWeekView({
  weekDays,
  selectedDay,
  today,
  tasks,
  projectById,
  planningSettings,
  onSelectDay,
  onToggleTask,
  onEditTask,
  onQuickAddDay,
  onMoveTaskToDay,
}: PlannerWeekViewProps) {
  const t = useT()
  const [draggingTask, setDraggingTask] = useState<{ taskId: ID; sourceDay: DayKey } | null>(null)
  const [dragOverDay, setDragOverDay] = useState<DayKey | null>(null)

  const tasksByDay = useMemo(
    () => groupTasksByCalendarDays(tasks, weekDays),
    [tasks, weekDays],
  )

  return (
    <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-7">
      {weekDays.map((day) => {
        const dayTasks = tasksByDay.get(day) ?? []
        const isToday = day === today
        const isSelected = day === selectedDay
        const isDropTarget = Boolean(
          onMoveTaskToDay && dragOverDay === day && draggingTask?.sourceDay !== day,
        )
        const totalMinutes = dayTasks.reduce(
          (acc, task) => acc + effectiveDuration(task, planningSettings),
          0,
        )
        const dayLabel = formatDayLabel(day)

        return (
          <Card
            key={day}
            data-week-day={day}
            onDragOver={(e) => {
              if (!onMoveTaskToDay) return
              e.preventDefault()
              if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
              if (dragOverDay !== day) setDragOverDay(day)
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                setDragOverDay((prev) => (prev === day ? null : prev))
              }
            }}
            onDrop={(e) => {
              if (!onMoveTaskToDay) return
              e.preventDefault()
              setDragOverDay(null)
              let taskId = draggingTask?.taskId ?? ''
              let sourceDay: DayKey | '' = draggingTask?.sourceDay ?? ''
              try {
                const json = e.dataTransfer?.getData('application/json')
                if (json) {
                  const parsed = JSON.parse(json) as { taskId?: string; sourceDay?: string }
                  if (parsed.taskId) taskId = parsed.taskId
                  if (parsed.sourceDay) sourceDay = parsed.sourceDay
                }
              } catch {
                // Fall back to state or plain text
              }
              if (!taskId) taskId = e.dataTransfer?.getData('text/plain') ?? ''
              setDraggingTask(null)
              if (taskId && sourceDay && sourceDay !== day) {
                onMoveTaskToDay(taskId, sourceDay, day)
              }
            }}
            className={cn(
              'flex min-h-[260px] flex-col overflow-hidden transition-all',
              isToday && 'border-accent/60 bg-accent/[0.03] ring-1 ring-accent/25',
              isSelected && !isToday && 'border-foreground/30 ring-1 ring-foreground/15',
              isDropTarget && 'border-accent bg-accent/[0.08] ring-2 ring-accent',
            )}
          >
            {/* Column Header */}
            <div className="flex items-center justify-between gap-1.5 border-b border-border/70 bg-muted/30 px-2.5 py-2">
              <button
                type="button"
                onClick={() => onSelectDay(day)}
                title={t('plannerOpenDay')}
                className="min-w-0 flex-1 text-start cursor-pointer group"
              >
                <div className="flex items-center gap-1.5">
                  <span
                    className={cn(
                      'truncate text-xs font-semibold group-hover:text-accent transition-colors',
                      isToday ? 'text-accent' : 'text-foreground',
                    )}
                  >
                    {dayLabel}
                  </span>
                  {isToday ? (
                    <span className="shrink-0 rounded bg-accent/15 px-1 py-0.5 text-[9px] font-bold text-accent">
                      {t('plannerToday')}
                    </span>
                  ) : null}
                </div>
              </button>

              <button
                type="button"
                aria-label={`${t('plannerAddTaskForDay')} ${dayLabel}`}
                title={t('plannerAddTaskForDay')}
                onClick={() => onQuickAddDay(day)}
                className="flex size-6 shrink-0 items-center justify-center rounded-md border border-border/70 bg-card text-muted-foreground transition-colors hover:border-accent hover:text-accent cursor-pointer"
              >
                <Plus className="size-3.5" />
              </button>
            </div>

            {/* Day Summary */}
            <div className="flex items-center justify-between border-b border-border/40 px-2.5 py-1.5 text-[10px] text-muted-foreground">
              <span>{t('plannerDayTasksCount', { n: dayTasks.length })}</span>
              {dayTasks.length > 0 ? (
                <span className="tabular-nums font-medium">
                  {formatDuration(totalMinutes, { compact: true })}
                </span>
              ) : null}
            </div>

            {/* Tasks List */}
            <div className="flex-1 space-y-1.5 overflow-y-auto p-2">
              {isDropTarget ? (
                <div className="rounded-lg border border-dashed border-accent/70 bg-accent/10 px-2 py-1.5 text-center text-[10px] font-semibold text-accent">
                  {t('plannerWeekDropHint')}
                </div>
              ) : null}

              {dayTasks.length === 0 ? (
                <p className="py-6 text-center text-[11px] text-muted-foreground/70">
                  {t('plannerWeekNoTasks')}
                </p>
              ) : (
                dayTasks.map((task) => {
                  const closed = CLOSED_TASK_STATUSES.includes(task.status)
                  const project = task.projectId ? projectById.get(task.projectId) : undefined
                  const isTimed = Boolean(task.startDate && toDayKey(task.startDate) === day)
                  const isBeingDragged =
                    draggingTask?.taskId === task.id && draggingTask?.sourceDay === day

                  return (
                    <div
                      key={task.id}
                      draggable={Boolean(onMoveTaskToDay)}
                      onDragStart={(e) => {
                        if (!onMoveTaskToDay) return
                        setDraggingTask({ taskId: task.id, sourceDay: day })
                        try {
                          e.dataTransfer?.setData(
                            'application/json',
                            JSON.stringify({ taskId: task.id, sourceDay: day }),
                          )
                          e.dataTransfer?.setData('text/plain', task.id)
                          if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move'
                        } catch {
                          // Ignore synthetic event environments without dataTransfer
                        }
                      }}
                      onDragEnd={() => {
                        setDraggingTask(null)
                        setDragOverDay(null)
                      }}
                      className={cn(
                        'group flex items-start gap-1.5 rounded-lg border border-border/70 bg-card p-2 text-xs transition-all hover:border-accent/40',
                        Boolean(onMoveTaskToDay) && 'cursor-grab active:cursor-grabbing',
                        closed && 'opacity-65 bg-muted/20',
                        isBeingDragged && 'scale-[0.98] border-dashed border-accent opacity-45',
                      )}
                      style={
                        project
                          ? { borderInlineStartWidth: '3px', borderInlineStartColor: project.color }
                          : undefined
                      }
                    >
                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={task.status === 'completed'}
                        aria-label={
                          task.status === 'completed'
                            ? t('taskReopen', { title: task.title })
                            : t('taskComplete', { title: task.title })
                        }
                        onClick={() => onToggleTask(task)}
                        className={cn(
                          'mt-0.5 flex size-3.5 shrink-0 items-center justify-center rounded-full border transition-colors cursor-pointer',
                          task.status === 'completed'
                            ? 'border-emerald-500 bg-emerald-500 text-white'
                            : 'border-muted-foreground/50 hover:border-accent',
                        )}
                      >
                        {task.status === 'completed' ? (
                          <svg viewBox="0 0 12 12" className="size-2.5" fill="none">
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

                      <div className="min-w-0 flex-1">
                        <button
                          type="button"
                          onClick={() => onEditTask(task.id)}
                          dir="auto"
                          title={task.title}
                          className={cn(
                            'block w-full truncate text-start text-[11px] font-medium text-foreground hover:text-accent cursor-pointer',
                            closed && 'line-through text-muted-foreground',
                          )}
                        >
                          {task.title}
                        </button>
                        <div className="mt-1 flex flex-wrap items-center gap-1 text-[10px] text-muted-foreground">
                          <PriorityDot priority={task.priority} />
                          {isTimed ? (
                            <span className="tabular-nums">{formatClock(task.startDate!)}</span>
                          ) : null}
                          {project ? (
                            <span className="truncate max-w-[90px]" style={{ color: project.color }}>
                              {project.name}
                            </span>
                          ) : null}
                        </div>
                      </div>
                    </div>
                  )
                })
              )}
            </div>

            {/* Footer Open Day Button */}
            <button
              type="button"
              onClick={() => onSelectDay(day)}
              className="border-t border-border/50 bg-muted/20 px-2.5 py-1.5 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-muted/50 hover:text-accent cursor-pointer"
            >
              {t('plannerOpenDay')}
            </button>
          </Card>
        )
      })}
    </div>
  )
}
