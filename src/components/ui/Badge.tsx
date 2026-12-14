import type { HTMLAttributes, ReactNode } from 'react'
import {
  PRIORITY_CLASS,
  PRIORITY_DOT,
  PROJECT_STATUS_CLASS,
  TASK_STATUS_CLASS,
} from '@/config/constants'
import { priorityLabel, projectStatusLabel, t, taskStatusLabel } from '@/i18n'
import type { Priority, ProjectStatus, TaskStatus } from '@/types'
import { cn } from '@/utils/cn'

export function Badge({
  className,
  children,
  ...props
}: HTMLAttributes<HTMLSpanElement> & { children?: ReactNode }) {
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] leading-4 font-medium whitespace-nowrap transition-colors',
        'border-border/70 bg-muted/65 text-muted-foreground',
        className,
      )}
      {...props}
    >
      {children}
    </span>
  )
}

export function PriorityBadge({ priority, className }: { priority: Priority; className?: string }) {
  return (
    <Badge className={cn(PRIORITY_CLASS[priority], className)}>
      <span className={cn('size-1.5 rounded-full', PRIORITY_DOT[priority])} />
      {priorityLabel(priority)}
    </Badge>
  )
}

export function PriorityDot({ priority, className }: { priority: Priority; className?: string }) {
  return (
    <span
      title={t('prPriorityTitle', { p: priorityLabel(priority) })}
      className={cn('inline-block size-2 shrink-0 rounded-full', PRIORITY_DOT[priority], className)}
    />
  )
}

export function StatusBadge({ status, className }: { status: TaskStatus; className?: string }) {
  return <Badge className={cn(TASK_STATUS_CLASS[status], className)}>{taskStatusLabel(status)}</Badge>
}

export function ProjectStatusBadge({
  status,
  className,
}: {
  status: ProjectStatus
  className?: string
}) {
  return (
    <Badge className={cn(PROJECT_STATUS_CLASS[status], className)}>
      {projectStatusLabel(status)}
    </Badge>
  )
}

export function TagBadge({ tag, className }: { tag: string; className?: string }) {
  return <Badge className={cn('border-border/65 bg-muted/50', className)}>#{tag}</Badge>
}

/** Small coloured swatch for a project/goal/habit colour. */
export function ColorDot({
  color,
  size = 'md',
  className,
}: {
  color: string
  size?: 'sm' | 'md' | 'lg'
  className?: string
}) {
  const sizeClass = size === 'sm' ? 'size-2' : size === 'lg' ? 'size-3' : 'size-2.5'
  return (
    <span
      className={cn('inline-block shrink-0 rounded-full ring-1 ring-black/10 dark:ring-white/15', sizeClass, className)}
      style={{ backgroundColor: color }}
    />
  )
}
