import type { RangeStats } from '@/services/analytics'
import type { ScoreResult } from '@/services/scoring'
import { isHabitDue } from '@/services/streaks'
import { isServerStorage } from '@/storage/driver'
import { useAssistantStore } from '@/stores/assistantStore'
import type { DayKey, Habit, HabitEntry } from '@/types'
import { formatDayLabel, fromDayKey } from '@/utils/date'
import { AIProviderError, requestProviderCompletion } from './aiClient'
import { DEFAULT_AI_PROVIDERS } from './providers'

export interface WeeklyReviewReflectionInput {
  highlights: string
  challenges: string
  nextWeekFocus: string
  notes: string
}

export interface WeeklyReviewAnalysisInput {
  language: 'fa' | 'en'
  weekStartDay: DayKey
  weekEndDay: DayKey
  activeDayCount: number
  weekDayKeys: DayKey[]
  weekStats: RangeStats
  scoreResult: ScoreResult
  habits: Habit[]
  habitEntries: HabitEntry[]
  reflection: WeeklyReviewReflectionInput
}

export interface WeeklyHabitSummaryItem {
  id: string
  title: string
  frequency: Habit['frequency']
  target: number
  completedDays: number
  dueDays: number
  totalCount: number
}

export interface WeeklyHabitSummary {
  totalHabits: number
  totalCompletedUnits: number
  items: WeeklyHabitSummaryItem[]
}

export type WeeklyReviewAiResult =
  | {
      ok: true
      analysis: string
      providerName: string
      model: string
    }
  | {
      ok: false
      reason: 'missing_key' | 'quota' | 'network' | 'error'
      error: string
    }

/**
 * Summarizes active habits' completion within the reviewed week's day keys.
 */
export function summarizeWeeklyHabits(
  habits: Habit[],
  habitEntries: HabitEntry[],
  weekDayKeys: DayKey[],
): WeeklyHabitSummary {
  const activeHabits = habits.filter((h) => !h.archived)
  const daySet = new Set(weekDayKeys)
  const items: WeeklyHabitSummaryItem[] = []
  let totalCompletedUnits = 0

  for (const habit of activeHabits) {
    const target = Math.max(1, habit.target)
    const countsByDay = new Map<DayKey, number>()
    let totalCount = 0

    for (const entry of habitEntries) {
      if (entry.habitId !== habit.id || !daySet.has(entry.day)) continue
      countsByDay.set(entry.day, (countsByDay.get(entry.day) ?? 0) + entry.count)
      totalCount += entry.count
    }

    totalCompletedUnits += totalCount

    if (habit.frequency === 'weekly') {
      items.push({
        id: habit.id,
        title: habit.title,
        frequency: habit.frequency,
        target,
        completedDays: totalCount >= target ? 1 : 0,
        dueDays: 1,
        totalCount,
      })
      continue
    }

    let dueDays = 0
    let completedDays = 0
    for (const day of weekDayKeys) {
      if (!isHabitDue(habit, fromDayKey(day))) continue
      dueDays++
      if ((countsByDay.get(day) ?? 0) >= target) {
        completedDays++
      }
    }

    items.push({
      id: habit.id,
      title: habit.title,
      frequency: habit.frequency,
      target,
      completedDays,
      dueDays,
      totalCount,
    })
  }

  return {
    totalHabits: activeHabits.length,
    totalCompletedUnits,
    items,
  }
}

/**
 * Builds a structured system + user prompt in the active UI language containing
 * real weekly metrics, scoring breakdown weights, habit consistency, and user reflections.
 */
export function buildWeeklyReviewPrompt(input: WeeklyReviewAnalysisInput): {
  systemPrompt: string
  userPrompt: string
} {
  const {
    language,
    weekStartDay,
    weekEndDay,
    activeDayCount,
    weekDayKeys,
    weekStats,
    scoreResult,
    habits,
    habitEntries,
    reflection,
  } = input

  const isFa = language === 'fa'
  const habitsSummary = summarizeWeeklyHabits(habits, habitEntries, weekDayKeys)

  const topDayLabel = weekStats.bestDay
    ? `${formatDayLabel(weekStats.bestDay.day)} (${Math.round(weekStats.bestDay.score)}/100)`
    : isFa
      ? 'ثبت نشده'
      : 'N/A'
  const lowDayLabel = weekStats.weakestDay
    ? `${formatDayLabel(weekStats.weakestDay.day)} (${Math.round(weekStats.weakestDay.score)}/100)`
    : isFa
      ? 'ثبت نشده'
      : 'N/A'

  const componentsSummary = scoreResult.components
    .map((c) => {
      const val = c.value === null ? (isFa ? 'بدون داده' : 'No data') : `${Math.round(c.value)}%`
      return `- ${c.label}: ${val} (weight=${c.weight}%, effective=${c.effectiveWeight}%)`
    })
    .join('\n')

  const habitLines =
    habitsSummary.items.length === 0
      ? isFa
        ? 'عادتی ثبت نشده است.'
        : 'No active habits recorded.'
      : habitsSummary.items
          .map((item) =>
            item.frequency === 'weekly'
              ? `- ${item.title}: ${item.totalCount}/${item.target} (${isFa ? 'هفتگی' : 'weekly'})`
              : `- ${item.title}: ${item.completedDays}/${item.dueDays} ${isFa ? 'روز موفق' : 'days hit'}`,
          )
          .join('\n')

  const reflectionBlock = isFa
    ? [
        `- نقاط قوت و دستاوردها (Highlights): ${reflection.highlights.trim() || '—'}`,
        `- چالش‌ها و موانع (Challenges): ${reflection.challenges.trim() || '—'}`,
        `- تمرکز هفته بعد (Next Week Focus): ${reflection.nextWeekFocus.trim() || '—'}`,
        `- یادداشت‌ها (Notes): ${reflection.notes.trim() || '—'}`,
      ].join('\n')
    : [
        `- Highlights: ${reflection.highlights.trim() || '—'}`,
        `- Challenges: ${reflection.challenges.trim() || '—'}`,
        `- Next week focus: ${reflection.nextWeekFocus.trim() || '—'}`,
        `- Notes: ${reflection.notes.trim() || '—'}`,
      ].join('\n')

  if (isFa) {
    return {
      systemPrompt: [
        'تو مربی بهره‌وری و تحلیلگر عملکرد در اپلیکیشن FlowOS هستی.',
        'فقط بر اساس داده‌های واقعی همین هفته که در پرامپت آمده تحلیل بنویس و هیچ عدد یا کار ساختگی اضافه نکن.',
        'خروجی را به فارسی روان، کوتاه، ساختاریافته و کاربردی در ۳ بخش با تیترهای Markdown بنویس:',
        '1. ### نقاط قوت هفته',
        '2. ### الگوی گلوگاه‌ها و چالش‌ها',
        '3. ### ۳ پیشنهاد عملی برای هفته بعد',
        'پاسخ باید مختصر (حدود ۱۵۰ تا ۲۵۰ کلمه) و مستقیماً قابل اجرا باشد.',
      ].join('\n'),
      userPrompt: [
        `دوره بررسی: ${formatDayLabel(weekStartDay)} تا ${formatDayLabel(weekEndDay)} (${activeDayCount} روز فعال در بازه)`,
        `امتیاز کل هفته: ${scoreResult.noData ? 'بدون داده' : `${Math.round(weekStats.score)} از ۱۰۰`} (رتبه: ${weekStats.rating})`,
        `نرخ تکمیل کارها: ${weekStats.completionRate}٪ (${weekStats.completedTasks} از ${weekStats.plannedTasks} کار)`,
        `انضباط مهلت‌ها: ${weekStats.deadlineDiscipline}٪ (${weekStats.metDeadlines} سررسید رعایت‌شده، ${weekStats.missedDeadlines} سررسید ازدست‌رفته)`,
        `زمان تمرکز: ${weekStats.focusMinutes} دقیقه در ${weekStats.focusSessions} جلسه (زمان ثبت‌شده کل: ${weekStats.actualMinutes} دقیقه، برآوردی: ${weekStats.estimatedMinutes} دقیقه)`,
        `روزهای فعال: ${weekStats.activeDays} از ${activeDayCount} روز (تداوم: ${weekStats.consistency}٪)`,
        `بهترین روز: ${topDayLabel}`,
        `ضعیف‌ترین روز: ${lowDayLabel}`,
        '',
        'جزئیات مؤلفه‌های امتیاز (با وزن‌های واقعی تنظیمات کاربر):',
        componentsSummary,
        '',
        `وضعیت عادت‌ها (${habitsSummary.totalHabits} عادت فعال):`,
        habitLines,
        '',
        'متن‌های مرور هفتگی کاربر:',
        reflectionBlock,
      ].join('\n'),
    }
  }

  return {
    systemPrompt: [
      'You are a concise, practical productivity analyst inside FlowOS.',
      'Analyze ONLY the real weekly metrics and user notes provided below; do not invent tasks or numbers.',
      'Write the response in clear, actionable English Markdown with exactly 3 concise sections:',
      '1. ### Weekly Strengths',
      '2. ### Bottlenecks & Patterns',
      '3. ### 3 Actionable Next Steps',
      'Keep it brief (about 150-250 words) and immediately actionable.',
    ].join('\n'),
    userPrompt: [
      `Review period: ${formatDayLabel(weekStartDay)} to ${formatDayLabel(weekEndDay)} (${activeDayCount} elapsed days)`,
      `Weekly score: ${scoreResult.noData ? 'No Data' : `${Math.round(weekStats.score)}/100`} (Rating: ${weekStats.rating})`,
      `Task completion rate: ${weekStats.completionRate}% (${weekStats.completedTasks} of ${weekStats.plannedTasks} planned tasks)`,
      `Deadline discipline: ${weekStats.deadlineDiscipline}% (${weekStats.metDeadlines} met, ${weekStats.missedDeadlines} missed)`,
      `Focus time: ${weekStats.focusMinutes}m across ${weekStats.focusSessions} sessions (actual tracked: ${weekStats.actualMinutes}m, estimated: ${weekStats.estimatedMinutes}m)`,
      `Active days: ${weekStats.activeDays} of ${activeDayCount} (consistency: ${weekStats.consistency}%)`,
      `Best day: ${topDayLabel}`,
      `Weakest day: ${lowDayLabel}`,
      '',
      'Score breakdown (user-configured weights):',
      componentsSummary,
      '',
      `Habits summary (${habitsSummary.totalHabits} active habits):`,
      habitLines,
      '',
      'User weekly reflection:',
      reflectionBlock,
    ].join('\n'),
  }
}

/**
 * Offline deterministic fallback summary using the same real weekly data.
 */
export function buildLocalWeeklyAnalysis(input: WeeklyReviewAnalysisInput): string {
  const { language, activeDayCount, weekDayKeys, weekStats, habits, habitEntries, reflection } = input
  const isFa = language === 'fa'
  const topDay = weekStats.bestDay ? formatDayLabel(weekStats.bestDay.day) : '—'
  const lowDay = weekStats.weakestDay ? formatDayLabel(weekStats.weakestDay.day) : '—'
  const focusHours = (weekStats.focusMinutes / 60).toFixed(1)
  const rate = weekStats.completionRate
  const habitSummary = summarizeWeeklyHabits(habits, habitEntries, weekDayKeys)
  const avgSession =
    weekStats.focusSessions > 0 ? Math.round(weekStats.focusMinutes / weekStats.focusSessions) : 0

  if (isFa) {
    const performanceText =
      rate >= 80
        ? `خروجی اجرایی این هفته بسیار قوی بود. نرخ تکمیل ${rate}٪ نشان می‌دهد برنامه‌ریزی واقع‌بینانه بوده و هماهنگی خوبی میان برآورد و اجرا وجود داشته است.`
        : rate >= 55
          ? `ریتم کاری متعادل با نرخ تکمیل ${rate}٪. بخش اصلی کارها انجام شده، اما شکستن کارهای بزرگ‌تر می‌تواند از انتقال آن‌ها به هفته بعد جلوگیری کند.`
          : `نرخ تکمیل ${rate}٪ نشان می‌دهد حجم تعهدات از ظرفیت واقعی هفته بیشتر بوده یا وقفه‌ها ریتم اجرا را کند کرده‌اند.`

    const focusText =
      weekStats.focusMinutes >= 480
        ? `تمرکز پایدار و چشمگیر: ${focusHours} ساعت کار عمیق در ${weekStats.focusSessions} جلسه (میانگین ${avgSession} دقیقه).`
        : weekStats.focusMinutes >= 120
          ? `تمرکز متوسط با ${focusHours} ساعت در ${weekStats.focusSessions} جلسه. تثبیت بلوک‌های تمرکز صبحگاهی می‌تواند خروجی را بیشتر کند.`
          : `زمان تمرکز ثبت‌شده (${focusHours} ساعت) محدود بوده است؛ شروع روز با یک نشست تمرکز کوتاه پیشنهاد می‌شود.`

    const habitLine =
      habitSummary.totalHabits > 0
        ? `• **عادت‌ها:** ${habitSummary.totalHabits} عادت فعال (${habitSummary.totalCompletedUnits} ثبت در این هفته)`
        : '• **عادت‌ها:** عادت فعالی ثبت نشده است'

    const recs: string[] = []
    recs.push(
      weekStats.deadlineDiscipline < 75
        ? '۱. حاشیه امن برای سررسیدها: برای کارهای دارای ددلاین بافر زمانی واقعی‌تر در نظر بگیرید.'
        : '۱. حفظ انضباط زمانی: رعایت سررسیدها مطلوب بوده است؛ همین الگو را ادامه دهید.',
    )
    recs.push(
      weekStats.activeDays < 4
        ? '۲. توزیع متوازن‌تر کارها: پخش یکنواخت کارها در روزهای هفته فشار تجمعی را کم می‌کند.'
        : '۲. تداوم مومنتوم: حضور فعال در اکثر روزهای هفته بستر خوبی برای پیشبرد اهداف کلیدی است.',
    )
    recs.push(
      reflection.nextWeekFocus.trim()
        ? `۳. پایبندی به اولویت هفته بعد: تمرکز «${reflection.nextWeekFocus.trim()}» را در روز اوج (${topDay}) زمان‌بندی کنید.`
        : `۳. الگوبرداری از روز اوج: شرایط روز «${topDay}» را برای شروع کارهای مهم هفته آینده تکرار کنید.`,
    )

    return [
      '### گزارش تحلیلی آفلاین مرور هفتگی',
      `• **امتیاز هفته:** ${Math.round(weekStats.score)} از ۱۰۰`,
      `• **نرخ تکمیل کارها:** ${rate}٪ (${weekStats.completedTasks} از ${weekStats.plannedTasks} کار)`,
      `• **زمان کار عمیق:** ${focusHours} ساعت (${weekStats.focusSessions} جلسه)`,
      `• **انضباط مهلت‌ها:** ${weekStats.deadlineDiscipline}٪ (${weekStats.metDeadlines} رعایت‌شده)`,
      `• **تداوم کاری:** ${weekStats.activeDays} از ${activeDayCount} روز`,
      habitLine,
      `• **بهترین روز:** ${topDay} | **نیازمند توجه:** ${lowDay}`,
      '',
      '#### ارزیابی عملکرد',
      performanceText,
      '',
      '#### وضعیت تمرکز',
      focusText,
      '',
      '#### ۳ پیشنهاد عملی برای هفته بعد',
      ...recs,
    ].join('\n')
  }

  const performanceText =
    rate >= 80
      ? `Strong execution this week with a ${rate}% completion rate, showing realistic planning and steady delivery.`
      : rate >= 55
        ? `Balanced pace with a ${rate}% completion rate. Breaking larger items into smaller steps can reduce carryover next week.`
        : `A ${rate}% completion rate suggests planned commitments exceeded actual capacity or ran into blockers.`

  const focusText =
    weekStats.focusMinutes >= 480
      ? `Deep focus stood out at ${focusHours}h across ${weekStats.focusSessions} sessions (avg ${avgSession}m).`
      : weekStats.focusMinutes >= 120
        ? `Moderate focus volume (${focusHours}h across ${weekStats.focusSessions} sessions). Locking in early focus blocks will help.`
        : `Recorded focus time (${focusHours}h) was light; starting the day with one dedicated focus session is recommended.`

  const habitLine =
    habitSummary.totalHabits > 0
      ? `- **Habits:** ${habitSummary.totalHabits} active habits (${habitSummary.totalCompletedUnits} check-ins this week)`
      : '- **Habits:** No active habits tracked'

  const recs: string[] = [
    weekStats.deadlineDiscipline < 75
      ? '1. Add buffer around due dates so late-week work does not pile up.'
      : '1. Keep up deadline discipline — continue scheduling key deadlines ahead of peak days.',
    weekStats.activeDays < 4
      ? '2. Spread workload more evenly across the week to sustain momentum.'
      : '2. Leverage your multi-day consistency to advance high-priority milestones early.',
    reflection.nextWeekFocus.trim()
      ? `3. Schedule your stated focus (“${reflection.nextWeekFocus.trim()}”) during conditions similar to ${topDay}.`
      : `3. Replicate what made ${topDay} your strongest day for your top priorities next week.`,
  ]

  return [
    '### Offline Weekly Review Summary',
    `- **Weekly score:** ${Math.round(weekStats.score)}/100`,
    `- **Completion rate:** ${rate}% (${weekStats.completedTasks} of ${weekStats.plannedTasks} tasks)`,
    `- **Focus time:** ${focusHours}h (${weekStats.focusSessions} sessions)`,
    `- **Deadline discipline:** ${weekStats.deadlineDiscipline}% (${weekStats.metDeadlines} met)`,
    `- **Active days:** ${weekStats.activeDays} of ${activeDayCount}`,
    habitLine,
    `- **Best day:** ${topDay} | **Weakest day:** ${lowDay}`,
    '',
    '#### Performance Assessment',
    performanceText,
    '',
    '#### Focus Pattern',
    focusText,
    '',
    '#### 3 Actionable Next Steps',
    ...recs,
  ].join('\n')
}

/**
 * Generates a weekly executive analysis via the user's configured active AI provider
 * and `/api-proxy/*` (using server `secrets.json` key injection when available).
 */
export async function generateWeeklyReviewAiAnalysis(
  input: WeeklyReviewAnalysisInput,
  options?: { signal?: AbortSignal },
): Promise<WeeklyReviewAiResult> {
  const assistantState = useAssistantStore.getState()

  if (isServerStorage() && !assistantState.secretsLoaded) {
    await assistantState.loadSecretStatus({ autoMigrate: true }).catch(() => {})
  }

  const latestState = useAssistantStore.getState()
  const activeProvId = latestState.settings.activeProviderId
  const provider = latestState.settings.providers[activeProvId] || DEFAULT_AI_PROVIDERS[activeProvId]
  const hasServerKey = Boolean(latestState.serverSecrets.providers[activeProvId]?.hasKey)
  const hasClientKey = Boolean(provider.apiKey?.trim())

  if (!hasClientKey && !hasServerKey) {
    return {
      ok: false,
      reason: 'missing_key',
      error:
        input.language === 'fa'
          ? 'کلید API برای ارائه‌دهنده فعال تنظیم نشده است.'
          : 'No API key is configured for the active AI provider.',
    }
  }

  const { systemPrompt, userPrompt } = buildWeeklyReviewPrompt(input)

  try {
    const raw = await requestProviderCompletion({
      provider,
      systemPrompt,
      messages: [{ role: 'user', content: userPrompt }],
      hasServerKey,
      temperature: 0.35,
      signal: options?.signal,
    })

    const cleaned = raw.trim()
    if (!cleaned) {
      return {
        ok: false,
        reason: 'error',
        error:
          input.language === 'fa'
            ? 'پاسخ خالی از سرویس هوش مصنوعی دریافت شد.'
            : 'Received an empty response from the AI provider.',
      }
    }

    return {
      ok: true,
      analysis: cleaned,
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
    const isNetwork = err instanceof TypeError || /network|fetch|failed to fetch|offline/i.test(message)
    return {
      ok: false,
      reason: isNetwork ? 'network' : 'error',
      error:
        message ||
        (input.language === 'fa'
          ? 'خطا در ارتباط با سرویس هوش مصنوعی.'
          : 'Failed to reach the AI provider.'),
    }
  }
}
