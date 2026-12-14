import { CaretUpDown, Check, Plus } from '@phosphor-icons/react'
import { useState } from 'react'
import { Button, Input, Menu, Modal, toast } from '@/components/ui'
import { useT } from '@/i18n'
import { useWorkspaceStore } from '@/stores/workspace'
import { cn } from '@/utils/cn'

/** Workspace picker capsule in the top header bar, plus workspace creation. */
export function WorkspaceSwitcher({ className }: { className?: string }) {
  const t = useT()
  const workspaces = useWorkspaceStore((s) => s.workspaces)
  const activeId = useWorkspaceStore((s) => s.activeId)
  const setActive = useWorkspaceStore((s) => s.setActive)
  const createWorkspace = useWorkspaceStore((s) => s.createWorkspace)

  const [creating, setCreating] = useState(false)
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)

  const active = workspaces.find((w) => w.id === activeId)

  async function create() {
    const trimmed = name.trim()
    if (!trimmed) return
    setBusy(true)
    try {
      await createWorkspace({ name: trimmed })
      toast.success(t('wsCreated', { name: trimmed }))
      setCreating(false)
      setName('')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <Menu
        align="left"
        className={cn('min-w-0', className)}
        trigger={
          <button
            type="button"
            className="liquid-glass-pill flex h-9 max-w-52 cursor-pointer items-center gap-2 rounded-full ps-1.5 pe-3 text-start transition-all duration-150 hover:bg-white/85 dark:hover:bg-white/14"
          >
            <span
              className="flex size-6 shrink-0 items-center justify-center rounded-full text-[11px] font-bold text-white shadow-xs"
              style={{ backgroundColor: active?.color ?? '#8499C6' }}
            >
              {(active?.name ?? '?').charAt(0).toUpperCase()}
            </span>
            <span className="min-w-0 flex-1 truncate text-xs font-semibold text-foreground sm:text-sm">
              {active?.name ?? '—'}
            </span>
            {active?.isDemo ? (
              <span className="hidden rounded-full bg-accent/12 px-1.5 py-0.5 text-[10px] font-medium text-accent sm:inline">
                {t('wsDemoData')}
              </span>
            ) : null}
            <CaretUpDown weight="regular" className="size-3.5 shrink-0 text-muted-foreground" />
          </button>
        }
        items={[
          ...workspaces.map((workspace) => ({
            label: (
              <span className="flex items-center gap-2">
                <span
                  className="size-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: workspace.color }}
                />
                <span className={cn('truncate', workspace.id === activeId && 'font-semibold')}>
                  {workspace.name}
                </span>
                {workspace.id === activeId ? (
                  <Check weight="bold" className="ms-auto size-3.5 text-accent" />
                ) : null}
              </span>
            ),
            onSelect: () => void setActive(workspace.id),
          })),
          {
            label: t('wsNewDots'),
            icon: <Plus weight="regular" className="size-3.5" />,
            separated: true,
            onSelect: () => setCreating(true),
          },
        ]}
      />

      <Modal
        open={creating}
        onClose={() => setCreating(false)}
        title={t('wsNewTitle')}
        description={t('wsNewDesc')}
        size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={() => setCreating(false)}>
              {t('cCancel')}
            </Button>
            <Button variant="primary" onClick={() => void create()} disabled={busy || !name.trim()}>
              {t('cCreate')}
            </Button>
          </>
        }
      >
        <Input
          autoFocus
          placeholder={t('wsNamePlaceholder')}
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void create()
          }}
        />
      </Modal>
    </>
  )
}
