import { useEffect, useMemo, useState } from 'react'
import {
  ArrowSquareOut,
  CaretDown,
  CaretUp,
  Check,
  Copy,
  Eye,
  FigmaLogo,
  FileText,
  GithubLogo,
  Globe,
  GoogleDriveLogo,
  Handshake,
  HardDrives,
  LinkSimple,
  NotePencil,
  PencilSimple,
  Plus,
  PushPin,
  PushPinSlash,
  ShieldWarning,
  TelegramLogo,
  Trash,
  UserCircle,
  X,
} from '@phosphor-icons/react'
import {
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  Checkbox,
  ConfirmDialog,
  EmptyState,
  Field,
  IconButton,
  Input,
  JalaliDatePicker,
  MarkdownPreview,
  Modal,
  SegmentedControl,
  Textarea,
  toast,
} from '@/components/ui'
import { useReactiveQuery } from '@/hooks/useReactiveQuery'
import { useT } from '@/i18n'
import { projectDocsRepo } from '@/storage/projectDocsRepo'
import { projectRepo } from '@/storage/projectRepo'
import {
  PROJECT_LINK_ICONS,
  PROJECT_NOTE_TYPES,
  type ID,
  type Project,
  type ProjectLink,
  type ProjectLinkIcon,
  type ProjectNote,
  type ProjectNoteType,
} from '@/types'
import { cn } from '@/utils/cn'
import { formatDate, nowISO } from '@/utils/date'
import { normalizeSafeHttpUrl } from '@/utils/url'

export function LinkIconGlyph({ icon, className }: { icon: ProjectLinkIcon; className?: string }) {
  switch (icon) {
    case 'github':
      return <GithubLogo className={className} />
    case 'figma':
      return <FigmaLogo className={className} />
    case 'server':
      return <HardDrives className={className} />
    case 'telegram':
      return <TelegramLogo className={className} />
    case 'docs':
      return <FileText className={className} />
    case 'drive':
      return <GoogleDriveLogo className={className} />
    case 'globe':
      return <Globe className={className} />
    default:
      return <LinkSimple className={className} />
  }
}

export function ProjectDocsTab({ project }: { project: Project }) {
  const t = useT()

  const links = useReactiveQuery(
    () => projectDocsRepo.listLinks(project.workspaceId, project.id),
    [project.workspaceId, project.id],
    [] as ProjectLink[],
    { entities: ['projectLink'], workspaceId: project.workspaceId },
  )

  const notes = useReactiveQuery(
    () => projectDocsRepo.listNotes(project.workspaceId, project.id),
    [project.workspaceId, project.id],
    [] as ProjectNote[],
    { entities: ['projectNote'], workspaceId: project.workspaceId },
  )

  /* ----------------------------------------------------------- client info -- */

  const isClientProject = project.projectType === 'client'
  const hasClientDetails = Boolean(project.clientName.trim() || project.clientContact.trim())
  const [clientExpanded, setClientExpanded] = useState(isClientProject || hasClientDetails)
  const [editingClient, setEditingClient] = useState(false)
  const [clientNameInput, setClientNameInput] = useState(project.clientName)
  const [clientContactInput, setClientContactInput] = useState(project.clientContact)
  const [savingClient, setSavingClient] = useState(false)

  useEffect(() => {
    setClientNameInput(project.clientName)
    setClientContactInput(project.clientContact)
  }, [project.id, project.clientName, project.clientContact])

  async function handleCopyText(value: string) {
    if (!value.trim()) return
    try {
      await navigator.clipboard.writeText(value)
      toast.success(t('projectDocsCopySuccess'))
    } catch {
      // Clipboard API may be unavailable in restricted contexts
    }
  }

  async function handleSaveClientInfo() {
    if (savingClient) return
    setSavingClient(true)
    try {
      await projectRepo.update(project.id, {
        clientName: clientNameInput.trim(),
        clientContact: clientContactInput.trim(),
      })
      setEditingClient(false)
      toast.success(t('projectDocsClientSaved'))
    } catch {
      toast.error(t('projectDocsClientSaveError'))
    } finally {
      setSavingClient(false)
    }
  }

  /* ---------------------------------------------------------- pinned links -- */

  const [linkModalOpen, setLinkModalOpen] = useState(false)
  const [editingLink, setEditingLink] = useState<ProjectLink | null>(null)
  const [linkTitle, setLinkTitle] = useState('')
  const [linkUrl, setLinkUrl] = useState('')
  const [linkIcon, setLinkIcon] = useState<ProjectLinkIcon>('globe')
  const [linkUrlError, setLinkUrlError] = useState<string | null>(null)
  const [savingLink, setSavingLink] = useState(false)
  const [deletingLink, setDeletingLink] = useState<ProjectLink | null>(null)

  const linkIconLabels: Record<ProjectLinkIcon, string> = useMemo(
    () => ({
      github: t('projectDocsLinkIconGithub'),
      figma: t('projectDocsLinkIconFigma'),
      server: t('projectDocsLinkIconServer'),
      telegram: t('projectDocsLinkIconTelegram'),
      docs: t('projectDocsLinkIconDocs'),
      drive: t('projectDocsLinkIconDrive'),
      globe: t('projectDocsLinkIconGlobe'),
      other: t('projectDocsLinkIconOther'),
    }),
    [t],
  )

  function openAddLinkModal() {
    setEditingLink(null)
    setLinkTitle('')
    setLinkUrl('')
    setLinkIcon('globe')
    setLinkUrlError(null)
    setLinkModalOpen(true)
  }

  function openEditLinkModal(link: ProjectLink) {
    setEditingLink(link)
    setLinkTitle(link.title)
    setLinkUrl(link.url)
    setLinkIcon(link.icon)
    setLinkUrlError(null)
    setLinkModalOpen(true)
  }

  async function handleSaveLink() {
    if (savingLink) return
    const safeUrl = normalizeSafeHttpUrl(linkUrl)
    if (!safeUrl) {
      setLinkUrlError(t('projectDocsLinkInvalidUrl'))
      return
    }
    setLinkUrlError(null)
    setSavingLink(true)
    try {
      if (editingLink) {
        await projectDocsRepo.updateLink(editingLink.id, {
          title: linkTitle.trim() || new URL(safeUrl).hostname,
          url: safeUrl,
          icon: linkIcon,
        })
      } else {
        await projectDocsRepo.createLink(project.workspaceId, project.id, {
          title: linkTitle.trim() || new URL(safeUrl).hostname,
          url: safeUrl,
          icon: linkIcon,
        })
      }
      setLinkModalOpen(false)
      toast.success(t('projectDocsLinkSaved'))
    } catch {
      toast.error(t('projectDocsLinkSaveError'))
    } finally {
      setSavingLink(false)
    }
  }

  async function handleConfirmDeleteLink() {
    if (!deletingLink) return
    try {
      await projectDocsRepo.removeLink(deletingLink.id)
      toast.success(t('projectDocsLinkDeleted'))
    } finally {
      setDeletingLink(null)
    }
  }

  /* --------------------------------------------------------- markdown notes -- */

  const [noteFilter, setNoteFilter] = useState<'all' | 'decision'>('all')
  const [selectedNoteId, setSelectedNoteId] = useState<ID | 'new' | null>(null)
  const [noteMode, setNoteMode] = useState<'edit' | 'preview'>('preview')
  const [noteTitle, setNoteTitle] = useState('')
  const [noteType, setNoteType] = useState<ProjectNoteType>('normal')
  const [noteDate, setNoteDate] = useState<string>(nowISO())
  const [notePinned, setNotePinned] = useState(false)
  const [noteContent, setNoteContent] = useState('')
  const [savingNote, setSavingNote] = useState(false)
  const [deletingNote, setDeletingNote] = useState<ProjectNote | null>(null)

  const filteredNotes = useMemo(() => {
    if (noteFilter === 'decision') {
      return notes.filter((n) => n.noteType === 'decision')
    }
    return notes
  }, [notes, noteFilter])

  const activeNote = useMemo(() => {
    if (selectedNoteId === 'new') return null
    if (selectedNoteId) {
      return notes.find((n) => n.id === selectedNoteId) ?? null
    }
    return filteredNotes[0] ?? notes[0] ?? null
  }, [selectedNoteId, notes, filteredNotes])

  useEffect(() => {
    if (selectedNoteId === 'new') return
    if (activeNote) {
      setNoteTitle(activeNote.title)
      setNoteType(activeNote.noteType)
      setNoteDate(activeNote.noteDate)
      setNotePinned(activeNote.pinned)
      setNoteContent(activeNote.content)
    }
  }, [activeNote, selectedNoteId])

  function startNewNote() {
    setSelectedNoteId('new')
    setNoteMode('edit')
    setNoteTitle('')
    setNoteType(noteFilter === 'decision' ? 'decision' : 'normal')
    setNoteDate(nowISO())
    setNotePinned(false)
    setNoteContent('')
  }

  function selectNote(note: ProjectNote) {
    setSelectedNoteId(note.id)
    setNoteTitle(note.title)
    setNoteType(note.noteType)
    setNoteDate(note.noteDate)
    setNotePinned(note.pinned)
    setNoteContent(note.content)
  }

  async function handleSaveNote() {
    if (savingNote) return
    const trimmedTitle = noteTitle.trim()
    if (!trimmedTitle) {
      toast.error(t('projectDocsNoteTitleRequired'))
      return
    }
    setSavingNote(true)
    try {
      if (selectedNoteId === 'new' || !activeNote) {
        const created = await projectDocsRepo.createNote(project.workspaceId, project.id, {
          title: trimmedTitle,
          content: noteContent,
          noteType,
          noteDate: noteDate || nowISO(),
          pinned: notePinned,
        })
        setSelectedNoteId(created.id)
        setNoteMode('preview')
      } else {
        await projectDocsRepo.updateNote(activeNote.id, {
          title: trimmedTitle,
          content: noteContent,
          noteType,
          noteDate: noteDate || activeNote.noteDate,
          pinned: notePinned,
        })
        setNoteMode('preview')
      }
      toast.success(t('projectDocsNoteSaved'))
    } catch {
      toast.error(t('projectDocsNoteSaveError'))
    } finally {
      setSavingNote(false)
    }
  }

  async function handleTogglePin(note: ProjectNote) {
    try {
      await projectDocsRepo.updateNote(note.id, { pinned: !note.pinned })
      if (activeNote?.id === note.id) {
        setNotePinned(!note.pinned)
      }
    } catch {
      toast.error(t('projectDocsNoteSaveError'))
    }
  }

  async function handleConfirmDeleteNote() {
    if (!deletingNote) return
    const removedId = deletingNote.id
    try {
      await projectDocsRepo.removeNote(removedId)
      if (selectedNoteId === removedId) {
        setSelectedNoteId(null)
      }
      toast.success(t('projectDocsNoteDeleted'))
    } finally {
      setDeletingNote(null)
    }
  }

  /* ----------------------------------------------------------------- render -- */

  return (
    <div className="space-y-4">
      {/* 1. Fixed Security Warning Banner */}
      <div
        role="note"
        className="flex items-start gap-3 rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-sm text-amber-800 dark:text-amber-200"
      >
        <ShieldWarning className="mt-0.5 size-5 shrink-0 text-amber-500" weight="duotone" />
        <div className="space-y-0.5 text-start">
          <p className="font-semibold">{t('projectDocsSecurityWarningTitle')}</p>
          <p className="text-xs leading-relaxed opacity-90">{t('projectDocsSecurityWarningDesc')}</p>
        </div>
      </div>

      {/* 2. Client Info Card */}
      {isClientProject || clientExpanded ? (
        <Card variant={isClientProject ? 'glass' : 'default'}>
          <CardHeader
            icon={<UserCircle className="size-5 text-primary" weight="duotone" />}
            title={t('projectDocsClientInfoTitle')}
            actions={
              <div className="flex items-center gap-1.5">
                {!editingClient ? (
                  <Button size="sm" variant="ghost" onClick={() => setEditingClient(true)}>
                    <PencilSimple className="size-3.5" />
                    {t('projectDocsNoteModeEdit')}
                  </Button>
                ) : null}
                {!isClientProject ? (
                  <IconButton
                    size="sm"
                    variant="ghost"
                    label={t('projectDocsClientToggleOptional')}
                    onClick={() => {
                      setEditingClient(false)
                      setClientExpanded(false)
                    }}
                  >
                    <CaretUp className="size-4" />
                  </IconButton>
                ) : null}
              </div>
            }
          />
          <CardBody className="pt-1">
            {editingClient ? (
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label={t('projectDocsClientNameLabel')}>
                  <Input
                    value={clientNameInput}
                    onChange={(e) => setClientNameInput(e.target.value)}
                    placeholder={t('projectDocsClientNamePlaceholder')}
                  />
                </Field>
                <Field label={t('projectDocsClientContactLabel')}>
                  <Input
                    value={clientContactInput}
                    onChange={(e) => setClientContactInput(e.target.value)}
                    placeholder={t('projectDocsClientContactPlaceholder')}
                  />
                </Field>
                <div className="flex items-center justify-end gap-2 sm:col-span-2">
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setClientNameInput(project.clientName)
                      setClientContactInput(project.clientContact)
                      setEditingClient(false)
                    }}
                    disabled={savingClient}
                  >
                    <X className="size-3.5" />
                    {t('cCancel')}
                  </Button>
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() => void handleSaveClientInfo()}
                    disabled={savingClient}
                  >
                    <Check className="size-3.5" />
                    {t('cSave')}
                  </Button>
                </div>
              </div>
            ) : hasClientDetails ? (
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="flex items-center justify-between gap-2 rounded-lg border border-border/60 bg-muted/30 px-3 py-2">
                  <div className="min-w-0">
                    <div className="text-[11px] text-muted-foreground">{t('projectDocsClientNameLabel')}</div>
                    <div className="truncate text-sm font-medium text-foreground">
                      {project.clientName || '—'}
                    </div>
                  </div>
                  {project.clientName.trim() ? (
                    <IconButton
                      size="sm"
                      variant="ghost"
                      label={t('projectDocsCopyBtn')}
                      onClick={() => void handleCopyText(project.clientName)}
                    >
                      <Copy className="size-4" />
                    </IconButton>
                  ) : null}
                </div>
                <div className="flex items-center justify-between gap-2 rounded-lg border border-border/60 bg-muted/30 px-3 py-2">
                  <div className="min-w-0">
                    <div className="text-[11px] text-muted-foreground">{t('projectDocsClientContactLabel')}</div>
                    <div dir="auto" className="truncate text-sm font-medium text-foreground">
                      {project.clientContact || '—'}
                    </div>
                  </div>
                  {project.clientContact.trim() ? (
                    <IconButton
                      size="sm"
                      variant="ghost"
                      label={t('projectDocsCopyBtn')}
                      onClick={() => void handleCopyText(project.clientContact)}
                    >
                      <Copy className="size-4" />
                    </IconButton>
                  ) : null}
                </div>
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">{t('projectDocsClientEmpty')}</p>
            )}
          </CardBody>
        </Card>
      ) : (
        <button
          type="button"
          onClick={() => setClientExpanded(true)}
          className="flex w-full items-center justify-between rounded-xl border border-dashed border-border/70 bg-muted/20 px-4 py-2.5 text-xs font-medium text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground"
        >
          <span className="flex items-center gap-2">
            <UserCircle className="size-4" />
            {t('projectDocsClientToggleOptional')}
          </span>
          <CaretDown className="size-4" />
        </button>
      )}

      {/* 3. Pinned Links Bar */}
      <Card>
        <CardHeader
          icon={<LinkSimple className="size-5 text-primary" weight="duotone" />}
          title={
            <span className="inline-flex items-center gap-2">
              <span>{t('projectDocsLinksTitle')}</span>
              {links.length > 0 ? <Badge>{links.length}</Badge> : null}
            </span>
          }
          actions={
            <Button size="sm" variant="secondary" onClick={openAddLinkModal}>
              <Plus className="size-3.5" />
              {t('projectDocsLinkAddBtn')}
            </Button>
          }
        />
        <CardBody className="pt-1">
          {links.length === 0 ? (
            <p className="py-2 text-xs text-muted-foreground">{t('projectDocsLinksEmpty')}</p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {links.map((link) => {
                const safeHref = normalizeSafeHttpUrl(link.url)
                return (
                  <div
                    key={link.id}
                    className="group flex items-center gap-1.5 rounded-xl border border-border/70 bg-muted/30 ps-2.5 pe-1.5 py-1.5 transition-colors hover:border-primary/40 hover:bg-muted/50"
                  >
                    {safeHref ? (
                      <a
                        href={safeHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center gap-2 text-xs font-medium text-foreground hover:text-primary"
                      >
                        <LinkIconGlyph icon={link.icon} className="size-4 shrink-0 text-primary" />
                        <span className="max-w-[180px] truncate">{link.title}</span>
                        <ArrowSquareOut className="size-3 text-muted-foreground" />
                      </a>
                    ) : (
                      <span className="flex items-center gap-2 text-xs text-muted-foreground">
                        <LinkIconGlyph icon={link.icon} className="size-4 shrink-0" />
                        <span className="max-w-[180px] truncate">{link.title}</span>
                      </span>
                    )}
                    <div className="ms-1 flex items-center gap-0.5 border-s border-border/60 ps-1">
                      <IconButton
                        size="sm"
                        variant="ghost"
                        label={t('projectDocsNoteModeEdit')}
                        onClick={() => openEditLinkModal(link)}
                      >
                        <PencilSimple className="size-3.5" />
                      </IconButton>
                      <IconButton
                        size="sm"
                        variant="ghost"
                        label={t('cDelete')}
                        onClick={() => setDeletingLink(link)}
                      >
                        <Trash className="size-3.5 text-rose-500" />
                      </IconButton>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </CardBody>
      </Card>

      {/* 4. Markdown Notes */}
      <Card>
        <CardHeader
          icon={<NotePencil className="size-5 text-primary" weight="duotone" />}
          title={
            <span className="inline-flex items-center gap-2">
              <span>{t('projectDocsNotesTitle')}</span>
              {notes.length > 0 ? <Badge>{notes.length}</Badge> : null}
            </span>
          }
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <SegmentedControl
                size="sm"
                value={noteFilter}
                onChange={(val) => setNoteFilter(val as 'all' | 'decision')}
                options={[
                  { value: 'all', label: t('projectDocsNoteFilterAll') },
                  { value: 'decision', label: t('projectDocsNoteFilterDecisions') },
                ]}
              />
              <Button size="sm" variant="primary" onClick={startNewNote}>
                <Plus className="size-3.5" />
                {t('projectDocsNoteAddBtn')}
              </Button>
            </div>
          }
        />
        <CardBody>
          {notes.length === 0 && selectedNoteId !== 'new' ? (
            <EmptyState
              icon={<NotePencil className="size-7" />}
              title={t('projectDocsNotesTitle')}
              description={t('projectDocsNotesEmpty')}
              action={
                <Button size="sm" variant="primary" onClick={startNewNote}>
                  <Plus className="size-3.5" />
                  {t('projectDocsNoteAddBtn')}
                </Button>
              }
            />
          ) : (
            <div className="grid gap-4 lg:grid-cols-12">
              {/* Notes sidebar list */}
              <div className="space-y-2 lg:col-span-4">
                {filteredNotes.length === 0 && selectedNoteId !== 'new' ? (
                  <p className="rounded-lg border border-dashed border-border/60 p-3 text-center text-xs text-muted-foreground">
                    {t('projectDocsNotesEmpty')}
                  </p>
                ) : null}
                {filteredNotes.map((note) => {
                  const isSelected = selectedNoteId !== 'new' && activeNote?.id === note.id
                  return (
                    <div
                      key={note.id}
                      onClick={() => selectNote(note)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault()
                          selectNote(note)
                        }
                      }}
                      className={cn(
                        'w-full cursor-pointer rounded-xl border p-3 text-start transition-colors',
                        isSelected
                          ? 'border-primary/60 bg-primary/10'
                          : 'border-border/60 bg-muted/20 hover:border-border hover:bg-muted/40',
                      )}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            {note.pinned ? (
                              <PushPin className="size-3.5 shrink-0 text-amber-500" weight="fill" />
                            ) : null}
                            <span className="truncate text-sm font-medium text-foreground">{note.title}</span>
                          </div>
                          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                            <Badge
                              className={
                                note.noteType === 'decision'
                                  ? 'border-accent/35 bg-accent/15 text-accent'
                                  : undefined
                              }
                            >
                              {note.noteType === 'decision' ? (
                                <span className="inline-flex items-center gap-1">
                                  <Handshake className="size-3" />
                                  {t('projectDocsNoteTypeDecision')}
                                </span>
                              ) : (
                                t('projectDocsNoteTypeNormal')
                              )}
                            </Badge>
                            <span className="text-[11px] text-muted-foreground">
                              {formatDate(note.noteDate)}
                            </span>
                          </div>
                        </div>
                        <div
                          className="flex shrink-0 items-center gap-0.5"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <IconButton
                            size="sm"
                            variant="ghost"
                            label={note.pinned ? t('projectDocsNoteUnpinBtn') : t('projectDocsNotePinBtn')}
                            onClick={() => void handleTogglePin(note)}
                          >
                            {note.pinned ? (
                              <PushPinSlash className="size-3.5 text-amber-500" />
                            ) : (
                              <PushPin className="size-3.5" />
                            )}
                          </IconButton>
                          <IconButton
                            size="sm"
                            variant="ghost"
                            label={t('cDelete')}
                            onClick={() => setDeletingNote(note)}
                          >
                            <Trash className="size-3.5 text-rose-500" />
                          </IconButton>
                        </div>
                      </div>
                    </div>
                  )
                })}
              </div>

              {/* Editor / Preview panel */}
              <div className="rounded-xl border border-border/70 bg-muted/15 p-4 lg:col-span-8">
                {selectedNoteId === 'new' || activeNote ? (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <SegmentedControl
                        size="sm"
                        value={noteMode}
                        onChange={(val) => setNoteMode(val as 'edit' | 'preview')}
                        options={[
                          {
                            value: 'edit',
                            label: (
                              <span className="inline-flex items-center gap-1">
                                <PencilSimple className="size-3.5" />
                                {t('projectDocsNoteModeEdit')}
                              </span>
                            ),
                          },
                          {
                            value: 'preview',
                            label: (
                              <span className="inline-flex items-center gap-1">
                                <Eye className="size-3.5" />
                                {t('projectDocsNoteModePreview')}
                              </span>
                            ),
                          },
                        ]}
                      />

                      <div className="flex items-center gap-2">
                        {noteMode === 'edit' || selectedNoteId === 'new' ? (
                          <Button
                            size="sm"
                            variant="primary"
                            onClick={() => void handleSaveNote()}
                            disabled={savingNote}
                          >
                            <Check className="size-3.5" />
                            {t('cSave')}
                          </Button>
                        ) : null}
                      </div>
                    </div>

                    {noteMode === 'edit' ? (
                      <div className="space-y-3">
                        <div className="grid gap-3 sm:grid-cols-2">
                          <Field label={t('projectDocsNoteTitleLabel')}>
                            <Input
                              value={noteTitle}
                              onChange={(e) => setNoteTitle(e.target.value)}
                              placeholder={t('projectDocsNoteTitlePlaceholder')}
                            />
                          </Field>
                          <Field label={t('projectDocsNoteTypeLabel')}>
                            <SegmentedControl
                              value={noteType}
                              onChange={(val) => setNoteType(val as ProjectNoteType)}
                              options={PROJECT_NOTE_TYPES.map((nt) => ({
                                value: nt,
                                label:
                                  nt === 'decision'
                                    ? t('projectDocsNoteTypeDecision')
                                    : t('projectDocsNoteTypeNormal'),
                              }))}
                            />
                          </Field>
                        </div>

                        <div className="grid items-end gap-3 sm:grid-cols-2">
                          <Field label={t('projectDocsNoteDateLabel')}>
                            <JalaliDatePicker
                              value={noteDate ? noteDate.slice(0, 10) : ''}
                              onChange={(dayKey) =>
                                setNoteDate(dayKey ? new Date(`${dayKey}T12:00:00`).toISOString() : nowISO())
                              }
                            />
                          </Field>
                          <div className="pb-1.5">
                            <Checkbox
                              checked={notePinned}
                              onChange={(e) => setNotePinned(e.target.checked)}
                              label={t('projectDocsNotePinLabel')}
                            />
                          </div>
                        </div>

                        <Field label={t('projectDocsNoteContentLabel')}>
                          <Textarea
                            rows={10}
                            value={noteContent}
                            onChange={(e) => setNoteContent(e.target.value)}
                            placeholder={t('projectDocsNoteContentPlaceholder')}
                          />
                        </Field>
                      </div>
                    ) : (
                      <div className="space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 pb-2.5">
                          <div className="space-y-1">
                            <div className="flex items-center gap-2">
                              {notePinned ? (
                                <PushPin className="size-4 text-amber-500" weight="fill" />
                              ) : null}
                              <h4 className="text-base font-bold text-foreground">{noteTitle}</h4>
                            </div>
                            <div className="flex items-center gap-2">
                              <Badge
                                className={
                                  noteType === 'decision'
                                    ? 'border-accent/35 bg-accent/15 text-accent'
                                    : undefined
                                }
                              >
                                {noteType === 'decision'
                                  ? t('projectDocsNoteTypeDecision')
                                  : t('projectDocsNoteTypeNormal')}
                              </Badge>
                              <span className="text-xs text-muted-foreground">
                                {formatDate(noteDate)}
                              </span>
                            </div>
                          </div>
                        </div>
                        <MarkdownPreview
                          content={noteContent}
                          emptyText={t('projectDocsNoteEmptyContent')}
                          className="min-h-[160px]"
                        />
                      </div>
                    )}
                  </div>
                ) : (
                  <p className="py-12 text-center text-xs text-muted-foreground">
                    {t('projectDocsNoteSelectPrompt')}
                  </p>
                )}
              </div>
            </div>
          )}
        </CardBody>
      </Card>

      {/* Link Add / Edit Modal */}
      <Modal
        open={linkModalOpen}
        onClose={() => !savingLink && setLinkModalOpen(false)}
        title={editingLink ? t('projectDocsLinkEditTitle') : t('projectDocsLinkAddTitle')}
        size="sm"
      >
        <div className="space-y-3">
          <Field label={t('projectDocsLinkTitleLabel')}>
            <Input
              value={linkTitle}
              onChange={(e) => setLinkTitle(e.target.value)}
              placeholder={t('projectDocsLinkTitlePlaceholder')}
            />
          </Field>
          <Field label={t('projectDocsLinkUrlLabel')} error={linkUrlError ?? undefined}>
            <Input
              dir="ltr"
              value={linkUrl}
              onChange={(e) => {
                setLinkUrl(e.target.value)
                if (linkUrlError) setLinkUrlError(null)
              }}
              placeholder={t('projectDocsLinkUrlPlaceholder')}
            />
          </Field>
          <Field label={t('projectDocsLinkIconLabel')}>
            <div className="grid grid-cols-4 gap-1.5">
              {PROJECT_LINK_ICONS.map((ic) => (
                <button
                  key={ic}
                  type="button"
                  onClick={() => setLinkIcon(ic)}
                  className={cn(
                    'flex flex-col items-center gap-1 rounded-lg border px-2 py-2 text-[11px] transition-colors',
                    linkIcon === ic
                      ? 'border-primary bg-primary/15 text-primary'
                      : 'border-border/60 bg-muted/20 text-muted-foreground hover:text-foreground',
                  )}
                >
                  <LinkIconGlyph icon={ic} className="size-4" />
                  <span className="truncate">{linkIconLabels[ic]}</span>
                </button>
              ))}
            </div>
          </Field>
          <div className="flex items-center justify-end gap-2 pt-2">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setLinkModalOpen(false)}
              disabled={savingLink}
            >
              {t('cCancel')}
            </Button>
            <Button
              size="sm"
              variant="primary"
              onClick={() => void handleSaveLink()}
              disabled={savingLink}
            >
              {t('cSave')}
            </Button>
          </div>
        </div>
      </Modal>

      {/* Link Delete Confirm */}
      <ConfirmDialog
        open={Boolean(deletingLink)}
        onClose={() => setDeletingLink(null)}
        onConfirm={() => void handleConfirmDeleteLink()}
        title={t('projectDocsLinkDeleteTitle')}
        message={deletingLink ? t('projectDocsLinkDeleteMsg', { title: deletingLink.title }) : ''}
        confirmLabel={t('cDelete')}
        destructive
      />

      {/* Note Delete Confirm */}
      <ConfirmDialog
        open={Boolean(deletingNote)}
        onClose={() => setDeletingNote(null)}
        onConfirm={() => void handleConfirmDeleteNote()}
        title={t('projectDocsNoteDeleteTitle')}
        message={deletingNote ? t('projectDocsNoteDeleteMsg', { title: deletingNote.title }) : ''}
        confirmLabel={t('cDelete')}
        destructive
      />
    </div>
  )
}
