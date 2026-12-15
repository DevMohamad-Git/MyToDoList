import { X } from '@phosphor-icons/react'
import type { ReactNode } from 'react'
import { useCallback, useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { Button } from '@/components/ui/Button'
import { t } from '@/i18n'
import { cn } from '@/utils/cn'

export type ModalSize = 'sm' | 'md' | 'lg' | 'xl'

const SIZE: Record<ModalSize, string> = {
  sm: 'max-w-sm',
  md: 'max-w-lg',
  lg: 'max-w-2xl',
  xl: 'max-w-4xl',
}

/**
 * Modal dialog rendered into a portal.
 *
 * Handles the three things a dialog must get right to be usable: Escape closes,
 * the backdrop closes, and focus moves inside on open so keyboard users are not
 * left behind the overlay.
 */
export function Modal({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  size = 'md',
  className,
}: {
  open: boolean
  onClose: () => void
  title?: ReactNode
  description?: ReactNode
  children: ReactNode
  footer?: ReactNode
  size?: ModalSize
  className?: string
}) {
  const panelRef = useRef<HTMLDivElement>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        event.stopPropagation()
        onCloseRef.current()
      }
    }
    document.addEventListener('keydown', onKeyDown)

    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'

    // Focus the first form control (preserving any autoFocus inside the body)
    // and never stealing focus onto the header close button on re-renders.
    const panel = panelRef.current
    if (panel) {
      const active = document.activeElement as HTMLElement | null
      const alreadyInsideBody =
        active != null && panel.contains(active) && !active.hasAttribute('data-modal-close')
      if (!alreadyInsideBody) {
        const focusTarget =
          panel.querySelector<HTMLElement>(
            'input:not([type=hidden]):not([disabled]), textarea:not([disabled]), select:not([disabled])',
          ) ??
          panel.querySelector<HTMLElement>('button:not([data-modal-close]):not([disabled])') ??
          panel.querySelector<HTMLElement>('button:not([disabled])')
        focusTarget?.focus()
      }
    }

    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.body.style.overflow = previousOverflow
    }
  }, [open])

  if (!open) return null

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/45 p-4 pt-[8vh] backdrop-blur-sm"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onCloseRef.current()
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={typeof title === 'string' ? title : undefined}
        className={cn(
          'liquid-glass-elevated w-full rounded-3xl',
          SIZE[size],
          className,
        )}
      >
        {title ? (
          <div className="flex items-start justify-between gap-3 border-b border-border/50 px-5 py-4">
            <div className="min-w-0">
              <h2 className="truncate text-sm font-semibold">{title}</h2>
              {description ? (
                <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>
              ) : null}
            </div>
            <Button
              variant="ghost"
              size="icon-sm"
              data-modal-close="true"
              aria-label={t('cClose')}
              onClick={() => onCloseRef.current()}
            >
              <X weight="regular" className="size-4" />
            </Button>
          </div>
        ) : null}

        <div className="px-5 py-4">{children}</div>

        {footer ? (
          <div className="flex items-center justify-end gap-2 border-t border-border/50 px-5 py-3.5">
            {footer}
          </div>
        ) : null}
      </div>
    </div>,
    document.body,
  )
}

/**
 * Destructive-action confirmation. Every irreversible operation in the app routes
 * through this rather than `window.confirm`, so the impact can be spelled out.
 */
export function ConfirmDialog({
  open,
  onClose,
  onConfirm,
  title,
  message,
  confirmLabel = 'Delete',
  cancelLabel = 'Cancel',
  destructive = true,
  busy = false,
}: {
  open: boolean
  onClose: () => void
  onConfirm: () => void | Promise<void>
  title: string
  message: ReactNode
  confirmLabel?: string
  cancelLabel?: string
  destructive?: boolean
  busy?: boolean
}) {
  const confirm = useCallback(async () => {
    await onConfirm()
  }, [onConfirm])

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            {cancelLabel}
          </Button>
          <Button variant={destructive ? 'danger' : 'primary'} onClick={confirm} disabled={busy}>
            {busy ? t('cWorking') : confirmLabel}
          </Button>
        </>
      }
    >
      <div className="text-sm leading-relaxed text-muted-foreground">{message}</div>
    </Modal>
  )
}
