// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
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

describe('PlannerPage midnight rollover, Today button, red time line, and scheduling', () => {
  let db: typeof import('@/database/db').db
  let driverMod: typeof import('@/storage/driver')
  let createTask: typeof import('@/database/factories').createTask
  let createWorkspace: typeof import('@/database/factories').createWorkspace
  let defaultWorkspaceSettings: typeof import('@/config/constants').defaultWorkspaceSettings
  let useWorkspaceStore: typeof import('@/stores/workspace').useWorkspaceStore
  let useI18n: typeof import('@/i18n').useI18n
  let refreshCurrentDay: typeof import('@/hooks/useCurrentDay').refreshCurrentDay
  let PlannerPage: typeof import('@/pages/PlannerPage').PlannerPage

  beforeAll(async () => {
    ;({ db } = await import('@/database/db'))
    driverMod = await import('@/storage/driver')
    ;({ createTask, createWorkspace } = await import('@/database/factories'))
    ;({ defaultWorkspaceSettings } = await import('@/config/constants'))
    ;({ useWorkspaceStore } = await import('@/stores/workspace'))
    ;({ useI18n } = await import('@/i18n'))
    ;({ refreshCurrentDay } = await import('@/hooks/useCurrentDay'))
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
    await Promise.all([db.workspaces.clear(), db.tasks.clear(), db.activity.clear(), db.meta.clear()])
    const baseSettings = defaultWorkspaceSettings()
    const ws = createWorkspace({
      id: 'ws_planner_test',
      name: 'Planner Test WS',
      settings: {
        ...baseSettings,
        planning: {
          ...baseSettings.planning,
          workingHours: { start: 9 * 60, end: 18 * 60, days: [6, 0, 1, 2, 3] },
          weekStartsOn: 6,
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

  it('auto-advances past midnight, shows the red time line at 11:00, and plans tasks on the real day', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    // Friday Dec 11, 2026 at 23:59:50 local
    vi.setSystemTime(new Date(2026, 11, 11, 23, 59, 50, 0))
    refreshCurrentDay()

    await db.tasks.put(
      createTask('ws_planner_test', {
        id: 't_backlog_1',
        title: 'کار تست برنامه‌ریزی',
        status: 'inbox',
        estimatedDuration: 60,
        startDate: null,
      }),
    )

    render(
      <MemoryRouter>
        <PlannerPage />
      </MemoryRouter>,
    )

    // Starts on Friday (20 Azar 1405)
    expect(screen.getByText('جمعه ۲۰ آذر')).toBeInTheDocument()

    // Cross midnight and wake at 11:25 AM on Saturday Dec 12, 2026 (21 Azar 1405)
    vi.setSystemTime(new Date(2026, 11, 12, 11, 25, 0, 0))
    act(() => {
      window.dispatchEvent(new Event('focus'))
    })

    // Day rolls over automatically to Saturday and red line appears at 11:25
    await waitFor(() => {
      expect(screen.getByText('شنبه ۲۱ آذر')).toBeInTheDocument()
      expect(screen.getByText('11:25')).toBeInTheDocument()
    })

    // Auto-plan schedules the backlog task onto Saturday (2026-12-12)
    await waitFor(() => {
      expect(screen.getByText('کار تست برنامه‌ریزی')).toBeInTheDocument()
    })

    fireEvent.click(screen.getByRole('button', { name: /برنامه‌ریزی خودکار روز/ }))
    await waitFor(() => {
      expect(screen.getByRole('dialog')).toBeInTheDocument()
      expect(screen.getByText(/برنامهٔ پیشنهادی برای.*شنبه ۲۱ آذر/)).toBeInTheDocument()
    })

    fireEvent.click(screen.getByRole('button', { name: /اعمال.*1.*تغییر زمان‌بندی/ }))
    await waitFor(async () => {
      const updated = await db.tasks.get('t_backlog_1')
      expect(updated?.startDate).toBeTruthy()
      expect(updated?.status).toBe('planned')
      const scheduledDay = new Date(updated!.startDate!)
      expect(scheduledDay.getFullYear()).toBe(2026)
      expect(scheduledDay.getMonth()).toBe(11)
      expect(scheduledDay.getDate()).toBe(12)
    })
  })

  it('Today button always jumps to the real current day after midnight even if user browsed another day', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    // Friday Dec 11, 2026 at 22:00
    vi.setSystemTime(new Date(2026, 11, 11, 22, 0, 0, 0))
    refreshCurrentDay()

    render(
      <MemoryRouter>
        <PlannerPage />
      </MemoryRouter>,
    )

    expect(screen.getByText('جمعه ۲۰ آذر')).toBeInTheDocument()

    // Navigate manually to Thursday
    fireEvent.click(screen.getByRole('button', { name: 'روز قبل' }))
    expect(screen.getByText('پنج‌شنبه ۱۹ آذر')).toBeInTheDocument()

    // Midnight passes while viewing Thursday -> stays on Thursday until user clicks Today
    vi.setSystemTime(new Date(2026, 11, 12, 11, 25, 0, 0))
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    expect(screen.getByText('پنج‌شنبه ۱۹ آذر')).toBeInTheDocument()

    // Clicking "امروز" jumps to real today (Saturday) and shows the 11:25 red line
    fireEvent.click(screen.getByRole('button', { name: 'امروز' }))
    await waitFor(() => {
      expect(screen.getByText('شنبه ۲۱ آذر')).toBeInTheDocument()
      expect(screen.getByText('11:25')).toBeInTheDocument()
    })
  })

  it('auto-plan schedules only unscheduled backlog tasks and leaves existing blocks in place', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 11, 12, 11, 25, 0, 0))
    refreshCurrentDay()

    const fixedStart = new Date(2026, 11, 12, 9, 0, 0, 0).toISOString()
    await db.tasks.bulkPut([
      createTask('ws_planner_test', {
        id: 't_existing_1',
        title: 'کار از پیش زمان‌بندی‌شده',
        status: 'planned',
        estimatedDuration: 60,
        startDate: fixedStart,
      }),
      createTask('ws_planner_test', {
        id: 't_backlog_2',
        title: 'کار جدید بک‌لاگ',
        status: 'inbox',
        estimatedDuration: 45,
        startDate: null,
      }),
    ])

    render(
      <MemoryRouter>
        <PlannerPage />
      </MemoryRouter>,
    )

    await waitFor(() => {
      expect(screen.getByText('کار از پیش زمان‌بندی‌شده')).toBeInTheDocument()
      expect(screen.getByText('کار جدید بک‌لاگ')).toBeInTheDocument()
    })

    fireEvent.click(screen.getByRole('button', { name: /برنامه‌ریزی خودکار روز/ }))
    await waitFor(() => {
      expect(screen.getByRole('dialog')).toBeInTheDocument()
    })

    // Proposal should only schedule 1 item (the backlog task), not re-schedule the existing 09:00 task
    expect(screen.getByRole('button', { name: /اعمال.*1.*تغییر زمان‌بندی/ })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /اعمال.*1.*تغییر زمان‌بندی/ }))

    await waitFor(async () => {
      const existingAfter = await db.tasks.get('t_existing_1')
      const backlogAfter = await db.tasks.get('t_backlog_2')
      expect(existingAfter?.startDate).toBe(fixedStart)
      expect(backlogAfter?.startDate).toBe(new Date(2026, 11, 12, 10, 0, 0, 0).toISOString())
    })
  })

  it('rolls over from yesterday to today via heartbeat after sleep without focus/visibilitychange', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 11, 11, 23, 0, 0, 0))
    refreshCurrentDay()

    render(
      <MemoryRouter>
        <PlannerPage />
      </MemoryRouter>,
    )

    expect(screen.getByText('جمعه ۲۰ آذر')).toBeInTheDocument()

    // Simulate OS sleep past midnight into Saturday Dec 12, 10:15 without focus/visibilitychange
    vi.setSystemTime(new Date(2026, 11, 12, 10, 15, 0, 0))
    await act(async () => {
      vi.advanceTimersByTime(20_000)
    })

    expect(screen.getByText('شنبه ۲۱ آذر')).toBeInTheDocument()
    expect(screen.getByText('10:15')).toBeInTheDocument()
  })

  it('styles Today button with gray surface and renders overdue warning card with matte orange gradient and raised gray buttons', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    // Saturday Dec 12, 2026 at 14:00 (so a 09:00 block is missed/behind schedule)
    vi.setSystemTime(new Date(2026, 11, 12, 14, 0, 0, 0))
    refreshCurrentDay()

    await db.tasks.put(
      createTask('ws_planner_test', {
        id: 't_missed_1',
        title: 'کار عقب‌افتاده صبح',
        status: 'planned',
        estimatedDuration: 60,
        startDate: new Date(2026, 11, 12, 9, 0, 0, 0).toISOString(),
      }),
    )

    render(
      <MemoryRouter>
        <PlannerPage />
      </MemoryRouter>,
    )

    const todayBtn = screen.getByRole('button', { name: 'امروز' })
    expect(todayBtn).toHaveClass('bg-[#E4E7EE]')

    const pushTomorrowBtn = await screen.findByRole('button', { name: /انتقال به فردا/ })
    expect(pushTomorrowBtn).toHaveClass('rounded-2xl', 'liquid-glass')

    const warningCard = pushTomorrowBtn.closest('.bg-gradient-to-br')
    expect(warningCard).toBeInTheDocument()
  })
})
