import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { cn } from '@/utils/cn'

export type ButtonVariant = 'primary' | 'secondary' | 'outline' | 'ghost' | 'danger' | 'subtle'
export type ButtonSize = 'sm' | 'md' | 'lg' | 'icon' | 'icon-sm'

const VARIANT: Record<ButtonVariant, string> = {
  primary:
    'bg-accent text-accent-foreground shadow-[inset_0_1px_0_rgba(255,255,255,0.28),0_4px_14px_-4px_rgba(28,29,34,0.24)] hover:brightness-110',
  secondary:
    'liquid-glass-pill text-foreground hover:bg-white/85 dark:hover:bg-white/14',
  outline:
    'border border-border/80 bg-white/40 text-foreground backdrop-blur-xs hover:bg-muted/65 dark:bg-white/[0.04] dark:hover:bg-white/[0.1]',
  ghost: 'bg-transparent text-foreground hover:bg-muted/65',
  danger:
    'bg-rose-600 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_4px_14px_-4px_rgba(225,29,72,0.38)] hover:bg-rose-500',
  subtle:
    'bg-muted/55 text-muted-foreground hover:bg-muted/85 hover:text-foreground',
}

const SIZE: Record<ButtonSize, string> = {
  sm: 'h-8 px-3.5 text-xs gap-1.5',
  md: 'h-9 px-4 text-sm gap-2',
  lg: 'h-11 px-6 text-sm gap-2',
  icon: 'h-9 w-9 justify-center',
  'icon-sm': 'h-7 w-7 justify-center',
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant
  size?: ButtonSize
  children?: ReactNode
}

export function Button({
  variant = 'secondary',
  size = 'md',
  className,
  type = 'button',
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      className={cn(
        'inline-flex shrink-0 cursor-pointer items-center justify-center rounded-full font-medium transition-all duration-150 select-none',
        'active:scale-[0.98] disabled:pointer-events-none disabled:opacity-50',
        VARIANT[variant],
        SIZE[size],
        className,
      )}
      {...props}
    />
  )
}

/** Segmented control used for view switchers (month/week/day, ranges, …). */
export function SegmentedControl<T extends string>({
  value,
  options,
  onChange,
  className,
  size = 'sm',
}: {
  value: T
  options: { value: T; label: ReactNode; title?: string }[]
  onChange: (value: T) => void
  className?: string
  size?: 'sm' | 'md'
}) {
  return (
    <div className={cn('liquid-glass-pill inline-flex items-center gap-0.5 rounded-full p-1', className)}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          title={option.title}
          aria-pressed={value === option.value}
          onClick={() => onChange(option.value)}
          className={cn(
            'cursor-pointer rounded-full font-medium transition-all duration-150 select-none',
            size === 'sm' ? 'px-3 py-1 text-xs' : 'px-3.5 py-1.5 text-sm',
            value === option.value
              ? 'bg-card text-foreground shadow-sm ring-1 ring-black/5 dark:bg-white/15 dark:text-white dark:ring-white/12'
              : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}

/** Small icon-only action that only reveals itself on row hover. */
export function IconButton({
  label,
  className,
  children,
  ...props
}: ButtonProps & { label: string }) {
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      aria-label={label}
      title={label}
      className={cn('text-muted-foreground hover:text-foreground', className)}
      {...props}
    >
      {children}
    </Button>
  )
}
