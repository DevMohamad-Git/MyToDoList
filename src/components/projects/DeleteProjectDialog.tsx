import { useEffect, useState } from 'react'
import { Checkbox, ConfirmDialog, toast } from '@/components/ui'
import { useT } from '@/i18n'
import { projectRepo } from '@/storage/projectRepo'
import type { Project } from '@/types'

/**
 * Shared confirmation dialog for deleting a project.
 *
 * When the project has attached tasks, offers an opt-in (default-off) checkbox
 * to delete those tasks along with the project instead of detaching them.
 * Also reports associated finance records and project attachments that will
 * be removed atomically.
 */
export function DeleteProjectDialog({
  project,
  taskCount,
  open,
  onClose,
  onDeleted,
}: {
  project: Project | null
  taskCount: number
  open: boolean
  onClose: () => void
  onDeleted?: () => void
}) {
  const t = useT()
  const [deleteTasks, setDeleteTasks] = useState(false)
  const [busy, setBusy] = useState(false)
  const [impact, setImpact] = useState<{
    tasks: number
    attachments: number
    timeEntries: number
    installments: number
    expenses: number
    links: number
    notes: number
  } | null>(null)

  // Always reset checkbox state and load impact when the dialog opens or closes.
  useEffect(() => {
    setDeleteTasks(false)
    if (!open || !project) {
      setBusy(false)
      setImpact(null)
      return
    }
    let cancelled = false
    void projectRepo
      .deletionImpact(project.id)
      .then((res) => {
        if (!cancelled) setImpact(res)
      })
      .catch(() => {
        if (!cancelled) setImpact(null)
      })
    return () => {
      cancelled = true
    }
  }, [open, project])

  function handleClose() {
    if (busy) return
    setDeleteTasks(false)
    onClose()
  }

  async function handleConfirm() {
    if (!project || busy) return
    setBusy(true)
    try {
      const shouldDeleteTasks = taskCount > 0 && deleteTasks
      await projectRepo.remove(project.id, { deleteTasks: shouldDeleteTasks })
      toast.success(
        shouldDeleteTasks
          ? t('projectsToastDeletedWithTasks', { name: project.name, count: taskCount })
          : t('projectsToastDeleted', { name: project.name }),
      )
      setDeleteTasks(false)
      onClose()
      onDeleted?.()
    } catch (error) {
      toast.error((error as Error).message || t('projectsToastDeleteError'))
    } finally {
      setBusy(false)
    }
  }

  const impactParts: string[] = []
  if (impact && impact.installments > 0) {
    impactParts.push(t('projectsDeleteImpactInstallments', { n: impact.installments }))
  }
  if (impact && impact.expenses > 0) {
    impactParts.push(t('projectsDeleteImpactExpenses', { n: impact.expenses }))
  }
  if (impact && impact.links > 0) {
    impactParts.push(t('projectsDeleteImpactLinks', { n: impact.links }))
  }
  if (impact && impact.notes > 0) {
    impactParts.push(t('projectsDeleteImpactNotes', { n: impact.notes }))
  }
  if (impact && impact.attachments > 0) {
    impactParts.push(t('projectsDeleteImpactAttachments', { n: impact.attachments }))
  }

  const hasExtraImpact = impactParts.length > 0

  const message = !project ? null : taskCount > 0 || hasExtraImpact ? (
    <div className="space-y-3">
      <p>
        {taskCount > 0
          ? t('projectsDeleteConfirmBaseMsg', { name: project.name })
          : t('projectsDeleteConfirmMsg', { name: project.name })}
      </p>
      {hasExtraImpact ? (
        <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
          {t('projectsDeleteImpactSummary', { items: impactParts.join('، ') })}
        </p>
      ) : null}
      {taskCount > 0 ? (
        <div className="rounded-lg border border-border bg-muted/40 p-3">
          <Checkbox
            checked={deleteTasks}
            disabled={busy}
            onChange={(e) => setDeleteTasks(e.target.checked)}
            label={
              <span className="font-medium text-foreground">
                {t('projectsDeleteTasksCheckbox', { count: taskCount })}
              </span>
            }
          />
          <p className="mt-1.5 ps-6 text-xs leading-relaxed text-muted-foreground">
            {t('projectsDeleteTasksHint')}
          </p>
        </div>
      ) : null}
    </div>
  ) : (
    t('projectsDeleteConfirmMsg', { name: project.name })
  )

  return (
    <ConfirmDialog
      open={open}
      onClose={handleClose}
      onConfirm={handleConfirm}
      title={t('projectsDeleteProject')}
      confirmLabel={t('cDelete')}
      cancelLabel={t('cCancel')}
      busy={busy}
      message={message}
    />
  )
}
