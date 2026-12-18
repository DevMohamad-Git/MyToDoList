// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { addDays } from 'date-fns'
import { MemoryRouter } from 'react-router-dom'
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

describe('DashboardPage layout order and Next 7 Days strip', () => {
  let db: typeof import('@/database/db').db
  let driverMod: typeof import('@/storage/driver')
  let factories: typeof import('@/database/factories')
  let useWorkspaceStore: typeof import('@/stores/workspace').useWorkspaceStore
  let useI18n: typeof import('@/i18n').useI18n
  let DashboardPage: typeof import('@/pages/DashboardPage').DashboardPage

  beforeAll(async () => {
    ;({ db } = await import('@/database/db'))
    driverMod = await import('@/storage/driver')
    factories = await import('@/database/factories')
    ;({ useWorkspaceStore } = await import('@/stores/workspace'))
    ;({ useI18n } = await import('@/i18n'))
    ;({ DashboardPage } = await import('@/pages/DashboardPage'))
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
      db.activity.clear(),
      db.meta.clear(),
    ])
    const ws = factories.createWorkspace({ id: 'ws_dash_layout', name: 'Dash Layout WS' })
    await db.workspaces.put(ws)
    useWorkspaceStore.setState({
      phase: 'ready',
      error: null,
      workspaces: [ws],
      activeId: ws.id,
    })
  })

  it('places Today Plan before Quick Overview, renders Today Plan as an Excel-like table, and places Next 7 Days between Row 2 and Recommendations', async () => {
    const todayIso = new Date().toISOString()
    const tomorrowIso = addDays(new Date(), 1).toISOString()
    await db.tasks.bulkPut([
      factories.createTask('ws_dash_layout', {
        id: 't_today_1',
        title: 'جلسهٔ مرور داشبورد',
        status: 'planned',
        priority: 'high',
        startDate: todayIso,
      }),
      factories.createTask('ws_dash_layout', {
        id: 't_upcoming_1',
        title: 'تحویل گزارش فردا',
        status: 'planned',
        dueDate: tomorrowIso,
        tags: ['گزارش', 'مالی'],
        estimatedDuration: 45,
      }),
      factories.createTask('ws_dash_layout', {
        id: 't_upcoming_sub_1',
        parentTaskId: 't_upcoming_1',
        title: 'زیرکار اول',
        status: 'planned',
        order: 1,
      }),
      factories.createTask('ws_dash_layout', {
        id: 't_upcoming_sub_2',
        parentTaskId: 't_upcoming_1',
        title: 'زیرکار دوم',
        status: 'completed',
        order: 2,
      }),
      factories.createTask('ws_dash_layout', {
        id: 't_upcoming_sub_3',
        parentTaskId: 't_upcoming_1',
        title: 'زیرکار سوم',
        status: 'planned',
        order: 3,
      }),
    ])

    render(
      <MemoryRouter>
        <DashboardPage />
      </MemoryRouter>,
    )

    const todaysPlanHeading = await screen.findByRole('heading', { name: 'برنامهٔ امروز' })
    const quickOverviewHeading = screen.getByRole('heading', { name: 'مرور سریع' })
    const next7Button = screen.getByRole('button', { name: /۷ روز آینده/ })
    const recommendationsHeading = screen.getByRole('heading', { name: /پیشنهادها/ })

    const isBefore = (a: Node, b: Node) =>
      Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)

    // Row 2: Today's Plan is column 1 (before Quick Overview) and aligns 3 + 2 with Row 1's 5-column grid
    expect(isBefore(todaysPlanHeading, quickOverviewHeading)).toBe(true)
    const todaysPlanCard = todaysPlanHeading.closest('.liquid-glass')!
    const quickOverviewCard = quickOverviewHeading.closest('.liquid-glass')!
    expect(todaysPlanCard).toHaveClass('lg:col-span-3')
    expect(quickOverviewCard).toHaveClass('lg:col-span-2')
    expect(todaysPlanCard.parentElement).toHaveClass('lg:grid-cols-5')

    // Today's Plan renders a structured Excel-like table
    const todaysPlanTable = within(todaysPlanCard as HTMLElement).getByRole('table')
    expect(within(todaysPlanTable).getByRole('columnheader', { name: 'عنوان کار' })).toBeInTheDocument()
    expect(within(todaysPlanTable).getByRole('columnheader', { name: 'پروژه' })).toBeInTheDocument()
    expect(within(todaysPlanTable).getByRole('columnheader', { name: 'اولویت' })).toBeInTheDocument()
    expect(within(todaysPlanTable).getByRole('columnheader', { name: 'زمان' })).toBeInTheDocument()
    expect(within(todaysPlanTable).getByRole('columnheader', { name: 'وضعیت' })).toBeInTheDocument()
    expect(within(todaysPlanTable).getByText('جلسهٔ مرور داشبورد')).toBeInTheDocument()
    // Next 7 Days sits below Row 2 and above Recommendations
    expect(isBefore(quickOverviewHeading, next7Button)).toBe(true)
    expect(isBefore(next7Button, recommendationsHeading)).toBe(true)

    // Clicking tomorrow opens its upcoming task list with full Excel columns, subtasks, tags, and single-row header
    const tomorrowBtn = screen.getByRole('button', { name: /فردا/ })
    fireEvent.click(tomorrowBtn)

    await waitFor(() => {
      expect(screen.getByText('تحویل گزارش فردا')).toBeInTheDocument()
    })

    const next7Card = next7Button.closest('.liquid-glass') as HTMLElement
    const upcomingTable = within(next7Card).getByRole('table')
    for (const colTitle of [
      'انجام',
      'عنوان کار',
      'زیرکارها',
      'وضعیت',
      'اولویت',
      'پروژه',
      'سررسید',
      'برچسب‌ها',
      'مدت تخمینی',
      'عملیات',
    ]) {
      expect(within(upcomingTable).getByRole('columnheader', { name: colTitle })).toBeInTheDocument()
    }

    // Subtasks (max 2 + "+N more") and tags render properly
    expect(within(upcomingTable).getByText('زیرکار اول')).toBeInTheDocument()
    expect(within(upcomingTable).getByText('زیرکار دوم')).toBeInTheDocument()
    expect(within(upcomingTable).queryByText('زیرکار سوم')).not.toBeInTheDocument()
    expect(within(upcomingTable).getByText(/۱.*مورد دیگر/)).toBeInTheDocument()
    expect(within(upcomingTable).getByText('#گزارش')).toBeInTheDocument()
    expect(within(upcomingTable).getByText('#مالی')).toBeInTheDocument()

    // Reset column widths and Close button live together in the single-row panel header (not inside the table wrapper)
    const resetBtn = within(next7Card).getByRole('button', { name: 'بازنشانی عرض ستون‌ها' })
    const closeBtns = within(next7Card).getAllByRole('button', { name: 'بستن' })
    const panelCloseBtn = closeBtns[closeBtns.length - 1]
    expect(resetBtn.parentElement).toBe(panelCloseBtn.parentElement)
    expect(upcomingTable.parentElement?.previousElementSibling).toBeNull()

    // Clicking reset does not crash and closing hides the table
    fireEvent.click(resetBtn)
    expect(within(next7Card).getByRole('table')).toBeInTheDocument()

    // Clicking a subtask opens the editor modal for that subtask
    fireEvent.click(within(upcomingTable).getByRole('button', { name: 'زیرکار اول' }))
    await waitFor(() => {
      expect(screen.getByDisplayValue('زیرکار اول')).toBeInTheDocument()
    })

    // Closing the upcoming panel removes the table
    fireEvent.click(panelCloseBtn)
    expect(within(next7Card).queryByRole('table')).not.toBeInTheDocument()
  })
})
