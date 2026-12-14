import { ChevronDown, Pencil, Trash2 } from 'lucide-react'
import { Fragment } from 'react'
import { Badge, IconButton, PriorityDot, TagBadge } from '@/components/ui'
import { CLOSED_TASK_STATUSES, PRIORITY_CLASS, TASK_STATUS_CLASS } from '@/config/constants'
import { priorityLabel, taskStatusLabel, useI18n, useT } from '@/i18n'
import { isTaskOverdue } from '@/services/progress'
import {
  PRIORITIES,
  TASK_STATUSES,
  type ID,
  type Priority,
  type Project,
  type Task,
  type TaskStatus,
} from '@/types'
import { cn } from '@/utils/cn'
import { formatDate, formatDuration } from '@/utils/date'
import { toPersianDigits } from '@/utils/jalali'

export interface TaskTableGroup {
  key: string
  label: string
  color?: string | null
  count: number
  tasks: Task[]
}

export interface TaskTableViewProps {
  groups: TaskTableGroup[]
  collapsedGroups: Set<string>
  onToggleGroupCollapse: (key: string) => void
  projectById: Map<ID, Project>
  metadataCounts?: {
    subtasks: Map<ID, { total: number; completed: number }>
    attachments: Map<ID, number>
  }
  selectedIds?: Set<ID>
  onSelectChange?: (task: Task, selected: boolean) => void
  onToggle: (task: Task) => void
  onStatusChange: (task: Task, status: TaskStatus) => void
  onPriorityChange: (task: Task, priority: Priority) => void
  onOpen: (task: Task) => void
  onDelete: (task: Task) => void
}

/**
 * Excel-like tabular task view with sticky headers, hairline grid borders,
 * RTL/LTR logical spacing, Jalali/Gregorian due dates, and direct inline
 * status & priority editing.
 */
export function TaskTableView({
  groups,
  collapsedGroups,
  onToggleGroupCollapse,
  projectById,
  metadataCounts,
  selectedIds,
  onSelectChange,
  onToggle,
  onStatusChange,
  onPriorityChange,
  onOpen,
  onDelete,
}: TaskTableViewProps) {
  const t = useT()
  const language = useI18n((s) => s.language)
  const showBulkSelect = Boolean(onSelectChange)
  const colCount = showBulkSelect ? 10 : 9

  const formatDueDate = (iso: string) => {
    const formatted = formatDate(iso, 'yyyy/MM/dd')
    return language === 'fa' ? toPersianDigits(formatted) : formatted
  }

  return (
    <div className="relative max-h-[72vh] overflow-auto">
      <table className="w-full min-w-[920px] border-collapse text-xs">
        <thead className="sticky top-0 z-10 bg-muted/95 backdrop-blur-xs">
          <tr className="border-b border-border text-muted-foreground">
            {showBulkSelect ? (
              <th className="w-9 border-e border-border/60 px-2.5 py-2.5 text-center font-semibold">
                <span className="sr-only">{t('bulkSelectAll')}</span>
              </th>
            ) : null}
            <th className="w-12 border-e border-border/60 px-2.5 py-2.5 text-center font-semibold">
              {t('tasksTableColDone')}
            </th>
            <th className="min-w-[220px] border-e border-border/60 px-3 py-2.5 text-start font-semibold">
              {t('tasksTableColTitle')}
            </th>
            <th className="w-34 border-e border-border/60 px-2.5 py-2.5 text-start font-semibold">
              {t('tasksTableColStatus')}
            </th>
            <th className="w-32 border-e border-border/60 px-2.5 py-2.5 text-start font-semibold">
              {t('tasksTableColPriority')}
            </th>
            <th className="w-36 border-e border-border/60 px-3 py-2.5 text-start font-semibold">
              {t('tasksTableColProject')}
            </th>
            <th className="w-28 border-e border-border/60 px-3 py-2.5 text-start font-semibold">
              {t('tasksTableColDueDate')}
            </th>
            <th className="w-36 border-e border-border/60 px-3 py-2.5 text-start font-semibold">
              {t('tasksTableColTags')}
            </th>
            <th className="w-24 border-e border-border/60 px-3 py-2.5 text-start font-semibold">
              {t('tasksTableColEstimate')}
            </th>
            <th className="w-20 px-2.5 py-2.5 text-center font-semibold">
              {t('tasksTableColActions')}
            </th>
          </tr>
        </thead>

        <tbody className="divide-y divide-border/60">
          {groups.map((group) => {
            const isCollapsed = collapsedGroups.has(group.key)
            return (
              <Fragment key={group.key}>
                {group.label ? (
                  <tr className="bg-muted/40">
                    <td colSpan={colCount} className="p-0">
                      <button
                        type="button"
                        onClick={() => onToggleGroupCollapse(group.key)}
                        className="flex w-full items-center justify-between px-3.5 py-2 text-xs font-semibold text-foreground transition-colors hover:bg-muted/70 cursor-pointer"
                      >
                        <div className="flex items-center gap-2">
                          {group.color ? (
                            <span
                              className="size-2 rounded-full"
                              style={{ backgroundColor: group.color }}
                            />
                          ) : null}
                          <span>{group.label}</span>
                          <span className="rounded-full bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                            {group.count}
                          </span>
                        </div>
                        <ChevronDown
                          className={cn(
                            'size-3.5 text-muted-foreground transition-transform',
                            isCollapsed ? '-rotate-90 rtl:rotate-90' : '',
                          )}
                        />
                      </button>
                    </td>
                  </tr>
                ) : null}

                {!isCollapsed
                  ? group.tasks.map((task) => {
                      const closed = CLOSED_TASK_STATUSES.includes(task.status)
                      const overdue = isTaskOverdue(task)
                      const project = task.projectId ? projectById.get(task.projectId) : undefined
                      const subInfo = metadataCounts?.subtasks.get(task.id)
                      const isSelected = Boolean(selectedIds?.has(task.id))

                      return (
                        <tr
                          key={task.id}
                          className={cn(
                            'transition-colors hover:bg-muted/30',
                            closed && 'bg-muted/20 opacity-70',
                            isSelected && 'bg-accent/10',
                          )}
                        >
                          {showBulkSelect ? (
                            <td className="border-e border-border/50 px-2.5 py-2 text-center">
                              <input
                                type="checkbox"
                                aria-label={t('taskSelect', { title: task.title })}
                                checked={isSelected}
                                onChange={(e) => onSelectChange?.(task, e.target.checked)}
                                className="size-3.5 cursor-pointer rounded border-input accent-[var(--color-accent)]"
                              />
                            </td>
                          ) : null}

                          {/* Done / Complete Checkbox */}
                          <td className="border-e border-border/50 px-2.5 py-2 text-center">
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
                                onClick={() => onToggle(task)}
                                className={cn(
                                  'flex size-4 items-center justify-center rounded-full border-2 transition-colors cursor-pointer',
                                  task.status === 'completed'
                                    ? 'border-emerald-500 bg-emerald-500'
                                    : 'border-muted-foreground/40 hover:border-accent',
                                )}
                              >
                                {task.status === 'completed' ? (
                                  <svg viewBox="0 0 12 12" className="size-2.5 text-white" fill="none">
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
                            </div>
                          </td>

                          {/* Title + Subtask Counter */}
                          <td className="border-e border-border/50 px-3 py-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <button
                                type="button"
                                onClick={() => onOpen(task)}
                                dir="auto"
                                title={task.title}
                                className={cn(
                                  'truncate text-start text-xs sm:text-sm font-medium transition-colors hover:text-accent cursor-pointer',
                                  closed && 'line-through text-muted-foreground',
                                )}
                              >
                                {task.title}
                              </button>
                              {subInfo && subInfo.total > 0 ? (
                                <Badge title={t('taskSubtasks')} className="tabular-nums">
                                  {subInfo.completed}/{subInfo.total}
                                </Badge>
                              ) : null}
                            </div>
                          </td>

                          {/* Inline Status Selector */}
                          <td className="border-e border-border/50 px-2 py-1.5">
                            <select
                              aria-label={t('tasksTableStatusAria', { title: task.title })}
                              value={task.status}
                              onChange={(e) => onStatusChange(task, e.target.value as TaskStatus)}
                              className={cn(
                                'h-7 w-full cursor-pointer rounded-md border px-2 text-[11px] font-medium focus:border-accent focus:outline-none',
                                TASK_STATUS_CLASS[task.status],
                              )}
                            >
                              {TASK_STATUSES.map((s) => (
                                <option
                                  key={s}
                                  value={s}
                                  className="bg-popover text-popover-foreground"
                                >
                                  {taskStatusLabel(s)}
                                </option>
                              ))}
                            </select>
                          </td>

                          {/* Inline Priority Selector */}
                          <td className="border-e border-border/50 px-2 py-1.5">
                            <div className="flex items-center gap-1.5">
                              <PriorityDot priority={task.priority} />
                              <select
                                aria-label={t('tasksTablePriorityAria', { title: task.title })}
                                value={task.priority}
                                onChange={(e) =>
                                  onPriorityChange(task, e.target.value as Priority)
                                }
                                className={cn(
                                  'h-7 w-full cursor-pointer rounded-md border px-2 text-[11px] font-medium focus:border-accent focus:outline-none',
                                  PRIORITY_CLASS[task.priority],
                                )}
                              >
                                {PRIORITIES.map((p) => (
                                  <option
                                    key={p}
                                    value={p}
                                    className="bg-popover text-popover-foreground"
                                  >
                                    {priorityLabel(p)}
                                  </option>
                                ))}
                              </select>
                            </div>
                          </td>

                          {/* Project */}
                          <td className="border-e border-border/50 px-3 py-2">
                            {project ? (
                              <div className="flex items-center gap-1.5 min-w-0">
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

                          {/* Due Date (Jalali in fa, Gregorian in en) */}
                          <td className="border-e border-border/50 px-3 py-2 whitespace-nowrap tabular-nums">
                            {task.dueDate ? (
                              <span
                                title={new Date(task.dueDate).toLocaleString()}
                                className={cn(
                                  overdue
                                    ? 'inline-flex items-center rounded-md border border-rose-500/25 bg-rose-500/10 px-1.5 py-0.5 font-semibold text-rose-500 dark:text-rose-400'
                                    : 'text-foreground',
                                )}
                              >
                                {formatDueDate(task.dueDate)}
                              </span>
                            ) : (
                              <span className="text-muted-foreground">—</span>
                            )}
                          </td>

                          {/* Tags */}
                          <td className="border-e border-border/50 px-3 py-2">
                            {task.tags.length > 0 ? (
                              <div className="flex flex-wrap items-center gap-1">
                                {task.tags.slice(0, 2).map((tag) => (
                                  <TagBadge key={tag} tag={tag} />
                                ))}
                                {task.tags.length > 2 ? (
                                  <Badge>+{task.tags.length - 2}</Badge>
                                ) : null}
                              </div>
                            ) : (
                              <span className="text-muted-foreground">—</span>
                            )}
                          </td>

                          {/* Estimated Duration */}
                          <td className="border-e border-border/50 px-3 py-2 whitespace-nowrap tabular-nums text-muted-foreground">
                            {task.estimatedDuration ? (
                              <span className="text-foreground">
                                {formatDuration(task.estimatedDuration, { compact: true })}
                              </span>
                            ) : (
                              '—'
                            )}
                          </td>

                          {/* Actions */}
                          <td className="px-2 py-1.5">
                            <div className="flex items-center justify-center gap-1">
                              <IconButton
                                label={t('taskEdit')}
                                onClick={() => onOpen(task)}
                              >
                                <Pencil className="size-3.5" />
                              </IconButton>
                              <IconButton
                                label={t('cDelete')}
                                onClick={() => onDelete(task)}
                              >
                                <Trash2 className="size-3.5 text-rose-400" />
                              </IconButton>
                            </div>
                          </td>
                        </tr>
                      )
                    })
                  : null}
              </Fragment>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
