// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'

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

describe('Section 3: Settings tabs, sound sync, scoring normalization & sample workspace', () => {
  let db: typeof import('@/database/db').db
  let driverMod: typeof import('@/storage/driver')
  let createTask: typeof import('@/database/factories').createTask
  let createWorkspace: typeof import('@/database/factories').createWorkspace
  let useWorkspaceStore: typeof import('@/stores/workspace').useWorkspaceStore
  let useFocusStore: typeof import('@/stores/focusStore').useFocusStore
  let useI18n: typeof import('@/i18n').useI18n
  let normalizeScoringWeights: typeof import('@/services/scoring').normalizeScoringWeights
  let SettingsPage: typeof import('@/pages/SettingsPage').SettingsPage
  let WeeklyReviewPanel: typeof import('@/components/reviews/WeeklyReviewPanel').WeeklyReviewPanel

  beforeAll(async () => {
    ;({ db } = await import('@/database/db'))
    driverMod = await import('@/storage/driver')
    ;({ createTask, createWorkspace } = await import('@/database/factories'))
    ;({ useWorkspaceStore } = await import('@/stores/workspace'))
    ;({ useFocusStore } = await import('@/stores/focusStore'))
    ;({ useI18n } = await import('@/i18n'))
    ;({ normalizeScoringWeights } = await import('@/services/scoring'))
    ;({ SettingsPage } = await import('@/pages/SettingsPage'))
    ;({ WeeklyReviewPanel } = await import('@/components/reviews/WeeklyReviewPanel'))
  })

  afterEach(() => {
    cleanup()
    driverMod.resetDriverForTests()
  })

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
      db.achievements.clear(),
      db.activity.clear(),
      db.meta.clear(),
    ])
    const ws = createWorkspace({ id: 'ws_s3', name: 'Main WS' })
    await db.workspaces.put(ws)
    useWorkspaceStore.setState({
      phase: 'ready',
      error: null,
      workspaces: [ws],
      activeId: ws.id,
    })
  })

  it('normalizes scoring weights to sum to 100', () => {
    const normalized = normalizeScoringWeights({
      taskCompletion: 60,
      priorityCompletion: 30,
      deadlineDiscipline: 30,
      timeEfficiency: 0,
      focusTime: 0,
      consistency: 0,
    })
    const sum = Object.values(normalized).reduce((a, b) => a + b, 0)
    expect(sum).toBe(100)
    expect(normalized.taskCompletion).toBe(50)
    expect(normalized.priorityCompletion).toBe(25)
    expect(normalized.deadlineDiscipline).toBe(25)
  })

  it('keeps pomodoro.soundEnabled and focusStore.sound as a single source of truth', async () => {
    const ws = useWorkspaceStore.getState().workspaces[0]
    useFocusStore.getState().syncContext(ws.id, ws.settings)
    expect(useFocusStore.getState().sound).toBe(true)

    useFocusStore.getState().setSound(false)
    await waitFor(() => {
      const updated = useWorkspaceStore.getState().workspaces.find((w) => w.id === ws.id)
      expect(updated?.settings.pomodoro.soundEnabled).toBe(false)
    })

    await useWorkspaceStore.getState().updateSettings({ pomodoro: { soundEnabled: true } })
    const refreshed = useWorkspaceStore.getState().workspaces.find((w) => w.id === ws.id)!
    useFocusStore.getState().syncContext(ws.id, refreshed.settings)
    expect(useFocusStore.getState().sound).toBe(true)
  })

  it('renders 5 settings tabs, restores font size, removes density, and creates sample workspace separately', async () => {
    render(<SettingsPage />)

    // 5 tabs present
    expect(screen.getByRole('tab', { name: 'عمومی و ظاهر' })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'برنامه‌ریزی و تمرکز' })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'امتیازدهی' })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'دستیار هوشمند' })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'داده و نگهداری' })).toBeInTheDocument()

    // Density removed; font size present in General & Appearance
    expect(screen.queryByText('تراکم')).not.toBeInTheDocument()
    expect(screen.getByText('اندازه فونت')).toBeInTheDocument()

    // Switch to Data & Maintenance and create sample workspace
    fireEvent.click(screen.getByRole('tab', { name: 'داده و نگهداری' }))
    const sampleBtn = screen.getByRole('button', { name: /ساخت فضای کاری نمونه/ })
    fireEvent.click(sampleBtn)

    await waitFor(async () => {
      const all = await db.workspaces.toArray()
      expect(all.length).toBe(2)
      expect(all.some((w) => w.id === 'ws_s3' && !w.isDemo)).toBe(true)
      expect(all.some((w) => w.isDemo)).toBe(true)
    })
  })

  it('WeeklyReviewPanel uses configured user weights and never injects fake 80 for timeEfficiency', () => {
    const ws = createWorkspace({
      id: 'ws_rev',
      name: 'Review WS',
      settings: {
        ...useWorkspaceStore.getState().workspaces[0].settings,
        scoring: {
          ...useWorkspaceStore.getState().workspaces[0].settings.scoring,
          weights: {
            taskCompletion: 50,
            priorityCompletion: 20,
            deadlineDiscipline: 10,
            timeEfficiency: 5,
            focusTime: 10,
            consistency: 5,
          },
        },
      },
    })
    const task = createTask(ws.id, {
      title: 'Weekly task',
      status: 'completed',
      startDate: '2026-12-10T09:00:00.000Z',
      completedAt: '2026-12-10T10:00:00.000Z',
      estimatedDuration: null,
      actualDuration: 30,
    })

    const snapshot = {
      workspaceId: ws.id,
      settings: ws.settings,
      tasks: [task],
      projects: [],
      goals: [],
      habits: [],
      habitEntries: [],
      timeEntries: [
        {
          id: 'te_1',
          workspaceId: ws.id,
          taskId: task.id,
          projectId: null,
          startTime: '2026-12-10T09:00:00.000Z',
          endTime: '2026-12-10T09:30:00.000Z',
          duration: 30,
          sessionType: 'focus' as const,
          note: '',
          day: '2026-12-10',
          createdAt: '2026-12-10T09:30:00.000Z',
        },
      ],
      focusSessions: [],
      dailyReviews: [],
      loadedAt: Date.now(),
    }

    render(
      <WeeklyReviewPanel
        weekStartDay="2026-12-07"
        setWeekStartDay={() => {}}
        currentWeekStart="2026-12-07"
        existing={undefined}
        allWeekly={[]}
        snapshot={snapshot}
      />,
    )

    // Open score breakdown modal by clicking the score badge/trigger
    fireEvent.click(screen.getByTitle(/مشاهده جزئیات/))

    // User's configured weight (50 out of 85 active => 58.8%) must appear instead of hardcoded 25%
    expect(screen.getByText(/58\.8٪/)).toBeInTheDocument()
    // Time efficiency has no comparable estimate+actual task, so it must NOT show fake 80٪
    expect(screen.queryByText('80٪')).not.toBeInTheDocument()
    expect(screen.getAllByText('فاقد داده').length).toBeGreaterThan(0)
  })
})
