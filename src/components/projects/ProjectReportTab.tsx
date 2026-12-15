import { useEffect, useMemo, useState } from 'react'
import {
  ArrowCounterClockwise,
  ArrowsClockwise,
  Copy,
  DownloadSimple,
  Eye,
  PencilSimple,
  Printer,
  ShieldCheck,
  Sparkle,
  Warning,
} from '@phosphor-icons/react'
import {
  Button,
  Card,
  CardBody,
  Checkbox,
  MarkdownPreview,
  SegmentedControl,
  Textarea,
  toast,
} from '@/components/ui'
import { useReactiveQuery } from '@/hooks/useReactiveQuery'
import { useI18n, useT } from '@/i18n'
import {
  buildProjectReportMarkdown,
  polishProjectReportWithAI,
  type ProjectReportKind,
  type ReportNumberVerification,
} from '@/services/projectReport'
import { attachmentRepo } from '@/storage/attachmentRepo'
import { projectDocsRepo } from '@/storage/projectDocsRepo'
import { projectFinanceRepo } from '@/storage/projectFinanceRepo'
import type {
  Attachment,
  Project,
  ProjectExpense,
  ProjectInstallment,
  ProjectNote,
  Task,
  TimeEntry,
} from '@/types'
import { toDayKey } from '@/utils/date'

const FINANCE_ENTITIES = ['projectInstallment', 'projectExpense'] as const
const NOTE_ENTITIES = ['projectNote'] as const
const ATTACHMENT_ENTITIES = ['attachment'] as const

export interface ProjectReportTabProps {
  project: Project
  tasks: Task[]
  timeEntries: TimeEntry[]
}

function sanitizeFilenamePart(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
  return cleaned || 'project'
}

export function ProjectReportTab({ project, tasks, timeEntries }: ProjectReportTabProps) {
  const t = useT()
  const language = useI18n((s) => s.language)

  const [kind, setKind] = useState<ProjectReportKind>(
    project.projectType === 'client' ? 'client' : 'personal',
  )
  const [includeTaskDetails, setIncludeTaskDetails] = useState(true)
  const [editorMode, setEditorMode] = useState<'edit' | 'preview'>('edit')

  const financeData = useReactiveQuery(
    async () => {
      if (!project.hasFinance) {
        return {
          installments: [] as ProjectInstallment[],
          expenses: [] as ProjectExpense[],
        }
      }
      const [installments, expenses] = await Promise.all([
        projectFinanceRepo.listInstallments(project.workspaceId, project.id),
        projectFinanceRepo.listExpenses(project.workspaceId, project.id),
      ])
      return { installments, expenses }
    },
    [project.workspaceId, project.id, project.hasFinance],
    { installments: [] as ProjectInstallment[], expenses: [] as ProjectExpense[] },
    { entities: FINANCE_ENTITIES, workspaceId: project.workspaceId },
  )

  const notes = useReactiveQuery(
    () => projectDocsRepo.listNotes(project.workspaceId, project.id),
    [project.workspaceId, project.id],
    [] as ProjectNote[],
    { entities: NOTE_ENTITIES, workspaceId: project.workspaceId },
  )

  const attachments = useReactiveQuery(
    () => attachmentRepo.forProject(project.id),
    [project.id],
    [] as Attachment[],
    { entities: ATTACHMENT_ENTITIES, workspaceId: project.workspaceId },
  )

  const deterministicMarkdown = useMemo(
    () =>
      buildProjectReportMarkdown({
        project,
        kind,
        language,
        tasks,
        timeEntries,
        installments: financeData.installments,
        expenses: financeData.expenses,
        notes,
        attachments,
        includeTaskDetails,
      }),
    [
      project,
      kind,
      language,
      tasks,
      timeEntries,
      financeData.installments,
      financeData.expenses,
      notes,
      attachments,
      includeTaskDetails,
    ],
  )

  const [draftText, setDraftText] = useState(deterministicMarkdown)
  const [isDirty, setIsDirty] = useState(false)
  const [aiLoading, setAiLoading] = useState(false)
  const [aiError, setAiError] = useState<string | null>(null)
  const [preAiText, setPreAiText] = useState<string | null>(null)
  const [aiVerification, setAiVerification] = useState<ReportNumberVerification | null>(null)

  useEffect(() => {
    if (!isDirty) {
      setDraftText(deterministicMarkdown)
    }
  }, [deterministicMarkdown, isDirty])

  function handleKindChange(nextKind: ProjectReportKind) {
    setKind(nextKind)
    setIsDirty(false)
    setPreAiText(null)
    setAiVerification(null)
    setAiError(null)
  }

  function handleIncludeTaskDetailsChange(checked: boolean) {
    setIncludeTaskDetails(checked)
    setIsDirty(false)
    setPreAiText(null)
    setAiVerification(null)
    setAiError(null)
  }

  function handleRegenerate() {
    setDraftText(deterministicMarkdown)
    setIsDirty(false)
    setPreAiText(null)
    setAiVerification(null)
    setAiError(null)
  }

  async function handlePolishWithAI() {
    if (aiLoading) return
    setAiLoading(true)
    setAiError(null)
    const snapshotBeforeAi = draftText

    const res = await polishProjectReportWithAI({
      baseMarkdown: snapshotBeforeAi,
      kind,
      language,
    })

    setAiLoading(false)

    if (!res.ok) {
      setAiError(res.error)
      return
    }

    setPreAiText(snapshotBeforeAi)
    setDraftText(res.polishedText)
    setIsDirty(true)
    setAiVerification(res.verification)

    if (res.verification.ok) {
      toast.success(t('projectReportAiSuccess', { model: res.model }))
    }
  }

  function handleRevertAi() {
    if (preAiText === null) return
    setDraftText(preAiText)
    setPreAiText(null)
    setAiVerification(null)
    setAiError(null)
  }

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(draftText)
      toast.success(t('projectReportCopiedToast'))
    } catch {
      toast.error(t('projectReportCopyErrorToast'))
    }
  }

  function handleDownload() {
    const blob = new Blob([draftText], { type: 'text/markdown;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${sanitizeFilenamePart(project.name)}-${kind}-${toDayKey(new Date())}.md`
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(url)
    toast.success(t('projectReportDownloadedToast'))
  }

  function handlePrint() {
    window.print()
  }

  return (
    <>
      <div className="space-y-4 print:hidden">
        {/* Top Controls Card */}
        <Card variant="glass">
          <CardBody className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <SegmentedControl<ProjectReportKind>
                value={kind}
                onChange={handleKindChange}
                options={[
                  { value: 'client', label: t('projectReportKindClient') },
                  { value: 'personal', label: t('projectReportKindPersonal') },
                ]}
              />

              <div className="flex flex-wrap items-center gap-2">
                {preAiText !== null ? (
                  <Button variant="outline" size="sm" onClick={handleRevertAi}>
                    <ArrowCounterClockwise className="size-3.5" />
                    {t('projectReportRevertAiBtn')}
                  </Button>
                ) : null}

                <Button variant="outline" size="sm" onClick={handleRegenerate}>
                  <ArrowsClockwise className="size-3.5" />
                  {t('projectReportRegenerateBtn')}
                </Button>

                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => void handlePolishWithAI()}
                  disabled={aiLoading || !draftText.trim()}
                >
                  <Sparkle className="size-3.5" />
                  {aiLoading ? t('projectReportPolishingAi') : t('projectReportPolishAiBtn')}
                </Button>
              </div>
            </div>

            {kind === 'client' ? (
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/50 pt-3">
                <Checkbox
                  checked={includeTaskDetails}
                  onChange={(e) => handleIncludeTaskDetailsChange(e.target.checked)}
                  label={t('projectReportIncludeTaskDetails')}
                />
                <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <ShieldCheck className="size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                  <span>{t('projectReportClientPrivacyHint')}</span>
                </p>
              </div>
            ) : null}
          </CardBody>
        </Card>

        {/* AI Numeric Guard Warning Banner */}
        {aiVerification && !aiVerification.ok ? (
          <div
            role="alert"
            className="flex flex-wrap items-start justify-between gap-3 rounded-2xl border border-amber-500/40 bg-amber-500/10 p-3.5 text-xs text-amber-800 dark:text-amber-200"
          >
            <div className="flex min-w-0 flex-1 items-start gap-2.5">
              <Warning className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" />
              <div className="space-y-1">
                <p className="font-semibold">{t('projectReportAiNumericWarningTitle')}</p>
                <p className="text-amber-700/90 dark:text-amber-200/85">
                  {t('projectReportAiNumericWarningDesc')}
                </p>
                {aiVerification.missing.length > 0 ? (
                  <p dir="auto" className="font-mono text-[11px]">
                    {t('projectReportAiNumericMissing', {
                      nums: aiVerification.missing.join(', '),
                    })}
                  </p>
                ) : null}
                {aiVerification.added.length > 0 ? (
                  <p dir="auto" className="font-mono text-[11px]">
                    {t('projectReportAiNumericAdded', {
                      nums: aiVerification.added.join(', '),
                    })}
                  </p>
                ) : null}
              </div>
            </div>
            {preAiText !== null ? (
              <Button variant="outline" size="sm" onClick={handleRevertAi}>
                <ArrowCounterClockwise className="size-3.5" />
                {t('projectReportRevertAiBtn')}
              </Button>
            ) : null}
          </div>
        ) : null}

        {/* Non-blocking AI Error Banner */}
        {aiError ? (
          <div
            role="status"
            className="flex items-start gap-2.5 rounded-2xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-300"
          >
            <Warning className="mt-0.5 size-4 shrink-0" />
            <span>{aiError}</span>
          </div>
        ) : null}

        {/* Editor & Preview Card */}
        <Card variant="glass">
          <CardBody className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <SegmentedControl<'edit' | 'preview'>
                value={editorMode}
                onChange={setEditorMode}
                options={[
                  {
                    value: 'edit',
                    label: (
                      <span className="inline-flex items-center gap-1.5">
                        <PencilSimple className="size-3.5" />
                        {t('projectReportModeEdit')}
                      </span>
                    ),
                  },
                  {
                    value: 'preview',
                    label: (
                      <span className="inline-flex items-center gap-1.5">
                        <Eye className="size-3.5" />
                        {t('projectReportModePreview')}
                      </span>
                    ),
                  },
                ]}
              />

              <div className="flex flex-wrap items-center gap-2">
                <Button variant="outline" size="sm" onClick={() => void handleCopy()}>
                  <Copy className="size-3.5" />
                  {t('projectReportCopyBtn')}
                </Button>
                <Button variant="outline" size="sm" onClick={handleDownload}>
                  <DownloadSimple className="size-3.5" />
                  {t('projectReportDownloadBtn')}
                </Button>
                <Button variant="secondary" size="sm" onClick={handlePrint}>
                  <Printer className="size-3.5" />
                  {t('projectReportPrintBtn')}
                </Button>
              </div>
            </div>

            {editorMode === 'edit' ? (
              <Textarea
                dir="auto"
                rows={18}
                value={draftText}
                placeholder={t('projectReportEditorPlaceholder')}
                onChange={(e) => {
                  setDraftText(e.target.value)
                  setIsDirty(true)
                }}
                className="min-h-[380px] font-sans text-sm leading-relaxed"
              />
            ) : (
              <div
                dir={language === 'fa' ? 'rtl' : 'ltr'}
                className="min-h-[380px] rounded-2xl border border-border/60 bg-background/40 p-5"
              >
                <MarkdownPreview content={draftText} />
              </div>
            )}
          </CardBody>
        </Card>
      </div>

      {/* Dedicated Clean Print Root (hidden on screen, sole visible content in @media print) */}
      <div
        className="project-report-print-root"
        dir={language === 'fa' ? 'rtl' : 'ltr'}
        lang={language}
      >
        <MarkdownPreview content={draftText} />
      </div>
    </>
  )
}
