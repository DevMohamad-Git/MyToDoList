import {
  expenseCategoryLabel,
  projectStatusLabel,
  projectTypeLabel,
  translate,
  useI18n,
  type Language,
  type TranslationKey,
} from '@/i18n'
import { AIProviderError, requestProviderCompletion } from '@/services/ai/aiClient'
import { DEFAULT_AI_PROVIDERS } from '@/services/ai/providers'
import { projectStats, type ProjectHealth } from '@/services/progress'
import {
  calculateProjectHourlyRates,
  computeProjectFinanceSummary,
  sumTimeEntryMinutes,
} from '@/services/projectFinance'
import { isServerStorage } from '@/storage/driver'
import { useAssistantStore } from '@/stores/assistantStore'
import type {
  Attachment,
  ExpenseCategory,
  Milestone,
  Project,
  ProjectExpense,
  ProjectInstallment,
  ProjectNote,
  Task,
  TimeEntry,
} from '@/types'
import { formatToman, normalizeDigitsToEn } from '@/utils/currency'
import { formatBytes, formatDate, formatDuration, toPersianDigits } from '@/utils/date'

export type ProjectReportKind = 'client' | 'personal'

export interface BuildProjectReportInput {
  project: Project
  kind: ProjectReportKind
  language?: Language
  tasks: readonly Task[]
  timeEntries?: readonly TimeEntry[]
  actualMinutes?: number
  installments?: readonly ProjectInstallment[]
  expenses?: readonly ProjectExpense[]
  notes?: readonly ProjectNote[]
  attachments?: readonly Attachment[]
  includeTaskDetails?: boolean
  now?: Date
}

export interface ReportNumberVerification {
  ok: boolean
  missing: string[]
  added: string[]
}

export type PolishProjectReportAiResult =
  | {
      ok: true
      polishedText: string
      verification: ReportNumberVerification
      providerName: string
      model: string
    }
  | {
      ok: false
      reason: 'missing_key' | 'quota' | 'network' | 'error'
      error: string
    }

const HEALTH_KEY: Record<ProjectHealth, TranslationKey> = {
  on_track: 'projectReportHealthOnTrack',
  at_risk: 'projectReportHealthAtRisk',
  off_track: 'projectReportHealthOffTrack',
  done: 'projectReportHealthDone',
  idle: 'projectReportHealthIdle',
}

function formatNumberForLang(value: number | string, lang: Language): string {
  const str = String(value)
  return lang === 'fa' ? toPersianDigits(str) : str
}

function sortMilestones(milestones: readonly Milestone[]): Milestone[] {
  return [...milestones].sort((a, b) => a.order - b.order)
}

/**
 * Deterministic Markdown report builder for a project.
 * All numbers, percentages, Toman amounts, and durations are 100% computed by code.
 *
 * Client reports strictly exclude expenses, expense categories, net profit,
 * internal normal notes, and files where `clientVisible !== true`.
 */
export function buildProjectReportMarkdown(input: BuildProjectReportInput): string {
  const lang: Language = input.language ?? useI18n.getState().language
  const isFa = lang === 'fa'
  const tr = (key: TranslationKey, vars?: Record<string, string | number>) =>
    translate(lang, key, vars)

  const {
    project,
    kind,
    tasks,
    timeEntries,
    installments = [],
    expenses = [],
    notes = [],
    attachments = [],
    includeTaskDetails = true,
    now = new Date(),
  } = input

  const actualMinutes =
    input.actualMinutes !== undefined ? input.actualMinutes : sumTimeEntryMinutes(timeEntries ?? [])
  const mutableTasks = [...tasks]
  const stats = projectStats(project, mutableTasks, actualMinutes, now)
  const isClient = kind === 'client'

  const lines: string[] = []

  // Title & description
  lines.push(
    `# ${tr(isClient ? 'projectReportDocTitleClient' : 'projectReportDocTitlePersonal', { name: project.name })}`,
  )
  lines.push('')
  if (project.description?.trim()) {
    lines.push(`> ${project.description.trim()}`)
    lines.push('')
  }

  // Overview
  lines.push(`## ${tr('projectReportSecOverview')}`)
  lines.push(`- **${tr('projectReportFieldType')}:** ${projectTypeLabel(project.projectType)}`)
  lines.push(`- **${tr('projectReportFieldStatus')}:** ${projectStatusLabel(project.status)}`)
  if (project.clientName?.trim()) {
    lines.push(`- **${tr('projectReportFieldClient')}:** ${project.clientName.trim()}`)
  }
  const progressStr = `${formatNumberForLang(Math.round(stats.progress), lang)}${isFa ? '٪' : '%'}`
  lines.push(`- **${tr('projectReportFieldProgress')}:** ${progressStr}`)
  if (!isClient) {
    lines.push(`- **${tr('projectReportFieldHealth')}:** ${tr(HEALTH_KEY[stats.health])}`)
  }
  if (project.deadline) {
    lines.push(`- **${tr('projectReportFieldDeadline')}:** ${formatDate(project.deadline)}`)
  }
  lines.push(`- **${tr('projectReportFieldGeneratedAt')}:** ${formatDate(now)}`)
  lines.push('')

  // Finance section (only when project.hasFinance === true)
  if (project.hasFinance) {
    const finance = computeProjectFinanceSummary(
      project,
      installments,
      isClient ? [] : expenses,
    )
    const fmtAmount = (amt: number) =>
      formatToman(amt, { persianDigits: isFa, withUnit: true })

    lines.push(
      `## ${tr(isClient ? 'projectReportSecFinanceClient' : 'projectReportSecFinancePersonal')}`,
    )
    lines.push(
      `- **${tr('projectReportFieldContractAmount')}:** ${
        finance.contractAmount !== null
          ? fmtAmount(finance.contractAmount)
          : tr('projectReportFieldContractUnset')
      }`,
    )
    lines.push(`- **${tr('projectReportFieldReceived')}:** ${fmtAmount(finance.receivedAmount)}`)
    if (finance.contractAmount !== null) {
      lines.push(`- **${tr('projectReportFieldRemaining')}:** ${fmtAmount(finance.remainingAmount)}`)
    }

    if (!isClient) {
      lines.push(`- **${tr('projectReportFieldExpenses')}:** ${fmtAmount(finance.totalExpenses)}`)
      lines.push(`- **${tr('projectReportFieldNetProfit')}:** ${fmtAmount(finance.netProfit)}`)
      if (finance.projectedProfit !== null) {
        lines.push(
          `- **${tr('projectReportFieldProjectedProfit')}:** ${fmtAmount(finance.projectedProfit)}`,
        )
      }
      const hourlyRates = calculateProjectHourlyRates(
        finance.receivedAmount,
        finance.totalExpenses,
        stats.actualMinutes,
      )
      if (hourlyRates.status === 'ready' && hourlyRates.grossHourlyRate !== null && hourlyRates.netHourlyRate !== null) {
        lines.push(
          `- **${tr('projectReportFieldGrossHourlyRate')}:** ${tr('projectFinanceHourlyRateUnit', {
            amount: fmtAmount(hourlyRates.grossHourlyRate),
          })} (${tr('projectReportHourlyRateNote')})`,
        )
        lines.push(
          `- **${tr('projectReportFieldNetHourlyRate')}:** ${tr('projectFinanceHourlyRateUnit', {
            amount: fmtAmount(hourlyRates.netHourlyRate),
          })}`,
        )
      } else if (hourlyRates.status === 'too_short') {
        lines.push(
          `- **${tr('projectFinanceHourlyRateTitle')}:** ${tr('projectFinanceHourlyRateTooShort')}`,
        )
      }
    }

    if (installments.length > 0) {
      lines.push('')
      lines.push(`### ${tr('projectReportSubInstallments')}`)
      const sortedInst = [...installments].sort(
        (a, b) => a.order - b.order || a.createdAt.localeCompare(b.createdAt),
      )
      for (const inst of sortedInst) {
        const statusText = tr(
          inst.status === 'received'
            ? 'projectReportInstallmentReceived'
            : 'projectReportInstallmentPending',
        )
        const dateDetail =
          inst.status === 'received' && inst.receivedAt
            ? ` (${tr('projectReportInstallmentReceivedAt', { date: formatDate(inst.receivedAt) })})`
            : inst.dueDate
              ? ` (${tr('projectReportInstallmentDue', { date: formatDate(inst.dueDate) })})`
              : ''
        const check = inst.status === 'received' ? '[x]' : '[ ]'
        lines.push(
          `- ${check} **${inst.title}** — ${fmtAmount(inst.amount)} · ${statusText}${dateDetail}`,
        )
      }
    }

    if (!isClient) {
      lines.push('')
      lines.push(`### ${tr('projectReportSubExpensesByCategory')}`)
      if (expenses.length === 0) {
        lines.push(`- ${tr('projectReportNoExpenses')}`)
      } else {
        const byCat = new Map<ExpenseCategory, number>()
        for (const exp of expenses) {
          const amt = Math.max(0, Math.round(Number(exp.amount || 0)))
          byCat.set(exp.category, (byCat.get(exp.category) ?? 0) + amt)
        }
        for (const [cat, total] of byCat.entries()) {
          lines.push(`- **${expenseCategoryLabel(cat)}:** ${fmtAmount(total)}`)
        }

        lines.push('')
        lines.push(`### ${tr('projectReportSubExpenseItems')}`)
        const sortedExp = [...expenses].sort((a, b) => b.date.localeCompare(a.date))
        for (const exp of sortedExp) {
          const desc = exp.description?.trim() ? ` — ${exp.description.trim()}` : ''
          lines.push(
            `- ${formatDate(exp.date)} · ${expenseCategoryLabel(exp.category)}${desc}: ${fmtAmount(exp.amount)}`,
          )
        }
      }
    }

    lines.push('')
  }

  // Milestones
  const milestones = sortMilestones(Array.isArray(project.milestones) ? project.milestones : [])
  lines.push(`## ${tr('projectReportSecMilestones')}`)
  if (milestones.length === 0) {
    lines.push(`- ${tr('projectReportNoMilestones')}`)
  } else {
    const completedMilestones = milestones.filter((m) => m.completed)
    const upcomingMilestones = milestones.filter((m) => !m.completed)

    if (completedMilestones.length > 0) {
      lines.push(`### ${tr('projectReportSubCompletedMilestones')}`)
      for (const m of completedMilestones) {
        const due = m.dueDate ? ` (${formatDate(m.dueDate)})` : ''
        lines.push(`- [x] ${m.title}${due}`)
      }
    }
    if (upcomingMilestones.length > 0) {
      lines.push(`### ${tr('projectReportSubUpcomingMilestones')}`)
      for (const m of upcomingMilestones) {
        const due = m.dueDate ? ` (${formatDate(m.dueDate)})` : ''
        lines.push(`- [ ] ${m.title}${due}`)
      }
    }
  }
  lines.push('')

  // Tasks & Next Steps
  const activeTasks = tasks.filter((t) => !t.archived && t.status !== 'cancelled')
  const completedTasks = activeTasks.filter((t) => t.status === 'completed')
  const blockedTasks = activeTasks.filter((t) => t.status === 'blocked')
  const nextTasks = activeTasks.filter(
    (t) => t.status !== 'completed' && t.status !== 'blocked',
  )

  lines.push(
    `## ${tr(isClient ? 'projectReportSecTasksClient' : 'projectReportSecTasksPersonal')}`,
  )
  if (!isClient) {
    lines.push(
      `- ${tr('projectReportTaskStatsLine', {
        open: formatNumberForLang(stats.openTasks, lang),
        total: formatNumberForLang(stats.totalTasks, lang),
        overdue: formatNumberForLang(stats.overdueTasks, lang),
        blocked: formatNumberForLang(stats.blockedTasks, lang),
      })}`,
    )
  }

  if (activeTasks.length === 0) {
    lines.push(`- ${tr('projectReportNoTasks')}`)
  } else if (includeTaskDetails) {
    if (completedTasks.length > 0) {
      lines.push(`### ${tr('projectReportSubCompletedTasks')}`)
      for (const task of completedTasks) {
        lines.push(`- [x] ${task.title}`)
      }
    }
    if (nextTasks.length > 0) {
      lines.push(`### ${tr('projectReportSubNextTasks')}`)
      for (const task of nextTasks) {
        const isOverdue = !isClient && task.dueDate && new Date(task.dueDate) < now
        const due = task.dueDate ? ` (${formatDate(task.dueDate)})` : ''
        const overdueSuffix = isOverdue ? ` — ${tr('projectReportSubOverdueTag')}` : ''
        lines.push(`- [ ] ${task.title}${due}${overdueSuffix}`)
      }
    }
    if (!isClient && blockedTasks.length > 0) {
      lines.push(`### ${tr('projectReportSubBlockedTasks')}`)
      for (const task of blockedTasks) {
        const due = task.dueDate ? ` (${formatDate(task.dueDate)})` : ''
        lines.push(`- [ ] ${task.title}${due}`)
      }
    }
  } else {
    lines.push(
      `- ${tr('projectReportSubCompletedTasks')}: ${formatNumberForLang(completedTasks.length, lang)}`,
    )
    lines.push(
      `- ${tr('projectReportSubNextTasks')}: ${formatNumberForLang(nextTasks.length, lang)}`,
    )
  }
  lines.push('')

  // Personal-only: Time comparison + Notes
  if (!isClient) {
    lines.push(`## ${tr('projectReportSecTimeComparison')}`)
    lines.push(
      `- **${tr('projectReportFieldEstimatedTime')}:** ${formatDuration(stats.estimatedMinutes)}`,
    )
    lines.push(
      `- **${tr('projectReportFieldActualTime')}:** ${formatDuration(stats.actualMinutes)}`,
    )
    const accuracyText =
      stats.estimateAccuracy !== null
        ? tr('projectReportAccuracyValue', {
            p: formatNumberForLang(Math.round(stats.estimateAccuracy * 100), lang),
          })
        : tr('projectReportAccuracyUnavailable')
    lines.push(`- **${tr('projectReportFieldEstimateAccuracy')}:** ${accuracyText}`)
    lines.push('')

    lines.push(`## ${tr('projectReportSecNotes')}`)
    if (notes.length === 0) {
      lines.push(`- ${tr('projectReportNoNotes')}`)
    } else {
      for (const note of notes) {
        const typeLabel = tr(
          note.noteType === 'decision'
            ? 'projectDocsNoteTypeDecision'
            : 'projectDocsNoteTypeNormal',
        )
        lines.push(`### ${note.title} (${typeLabel} · ${formatDate(note.noteDate)})`)
        if (note.content?.trim()) {
          lines.push(note.content.trim())
        }
        lines.push('')
      }
    }
    if (notes.length === 0) lines.push('')
  }

  // Files
  const visibleAttachments = isClient
    ? attachments.filter((att) => att.clientVisible === true)
    : attachments

  lines.push(
    `## ${tr(isClient ? 'projectReportSecFilesClient' : 'projectReportSecFilesPersonal')}`,
  )
  if (visibleAttachments.length === 0) {
    lines.push(`- ${tr(isClient ? 'projectReportNoClientFiles' : 'projectReportNoFiles')}`)
  } else {
    for (const att of visibleAttachments) {
      const uploaded = tr('projectReportFileUploadedAt', { date: formatDate(att.createdAt) })
      const sizeStr = isFa ? toPersianDigits(formatBytes(att.size)) : formatBytes(att.size)
      if (isClient) {
        lines.push(`- **${att.filename}** (${sizeStr}) · ${uploaded}`)
      } else {
        const visLabel = tr(
          att.clientVisible
            ? 'projectReportFileVisibilityClient'
            : 'projectReportFileVisibilityPrivate',
        )
        lines.push(`- **${att.filename}** [${visLabel}] (${sizeStr}) · ${uploaded}`)
      }
    }
  }

  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim()
}

/**
 * Extract all meaningful numeric tokens from a report, normalizing Persian/Arabic
 * digits to ASCII and stripping thousand separators (`٬`, `,`).
 */
export function extractReportNumbers(text: string): string[] {
  const normalized = normalizeDigitsToEn(text).replace(/٫/g, '.')
  const matches = normalized.match(/\d+(?:[,٬]\d+)*(?:\.\d+)?/g)
  if (!matches) return []
  return matches.map((token) => token.replace(/[,٬]/g, ''))
}

/**
 * Verify that AI polishing preserved every numeric value from the deterministic report
 * without altering, removing, or inventing numbers.
 */
export function verifyReportNumbersPreserved(
  originalText: string,
  polishedText: string,
): ReportNumberVerification {
  const origNums = extractReportNumbers(originalText)
  const polishedNums = extractReportNumbers(polishedText)

  const origCounts = new Map<string, number>()
  for (const n of origNums) {
    origCounts.set(n, (origCounts.get(n) ?? 0) + 1)
  }

  const polishedCounts = new Map<string, number>()
  for (const n of polishedNums) {
    polishedCounts.set(n, (polishedCounts.get(n) ?? 0) + 1)
  }

  const missing: string[] = []
  for (const [num, count] of origCounts.entries()) {
    const pCount = polishedCounts.get(num) ?? 0
    if (pCount < count) {
      missing.push(num)
    }
  }

  const added: string[] = []
  for (const [num, count] of polishedCounts.entries()) {
    const oCount = origCounts.get(num) ?? 0
    if (count > oCount) {
      added.push(num)
    }
  }

  return {
    ok: missing.length === 0 && added.length === 0,
    missing,
    added,
  }
}

function buildPolishPrompts(
  baseMarkdown: string,
  kind: ProjectReportKind,
  lang: Language,
): { systemPrompt: string; userPrompt: string } {
  if (lang === 'fa') {
    return {
      systemPrompt: [
        'تو ویراستار حرفه‌ای گزارش‌های پروژه هستی.',
        'فقط نثر و جمله‌بندی گزارش زیر را روان‌تر، منسجم‌تر و حرفه‌ای‌تر کن.',
        'قوانین قطعی و غیرقابل نقض:',
        '۱. هیچ عدد، مبلغ تومانی، درصد، تاریخ، مدت‌زمان یا نام فایلی را تغییر نده، رُند نکن، حذف نکن و اضافه نکن.',
        '۲. ساختار Markdown (تیترها، لیست‌ها و چک‌باکس‌ها) را حفظ کن.',
        '۳. هیچ اطلاعات جدیدی از خودت اضافه نکن.',
        kind === 'client'
          ? '۴. لحن گزارش باید رسمی، محترمانه و مناسب ارسال برای کارفرما باشد.'
          : '۴. لحن گزارش باید شفاف، تحلیلی و مناسب مرور شخصی باشد.',
      ].join('\n'),
      userPrompt: baseMarkdown,
    }
  }

  return {
    systemPrompt: [
      'You are a professional project report editor.',
      'Only polish the prose and phrasing of the following report to make it smoother and more professional.',
      'Strict rules:',
      '1. Do NOT change, round, delete, or add any number, Toman amount, percentage, date, duration, or file name.',
      '2. Preserve the Markdown structure (headings, lists, and checkboxes).',
      '3. Do not invent or add any new facts.',
      kind === 'client'
        ? '4. Keep the tone formal, clear, and client-ready.'
        : '4. Keep the tone clear, analytical, and suited for personal review.',
    ].join('\n'),
    userPrompt: baseMarkdown,
  }
}

/**
 * Optional AI prose polishing using the active provider in `assistantStore`
 * (via `/api-proxy/*` and server `secrets.json` when available), followed by
 * deterministic numeric guard verification.
 */
export async function polishProjectReportWithAI(input: {
  baseMarkdown: string
  kind: ProjectReportKind
  language?: Language
  signal?: AbortSignal
}): Promise<PolishProjectReportAiResult> {
  const lang: Language = input.language ?? useI18n.getState().language
  const assistantState = useAssistantStore.getState()

  if (isServerStorage() && !assistantState.secretsLoaded) {
    await assistantState.loadSecretStatus({ autoMigrate: true }).catch(() => {})
  }

  const latestState = useAssistantStore.getState()
  const activeProvId = latestState.settings.activeProviderId
  const provider =
    latestState.settings.providers[activeProvId] || DEFAULT_AI_PROVIDERS[activeProvId]
  const hasServerKey = Boolean(latestState.serverSecrets.providers[activeProvId]?.hasKey)
  const hasClientKey = Boolean(provider.apiKey?.trim())

  if (!hasClientKey && !hasServerKey) {
    return {
      ok: false,
      reason: 'missing_key',
      error: translate(lang, 'projectReportAiMissingKey'),
    }
  }

  const { systemPrompt, userPrompt } = buildPolishPrompts(input.baseMarkdown, input.kind, lang)

  try {
    const raw = await requestProviderCompletion({
      provider,
      systemPrompt,
      messages: [{ role: 'user', content: userPrompt }],
      hasServerKey,
      temperature: 0.25,
      signal: input.signal,
    })

    const cleaned = raw.trim()
    if (!cleaned) {
      return {
        ok: false,
        reason: 'error',
        error: translate(lang, 'projectReportAiEmptyResponse'),
      }
    }

    const verification = verifyReportNumbersPreserved(input.baseMarkdown, cleaned)
    return {
      ok: true,
      polishedText: cleaned,
      verification,
      providerName: provider.name,
      model: provider.selectedModel,
    }
  } catch (err) {
    if (err instanceof AIProviderError) {
      if (err.isMissingKey) {
        return { ok: false, reason: 'missing_key', error: err.message }
      }
      if (err.isQuota) {
        return { ok: false, reason: 'quota', error: err.message }
      }
      return { ok: false, reason: 'error', error: err.message }
    }

    const message = (err as Error)?.message || ''
    const isNetwork =
      err instanceof TypeError || /network|fetch|failed to fetch|offline/i.test(message)
    return {
      ok: false,
      reason: isNetwork ? 'network' : 'error',
      error: message || translate(lang, 'projectReportAiNetworkError'),
    }
  }
}
