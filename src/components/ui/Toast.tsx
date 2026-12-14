import { CheckCircle, Info, Warning, X } from '@phosphor-icons/react'
import { create } from 'zustand'
import { createPortal } from 'react-dom'
import { useT } from '@/i18n'
import { newId } from '@/utils/id'
import { cn } from '@/utils/cn'

/**
 * Toast notifications.
 *
 * A plain store rather than a context provider so non-React code — repository
 * callers, import/export routines — can report success or failure without a hook.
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
}

interface ToastState {
  toasts: Toast[]
  push: (message: string, tone?: ToastTone, duration?: number, action?: ToastAction) => string
  dismiss: (id: string) => void
}

export const useToastStore = create<ToastState>()((set) => ({
  toasts: [],
  push(message, tone = 'info', duration = tone === 'error' ? 6000 : 3800, action?: ToastAction) {
    const id = newId()
    set((s) => ({ toasts: [...s.toasts, { id, tone, message, duration, action }] }))
    if (duration > 0) {
      window.setTimeout(() => {
        set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }))
      }, duration)
    }
    return id
  },
  dismiss(id) {
    set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }))
  },
}))

export const toast = {
  success: (message: string, action?: ToastAction) =>
    useToastStore.getState().push(message, 'success', action ? 5000 : 3200, action),
  error: (message: string, action?: ToastAction) =>
    useToastStore.getState().push(message, 'error', 6000, action),
  info: (message: string, action?: ToastAction) =>
    useToastStore.getState().push(message, 'info', 3200, action),
}

const TONE: Record<ToastTone, { class: string; iconClass: string; icon: typeof CheckCircle }> = {
  success: {
    class: 'border-emerald-500/35 text-emerald-800 dark:text-emerald-200',
    iconClass: 'text-emerald-600 dark:text-emerald-400',
    icon: CheckCircle,
  },
  error: {
    class: 'border-rose-500/35 text-rose-800 dark:text-rose-200',
    iconClass: 'text-rose-600 dark:text-rose-400',
    icon: Warning,
  },
  info: {
    class: 'text-popover-foreground',
    iconClass: 'text-accent',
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
      className="pointer-events-none fixed end-4 bottom-4 z-[60] flex w-80 flex-col gap-2"
    >
      {toasts.map((item) => {
        const tone = TONE[item.tone]
        const Icon = tone.icon
        return (
          <div
            key={item.id}
            className={cn(
              'liquid-glass-elevated pointer-events-auto flex items-start gap-2.5 rounded-3xl px-4 py-3 text-sm',
              tone.class,
            )}
          >
            <Icon weight="duotone" className={cn('mt-0.5 size-4.5 shrink-0', tone.iconClass)} />
            <div className="flex min-w-0 flex-1 items-center justify-between gap-2">
              <span className="min-w-0 break-words leading-snug">{item.message}</span>
              {item.action ? (
                <button
                  type="button"
                  onClick={() => {
                    item.action?.onClick()
                    dismiss(item.id)
                  }}
                  className="shrink-0 cursor-pointer rounded-full px-2 py-0.5 text-xs font-semibold underline underline-offset-2 transition-opacity hover:opacity-80"
                >
                  {item.action.label}
                </button>
              ) : null}
            </div>
            <button
              type="button"
              aria-label={t('cClose')}
              onClick={() => dismiss(item.id)}
              className="shrink-0 cursor-pointer rounded-full p-0.5 opacity-65 transition-all hover:bg-muted/60 hover:opacity-100"
            >
              <X weight="regular" className="size-3.5" />
            </button>
          </div>
        )
      })}
    </div>,
    document.body,
  )
}
