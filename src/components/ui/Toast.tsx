import { CheckCircle, Info, Warning, X } from '@phosphor-icons/react'
import { create } from 'zustand'
import { createPortal } from 'react-dom'
import { useT } from '@/i18n'
import { newId } from '@/utils/id'
import { cn } from '@/utils/cn'

/**
 * Toast notifications (toastification-style).
 *
 * A plain store rather than a context provider so non-React code — repository
 * callers, import/export routines — can report success or failure without a hook.
 * Each toast slides up from the bottom, drains a tone-matched countdown bar
 * over its exact duration, stacks upward when multiple arrive, and animates out.
 */

export type ToastTone = 'success' | 'error' | 'info'

export interface ToastAction {
  label: string
  onClick: () => void
}

export interface Toast {
  id: string
  tone: ToastTone
  message: string
  /** Milliseconds before auto-dismissal; `0` keeps it until dismissed. */
  duration: number
  action?: ToastAction
  /** True while playing the exit animation prior to removal. */
  exiting?: boolean
}

const TOAST_EXIT_MS = 240
const activeTimers = new Map<string, number>()

function clearToastTimer(id: string) {
  const timer = activeTimers.get(id)
  if (timer !== undefined) {
    window.clearTimeout(timer)
    activeTimers.delete(id)
  }
}

interface ToastState {
  toasts: Toast[]
  push: (message: string, tone?: ToastTone, duration?: number, action?: ToastAction) => string
  dismiss: (id: string) => void
}

export const useToastStore = create<ToastState>()((set, get) => ({
  toasts: [],
  push(message, tone = 'info', duration = tone === 'error' ? 6000 : 3800, action?: ToastAction) {
    const id = newId()
    set((s) => ({ toasts: [...s.toasts, { id, tone, message, duration, action, exiting: false }] }))
    if (duration > 0) {
      const timer = window.setTimeout(() => {
        activeTimers.delete(id)
        get().dismiss(id)
      }, duration)
      activeTimers.set(id, timer)
    }
    return id
  },
  dismiss(id) {
    clearToastTimer(id)
    const target = get().toasts.find((item) => item.id === id)
    if (!target || target.exiting) return

    set((s) => ({
      toasts: s.toasts.map((item) => (item.id === id ? { ...item, exiting: true } : item)),
    }))

    const exitTimer = window.setTimeout(() => {
      activeTimers.delete(id)
      set((s) => ({ toasts: s.toasts.filter((item) => item.id !== id) }))
    }, TOAST_EXIT_MS)
    activeTimers.set(id, exitTimer)
  },
}))

export const toast = {
  success: (message: string, action?: ToastAction) =>
    useToastStore.getState().push(message, 'success', action ? 5000 : 3800, action),
  error: (message: string, action?: ToastAction) =>
    useToastStore.getState().push(message, 'error', 6000, action),
  info: (message: string, action?: ToastAction) =>
    useToastStore.getState().push(message, 'info', 3800, action),
}

const TONE: Record<
  ToastTone,
  {
    class: string
    iconWrapClass: string
    iconClass: string
    barClass: string
    actionClass: string
    icon: typeof CheckCircle
  }
> = {
  success: {
    class: 'border-emerald-500/35 text-emerald-900 dark:text-emerald-100',
    iconWrapClass: 'bg-emerald-500/15 text-emerald-600 dark:bg-emerald-400/20 dark:text-emerald-300',
    iconClass: 'text-emerald-600 dark:text-emerald-300',
    barClass: 'bg-emerald-500 dark:bg-emerald-400',
    actionClass: 'bg-emerald-500/15 text-emerald-700 hover:bg-emerald-500/25 dark:text-emerald-300',
    icon: CheckCircle,
  },
  error: {
    class: 'border-rose-500/35 text-rose-900 dark:text-rose-100',
    iconWrapClass: 'bg-rose-500/15 text-rose-600 dark:bg-rose-400/20 dark:text-rose-300',
    iconClass: 'text-rose-600 dark:text-rose-300',
    barClass: 'bg-rose-500 dark:bg-rose-400',
    actionClass: 'bg-rose-500/15 text-rose-700 hover:bg-rose-500/25 dark:text-rose-300',
    icon: Warning,
  },
  info: {
    class: 'border-accent/30 text-popover-foreground',
    iconWrapClass: 'bg-accent/15 text-accent',
    iconClass: 'text-accent',
    barClass: 'bg-accent',
    actionClass: 'bg-accent/15 text-accent hover:bg-accent/25',
    icon: Info,
  },
}

export function Toaster() {
  const t = useT()
  const toasts = useToastStore((s) => s.toasts)
  const dismiss = useToastStore((s) => s.dismiss)

  if (toasts.length === 0) return null

  return createPortal(
    <div
      aria-live="polite"
      className="pointer-events-none fixed end-4 bottom-4 z-[60] flex w-88 max-w-[calc(100vw-2rem)] flex-col gap-2.5"
    >
      {toasts.map((item) => {
        const tone = TONE[item.tone]
        const Icon = tone.icon
        return (
          <div
            key={item.id}
            role="status"
            data-toast-state={item.exiting ? 'exiting' : 'open'}
            className={cn(
              'liquid-glass-elevated pointer-events-auto relative overflow-hidden rounded-2xl shadow-lg',
              item.exiting
                ? 'animate-[toastExit_240ms_cubic-bezier(0.4,0,1,1)_forwards]'
                : 'animate-[toastEnter_280ms_cubic-bezier(0.22,1,0.36,1)]',
              tone.class,
            )}
          >
            <div className="flex items-center gap-3 px-3.5 py-3 text-sm">
              <span
                className={cn(
                  'flex size-8 shrink-0 items-center justify-center rounded-xl',
                  tone.iconWrapClass,
                )}
              >
                <Icon weight="duotone" className={cn('size-4.5', tone.iconClass)} />
              </span>

              <div className="flex min-w-0 flex-1 items-center justify-between gap-2">
                <span className="min-w-0 break-words text-[13px] font-medium leading-snug">
                  {item.message}
                </span>
                {item.action ? (
                  <button
                    type="button"
                    onClick={() => {
                      item.action?.onClick()
                      dismiss(item.id)
                    }}
                    className={cn(
                      'shrink-0 cursor-pointer rounded-full px-2.5 py-1 text-xs font-semibold transition-colors',
                      tone.actionClass,
                    )}
                  >
                    {item.action.label}
                  </button>
                ) : null}
              </div>

              <button
                type="button"
                aria-label={t('cClose')}
                onClick={() => dismiss(item.id)}
                className="shrink-0 cursor-pointer rounded-full p-1 opacity-60 transition-all hover:bg-muted/70 hover:opacity-100"
              >
                <X weight="regular" className="size-3.5" />
              </button>
            </div>

            {item.duration > 0 ? (
              <div className="h-[3px] w-full bg-black/5 dark:bg-white/10">
                <div
                  data-testid="toast-progress"
                  style={{
                    animationName: 'toastCountdown',
                    animationDuration: `${item.duration}ms`,
                    animationTimingFunction: 'linear',
                    animationFillMode: 'forwards',
                  }}
                  className={cn('h-full w-full origin-left rtl:origin-right', tone.barClass)}
                />
              </div>
            ) : null}
          </div>
        )
      })}
    </div>,
    document.body,
  )
}
