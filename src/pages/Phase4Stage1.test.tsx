// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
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

describe('Phase 4-1: Assistant layout, transaction edit & CreateProjectModal', () => {
  let db: typeof import('@/database/db').db
  let driverMod: typeof import('@/storage/driver')
  let createWorkspace: typeof import('@/database/factories').createWorkspace
  let useWorkspaceStore: typeof import('@/stores/workspace').useWorkspaceStore
  let useI18n: typeof import('@/i18n').useI18n
  let goalRepo: typeof import('@/storage/goalRepo').goalRepo
  let projectRepo: typeof import('@/storage/projectRepo').projectRepo
  let goalStats: typeof import('@/services/progress').goalStats
  let AppShell: typeof import('@/components/layout/AppShell').AppShell
  let GoalHistoryModal: typeof import('@/pages/GoalsPage').GoalHistoryModal
  let CreateProjectModal: typeof import('@/pages/ProjectsPage').CreateProjectModal
  let Toaster: typeof import('@/components/ui').Toaster

  beforeAll(async () => {
    ;({ db } = await import('@/database/db'))
    driverMod = await import('@/storage/driver')
    ;({ createWorkspace } = await import('@/database/factories'))
    ;({ useWorkspaceStore } = await import('@/stores/workspace'))
    ;({ useI18n } = await import('@/i18n'))
    ;({ goalRepo } = await import('@/storage/goalRepo'))
    ;({ projectRepo } = await import('@/storage/projectRepo'))
    ;({ goalStats } = await import('@/services/progress'))
    ;({ AppShell } = await import('@/components/layout/AppShell'))
    ;({ GoalHistoryModal } = await import('@/pages/GoalsPage'))
    ;({ CreateProjectModal } = await import('@/pages/ProjectsPage'))
    ;({ Toaster } = await import('@/components/ui'))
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
    const ws = createWorkspace({ id: 'ws_p4', name: 'Phase 4 WS' })
    await db.workspaces.put(ws)
    useWorkspaceStore.setState({
      phase: 'ready',
      error: null,
      workspaces: [ws],
      activeId: ws.id,
    })
  })

  it('constrains AppShell main to viewport height on /assistant while preserving normal scroll on other routes', () => {
    const { container, unmount } = render(
      <MemoryRouter initialEntries={['/assistant']}>
        <Routes>
          <Route element={<AppShell />}>
            <Route path="assistant" element={<div data-testid="assistant-stub" className="h-full" />} />
            <Route path="tasks" element={<div data-testid="tasks-stub" />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    )

    const assistantMain = container.querySelector('main')
    expect(assistantMain).toHaveClass('overflow-hidden')
    expect(assistantMain?.firstElementChild).toHaveClass('h-full')
    unmount()

    const { container: tasksContainer } = render(
      <MemoryRouter initialEntries={['/tasks']}>
        <Routes>
          <Route element={<AppShell />}>
            <Route path="tasks" element={<div data-testid="tasks-stub" />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    )

    const tasksMain = tasksContainer.querySelector('main')
    expect(tasksMain).toHaveClass('overflow-y-auto')
    expect(tasksMain?.firstElementChild).not.toHaveClass('h-full')
  })

  it('edits a financial transaction in GoalHistoryModal and recalculates currentAmount and goal progress', async () => {
    const goal = await goalRepo.create('ws_p4', {
      title: 'صندوق اضطراری',
      targetType: 'financial',
      targetAmount: 1000,
      currentAmount: 0,
    })
    const withTx = await goalRepo.addTransaction(goal.id, {
      type: 'deposit',
      amount: 200,
      note: 'واریز اولیه',
    })
    expect(withTx?.currentAmount).toBe(200)

    render(
      <>
        <GoalHistoryModal goal={withTx!} open onClose={() => {}} />
        <Toaster />
      </>,
    )

    // Open inline edit form
    fireEvent.click(screen.getByRole('button', { name: 'ویرایش تراکنش' }))

    const amountInput = screen.getByLabelText(/مبلغ/)
    const noteInput = screen.getByLabelText(/بابت \/ یادداشت/)

    // Invalid amount should fail validation and keep original balance
    fireEvent.change(amountInput, { target: { value: '0' } })
    fireEvent.click(screen.getByRole('button', { name: 'ذخیره تغییرات' }))
    await waitFor(() => {
      expect(screen.getByText('لطفاً مبلغ معتبر و بزرگ‌تر از صفر وارد کنید.')).toBeInTheDocument()
    })
    expect((await goalRepo.get(goal.id))?.currentAmount).toBe(200)

    // Valid edit should update amount, note, currentAmount, and goalStats progress
    fireEvent.change(amountInput, { target: { value: '600' } })
    fireEvent.change(noteInput, { target: { value: 'اصلاح واریز' } })
    fireEvent.click(screen.getByRole('button', { name: 'ذخیره تغییرات' }))

    await waitFor(async () => {
      const updated = await goalRepo.get(goal.id)
      expect(updated?.currentAmount).toBe(600)
      expect(updated?.financialTransactions?.[0].note).toBe('اصلاح واریز')
      const stats = goalStats(updated!, [], [], new Map())
      expect(stats.progress).toBe(60)
    })
  })

  it('creates a project with selected priority and links it to selected active goals in CreateProjectModal', async () => {
    const activeGoal1 = await goalRepo.create('ws_p4', { title: 'هدف فعال اول', status: 'active' })
    const activeGoal2 = await goalRepo.create('ws_p4', { title: 'هدف فعال دوم', status: 'active' })
    await goalRepo.create('ws_p4', { title: 'هدف تکمیل‌شده', status: 'achieved' })

    render(
      <MemoryRouter>
        <CreateProjectModal open onClose={() => {}} goals={[activeGoal1, activeGoal2]} />
        <Toaster />
      </MemoryRouter>,
    )

    // Only active goals should be selectable
    expect(screen.getByRole('button', { name: 'هدف فعال اول' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'هدف فعال دوم' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'هدف تکمیل‌شده' })).not.toBeInTheDocument()

    fireEvent.change(screen.getByLabelText(/نام پروژه/), { target: { value: 'پروژه جدید فاز ۴' } })
    fireEvent.change(screen.getByLabelText(/اولویت/), { target: { value: 'high' } })

    fireEvent.click(screen.getByRole('button', { name: 'هدف فعال اول' }))
    fireEvent.click(screen.getByRole('button', { name: 'هدف فعال دوم' }))

    fireEvent.click(screen.getByRole('button', { name: 'ایجاد پروژه' }))

    await waitFor(async () => {
      const projects = await projectRepo.list('ws_p4')
      expect(projects).toHaveLength(1)
      expect(projects[0].name).toBe('پروژه جدید فاز ۴')
      expect(projects[0].priority).toBe('high')

      const g1 = await goalRepo.get(activeGoal1.id)
      const g2 = await goalRepo.get(activeGoal2.id)
      expect(g1?.linkedProjectIds).toContain(projects[0].id)
      expect(g2?.linkedProjectIds).toContain(projects[0].id)
    })
  })
})
