import { Plus } from '@phosphor-icons/react'
import { useMemo } from 'react'
import { Card } from '@/components/ui'
import { CLOSED_TASK_STATUSES, PRIORITY_DOT } from '@/config/constants'
import { useI18n, useT } from '@/i18n'
import type { DayKey, ID, Project, Task, WeekDay } from '@/types'
import { cn } from '@/utils/cn'
import {
  formatDayLabel,
  formatDayNumber,
  fromDayKey,
  isSameCalendarMonth,
  monthGridDays,
  toDayKey,
  weekdayHeaderLabels,
} from '@/utils/date'
import { toPersianDigits } from '@/utils/jalali'
import { groupTasksByCalendarDays } from './plannerCalendarUtils'

export interface PlannerMonthViewProps {
  referenceDay: DayKey
  selectedDay: DayKey
  today: DayKey
  weekStartsOn: WeekDay
  tasks: Task[]
  projectById: Map<ID, Project>
  onSelectDay: (day: DayKey) => void
  onEditTask: (taskId: ID) => void
  onQuickAddDay: (day: DayKey) => void
}

/**
 * Full monthly calendar grid (Jalali in Persian, Gregorian in English),
 * aligned with `planning.weekStartsOn`, showing up to 3 compact task pills per day
 * and drilldown into Day view on click.
 */
export function PlannerMonthView({
  referenceDay,
  selectedDay,
  today,
  weekStartsOn,
  tasks,
  projectById,
  onSelectDay,
  onEditTask,
  onQuickAddDay,
}: PlannerMonthViewProps) {
  const t = useT()
  const language = useI18n((s) => s.language)

  const gridDays = useMemo(
    () => monthGridDays(fromDayKey(referenceDay), weekStartsOn).map(toDayKey),
    [referenceDay, weekStartsOn],
  )

  const weekdayHeaders = useMemo(
    () => weekdayHeaderLabels(weekStartsOn),
    [weekStartsOn],
  )

  const tasksByDay = useMemo(
    () => groupTasksByCalendarDays(tasks, gridDays),
    [tasks, gridDays],
  )

  return (
    <Card className="overflow-hidden">
      <div className="overflow-x-auto">
        <div className="min-w-[700px]">
          {/* Weekday Headers */}
          <div className="grid grid-cols-7 border-b border-border bg-muted/50">
            {weekdayHeaders.map((wh) => (
              <div
                key={wh.weekDay}
                className="border-e border-border/50 px-2.5 py-2 text-center text-xs font-semibold text-muted-foreground last:border-e-0"
              >
                {wh.label}
              </div>
            ))}
          </div>

          {/* Calendar Cells */}
          <div className="grid grid-cols-7 divide-y divide-border/60">
            {gridDays.map((day) => {
              const inMonth = isSameCalendarMonth(day, referenceDay)
              const isToday = day === today
              const isSelected = day === selectedDay
              const dayTasks = tasksByDay.get(day) ?? []
              const visibleTasks = dayTasks.slice(0, 3)
              const overflowCount = Math.max(0, dayTasks.length - 3)
              const dayNum = formatDayNumber(day)
              const dayNumLabel = language === 'fa' ? toPersianDigits(dayNum) : String(dayNum)
              const dayFullLabel = formatDayLabel(day)

              return (
                <div
                  key={day}
                  role="button"
                  tabIndex={0}
                  aria-label={`${t('plannerOpenDay')} ${dayFullLabel}`}
                  onClick={() => onSelectDay(day)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      onSelectDay(day)
                    }
                  }}
                  className={cn(
                    'group relative flex min-h-[112px] flex-col gap-1 border-e border-border/50 p-2 text-start transition-colors cursor-pointer hover:bg-muted/30 [&:nth-child(7n)]:border-e-0',
                    !inMonth && 'bg-muted/20 opacity-50',
                    isToday && 'bg-accent/[0.05] ring-1 ring-inset ring-accent/40',
                    isSelected && !isToday && 'ring-1 ring-inset ring-foreground/25',
                  )}
                >
                  {/* Cell Header: Day Number + Quick Add */}
                  <div className="flex items-center justify-between gap-1">
                    <span
                      className={cn(
                        'inline-flex size-6 items-center justify-center rounded-full text-xs font-semibold tabular-nums',
                        isToday
                          ? 'bg-accent text-accent-foreground'
                          : 'text-foreground',
                      )}
                    >
                      {dayNumLabel}
                    </span>

                    <button
                      type="button"
                      aria-label={`${t('plannerAddTaskForDay')} ${dayFullLabel}`}
                      title={t('plannerAddTaskForDay')}
                      onClick={(e) => {
                        e.stopPropagation()
                        onQuickAddDay(day)
                      }}
                      className="flex size-5 items-center justify-center rounded border border-border/60 bg-card text-muted-foreground opacity-0 transition-opacity hover:border-accent hover:text-accent group-hover:opacity-100 focus:opacity-100 cursor-pointer"
                    >
                      <Plus className="size-3" />
                    </button>
                  </div>

                  {/* Up to 3 Task Pills */}
                  <div className="flex flex-1 flex-col gap-1">
                    {visibleTasks.map((task) => {
                      const closed = CLOSED_TASK_STATUSES.includes(task.status)
                      const project = task.projectId ? projectById.get(task.projectId) : undefined

                      return (
                        <button
                          key={task.id}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation()
                            onEditTask(task.id)
                          }}
                          dir="auto"
                          title={task.title}
                          className={cn(
                            'flex w-full items-center gap-1.5 rounded border border-border/60 bg-card px-1.5 py-0.5 text-start text-[11px] transition-colors hover:border-accent/50 cursor-pointer',
                            closed && 'opacity-60',
                          )}
                        >
                          <span
                            className={cn(
                              'size-1.5 shrink-0 rounded-full',
                              !project && PRIORITY_DOT[task.priority],
                            )}
                            style={project ? { backgroundColor: project.color } : undefined}
                          />
                          <span
                            className={cn(
                              'truncate font-medium text-foreground',
                              closed && 'line-through text-muted-foreground',
                            )}
                          >
                            {task.title}
                          </span>
                        </button>
                      )
                    })}

                    {overflowCount > 0 ? (
                      <span className="px-1 text-[10px] font-semibold text-accent">
                        {t('plannerMoreTasks', { n: overflowCount })}
                      </span>
                    ) : null}
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      </div>
    </Card>
  )
}
