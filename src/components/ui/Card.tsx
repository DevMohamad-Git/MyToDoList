import { forwardRef, type HTMLAttributes, type ReactNode } from 'react'
import { cn } from '@/utils/cn'

export type CardVariant = 'default' | 'glass' | 'dark' | 'accent' | 'subtle'

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  variant?: CardVariant
}

const CARD_VARIANT: Record<CardVariant, string> = {
  default: 'liquid-glass text-card-foreground',
  glass: 'liquid-glass text-card-foreground',
  dark: 'liquid-glass-dark',
  accent:
    'liquid-glass border-[#8499C6]/35 bg-[#8499C6]/18 text-foreground dark:border-[#8499C6]/35 dark:bg-[#8499C6]/20',
  subtle: 'border border-border/60 bg-muted/40 text-card-foreground backdrop-blur-xs',
}

export const Card = forwardRef<HTMLDivElement, CardProps>(
  ({ className, variant = 'default', ...props }, ref) => {
    return (
      <div
        ref={ref}
        className={cn(
          'rounded-3xl transition-all duration-200',
          CARD_VARIANT[variant],
          className,
        )}
        {...props}
      />
    )
  },
)
Card.displayName = 'Card'

export function CardHeader({
  title,
  description,
  actions,
  icon,
  className,
}: {
  title: ReactNode
  description?: ReactNode
  actions?: ReactNode
  icon?: ReactNode
  className?: string
}) {
  return (
    <div className={cn('flex items-start justify-between gap-3 border-b border-border/60 p-4', className)}>
      <div className="flex min-w-0 flex-1 items-start gap-2.5">
        {icon ? <span className="mt-0.5 shrink-0 text-muted-foreground">{icon}</span> : null}
        <div className="min-w-0">
          <h2 className="text-sm font-semibold">{title}</h2>
          {description ? (
            <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{description}</p>
          ) : null}
        </div>
      </div>
      {actions ? <div className="flex shrink-0 items-center gap-1.5">{actions}</div> : null}
    </div>
  )
}

export function CardBody({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('p-4', className)} {...props} />
}

/** Headline number with a label — the dashboard/analytics stat tile. */
export function StatTile({
  label,
  value,
  hint,
  icon,
  tone = 'default',
  variant = 'default',
  className,
  onClick,
  active = false,
  title,
}: {
  label: ReactNode
  value: ReactNode
  hint?: ReactNode
  icon?: ReactNode
  tone?: 'default' | 'positive' | 'warning' | 'danger' | 'accent'
  variant?: CardVariant
  className?: string
  onClick?: () => void
  active?: boolean
  title?: string
}) {
  const isDark = variant === 'dark'
  const toneClass = {
    default: isDark ? 'text-white' : 'text-foreground',
    positive: isDark ? 'text-emerald-300' : 'text-emerald-600 dark:text-emerald-400',
    warning: isDark ? 'text-amber-300' : 'text-amber-600 dark:text-amber-400',
    danger: isDark ? 'text-rose-300' : 'text-rose-600 dark:text-rose-400',
    accent: isDark ? 'text-white' : 'text-accent',
  }[tone]
  const mutedClass = isDark ? 'text-white/70' : 'text-muted-foreground'

  return (
    <Card
      variant={variant}
      onClick={onClick}
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      title={title}
      onKeyDown={
        onClick
          ? (e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                onClick()
              }
            }
          : undefined
      }
      className={cn(
        'flex h-full min-w-0 flex-col justify-between overflow-hidden p-4 transition-all duration-200',
        onClick &&
          'cursor-pointer select-none hover:-translate-y-0.5 hover:border-accent/55 hover:shadow-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent active:scale-[0.99]',
        active && 'border-accent bg-accent/8 ring-2 ring-accent shadow-sm',
        className,
      )}
    >
      <div>
        <div className="flex items-start justify-between gap-2">
          <span className={cn('min-w-0 text-xs font-medium leading-snug', mutedClass)}>
            {label}
          </span>
          {icon ? <span className={cn('shrink-0', mutedClass)}>{icon}</span> : null}
        </div>
        <div className={cn('mt-2 break-words text-xl font-semibold leading-tight sm:text-2xl', toneClass)}>
          {value}
        </div>
      </div>
      {hint ? <div className={cn('mt-2 text-xs leading-snug', mutedClass)}>{hint}</div> : null}
    </Card>
  )
}

/** Page-level heading with optional actions; used at the top of every route. */
export function PageHeader({
  title,
  description,
  actions,
  children,
}: {
  title: ReactNode
  description?: ReactNode
  actions?: ReactNode
  children?: ReactNode
}) {
  return (
    <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-xl font-bold tracking-tight sm:text-2xl">{title}</h1>
        {description ? (
          <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{description}</p>
        ) : null}
        {children}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  )
}

export function Separator({ className }: { className?: string }) {
  return <div role="separator" className={cn('h-px w-full bg-border/60', className)} />
}
