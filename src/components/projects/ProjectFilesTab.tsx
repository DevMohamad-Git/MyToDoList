import { useEffect, useMemo, useRef, useState } from 'react'
import {
  CaretDown,
  CaretUp,
  CloudArrowUp,
  DownloadSimple,
  Eye,
  File as FileIcon,
  FileArchive,
  FileDoc,
  FilePdf,
  FileText,
  FolderOpen,
  HardDrives,
  Image as ImageIcon,
  MusicNote,
  Trash,
  UploadSimple,
  VideoCamera,
} from '@phosphor-icons/react'
import {
  Badge,
  Button,
  Card,
  CardBody,
  ConfirmDialog,
  EmptyState,
  IconButton,
  Modal,
  Toggle,
  toast,
} from '@/components/ui'
import { MAX_INLINE_ATTACHMENT_BYTES } from '@/config/constants'
import { useReactiveQuery } from '@/hooks/useReactiveQuery'
import { useT } from '@/i18n'
import { attachmentKind, attachmentRepo, type AttachmentKind } from '@/storage/attachmentRepo'
import type { Attachment, ID, Project, Task } from '@/types'
import { cn } from '@/utils/cn'
import { formatBytes, formatDate } from '@/utils/date'

function FileKindIcon({ kind, className }: { kind: AttachmentKind; className?: string }) {
  switch (kind) {
    case 'image':
      return <ImageIcon className={className} />
    case 'video':
      return <VideoCamera className={className} />
    case 'audio':
      return <MusicNote className={className} />
    case 'pdf':
      return <FilePdf className={className} />
    case 'text':
      return <FileText className={className} />
    case 'archive':
      return <FileArchive className={className} />
    case 'document':
      return <FileDoc className={className} />
    default:
      return <FileIcon className={className} />
  }
}

export function ProjectFilesTab({ project, tasks }: { project: Project; tasks: Task[] }) {
  const t = useT()
  const fileInputRef = useRef<HTMLInputElement>(null)

  const [isDragging, setIsDragging] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [busyId, setBusyId] = useState<ID | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<Attachment | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [taskAttachmentsOpen, setTaskAttachmentsOpen] = useState(false)
  const [previewState, setPreviewState] = useState<{
    attachment: Attachment
    kind: AttachmentKind
    url: string
  } | null>(null)

  useEffect(() => {
    return () => {
      if (previewState?.url) {
        URL.revokeObjectURL(previewState.url)
      }
    }
  }, [previewState])

  const workspaceAttachments = useReactiveQuery(
    () => attachmentRepo.forWorkspace(project.workspaceId),
    [project.workspaceId],
    [] as Attachment[],
    { entities: ['attachment'], workspaceId: project.workspaceId },
  )

  const taskMap = useMemo(() => {
    const map = new Map<ID, Task>()
    for (const task of tasks) {
      map.set(task.id, task)
    }
    return map
  }, [tasks])

  const projectFiles = useMemo(
    () =>
      workspaceAttachments
        .filter((a) => a.projectId === project.id)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [workspaceAttachments, project.id],
  )

  const taskFiles = useMemo(
    () =>
      workspaceAttachments
        .filter((a) => a.taskId != null && taskMap.has(a.taskId))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [workspaceAttachments, taskMap],
  )

  const totalProjectBytes = useMemo(
    () => projectFiles.reduce((acc, a) => acc + (a.size || 0), 0),
    [projectFiles],
  )

  const totalTaskBytes = useMemo(
    () => taskFiles.reduce((acc, a) => acc + (a.size || 0), 0),
    [taskFiles],
  )

  async function processFiles(rawFiles: File[]) {
    if (rawFiles.length === 0) return

    const validFiles: File[] = []
    for (const file of rawFiles) {
      if (file.size > MAX_INLINE_ATTACHMENT_BYTES) {
        toast.error(
          t('errFileTooLarge', {
            name: file.name,
            max: formatBytes(MAX_INLINE_ATTACHMENT_BYTES),
          }),
        )
        continue
      }
      validFiles.push(file)
    }

    if (validFiles.length === 0) return

    setUploading(true)
    try {
      const { added, errors } = await attachmentRepo.addMany(
        project.workspaceId,
        { projectId: project.id, clientVisible: false },
        validFiles,
      )
      if (errors.length > 0) {
        toast.error(errors.join('\n'))
      }
      if (added.length > 0) {
        toast.success(t('toastAttachmentAdded'))
      }
    } finally {
      setUploading(false)
      if (fileInputRef.current) {
        fileInputRef.current.value = ''
      }
    }
  }

  function handleInputChange(e: React.ChangeEvent<HTMLInputElement>) {
    const selected = Array.from(e.target.files ?? [])
    void processFiles(selected)
  }

  function handleDrop(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault()
    e.stopPropagation()
    setIsDragging(false)
    const dropped = Array.from(e.dataTransfer.files ?? [])
    void processFiles(dropped)
  }

  async function handleToggleClientVisible(att: Attachment) {
    setBusyId(att.id)
    try {
      const updated = await attachmentRepo.update(att.id, {
        clientVisible: !att.clientVisible,
      })
      if (!updated) {
        toast.error(t('projectFilesUpdateError'))
        return
      }
      toast.success(t('projectFilesClientVisibleUpdated'))
    } catch {
      toast.error(t('projectFilesUpdateError'))
    } finally {
      setBusyId(null)
    }
  }

  async function handlePreview(att: Attachment) {
    const res = await attachmentRepo.previewUrl(att)
    if (!res.ok) {
      toast.error(res.error)
      return
    }
    const kind = attachmentKind(att)
    if (kind === 'image' || kind === 'pdf') {
      setPreviewState((prev) => {
        if (prev?.url) URL.revokeObjectURL(prev.url)
        return { attachment: att, kind, url: res.url }
      })
      return
    }
    const win = window.open(res.url, '_blank')
    if (!win) {
      toast.error(t('toastPopupBlocked'))
    }
    setTimeout(() => {
      URL.revokeObjectURL(res.url)
    }, 60_000)
  }

  async function handleDownload(att: Attachment) {
    const res = await attachmentRepo.resolveBlob(att)
    if (!res.ok) {
      toast.error(res.error)
      return
    }
    const url = URL.createObjectURL(res.blob)
    const a = document.createElement('a')
    a.href = url
    a.download = att.filename
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(url)
  }

  async function confirmDelete() {
    if (!deleteTarget) return
    setDeleting(true)
    try {
      const res = await attachmentRepo.remove(deleteTarget.id)
      if (!res.ok) {
        toast.error(res.error)
        return
      }
      toast.success(t('toastAttachmentDeleted'))
      setDeleteTarget(null)
    } finally {
      setDeleting(false)
    }
  }

  return (
    <div className="space-y-4">
      {/* Header & Summary + Drag-and-Drop Upload Zone */}
      <Card>
        <CardBody className="space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-semibold">{t('projectFilesTitle')}</h2>
                <Badge>
                  <span dir="ltr">{t('projectFilesCountLabel', { n: projectFiles.length })}</span>
                </Badge>
                <Badge>
                  {t('projectFilesTotalSizeLabel', {
                    size: formatBytes(totalProjectBytes),
                  })}
                </Badge>
              </div>
              <p className="flex items-center gap-1.5 text-xs leading-relaxed text-muted-foreground">
                <HardDrives className="size-3.5 shrink-0 text-accent" />
                <span>{t('projectFilesStorageHint')}</span>
              </p>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <input
                ref={fileInputRef}
                type="file"
                multiple
                className="hidden"
                data-testid="project-files-input"
                onChange={handleInputChange}
              />
              <Button
                variant="primary"
                size="sm"
                disabled={uploading}
                onClick={() => fileInputRef.current?.click()}
              >
                <UploadSimple className="size-4" />
                {uploading ? t('projectFilesUploading') : t('projectFilesUploadBtn')}
              </Button>
            </div>
          </div>

          <div
            onDragOver={(e) => {
              e.preventDefault()
              e.stopPropagation()
              if (!isDragging) setIsDragging(true)
            }}
            onDragLeave={(e) => {
              e.preventDefault()
              e.stopPropagation()
              setIsDragging(false)
            }}
            onDrop={handleDrop}
            onClick={() => fileInputRef.current?.click()}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                fileInputRef.current?.click()
              }
            }}
            className={cn(
              'flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-2xl border border-dashed px-4 py-5 text-center transition-all duration-150',
              isDragging
                ? 'border-accent bg-accent/10 text-accent'
                : 'border-border/75 bg-muted/25 text-muted-foreground hover:border-accent/60 hover:bg-muted/40',
            )}
          >
            <CloudArrowUp className="size-6 text-accent" />
            <div className="text-xs font-medium text-foreground">{t('projectFilesDropTitle')}</div>
            <div className="text-[11px] text-muted-foreground">
              {t('projectFilesDropDesc', { max: formatBytes(MAX_INLINE_ATTACHMENT_BYTES) })}
            </div>
          </div>
        </CardBody>
      </Card>

      {/* Direct Project Files List */}
      {projectFiles.length === 0 ? (
        <EmptyState
          icon={<FolderOpen className="size-7" />}
          title={t('projectFilesEmptyTitle')}
          description={t('projectFilesEmptyDesc')}
        />
      ) : (
        <Card>
          <CardBody className="divide-y divide-border/50 p-0">
            {projectFiles.map((att) => {
              const kind = attachmentKind(att)
              const visible = Boolean(att.clientVisible)
              return (
                <div
                  key={att.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-muted/30"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-muted/60 text-accent ring-1 ring-border/50">
                      <FileKindIcon kind={kind} className="size-4.5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate text-sm font-medium text-foreground">
                          {att.filename}
                        </span>
                        {visible ? (
                          <Badge className="border-emerald-500/35 bg-emerald-500/12 text-emerald-600 dark:text-emerald-400">
                            {t('projectFilesClientVisibleBadge')}
                          </Badge>
                        ) : null}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                        <span dir="ltr">{formatBytes(att.size)}</span>
                        <span>·</span>
                        <span>{formatDate(att.createdAt)}</span>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    <Toggle
                      checked={visible}
                      disabled={busyId === att.id}
                      label={t('projectFilesClientVisibleLabel')}
                      onChange={() => void handleToggleClientVisible(att)}
                      className="gap-2"
                    />
                    <div className="flex items-center gap-1">
                      <IconButton
                        label={t('projectFilesPreviewBtn')}
                        onClick={() => void handlePreview(att)}
                      >
                        <Eye className="size-4" />
                      </IconButton>
                      <IconButton
                        label={t('projectFilesDownloadBtn')}
                        onClick={() => void handleDownload(att)}
                      >
                        <DownloadSimple className="size-4" />
                      </IconButton>
                      <IconButton
                        label={t('projectFilesDeleteBtn')}
                        className="text-rose-500 hover:bg-rose-500/12 hover:text-rose-600 dark:text-rose-400"
                        onClick={() => setDeleteTarget(att)}
                      >
                        <Trash className="size-4" />
                      </IconButton>
                    </div>
                  </div>
                </div>
              )
            })}
          </CardBody>
        </Card>
      )}

      {/* Collapsible Read-Only Task Attachments Section */}
      {taskFiles.length > 0 ? (
        <Card>
          <CardBody className="p-0">
            <button
              type="button"
              onClick={() => setTaskAttachmentsOpen((v) => !v)}
              aria-expanded={taskAttachmentsOpen}
              className="flex w-full cursor-pointer items-center justify-between gap-3 px-4 py-3.5 text-start transition-colors hover:bg-muted/30"
            >
              <div className="min-w-0">
                <div className="text-sm font-medium text-foreground">
                  {t('projectFilesTaskAttachmentsTitle', {
                    count: taskFiles.length,
                    size: formatBytes(totalTaskBytes),
                  })}
                </div>
                <div className="mt-0.5 text-xs text-muted-foreground">
                  {t('projectFilesTaskAttachmentsHint')}
                </div>
              </div>
              {taskAttachmentsOpen ? (
                <CaretUp className="size-4 shrink-0 text-muted-foreground" />
              ) : (
                <CaretDown className="size-4 shrink-0 text-muted-foreground" />
              )}
            </button>

            {taskAttachmentsOpen ? (
              <div className="divide-y divide-border/50 border-t border-border/50">
                {taskFiles.map((att) => {
                  const kind = attachmentKind(att)
                  const linkedTask = att.taskId ? taskMap.get(att.taskId) : undefined
                  return (
                    <div
                      key={att.id}
                      className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-3">
                        <div className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-muted/50 text-muted-foreground">
                          <FileKindIcon kind={kind} className="size-4" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-sm font-medium text-foreground">
                            {att.filename}
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                            <span>
                              {t('projectFilesTaskLabel', {
                                title: linkedTask?.title ?? t('projectFilesUnknownTask'),
                              })}
                            </span>
                            <span>·</span>
                            <span dir="ltr">{formatBytes(att.size)}</span>
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-1">
                        <IconButton
                          label={t('projectFilesPreviewBtn')}
                          onClick={() => void handlePreview(att)}
                        >
                          <Eye className="size-4" />
                        </IconButton>
                        <IconButton
                          label={t('projectFilesDownloadBtn')}
                          onClick={() => void handleDownload(att)}
                        >
                          <DownloadSimple className="size-4" />
                        </IconButton>
                      </div>
                    </div>
                  )
                })}
              </div>
            ) : null}
          </CardBody>
        </Card>
      ) : null}

      {/* Preview Modal for Images and PDFs */}
      <Modal
        open={previewState !== null}
        onClose={() => {
          if (previewState?.url) URL.revokeObjectURL(previewState.url)
          setPreviewState(null)
        }}
        title={previewState?.attachment.filename}
        size="xl"
        footer={
          previewState ? (
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => void handleDownload(previewState.attachment)}
              >
                <DownloadSimple className="size-4" />
                {t('projectFilesDownloadBtn')}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  URL.revokeObjectURL(previewState.url)
                  setPreviewState(null)
                }}
              >
                {t('projectFilesPreviewClose')}
              </Button>
            </div>
          ) : undefined
        }
      >
        {previewState?.kind === 'image' ? (
          <div className="flex max-h-[70vh] items-center justify-center overflow-hidden rounded-2xl bg-black/20 p-2">
            <img
              src={previewState.url}
              alt={previewState.attachment.filename}
              className="max-h-[66vh] w-auto rounded-xl object-contain"
            />
          </div>
        ) : previewState?.kind === 'pdf' ? (
          <iframe
            src={previewState.url}
            title={previewState.attachment.filename}
            className="h-[70vh] w-full rounded-2xl border border-border/50 bg-white"
          />
        ) : null}
      </Modal>

      {/* Safe Delete Confirmation */}
      <ConfirmDialog
        open={deleteTarget !== null}
        onClose={() => setDeleteTarget(null)}
        onConfirm={confirmDelete}
        title={t('projectFilesDeleteTitle')}
        message={
          deleteTarget
            ? t('projectFilesDeleteMsg', { name: deleteTarget.filename })
            : ''
        }
        confirmLabel={t('cDelete')}
        cancelLabel={t('cCancel')}
        destructive
        busy={deleting}
      />
    </div>
  )
}
