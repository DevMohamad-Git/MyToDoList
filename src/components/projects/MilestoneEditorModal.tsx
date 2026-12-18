import { useEffect, useState } from 'react'
import { Trash } from '@phosphor-icons/react'
import {
  Button,
  ConfirmDialog,
  Field,
  Input,
  JalaliDatePicker,
  Modal,
  Textarea,
  toast,
} from '@/components/ui'
import { ENTITY_COLORS } from '@/config/constants'
import { useT } from '@/i18n'
import { projectRepo } from '@/storage/projectRepo'
import type { Milestone, Project } from '@/types'
import { fromDateInput, toDateInput } from '@/utils/date'
import { newId } from '@/utils/id'

/**
 * Spacious modal for creating, editing, or deleting a project milestone.
 * Preserves backward compatibility with legacy milestones lacking `description` or `color`.
 */
export function MilestoneEditorModal({
  open,
  project,
  milestone,
  onClose,
}: {
  open: boolean
  project: Project
  milestone: Milestone | null
  onClose: () => void
}) {
  const t = useT()
  const isEdit = Boolean(milestone)
  const [title, setTitle] = useState('')
  const [dueDate, setDueDate] = useState('')
  const [color, setColor] = useState(ENTITY_COLORS[0])
  const [description, setDescription] = useState('')
  const [busy, setBusy] = useState(false)
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false)

  useEffect(() => {
    if (!open) {
      setConfirmDeleteOpen(false)
      return
    }
    if (milestone) {
      setTitle(milestone.title ?? '')
      setDueDate(toDateInput(milestone.dueDate))
      setColor(milestone.color || project.color || ENTITY_COLORS[0])
      setDescription(milestone.description ?? '')
    } else {
      const existingCount = Array.isArray(project.milestones) ? project.milestones.length : 0
      setTitle('')
      setDueDate('')
      setColor(ENTITY_COLORS[existingCount % ENTITY_COLORS.length])
      setDescription('')
    }
  }, [open, milestone, project.color, project.milestones])

  async function handleSave() {
    const trimmed = title.trim()
    if (!trimmed) {
      toast.error(t('toastNeedsTitle'))
      return
    }
    setBusy(true)
    try {
      const existing = Array.isArray(project.milestones) ? project.milestones : []
      const nextDueDate = fromDateInput(dueDate)
      if (milestone) {
        const nextMilestones = existing.map((m) =>
          m.id === milestone.id
            ? {
                ...m,
                title: trimmed,
                dueDate: nextDueDate,
                color,
                description: description.trim(),
              }
            : m,
        )
        await projectRepo.setMilestones(project.id, nextMilestones)
        toast.success(t('projectDetailMilestoneUpdated'))
      } else {
        const nextMilestones: Milestone[] = [
          ...existing,
          {
            id: newId(),
            title: trimmed,
            description: description.trim(),
            color,
            completed: false,
            dueDate: nextDueDate,
            completedAt: null,
            order: existing.length,
          },
        ]
        await projectRepo.setMilestones(project.id, nextMilestones)
        toast.success(t('projectDetailMilestoneAdded'))
      }
      onClose()
    } finally {
      setBusy(false)
    }
  }

  async function handleDelete() {
    if (!milestone) return
    setBusy(true)
    try {
      const existing = Array.isArray(project.milestones) ? project.milestones : []
      const nextMilestones = existing.filter((m) => m.id !== milestone.id)
      await projectRepo.setMilestones(project.id, nextMilestones)
      toast.success(t('projectDetailMilestoneDeleted'))
      setConfirmDeleteOpen(false)
      onClose()
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        size="md"
        title={
          isEdit
            ? t('projectDetailMilestoneModalEditTitle')
            : t('projectDetailMilestoneModalCreateTitle')
        }
        footer={
          <div className="flex w-full items-center justify-between gap-2">
            <div>
              {isEdit ? (
                <Button
                  variant="danger"
                  onClick={() => setConfirmDeleteOpen(true)}
                  disabled={busy}
                >
                  <Trash className="size-3.5" />
                  {t('cDelete')}
                </Button>
              ) : null}
            </div>
            <div className="flex items-center gap-2">
              <Button variant="ghost" onClick={onClose} disabled={busy}>
                {t('cCancel')}
              </Button>
              <Button
                variant="primary"
                onClick={() => void handleSave()}
                disabled={busy || !title.trim()}
              >
                {isEdit
                  ? t('projectDetailMilestoneSaveBtn')
                  : t('projectDetailMilestoneCreateBtn')}
              </Button>
            </div>
          </div>
        }
      >
        <div className="flex flex-col gap-3.5">
          <Field
            label={t('projectDetailMilestoneTitleLabel')}
            required
            htmlFor="ms-editor-title"
          >
            <Input
              id="ms-editor-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={t('projectDetailMilestonePlaceholder')}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && title.trim()) {
                  e.preventDefault()
                  void handleSave()
                }
              }}
            />
          </Field>

          <Field
            label={t('projectDetailMilestoneDueDateLabel')}
            htmlFor="ms-editor-due"
          >
            <JalaliDatePicker
              id="ms-editor-due"
              value={dueDate}
              placeholder={t('projectDetailMilestoneDateOptional')}
              onChange={setDueDate}
            />
          </Field>

          <Field label={t('projectDetailMilestoneColorLabel')}>
            <div className="flex flex-wrap gap-2">
              {ENTITY_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  aria-label={t('projectsFieldColourAria', { c })}
                  aria-pressed={color === c}
                  onClick={() => setColor(c)}
                  className="size-6 cursor-pointer rounded-full border-2 transition-transform hover:scale-110"
                  style={{
                    backgroundColor: c,
                    borderColor: color === c ? 'var(--color-foreground)' : 'transparent',
                  }}
                />
              ))}
            </div>
          </Field>

          <Field
            label={t('projectDetailMilestoneDescLabel')}
            htmlFor="ms-editor-desc"
          >
            <Textarea
              id="ms-editor-desc"
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={t('projectDetailMilestoneDescPlaceholder')}
            />
          </Field>
        </div>
      </Modal>

      <ConfirmDialog
        open={confirmDeleteOpen}
        onClose={() => setConfirmDeleteOpen(false)}
        onConfirm={handleDelete}
        busy={busy}
        title={t('projectDetailMilestoneDeleteTitle')}
        message={
          milestone
            ? t('projectDetailMilestoneDeleteMsg', { title: milestone.title })
            : null
        }
        confirmLabel={t('cDelete')}
        cancelLabel={t('cCancel')}
      />
    </>
  )
}
