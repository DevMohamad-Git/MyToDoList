import { CheckCircle, Info, Warning, WarningOctagon, X } from '@phosphor-icons/react'
import { create } from 'zustand'
import { createPortal } from 'react-dom'
import { useT } from '@/i18n'
import { newId } from '@/utils/id'
import { cn } from '@/utils/cn'

/**
 * Toast notifications (toastification-style).
 *
 * Four clear semantic tones:
 * - success (green): completed / saved / restored
 * - info (gray / neutral): neutral status notices
 * - warning (orange): warnings & reversible destructive actions (e.g. delete with Undo)
 * - error (red): errors / blocked / forbidden actions
 */

export type ToastTone = 'success' | 'info' | 'warning' | 'error'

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
  push(message, tone = 'info', duration = tone === 'error' ? 6000 : 4500, action?: ToastAction) {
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
    useToastStore.getState().push(message, 'success', action ? 5000 : 4000, action),
  info: (message: string, action?: ToastAction) =>
    useToastStore.getState().push(message, 'info', action ? 5000 : 4000, action),
  warning: (message: string, action?: ToastAction) =>
    useToastStore.getState().push(message, 'warning', action ? 5500 : 4500, action),
  error: (message: string, action?: ToastAction) =>
    useToastStore.getState().push(message, 'error', 6000, action),
}

const TONE: Record<
  ToastTone,
  {
    cardClass: string
    iconWrapClass: string
    barTrackClass: string
    barClass: string
    actionClass: string
    icon: typeof CheckCircle
  }
> = {
  success: {
    cardClass:
      'border-emerald-300 bg-emerald-50 text-emerald-950 dark:border-emerald-500/45 dark:bg-emerald-950/95 dark:text-emerald-50',
    iconWrapClass:
      'bg-emerald-500/20 text-emerald-700 dark:bg-emerald-400/20 dark:text-emerald-300',
    barTrackClass: 'bg-emerald-500/15 dark:bg-emerald-400/15',
    barClass: 'bg-emerald-500 dark:bg-emerald-400',
    actionClass:
      'border border-emerald-400/60 bg-emerald-100 text-emerald-900 hover:bg-emerald-200 dark:border-emerald-500/40 dark:bg-emerald-900/70 dark:text-emerald-100 dark:hover:bg-emerald-800/80',
    icon: CheckCircle,
  },
  info: {
    cardClass:
      'border-slate-300 bg-slate-100 text-slate-900 dark:border-slate-600 dark:bg-slate-800/95 dark:text-slate-100',
    iconWrapClass:
      'bg-slate-500/15 text-slate-700 dark:bg-slate-400/20 dark:text-slate-200',
    barTrackClass: 'bg-slate-400/25 dark:bg-slate-600/40',
    barClass: 'bg-slate-600 dark:bg-slate-300',
    actionClass:
      'border border-slate-300 bg-white/80 text-slate-900 hover:bg-white dark:border-slate-500 dark:bg-slate-700 dark:text-slate-100 dark:hover:bg-slate-600',
    icon: Info,
  },
  warning: {
    cardClass:
      'border-orange-300 bg-orange-50 text-orange-950 dark:border-orange-500/45 dark:bg-orange-950/95 dark:text-orange-50',
    iconWrapClass:
      'bg-orange-500/20 text-orange-700 dark:bg-orange-400/20 dark:text-orange-300',
    barTrackClass: 'bg-orange-500/15 dark:bg-orange-400/15',
    barClass: 'bg-orange-500 dark:bg-orange-400',
    actionClass:
      'border border-orange-400/60 bg-orange-100 text-orange-950 hover:bg-orange-200 dark:border-orange-500/40 dark:bg-orange-900/70 dark:text-orange-100 dark:hover:bg-orange-800/80',
    icon: Warning,
  },
  error: {
    cardClass:
      'border-rose-300 bg-rose-50 text-rose-950 dark:border-rose-500/45 dark:bg-rose-950/95 dark:text-rose-50',
    iconWrapClass:
      'bg-rose-500/20 text-rose-700 dark:bg-rose-400/20 dark:text-rose-300',
    barTrackClass: 'bg-rose-500/15 dark:bg-rose-400/15',
    barClass: 'bg-rose-500 dark:bg-rose-400',
    actionClass:
      'border border-rose-400/60 bg-rose-100 text-rose-950 hover:bg-rose-200 dark:border-rose-500/40 dark:bg-rose-900/70 dark:text-rose-100 dark:hover:bg-rose-800/80',
    icon: WarningOctagon,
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
      className="pointer-events-none fixed end-4 bottom-4 z-[60] flex w-[400px] max-w-[calc(100vw-2rem)] flex-col gap-2.5"
    >
      {toasts.map((item) => {
        const tone = TONE[item.tone]
        const Icon = tone.icon
        return (
          <div
            key={item.id}
            role="status"
            data-toast-tone={item.tone}
            data-toast-state={item.exiting ? 'exiting' : 'open'}
            className={cn(
              'pointer-events-auto relative overflow-hidden rounded-2xl border shadow-xl backdrop-blur-md',
              item.exiting
                ? 'animate-[toastExit_240ms_cubic-bezier(0.4,0,1,1)_forwards]'
                : 'animate-[toastEnter_280ms_cubic-bezier(0.22,1,0.36,1)]',
              tone.cardClass,
            )}
          >
            <div className="flex items-center gap-3 px-4 py-3.5 text-sm">
              <span
                className={cn(
                  'flex size-9 shrink-0 items-center justify-center rounded-xl',
                  tone.iconWrapClass,
                )}
              >
                <Icon weight="duotone" className="size-5" />
              </span>

              <div className="flex min-w-0 flex-1 items-center justify-between gap-2.5">
                <span className="min-w-0 break-words text-sm font-semibold leading-relaxed">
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
                      'shrink-0 cursor-pointer rounded-full px-3 py-1 text-xs font-bold transition-colors',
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
                className="shrink-0 cursor-pointer rounded-full p-1 opacity-70 transition-all hover:bg-black/10 hover:opacity-100 dark:hover:bg-white/10"
              >
                <X weight="bold" className="size-3.5" />
              </button>
            </div>

            {item.duration > 0 ? (
              <div className={cn('h-1 w-full', tone.barTrackClass)}>
                <div
                  data-testid="toast-progress"
                  style={{
                    animationName: 'toastCountdown',
                    animationDuration: `${item.duration}ms`,
                    animationTimingFunction: 'linear',
                    animationFillMode: 'forwards',
                  }}
                  className={cn('h-full', tone.barClass)}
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
