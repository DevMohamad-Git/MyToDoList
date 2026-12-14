import {
  FloppyDisk,
  GearSix,
  Robot,
  Sparkle,
  Warning,
  WifiSlash,
} from '@phosphor-icons/react'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link, useInRouterContext } from 'react-router-dom'
import {
  Button,
  Card,
  CardBody,
  CardHeader,
  Field,
  StatTile,
  Textarea,
  toast,
} from '@/components/ui'
import { computeRangeStats, toScoredTask } from '@/services/analytics'
import { DEFAULT_AI_PROVIDERS } from '@/services/ai/providers'
import {
  buildLocalWeeklyAnalysis,
  generateWeeklyReviewAiAnalysis,
  type WeeklyReviewAnalysisInput,
} from '@/services/ai/weeklyReviewAnalysis'
import { computeScore, type ScoreResult } from '@/services/scoring'
import { isServerStorage } from '@/storage/driver'
import { reviewRepo } from '@/storage/reviewRepo'
import { useCurrentDay } from '@/hooks/useCurrentDay'
import type { useSnapshot } from '@/hooks/useSnapshot'
import { useAssistantStore } from '@/stores/assistantStore'
import { useWorkspaceId } from '@/stores/workspace'
import { useI18n, useT } from '@/i18n'
import type { DayKey, WeeklyReview } from '@/types'
import { cn } from '@/utils/cn'
import { addDays, formatDayLabel, formatDuration, fromDayKey, toDayKey } from '@/utils/date'
import { ScoreBreakdownModal } from './ScoreBreakdownModal'
import { StatInspectModal, type InspectTab } from './StatInspectModal'
import { WeeklyTrendChart } from './WeeklyTrendChart'
import { WeekNav } from './WeekNav'

interface WeeklyReviewPanelProps {
  weekStartDay: DayKey
  setWeekStartDay: (d: DayKey) => void
  currentWeekStart: DayKey
  existing: WeeklyReview | undefined
  allWeekly: WeeklyReview[]
  snapshot: NonNullable<ReturnType<typeof useSnapshot>>
}

function SafeSettingsLink({
  to,
  className,
  children,
}: {
  to: string
  className?: string
  children: ReactNode
}) {
  const inRouter = useInRouterContext()
  if (inRouter) {
    return (
      <Link to={to} className={className}>
        {children}
      </Link>
    )
  }
  return (
    <a href={to} className={className}>
      {children}
    </a>
  )
}

export function WeeklyReviewPanel({
  weekStartDay,
  setWeekStartDay,
  currentWeekStart,
  existing,
  allWeekly,
  snapshot,
}: WeeklyReviewPanelProps) {
  const t = useT()
  const language = useI18n((s) => s.language)
  const workspaceId = useWorkspaceId()
  const todayStr = useCurrentDay()
  const activeProviderId = useAssistantStore((s) => s.settings.activeProviderId)
  const aiProviders = useAssistantStore((s) => s.settings.providers)
  const serverSecrets = useAssistantStore((s) => s.serverSecrets)
  const secretsLoaded = useAssistantStore((s) => s.secretsLoaded)
  const loadSecretStatus = useAssistantStore((s) => s.loadSecretStatus)

  // Modals state
  const [inspectTab, setInspectTab] = useState<InspectTab | null>(null)
  const [scoreModalOpen, setScoreModalOpen] = useState(false)

  // Generate full 7 days for the week to keep grid layout intact
  const all7DayKeys = useMemo<DayKey[]>(() => {
    const start = fromDayKey(weekStartDay)
    return Array.from({ length: 7 }, (_, i) => toDayKey(addDays(start, i)))
  }, [weekStartDay])

  const weekEndDay = all7DayKeys[6] ?? weekStartDay

  // Only pass days up to today to compute realistic past metrics
  const activeDayKeys = useMemo<DayKey[]>(() => {
    return all7DayKeys.filter((d) => d <= todayStr)
  }, [all7DayKeys, todayStr])

  const weekStats = useMemo(
    () => computeRangeStats(snapshot, activeDayKeys.length > 0 ? activeDayKeys : [weekStartDay]),
    [snapshot, activeDayKeys, weekStartDay],
  )

  // Delta comparisons with previous week
  const prevWeekStart = useMemo(
    () => toDayKey(addDays(fromDayKey(weekStartDay), -7)),
    [weekStartDay],
  )
  const existingPrevWeekly = useMemo(
    () => allWeekly.find((r) => r.weekStart === prevWeekStart),
    [allWeekly, prevWeekStart],
  )

  // Extract weekly tasks & sessions for inspection modal
  const allWeekTasks = useMemo(() => {
    const dayKeySet = new Set(all7DayKeys)
    return (snapshot.tasks ?? []).filter(
      (t) =>
        !t.archived &&
        ((t.startDate && dayKeySet.has(toDayKey(t.startDate))) ||
          (t.dueDate && dayKeySet.has(toDayKey(t.dueDate))) ||
          (t.completedAt && dayKeySet.has(toDayKey(t.completedAt)))),
    )
  }, [snapshot.tasks, all7DayKeys])

  const allWeekCompleted = useMemo(
    () => allWeekTasks.filter((t) => t.status === 'completed'),
    [allWeekTasks],
  )

  const allWeekOpen = useMemo(
    () => allWeekTasks.filter((t) => t.status !== 'completed' && t.status !== 'cancelled'),
    [allWeekTasks],
  )

  const allWeekFocusSessions = useMemo(() => {
    const dayKeySet = new Set(all7DayKeys)
    return (snapshot.focusSessions ?? []).filter((s) => dayKeySet.has(s.day))
  }, [snapshot.focusSessions, all7DayKeys])

  // Weekly Score Breakdown Synthesis using user's configured scoring weights
  const weeklyScoreResult = useMemo<ScoreResult>(() => {
    const noData = weekStats.days.every((d) => d.noData)
    const activeDaysCount = Math.max(1, activeDayKeys.length)
    const computed = computeScore({
      tasks: allWeekTasks.filter((t) => !t.parentTaskId).map(toScoredTask),
      metDeadlines: weekStats.metDeadlines,
      missedDeadlines: weekStats.missedDeadlines,
      focusMinutes: weekStats.focusMinutes,
      focusTarget: (snapshot.settings.planning.dailyFocusTarget || 0) * activeDaysCount,
      plannedMinutes: weekStats.estimatedMinutes,
      actualMinutes: weekStats.actualMinutes,
      activeDaysInWindow: weekStats.activeDays,
      consistencyWindow: activeDaysCount,
      weights: snapshot.settings.scoring.weights,
    })

    return {
      score: weekStats.score,
      rating: weekStats.rating,
      noData,
      components: computed.components,
    }
  }, [
    weekStats,
    allWeekTasks,
    activeDayKeys.length,
    snapshot.settings.planning.dailyFocusTarget,
    snapshot.settings.scoring.weights,
  ])

  // Form states
  const [highlights, setHighlights] = useState(existing?.highlights ?? '')
  const [challenges, setChallenges] = useState(existing?.challenges ?? '')
  const [nextWeekFocus, setNextWeekFocus] = useState(existing?.nextWeekFocus ?? '')
  const [notes, setNotes] = useState(existing?.notes ?? '')
  const [aiAnalysis, setAiAnalysis] = useState(existing?.aiAnalysis ?? null)
  const [isDirty, setIsDirty] = useState(false)
  const [busy, setBusy] = useState(false)
  const [isGeneratingAi, setIsGeneratingAi] = useState(false)
  const [aiError, setAiError] = useState<{
    reason: 'missing_key' | 'quota' | 'network' | 'error'
    message: string
  } | null>(null)
  const [saveStatus, setSaveStatus] = useState<'saved' | 'unsaved' | 'saving' | 'idle'>(
    existing ? 'saved' : 'idle',
  )

  useEffect(() => {
    if (isServerStorage() && !secretsLoaded) {
      void loadSecretStatus({ autoMigrate: true }).catch(() => {})
    }
  }, [secretsLoaded, loadSecretStatus])

  const activeProvider = aiProviders[activeProviderId] || DEFAULT_AI_PROVIDERS[activeProviderId]
  const hasConfiguredAiKey = Boolean(
    activeProvider?.apiKey?.trim() || serverSecrets.providers[activeProviderId]?.hasKey,
  )

  // Refs for zero-loss auto-save flush
  const formRef = useRef({ highlights, challenges, nextWeekFocus, notes, aiAnalysis })
  formRef.current = { highlights, challenges, nextWeekFocus, notes, aiAnalysis }
  const isDirtyRef = useRef(isDirty)
  isDirtyRef.current = isDirty
  const currentWeekStartRef = useRef(weekStartDay)
  currentWeekStartRef.current = weekStartDay

  // Core save function
  const save = useCallback(
    async (targetWeek = weekStartDay, overrideData = formRef.current) => {
      if (!weekStats) return
      setBusy(true)
      setSaveStatus('saving')
      try {
        await reviewRepo.saveWeekly(workspaceId, targetWeek, {
          score: Math.round(weekStats.score),
          completionRate: weekStats.completionRate,
          focusMinutes: weekStats.focusMinutes,
          bestDay: weekStats.bestDay?.day ?? null,
          weakestDay: weekStats.weakestDay?.day ?? null,
          highlights: overrideData.highlights,
          challenges: overrideData.challenges,
          nextWeekFocus: overrideData.nextWeekFocus,
          notes: overrideData.notes,
          aiAnalysis: overrideData.aiAnalysis,
        })
        setIsDirty(false)
        setSaveStatus('saved')
        toast.success(t('reviewsToastWeeklySaved', { day: formatDayLabel(targetWeek) }))
      } catch (error) {
        setSaveStatus('unsaved')
        toast.error((error as Error).message || 'Could not save the weekly review')
      } finally {
        setBusy(false)
      }
    },
    [weekStats, workspaceId, weekStartDay, t],
  )

  // Safe week shift: flushes unsaved data for previous week before switching
  const shiftWeek = useCallback(
    (deltaDays: number) => {
      if (isDirtyRef.current) {
        void save(currentWeekStartRef.current, formRef.current)
      }
      setWeekStartDay(toDayKey(addDays(fromDayKey(weekStartDay), deltaDays)))
    },
    [save, setWeekStartDay, weekStartDay],
  )

  // Safe setter for current week
  const handleSafeSetWeek = useCallback(
    (nextWeek: DayKey) => {
      if (nextWeek === weekStartDay) return
      if (isDirtyRef.current) {
        void save(currentWeekStartRef.current, formRef.current)
      }
      setWeekStartDay(nextWeek)
    },
    [save, setWeekStartDay, weekStartDay],
  )

  // Reset form when active week changes
  useEffect(() => {
    setHighlights(existing?.highlights ?? '')
    setChallenges(existing?.challenges ?? '')
    setNextWeekFocus(existing?.nextWeekFocus ?? '')
    setNotes(existing?.notes ?? '')
    setAiAnalysis(existing?.aiAnalysis ?? null)
    setAiError(null)
    setIsDirty(false)
    setSaveStatus(existing ? 'saved' : 'idle')
  }, [weekStartDay, existing])

  // Flush on tab close / browser reload
  useEffect(() => {
    const handleBeforeUnload = () => {
      if (isDirtyRef.current) {
        void save(currentWeekStartRef.current, formRef.current)
      }
    }
    window.addEventListener('beforeunload', handleBeforeUnload)
    return () => window.removeEventListener('beforeunload', handleBeforeUnload)
  }, [save])

  // Debounced auto-save (2.5s)
  const autoSaveTimerRef = useRef<NodeJS.Timeout | null>(null)
  useEffect(() => {
    if (!isDirty) return
    setSaveStatus('unsaved')
    if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current)
    autoSaveTimerRef.current = setTimeout(() => {
      void save()
    }, 2500)
    return () => {
      if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current)
    }
  }, [isDirty, save])

  const buildAnalysisInput = useCallback((): WeeklyReviewAnalysisInput => {
    const elapsedDays = activeDayKeys.length > 0 ? activeDayKeys : [weekStartDay]
    return {
      language,
      weekStartDay,
      weekEndDay,
      activeDayCount: Math.max(1, elapsedDays.length),
      weekDayKeys: elapsedDays,
      weekStats,
      scoreResult: weeklyScoreResult,
      habits: snapshot.habits ?? [],
      habitEntries: snapshot.habitEntries ?? [],
      reflection: {
        highlights: formRef.current.highlights,
        challenges: formRef.current.challenges,
        nextWeekFocus: formRef.current.nextWeekFocus,
        notes: formRef.current.notes,
      },
    }
  }, [
    language,
    weekStartDay,
    weekEndDay,
    activeDayKeys,
    weekStats,
    weeklyScoreResult,
    snapshot.habits,
    snapshot.habitEntries,
  ])

  // Real AI weekly analysis using user's active provider & server secrets proxy
  const handleGenerateAiAnalysis = async () => {
    if (!weekStats || isGeneratingAi) return
    setIsGeneratingAi(true)
    setAiError(null)

    try {
      const result = await generateWeeklyReviewAiAnalysis(buildAnalysisInput())
      if (!result.ok) {
        setAiError({ reason: result.reason, message: result.error })
        if (result.reason === 'missing_key') {
          toast.info(t('reviewsWeeklyAiMissingKeyTitle'))
        } else {
          toast.error(result.error)
        }
        return
      }

      if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current)
      setAiAnalysis(result.analysis)
      await save(currentWeekStartRef.current, {
        ...formRef.current,
        aiAnalysis: result.analysis,
      })
      toast.success(t('reviewsWeeklyAiGeneratedAt'))
    } finally {
      setIsGeneratingAi(false)
    }
  }

  // Offline deterministic fallback summary (always available without API key or internet)
  const handleGenerateOfflineFallback = async () => {
    if (!weekStats || isGeneratingAi) return
    setAiError(null)
    const summary = buildLocalWeeklyAnalysis(buildAnalysisInput())
    if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current)
    setAiAnalysis(summary)
    await save(currentWeekStartRef.current, {
      ...formRef.current,
      aiAnalysis: summary,
    })
    toast.success(t('reviewsWeeklyAiLocalGenerated'))
  }

  // Ctrl+Enter shortcut to save
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault()
      void save()
    }
  }

  // Export to markdown
  const handleExportMarkdown = () => {
    const lines = [
      `# ${t('reviewsWeeklyReflectionTitle')} · ${formatDayLabel(weekStartDay)}`,
      `- **${t('reviewsStatCompletionRate')}:** ${weekStats.completionRate}%`,
      `- **${t('reviewsStatFocus')}:** ${formatDuration(weekStats.focusMinutes)}`,
      `- **${t('reviewsStatDeadlines')}:** ${weekStats.deadlineDiscipline}%`,
      `- **${t('reviewsStatActiveDays')}:** ${weekStats.activeDays}/${all7DayKeys.length}`,
      '',
      `## ${t('reviewsWeeklyHighlights')}`,
      highlights || '—',
      '',
      `## ${t('reviewsWeeklyChallenges')}`,
      challenges || '—',
      '',
      `## ${t('reviewsWeeklyNextFocus')}`,
      nextWeekFocus || '—',
      '',
      aiAnalysis ? `## تحلیل هفتگی\n${aiAnalysis}` : '',
    ].filter(Boolean)

    navigator.clipboard.writeText(lines.join('\n')).then(() => {
      toast.success(t('reviewsExportCopied'))
    })
  }

  // Calculation of weekly delta hints
  const completionDelta = existingPrevWeekly
    ? weekStats.completionRate - (existingPrevWeekly.completionRate ?? 0)
    : null
  const focusDeltaMinutes = existingPrevWeekly
    ? weekStats.focusMinutes - (existingPrevWeekly.focusMinutes ?? 0)
    : null

  return (
    <div className="flex flex-col gap-4" onKeyDown={handleKeyDown}>
      {/* Week Navigator */}
      <WeekNav
        weekStartDay={weekStartDay}
        setWeekStartDay={handleSafeSetWeek}
        currentWeekStart={currentWeekStart}
        weekEndDay={weekEndDay}
        saveStatus={saveStatus}
        weekStats={weekStats}
        onExportMarkdown={handleExportMarkdown}
        shiftWeek={shiftWeek}
        onScoreClick={() => setScoreModalOpen(true)}
      />

      {/* Interactive Week Key Metrics Grid */}
      <div className="grid gap-3 sm:grid-cols-4">
        <StatTile
          label={t('reviewsStatCompletionRate')}
          value={`${weekStats.completionRate}%`}
          tone="positive"
          onClick={() => setInspectTab('completed')}
          title="کلیک برای مشاهده کارهای تکمیل‌شده این هفته"
          hint={
            completionDelta !== null
              ? `${completionDelta >= 0 ? '+' : ''}${completionDelta}٪ نسبت به هفته پیش`
              : `${weekStats.completedTasks} / ${weekStats.plannedTasks} ${t('navTasks')}`
          }
        />
        <StatTile
          label={t('reviewsStatFocus')}
          value={formatDuration(weekStats.focusMinutes)}
          tone="accent"
          onClick={() => setInspectTab('focus')}
          title="کلیک برای مشاهده نشست‌های تمرکز این هفته"
          hint={
            focusDeltaMinutes !== null
              ? `${focusDeltaMinutes >= 0 ? '+' : ''}${formatDuration(focusDeltaMinutes)} نسبت به هفته پیش`
              : t('reviewsStatFocusHint', { sessions: weekStats.focusSessions })
          }
        />
        <StatTile
          label={t('reviewsStatDeadlines')}
          value={`${weekStats.deadlineDiscipline}%`}
          onClick={() => setInspectTab('deadlines')}
          title="کلیک برای مشاهده مهلت‌ها و ددلاین‌های هفته"
          hint={`${weekStats.metDeadlines} ${t('stCompleted')} · ${weekStats.missedDeadlines} ${t('stBlocked')}`}
        />
        <StatTile
          label={t('reviewsStatActiveDays')}
          value={`${weekStats.activeDays}/${all7DayKeys.length}`}
          onClick={() => setInspectTab('planned')}
          title="کلیک برای مشاهده کل کارهای هفته"
          hint={t('reviewsStatActiveDaysHint', { consistency: weekStats.consistency })}
        />
      </div>

      {/* 7-Day Performance Trend Chart */}
      <WeeklyTrendChart
        days={weekStats.days}
        all7DayKeys={all7DayKeys}
        bestDay={weekStats.bestDay}
      />

      {/* Smart Analytical Summary */}
      <Card className="border-accent/30 bg-gradient-to-br from-accent/5 to-transparent">
        <CardHeader
          title={t('reviewsWeeklyAiTitle')}
          icon={<Robot className="size-4 text-accent" />}
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => void handleGenerateOfflineFallback()}
                disabled={isGeneratingAi}
              >
                <WifiSlash className="size-3.5 text-muted-foreground me-1.5" />
                {t('reviewsWeeklyAiLocalBtn')}
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => void handleGenerateAiAnalysis()}
                disabled={isGeneratingAi}
              >
                <Sparkle className={cn('size-3.5 text-accent me-1.5', isGeneratingAi && 'animate-spin')} />
                {isGeneratingAi
                  ? t('reviewsWeeklyAiLoading')
                  : aiAnalysis
                    ? t('reviewsWeeklyAiRegenerate')
                    : t('reviewsWeeklyAiGenerate')}
              </Button>
            </div>
          }
        />
        <CardBody className="flex flex-col gap-3">
          {aiError || (!hasConfiguredAiKey && !isGeneratingAi && !aiAnalysis) ? (
            <div
              className={cn(
                'flex flex-col gap-2.5 rounded-xl border p-3.5 text-xs',
                aiError && aiError.reason !== 'missing_key'
                  ? 'border-rose-500/30 bg-rose-500/10 text-rose-500'
                  : 'border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400',
              )}
            >
              <div className="flex items-start gap-2">
                <Warning className="mt-0.5 size-4 shrink-0" />
                <div className="space-y-1">
                  <p className="font-semibold">
                    {aiError?.reason === 'missing_key' || !aiError
                      ? t('reviewsWeeklyAiMissingKeyTitle')
                      : t('reviewsWeeklyAiErrorTitle')}
                  </p>
                  <p className="opacity-90 leading-relaxed">
                    {aiError ? aiError.message : t('reviewsWeeklyAiMissingKeyHint')}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <SafeSettingsLink
                  to="/settings?tab=assistant"
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-card px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-muted"
                >
                  <GearSix className="size-3.5" />
                  <span>{t('reviewsWeeklyAiOpenSettings')}</span>
                </SafeSettingsLink>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => void handleGenerateOfflineFallback()}
                  disabled={isGeneratingAi}
                >
                  <WifiSlash className="size-3.5 me-1.5" />
                  {t('reviewsWeeklyAiLocalBtn')}
                </Button>
              </div>
            </div>
          ) : null}

          {aiAnalysis ? (
            <div className="rounded-xl border border-accent/20 bg-background/60 p-4 text-sm whitespace-pre-line leading-relaxed">
              {aiAnalysis}
            </div>
          ) : !aiError && hasConfiguredAiKey ? (
            <p className="text-xs text-muted-foreground py-2 italic">
              {t('reviewsWeeklyAiEmpty')}
            </p>
          ) : null}
        </CardBody>
      </Card>

      {/* Reflection Form */}
      <Card>
        <CardHeader
          title={t('reviewsWeeklyReflectionTitle')}
          description={saveStatus === 'saved' ? t('reviewsSavedBadge') : t('reviewsUnsavedChanges')}
          icon={<Sparkle className="size-4" />}
          actions={
            <Button variant="primary" size="sm" onClick={() => void save()} disabled={busy}>
              <FloppyDisk className="size-3.5" />
              {busy ? t('reviewsSaving') : t('reviewsSaveButton')}
            </Button>
          }
        />
        <CardBody className="flex flex-col gap-4">
          <Field label={t('reviewsWeeklyHighlights')}>
            <Textarea
              value={highlights}
              onChange={(e) => {
                setHighlights(e.target.value)
                setIsDirty(true)
              }}
              rows={3}
            />
          </Field>
          <Field label={t('reviewsWeeklyChallenges')}>
            <Textarea
              value={challenges}
              onChange={(e) => {
                setChallenges(e.target.value)
                setIsDirty(true)
              }}
              rows={3}
            />
          </Field>
          <Field label={t('reviewsWeeklyNextFocus')}>
            <Textarea
              value={nextWeekFocus}
              onChange={(e) => {
                setNextWeekFocus(e.target.value)
                setIsDirty(true)
              }}
              rows={3}
            />
          </Field>
          <Field label={t('reviewsNotes')}>
            <Textarea
              value={notes}
              onChange={(e) => {
                setNotes(e.target.value)
                setIsDirty(true)
              }}
              rows={2}
            />
          </Field>
        </CardBody>
      </Card>

      {/* Task & Stat Details Inspection Modal */}
      <StatInspectModal
        open={inspectTab !== null}
        onClose={() => setInspectTab(null)}
        initialTab={inspectTab ?? 'completed'}
        day={weekStartDay}
        workload={allWeekTasks}
        completed={allWeekCompleted}
        openTasks={allWeekOpen}
        focusSessions={allWeekFocusSessions}
        projects={snapshot.projects ?? []}
      />

      {/* Weekly Score Breakdown Analysis Modal */}
      <ScoreBreakdownModal
        open={scoreModalOpen}
        onClose={() => setScoreModalOpen(false)}
        scoreResult={weeklyScoreResult}
        title={`تحلیل و جزئیات امتیاز هفته ${formatDayLabel(weekStartDay)}`}
        subtitle="بررسی شاخص‌های تجمیعی، دقت تخمین و ثبات عملکرد در طول هفته"
      />
    </div>
  )
}
