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

  // Always reset checkbox state when the dialog opens or closes.
  useEffect(() => {
    setDeleteTasks(false)
    if (!open) setBusy(false)
  }, [open, project?.id])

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

  const message = !project ? null : taskCount > 0 ? (
    <div className="space-y-3">
      <p>{t('projectsDeleteConfirmBaseMsg', { name: project.name })}</p>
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
