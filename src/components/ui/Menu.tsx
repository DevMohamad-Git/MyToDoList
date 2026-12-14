import type { ReactNode } from 'react'
import { useEffect, useRef, useState } from 'react'
import { cn } from '@/utils/cn'

export interface MenuItem {
  label: ReactNode
  onSelect: () => void
  icon?: ReactNode
  danger?: boolean
  disabled?: boolean
  /** Renders a divider above this item. */
  separated?: boolean
}

/**
 * Lightweight dropdown menu. Closes on outside click, Escape, and after a
 * selection. Anchored to the trigger; flips to the left edge by default because
 * these live at the right end of rows and cards.
 */
export function Menu({
  trigger,
  items,
  align = 'right',
  side = 'bottom',
  className,
  menuClassName,
}: {
  trigger: ReactNode
  items: MenuItem[]
  align?: 'left' | 'right'
  side?: 'bottom' | 'top'
  className?: string
  menuClassName?: string
}) {
  const [open, setOpen] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: MouseEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  return (
    <div ref={containerRef} className={cn('relative', className)}>
      <div onClick={() => setOpen((v) => !v)}>{trigger}</div>
      {open ? (
        <div
          role="menu"
          className={cn(
            'liquid-glass-elevated absolute z-50 min-w-44 overflow-hidden rounded-3xl p-1.5',
            side === 'top' ? 'bottom-full mb-2' : 'top-full mt-1.5',
            align === 'right' ? 'end-0' : 'start-0',
            menuClassName,
          )}
        >
          {items.map((item, index) => (
            <div key={index}>
              {item.separated ? <div className="my-1.5 h-px bg-border/60" /> : null}
              <button
                type="button"
                role="menuitem"
                disabled={item.disabled}
                onClick={() => {
                  setOpen(false)
                  item.onSelect()
                }}
                className={cn(
                  'flex w-full cursor-pointer items-center gap-2 rounded-2xl px-3 py-2 text-start text-sm transition-colors',
                  'disabled:pointer-events-none disabled:opacity-40',
                  item.danger
                    ? 'text-rose-600 hover:bg-rose-500/12 dark:text-rose-400'
                    : 'text-popover-foreground hover:bg-muted/70',
                )}
              >
                {item.icon ? <span className="shrink-0">{item.icon}</span> : null}
                <span className="truncate">{item.label}</span>
              </button>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  )
}

export interface TabDef<T extends string> {
  value: T
  label: ReactNode
  count?: number
}

/** Capsule tab bar. Horizontally scrollable so it survives narrow viewports. */
export function Tabs<T extends string>({
  value,
  tabs,
  onChange,
  className,
}: {
  value: T
  tabs: TabDef<T>[]
  onChange: (value: T) => void
  className?: string
}) {
  return (
    <div
      className={cn(
        'no-scrollbar flex gap-1 overflow-x-auto rounded-full border border-border/60 bg-muted/45 p-1 backdrop-blur-xs',
        className,
      )}
    >
      {tabs.map((tab) => (
        <button
          key={tab.value}
          type="button"
          role="tab"
          aria-selected={value === tab.value}
          onClick={() => onChange(tab.value)}
          className={cn(
            'flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-3.5 py-1.5 text-sm font-medium transition-all duration-150',
            value === tab.value
              ? 'bg-card text-foreground shadow-sm ring-1 ring-black/5 dark:bg-white/15 dark:text-white dark:ring-white/12'
              : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {tab.label}
          {tab.count != null ? (
            <span className="rounded-full bg-muted/80 px-1.5 py-0.5 text-[11px] leading-none tabular-nums text-muted-foreground">
              {tab.count}
            </span>
          ) : null}
        </button>
      ))}
    </div>
  )
}
