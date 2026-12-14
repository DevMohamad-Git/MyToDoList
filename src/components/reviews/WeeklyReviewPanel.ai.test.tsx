// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const store: Record<string, string> = {}
const mockStorage = {
  getItem: (key: string) => (key in store ? store[key] : null),
  setItem: (key: string, value: string) => {
    store[key] = String(value)
  },
  removeItem: (key: string) => {
    delete store[key]
  },
  clear: () => {
    for (const k of Object.keys(store)) delete store[k]
  },
  get length() {
    return Object.keys(store).length
  },
  key: (index: number) => Object.keys(store)[index] ?? null,
}

Object.defineProperty(window, 'localStorage', { value: mockStorage, configurable: true, writable: true })
Object.defineProperty(globalThis, 'localStorage', { value: mockStorage, configurable: true, writable: true })

describe('Phase 4-2: WeeklyReviewPanel real AI analysis & offline fallback', () => {
  let db: typeof import('@/database/db').db
  let driverMod: typeof import('@/storage/driver')
  let createWorkspace: typeof import('@/database/factories').createWorkspace
  let createTask: typeof import('@/database/factories').createTask
  let createHabit: typeof import('@/database/factories').createHabit
  let useWorkspaceStore: typeof import('@/stores/workspace').useWorkspaceStore
  let useAssistantStore: typeof import('@/stores/assistantStore').useAssistantStore
  let createEmptySecretsStatus: typeof import('@/storage/secretsRepo').createEmptySecretsStatus
  let useI18n: typeof import('@/i18n').useI18n
  let reviewRepo: typeof import('@/storage/reviewRepo').reviewRepo
  let computeRangeStats: typeof import('@/services/analytics').computeRangeStats
  let computeScore: typeof import('@/services/scoring').computeScore
  let toScoredTask: typeof import('@/services/analytics').toScoredTask
  let buildWeeklyReviewPrompt: typeof import('@/services/ai/weeklyReviewAnalysis').buildWeeklyReviewPrompt
  let WeeklyReviewPanel: typeof import('@/components/reviews/WeeklyReviewPanel').WeeklyReviewPanel
  let Toaster: typeof import('@/components/ui').Toaster

  const originalFetch = globalThis.fetch

  beforeAll(async () => {
    ;({ db } = await import('@/database/db'))
    driverMod = await import('@/storage/driver')
    ;({ createWorkspace, createTask, createHabit } = await import('@/database/factories'))
    ;({ useWorkspaceStore } = await import('@/stores/workspace'))
    ;({ useAssistantStore } = await import('@/stores/assistantStore'))
    ;({ createEmptySecretsStatus } = await import('@/storage/secretsRepo'))
    ;({ useI18n } = await import('@/i18n'))
    ;({ reviewRepo } = await import('@/storage/reviewRepo'))
    ;({ computeRangeStats, toScoredTask } = await import('@/services/analytics'))
    ;({ computeScore } = await import('@/services/scoring'))
    ;({ buildWeeklyReviewPrompt } = await import('@/services/ai/weeklyReviewAnalysis'))
    ;({ WeeklyReviewPanel } = await import('@/components/reviews/WeeklyReviewPanel'))
    ;({ Toaster } = await import('@/components/ui'))
  })

  afterEach(() => {
    cleanup()
    driverMod.resetDriverForTests()
    globalThis.fetch = originalFetch
    vi.restoreAllMocks()
  })

  function buildTestSnapshot() {
    const ws = useWorkspaceStore.getState().workspaces[0]
    const task = createTask(ws.id, {
      title: 'ارسال نسخه جدید',
      status: 'completed',
      startDate: '2026-12-09T09:00:00.000Z',
      completedAt: '2026-12-09T10:30:00.000Z',
      estimatedDuration: 60,
      actualDuration: 55,
    })
    const habit = createHabit(ws.id, {
      id: 'hab_w1',
      title: 'ورزش صبحگاهی',
      frequency: 'daily',
      target: 1,
      createdAt: '2026-12-01T08:00:00.000Z',
    })
    const habitEntries = [
      {
        id: 'he_1',
        workspaceId: ws.id,
        habitId: habit.id,
        day: '2026-12-08',
        count: 1,
        note: '',
        createdAt: '2026-12-08T09:00:00.000Z',
      },
      {
        id: 'he_2',
        workspaceId: ws.id,
        habitId: habit.id,
        day: '2026-12-09',
        count: 1,
        note: '',
        createdAt: '2026-12-09T09:00:00.000Z',
      },
    ]
    return {
      workspaceId: ws.id,
      settings: ws.settings,
      tasks: [task],
      projects: [],
      goals: [],
      habits: [habit],
      habitEntries,
      timeEntries: [],
      focusSessions: [
        {
          id: 'fs_1',
          workspaceId: ws.id,
          taskId: task.id,
          projectId: null,
          startTime: '2026-12-09T09:00:00.000Z',
          endTime: '2026-12-09T09:45:00.000Z',
          duration: 45,
          mode: 'pomodoro' as const,
          pomodoroCycle: 1,
          plannedDuration: 45,
          completed: true,
          interruptions: 0,
          day: '2026-12-09',
          createdAt: '2026-12-09T09:45:00.000Z',
        },
      ],
      dailyReviews: [],
      loadedAt: Date.now(),
    }
  }

  beforeEach(async () => {
    mockStorage.clear()
    driverMod.setStorageDriverForTests('browser')
    useI18n.getState().setLanguage('fa')
    await Promise.all([
      db.workspaces.clear(),
      db.projects.clear(),
      db.tasks.clear(),
      db.goals.clear(),
      db.habits.clear(),
      db.habitEntries.clear(),
      db.timeEntries.clear(),
      db.focusSessions.clear(),
      db.dailyReviews.clear(),
      db.weeklyReviews.clear(),
      db.activity.clear(),
      db.meta.clear(),
    ])
    const ws = createWorkspace({ id: 'ws_w_ai', name: 'Weekly AI WS' })
    await db.workspaces.put(ws)
    useWorkspaceStore.setState({
      phase: 'ready',
      error: null,
      workspaces: [ws],
      activeId: ws.id,
    })

    const emptySecrets = createEmptySecretsStatus()
    useAssistantStore.setState({
      serverSecrets: emptySecrets,
      secretsLoaded: true,
    })
    useAssistantStore.getState().setActiveProvider('openrouter')
  })

  it('builds a structured prompt in the active UI language with real weekly metrics, weights, habits, and reflections', () => {
    const snapshot = buildTestSnapshot()
    const days = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10']
    const weekStats = computeRangeStats(snapshot, days)
    const scoreResult = computeScore({
      tasks: snapshot.tasks.map(toScoredTask),
      metDeadlines: weekStats.metDeadlines,
      missedDeadlines: weekStats.missedDeadlines,
      focusMinutes: weekStats.focusMinutes,
      focusTarget: snapshot.settings.planning.dailyFocusTarget * days.length,
      plannedMinutes: weekStats.estimatedMinutes,
      actualMinutes: weekStats.actualMinutes,
      activeDaysInWindow: weekStats.activeDays,
      consistencyWindow: days.length,
      weights: snapshot.settings.scoring.weights,
    })

    const faPrompt = buildWeeklyReviewPrompt({
      language: 'fa',
      weekStartDay: '2026-12-07',
      weekEndDay: '2026-12-13',
      activeDayCount: days.length,
      weekDayKeys: days,
      weekStats,
      scoreResult,
      habits: snapshot.habits,
      habitEntries: snapshot.habitEntries,
      reflection: {
        highlights: 'تحویل به‌موقع ماژول',
        challenges: 'جلسات طولانی',
        nextWeekFocus: 'تست یکپارچه',
        notes: 'انرژی صبح‌ها بهتر بود',
      },
    })

    expect(faPrompt.systemPrompt).toContain('فارسی')
    expect(faPrompt.userPrompt).toContain('۴۵ دقیقه'.replace('۴۵', '45'))
    expect(faPrompt.userPrompt).toContain('ورزش صبحگاهی')
    expect(faPrompt.userPrompt).toContain('تحویل به‌موقع ماژول')
    expect(faPrompt.userPrompt).toContain('جلسات طولانی')
    expect(faPrompt.userPrompt).toContain('تست یکپارچه')
    expect(faPrompt.userPrompt).toContain('انرژی صبح‌ها بهتر بود')

    const enPrompt = buildWeeklyReviewPrompt({
      language: 'en',
      weekStartDay: '2026-12-07',
      weekEndDay: '2026-12-13',
      activeDayCount: days.length,
      weekDayKeys: days,
      weekStats,
      scoreResult,
      habits: snapshot.habits,
      habitEntries: snapshot.habitEntries,
      reflection: {
        highlights: 'Shipped release',
        challenges: 'Long meetings',
        nextWeekFocus: 'Integration tests',
        notes: 'Morning energy was best',
      },
    })

    expect(enPrompt.systemPrompt).toContain('English')
    expect(enPrompt.userPrompt).toContain('45m')
    expect(enPrompt.userPrompt).toContain('Shipped release')
  })

  it('calls the real AI proxy endpoint, shows loading state, displays AI output, and persists via reviewRepo', async () => {
    const snapshot = buildTestSnapshot()
    const secrets = createEmptySecretsStatus()
    secrets.providers.openrouter = { hasKey: true, last4: '9999' }
    useAssistantStore.setState({
      serverSecrets: secrets,
      secretsLoaded: true,
    })

    let resolveFetch!: (val: Response) => void
    const fetchMock = vi.fn().mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve
        }),
    )
    globalThis.fetch = fetchMock as unknown as typeof fetch

    render(
      <MemoryRouter>
        <WeeklyReviewPanel
          weekStartDay="2026-12-07"
          setWeekStartDay={() => {}}
          currentWeekStart="2026-12-07"
          existing={undefined}
          allWeekly={[]}
          snapshot={snapshot}
        />
        <Toaster />
      </MemoryRouter>,
    )

    // Fill reflection note before requesting AI analysis
    const textboxes = screen.getAllByRole('textbox')
    fireEvent.change(textboxes[0], { target: { value: 'پیشرفت عالی در پروژه' } })

    const aiBtn = screen.getByRole('button', { name: 'تولید تحلیل هوشمند با AI' })
    fireEvent.click(aiBtn)

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /در حال تحلیل هفته با AI/ })).toBeDisabled()
    })

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toContain('/api-proxy/openrouter/chat/completions')
    const sentBody = JSON.parse(String(init.body)) as {
      messages: Array<{ role: string; content: string }>
    }
    expect(sentBody.messages.some((m) => m.content.includes('پیشرفت عالی در پروژه'))).toBe(true)

    resolveFetch(
      new Response(
        JSON.stringify({
          choices: [{ message: { content: '### نقاط قوت هفته\nتحلیل واقعی از مدل هوش مصنوعی.' } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    )

    await waitFor(async () => {
      expect(screen.getByText(/تحلیل واقعی از مدل هوش مصنوعی/)).toBeInTheDocument()
      const saved = await reviewRepo.weeklyFor('ws_w_ai', '2026-12-07')
      expect(saved?.aiAnalysis).toContain('تحلیل واقعی از مدل هوش مصنوعی')
      expect(saved?.highlights).toBe('پیشرفت عالی در پروژه')
      expect(screen.getByRole('button', { name: 'تولید مجدد تحلیل' })).toBeInTheDocument()
    })
  })

  it('shows clear guidance with settings link when API key is missing and allows generating offline summary', async () => {
    const snapshot = buildTestSnapshot()
    const fetchMock = vi.fn()
    globalThis.fetch = fetchMock as unknown as typeof fetch

    render(
      <MemoryRouter>
        <WeeklyReviewPanel
          weekStartDay="2026-12-07"
          setWeekStartDay={() => {}}
          currentWeekStart="2026-12-07"
          existing={undefined}
          allWeekly={[]}
          snapshot={snapshot}
        />
        <Toaster />
      </MemoryRouter>,
    )

    expect(screen.getByText('کلید API برای ارائه‌دهنده فعال هوش مصنوعی تنظیم نشده است.')).toBeInTheDocument()
    const settingsLink = screen.getByRole('link', { name: 'تنظیمات دستیار هوشمند' })
    expect(settingsLink).toHaveAttribute('href', '/settings?tab=assistant')

    fireEvent.click(screen.getByRole('button', { name: 'تولید تحلیل هوشمند با AI' }))
    expect(fetchMock).not.toHaveBeenCalled()

    // Wait for async missing-key check to settle so fallback button is enabled
    const offlineButtons = screen.getAllByRole('button', { name: 'ساخت خلاصه محلی (آفلاین)' })
    await waitFor(() => {
      expect(offlineButtons[0]).not.toBeDisabled()
    })
    fireEvent.click(offlineButtons[0])

    await waitFor(async () => {
      expect(screen.getByText(/گزارش تحلیلی آفلاین مرور هفتگی/)).toBeInTheDocument()
      const saved = await reviewRepo.weeklyFor('ws_w_ai', '2026-12-07')
      expect(saved?.aiAnalysis).toContain('گزارش تحلیلی آفلاین مرور هفتگی')
    })
  })

  it('handles AI network failure gracefully and falls back to offline local summary without crashing', async () => {
    const snapshot = buildTestSnapshot()
    const secrets = createEmptySecretsStatus()
    secrets.providers.openrouter = { hasKey: true, last4: '1234' }
    useAssistantStore.setState({
      serverSecrets: secrets,
      secretsLoaded: true,
    })

    globalThis.fetch = vi.fn().mockRejectedValue(new TypeError('Failed to fetch')) as unknown as typeof fetch

    render(
      <MemoryRouter>
        <WeeklyReviewPanel
          weekStartDay="2026-12-07"
          setWeekStartDay={() => {}}
          currentWeekStart="2026-12-07"
          existing={undefined}
          allWeekly={[]}
          snapshot={snapshot}
        />
        <Toaster />
      </MemoryRouter>,
    )

    fireEvent.click(screen.getByRole('button', { name: 'تولید تحلیل هوشمند با AI' }))

    await waitFor(() => {
      expect(screen.getByText('دریافت تحلیل از هوش مصنوعی ناموفق بود')).toBeInTheDocument()
      expect(screen.getByRole('link', { name: 'تنظیمات دستیار هوشمند' })).toBeInTheDocument()
    })

    const offlineButtons = screen.getAllByRole('button', { name: 'ساخت خلاصه محلی (آفلاین)' })
    fireEvent.click(offlineButtons[offlineButtons.length - 1])

    await waitFor(async () => {
      expect(screen.getByText(/گزارش تحلیلی آفلاین مرور هفتگی/)).toBeInTheDocument()
      const saved = await reviewRepo.weeklyFor('ws_w_ai', '2026-12-07')
      expect(saved?.aiAnalysis).toContain('گزارش تحلیلی آفلاین مرور هفتگی')
    })
  })
})
