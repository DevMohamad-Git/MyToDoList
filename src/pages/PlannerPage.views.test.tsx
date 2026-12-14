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

describe('Phase 4-4: PlannerPage Week & Month views, navigation, and drilldown', () => {
  let db: typeof import('@/database/db').db
  let driverMod: typeof import('@/storage/driver')
  let createTask: typeof import('@/database/factories').createTask
  let createWorkspace: typeof import('@/database/factories').createWorkspace
  let createProject: typeof import('@/database/factories').createProject
  let defaultWorkspaceSettings: typeof import('@/config/constants').defaultWorkspaceSettings
  let useWorkspaceStore: typeof import('@/stores/workspace').useWorkspaceStore
  let useI18n: typeof import('@/i18n').useI18n
  let refreshCurrentDay: typeof import('@/hooks/useCurrentDay').refreshCurrentDay
  let taskRepo: typeof import('@/storage/taskRepo').taskRepo
  let PlannerPage: typeof import('@/pages/PlannerPage').PlannerPage

  beforeAll(async () => {
    ;({ db } = await import('@/database/db'))
    driverMod = await import('@/storage/driver')
    ;({ createTask, createWorkspace, createProject } = await import('@/database/factories'))
    ;({ defaultWorkspaceSettings } = await import('@/config/constants'))
    ;({ useWorkspaceStore } = await import('@/stores/workspace'))
    ;({ useI18n } = await import('@/i18n'))
    ;({ refreshCurrentDay } = await import('@/hooks/useCurrentDay'))
    ;({ taskRepo } = await import('@/storage/taskRepo'))
    ;({ PlannerPage } = await import('@/pages/PlannerPage'))
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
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
      db.activity.clear(),
      db.meta.clear(),
    ])
    const baseSettings = defaultWorkspaceSettings()
    const ws = createWorkspace({
      id: 'ws_planner_views',
      name: 'Planner Views WS',
      settings: {
        ...baseSettings,
        planning: {
          ...baseSettings.planning,
          workingHours: { start: 9 * 60, end: 18 * 60, days: [6, 0, 1, 2, 3] },
          weekStartsOn: 6,
          defaultCalendarView: 'day',
        },
        activityRetentionDays: 0,
      },
    })
    await db.workspaces.put(ws)
    useWorkspaceStore.setState({
      phase: 'ready',
      error: null,
      workspaces: [ws],
      activeId: ws.id,
    })
  })

  it('switches between Day, Week, and Month views and persists choice safely in localStorage', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    // Monday Dec 14, 2026 = 23 Azar 1405
    vi.setSystemTime(new Date(2026, 11, 14, 10, 0, 0, 0))
    refreshCurrentDay()

    const { unmount } = render(
      <MemoryRouter>
        <PlannerPage />
      </MemoryRouter>,
    )

    const dayBtn = screen.getByRole('button', { name: 'روزانه' })
    const weekBtn = screen.getByRole('button', { name: 'هفتگی' })
    const monthBtn = screen.getByRole('button', { name: 'ماهانه' })

    expect(dayBtn).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText('دوشنبه ۲۳ آذر')).toBeInTheDocument()

    // Switch to Week view
    fireEvent.click(weekBtn)
    expect(weekBtn).toHaveAttribute('aria-pressed', 'true')
    expect(mockStorage.getItem('flowos.planner.viewMode')).toBe('week')
    expect(screen.getByText('۲۱ تا ۲۷ آذر ۱۴۰۵')).toBeInTheDocument()

    // Switch to Month view
    fireEvent.click(monthBtn)
    expect(monthBtn).toHaveAttribute('aria-pressed', 'true')
    expect(mockStorage.getItem('flowos.planner.viewMode')).toBe('month')
    expect(screen.getByText('آذر ۱۴۰۵')).toBeInTheDocument()

    // Remount restores persisted Month view
    unmount()
    render(
      <MemoryRouter>
        <PlannerPage />
      </MemoryRouter>,
    )
    expect(screen.getByRole('button', { name: 'ماهانه' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText('آذر ۱۴۰۵')).toBeInTheDocument()
  })

  it('displays tasks in Week view, shifts weeks, toggles task completion, and jumps to Day view on day click', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    // Monday Dec 14, 2026 = 23 Azar 1405 (week Sat Dec 12 .. Fri Dec 18 = 21..27 Azar)
    vi.setSystemTime(new Date(2026, 11, 14, 10, 0, 0, 0))
    refreshCurrentDay()

    const proj = createProject('ws_planner_views', { name: 'پروژه پاییزی', color: '#10b981' })
    await db.projects.put(proj)
    await db.tasks.bulkPut([
      createTask('ws_planner_views', {
        id: 't_week_1',
        title: 'جلسه برنامه‌ریزی هفته',
        projectId: proj.id,
        status: 'planned',
        startDate: new Date(2026, 11, 15, 11, 0, 0, 0).toISOString(), // Tue Dec 15 = 24 Azar
        estimatedDuration: 60,
      }),
      createTask('ws_planner_views', {
        id: 't_prev_week',
        title: 'کار هفته قبل',
        status: 'planned',
        dueDate: new Date(2026, 11, 8, 12, 0, 0, 0).toISOString(), // Tue Dec 8 = 17 Azar
      }),
    ])

    mockStorage.setItem('flowos.planner.viewMode', 'week')

    render(
      <MemoryRouter>
        <PlannerPage />
      </MemoryRouter>,
    )

    await waitFor(() => {
      expect(screen.getByText('جلسه برنامه‌ریزی هفته')).toBeInTheDocument()
      expect(screen.getByText('پروژه پاییزی')).toBeInTheDocument()
    })

    // Toggle task completion directly in Week view
    const cb = screen.getByRole('checkbox', { name: /جلسه برنامه‌ریزی هفته/ })
    fireEvent.click(cb)
    await waitFor(async () => {
      expect((await taskRepo.get('t_week_1'))?.status).toBe('completed')
    })

    // Navigate 1 week back -> 14..20 Azar 1405
    fireEvent.click(screen.getByRole('button', { name: 'هفته قبل' }))
    await waitFor(() => {
      expect(screen.getByText('۱۴ تا ۲۰ آذر ۱۴۰۵')).toBeInTheDocument()
      expect(screen.getByText('کار هفته قبل')).toBeInTheDocument()
    })

    // Click a day in Week view (e.g. سه‌شنبه ۱۷ آذر) to open Day view on that date
    fireEvent.click(screen.getByRole('button', { name: 'سه‌شنبه ۱۷ آذر' }))
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'روزانه' })).toHaveAttribute('aria-pressed', 'true')
      expect(screen.getByText('سه‌شنبه ۱۷ آذر')).toBeInTheDocument()
    })
  })

  it('displays tasks in Jalali Month view with +N overflow, shifts months, and drills into Day view on day click', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    // Monday Dec 14, 2026 = 23 Azar 1405
    vi.setSystemTime(new Date(2026, 11, 14, 10, 0, 0, 0))
    refreshCurrentDay()

    // 4 tasks on Dec 16, 2026 (25 Azar 1405) to verify 3 visible + "+1 بیشتر"
    await db.tasks.bulkPut([
      createTask('ws_planner_views', {
        id: 't_m1',
        title: 'کار ماهانه ۱',
        priority: 'critical',
        startDate: new Date(2026, 11, 16, 9, 0, 0, 0).toISOString(),
      }),
      createTask('ws_planner_views', {
        id: 't_m2',
        title: 'کار ماهانه ۲',
        priority: 'high',
        startDate: new Date(2026, 11, 16, 10, 0, 0, 0).toISOString(),
      }),
      createTask('ws_planner_views', {
        id: 't_m3',
        title: 'کار ماهانه ۳',
        priority: 'medium',
        startDate: new Date(2026, 11, 16, 11, 0, 0, 0).toISOString(),
      }),
      createTask('ws_planner_views', {
        id: 't_m4',
        title: 'کار ماهانه ۴',
        priority: 'low',
        startDate: new Date(2026, 11, 16, 12, 0, 0, 0).toISOString(),
      }),
    ])

    mockStorage.setItem('flowos.planner.viewMode', 'month')

    render(
      <MemoryRouter>
        <PlannerPage />
      </MemoryRouter>,
    )

    expect(screen.getByText('آذر ۱۴۰۵')).toBeInTheDocument()
    await waitFor(() => {
      expect(screen.getByText('کار ماهانه ۱')).toBeInTheDocument()
      expect(screen.getByText('کار ماهانه ۲')).toBeInTheDocument()
      expect(screen.getByText('کار ماهانه ۳')).toBeInTheDocument()
      expect(screen.queryByText('کار ماهانه ۴')).not.toBeInTheDocument()
      expect(screen.getByText(/\+.*1.*بیشتر/)).toBeInTheDocument()
    })

    // Shift 1 Jalali month back and forward
    fireEvent.click(screen.getByRole('button', { name: 'ماه قبل' }))
    expect(screen.getByText('آبان ۱۴۰۵')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'ماه بعد' }))
    expect(screen.getByText('آذر ۱۴۰۵')).toBeInTheDocument()

    // Click cell for 25 Azar (چهارشنبه ۲۵ آذر) to open Day view
    const dayCell = screen.getByRole('button', { name: /باز کردن روز.*چهارشنبه ۲۵ آذر/ })
    fireEvent.click(dayCell)
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'روزانه' })).toHaveAttribute('aria-pressed', 'true')
      expect(screen.getByText('چهارشنبه ۲۵ آذر')).toBeInTheDocument()
    })
  })

  it('supports drag-and-drop between days in Week view and shifts startDate and dueDate accordingly', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    // Monday Dec 14, 2026 = 23 Azar 1405 (week Sat Dec 12 .. Fri Dec 18)
    vi.setSystemTime(new Date(2026, 11, 14, 10, 0, 0, 0))
    refreshCurrentDay()

    const tueStart = new Date(2026, 11, 15, 11, 30, 0, 0)
    const tueDue = new Date(2026, 11, 15, 18, 0, 0, 0)
    await db.tasks.put(
      createTask('ws_planner_views', {
        id: 't_week_dnd',
        title: 'کار قابل جابه‌جایی هفتگی',
        status: 'planned',
        startDate: tueStart.toISOString(),
        dueDate: tueDue.toISOString(),
      }),
    )

    mockStorage.setItem('flowos.planner.viewMode', 'week')

    const { container } = render(
      <MemoryRouter>
        <PlannerPage />
      </MemoryRouter>,
    )

    const taskBtn = await screen.findByRole('button', { name: 'کار قابل جابه‌جایی هفتگی' })
    const draggableCard = taskBtn.closest('[draggable="true"]') as HTMLElement
    expect(draggableCard).toBeTruthy()

    const targetColumn = container.querySelector('[data-week-day="2026-12-17"]') as HTMLElement
    expect(targetColumn).toBeTruthy()

    fireEvent.dragStart(draggableCard)
    fireEvent.dragOver(targetColumn)
    fireEvent.drop(targetColumn)

    await waitFor(async () => {
      const updated = await taskRepo.get('t_week_dnd')
      expect(updated?.startDate).toBeNull()
      expect(updated?.dueDate).toBe(new Date(2026, 11, 17, 18, 0, 0, 0).toISOString())
    })

    // Clicking "Open day" on Thursday opens Day view with the moved task ready in Backlog
    const openDayButtons = targetColumn.querySelectorAll('button')
    const footerOpenDayBtn = openDayButtons[openDayButtons.length - 1]
    fireEvent.click(footerOpenDayBtn)

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'روزانه' })).toHaveAttribute('aria-pressed', 'true')
      expect(screen.getByText('پنج‌شنبه ۲۶ آذر')).toBeInTheDocument()
      expect(screen.getByText('کار قابل جابه‌جایی هفتگی')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: '+ برنامه' })).toBeInTheDocument()
    })
  })
})
