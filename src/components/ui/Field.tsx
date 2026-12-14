import { CaretDown } from '@phosphor-icons/react'
import type {
  InputHTMLAttributes,
  ReactNode,
  SelectHTMLAttributes,
  TextareaHTMLAttributes,
} from 'react'
import { useId } from 'react'
import { cn } from '@/utils/cn'

const CONTROL =
  'w-full rounded-2xl border border-border/75 bg-white/60 dark:bg-white/[0.06] px-3.5 text-sm text-foreground backdrop-blur-xs transition-all duration-150 ' +
  'placeholder:text-muted-foreground/70 focus:border-accent focus:bg-white/85 dark:focus:bg-white/[0.1] focus:ring-3 focus:ring-accent/20 focus:outline-none ' +
  'disabled:cursor-not-allowed disabled:opacity-50'

/** Label + control + hint/error wrapper. Wires `htmlFor` automatically. */
export function Field({
  label,
  hint,
  error,
  required,
  children,
  className,
  htmlFor,
}: {
  label?: ReactNode
  hint?: ReactNode
  error?: ReactNode
  required?: boolean
  children: ReactNode
  className?: string
  htmlFor?: string
}) {
  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      {label ? (
        <label htmlFor={htmlFor} className="text-xs font-medium text-muted-foreground">
          {label}
          {required ? <span className="ms-0.5 text-rose-500 dark:text-rose-400">*</span> : null}
        </label>
      ) : null}
      {children}
      {error ? (
        <p className="text-xs text-rose-600 dark:text-rose-400">{error}</p>
      ) : hint ? (
        <p className="text-xs text-muted-foreground">{hint}</p>
      ) : null}
    </div>
  )
}

export function Input({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={cn(CONTROL, 'h-9', className)} {...props} />
}

export function Textarea({ className, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={cn(CONTROL, 'min-h-20 resize-y py-2.5 leading-relaxed', className)} {...props} />
}

export function Select({
  className,
  controlClassName,
  children,
  ...props
}: SelectHTMLAttributes<HTMLSelectElement> & { controlClassName?: string }) {
  return (
    <div className={cn('relative inline-flex h-9 w-full items-center', className)}>
      <select
        className={cn(
          CONTROL,
          'h-full w-full cursor-pointer appearance-none pe-8 text-[length:inherit]',
          controlClassName,
        )}
        {...props}
      >
        {children}
      </select>
      <CaretDown
        weight="regular"
        aria-hidden="true"
        className="pointer-events-none absolute end-2.5 size-3.5 text-muted-foreground"
      />
    </div>
  )
}

/** Select bound to a list of options; keeps call sites free of <option> noise. */
export function OptionSelect<T extends string>({
  value,
  options,
  onChange,
  className,
  placeholder,
  ...rest
}: {
  value: T | ''
  options: readonly { value: T; label: string }[]
  onChange: (value: T) => void
  placeholder?: string
} & Omit<SelectHTMLAttributes<HTMLSelectElement>, 'value' | 'onChange' | 'children'>) {
  return (
    <Select
      value={value}
      onChange={(e) => onChange(e.target.value as T)}
      className={className}
      {...rest}
    >
      {placeholder ? <option value="">{placeholder}</option> : null}
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </Select>
  )
}

export function Checkbox({
  label,
  className,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { label?: ReactNode }) {
  const id = useId()
  const inputId = props.id ?? id
  return (
    <div className={cn('flex items-center gap-2', className)}>
      <input
        id={inputId}
        type="checkbox"
        className="size-4 shrink-0 cursor-pointer rounded-md border-input accent-[var(--color-accent)] focus-visible:ring-2 focus-visible:ring-accent/30"
        {...props}
      />
      {label ? (
        <label htmlFor={inputId} className="cursor-pointer text-sm select-none">
          {label}
        </label>
      ) : null}
    </div>
  )
}

/** Accessible on/off switch for settings rows. */
export function Toggle({
  checked,
  onChange,
  label,
  description,
  icon,
  disabled,
  className,
}: {
  checked: boolean
  onChange: (checked: boolean) => void
  label: ReactNode
  description?: ReactNode
  icon?: ReactNode
  disabled?: boolean
  className?: string
}) {
  return (
    <div className={cn('flex items-center justify-between gap-3 py-1', className)}>
      <div className="flex min-w-0 flex-1 items-start gap-2.5">
        {icon ? <span className="mt-0.5 shrink-0 text-muted-foreground">{icon}</span> : null}
        <div className="min-w-0">
          <div className="text-sm font-medium leading-snug">{label}</div>
          {description ? (
            <div className="mt-0.5 text-xs leading-normal text-muted-foreground">{description}</div>
          ) : null}
        </div>
      </div>
      <button
        type="button"
        role="switch"
        dir="ltr"
        aria-checked={checked}
        aria-label={typeof label === 'string' ? label : undefined}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cn(
          'relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:ring-offset-2 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50',
          checked ? 'bg-accent shadow-inner' : 'bg-muted-foreground/25 dark:bg-white/15',
        )}
      >
        <span
          className={cn(
            'pointer-events-none inline-block size-5 rounded-full bg-white shadow-sm ring-0 transition-transform duration-200 ease-in-out',
            checked ? 'translate-x-5' : 'translate-x-0',
          )}
        />
      </button>
    </div>
  )
}

/** Range slider with a live numeric readout; used by the scoring-weight editor. */
export function Slider({
  value,
  min,
  max,
  step = 1,
  onChange,
  label,
  suffix,
  className,
}: {
  value: number
  min: number
  max: number
  step?: number
  onChange: (value: number) => void
  label?: ReactNode
  suffix?: string
  className?: string
}) {
  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      {label ? (
        <div className="flex items-baseline justify-between gap-2 text-xs">
          <span className="text-muted-foreground">{label}</span>
          <span className="font-medium tabular-nums">
            {value}
            {suffix}
          </span>
        </div>
      ) : null}
      <input
        type="range"
        value={value}
        min={min}
        max={max}
        step={step}
        onChange={(e) => onChange(Number(e.target.value))}
        className="h-2 w-full cursor-pointer appearance-none rounded-full bg-muted/80 accent-[var(--color-accent)]"
      />
    </div>
  )
}
