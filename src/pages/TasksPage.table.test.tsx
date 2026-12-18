// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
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

describe('Phase 4-3: TasksPage Table View (unified Excel table without list switcher)', () => {
  let db: typeof import('@/database/db').db
  let driverMod: typeof import('@/storage/driver')
  let createWorkspace: typeof import('@/database/factories').createWorkspace
  let useWorkspaceStore: typeof import('@/stores/workspace').useWorkspaceStore
  let useI18n: typeof import('@/i18n').useI18n
  let projectRepo: typeof import('@/storage/projectRepo').projectRepo
  let taskRepo: typeof import('@/storage/taskRepo').taskRepo
  let TasksPage: typeof import('@/pages/TasksPage').TasksPage
  let QuickAddDialog: typeof import('@/components/tasks/QuickAddDialog').QuickAddDialog
  let Toaster: typeof import('@/components/ui').Toaster

  beforeAll(async () => {
    ;({ db } = await import('@/database/db'))
    driverMod = await import('@/storage/driver')
    ;({ createWorkspace } = await import('@/database/factories'))
    ;({ useWorkspaceStore } = await import('@/stores/workspace'))
    ;({ useI18n } = await import('@/i18n'))
    ;({ projectRepo } = await import('@/storage/projectRepo'))
    ;({ taskRepo } = await import('@/storage/taskRepo'))
    ;({ TasksPage } = await import('@/pages/TasksPage'))
    ;({ QuickAddDialog } = await import('@/components/tasks/QuickAddDialog'))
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
      db.attachments.clear(),
      db.activity.clear(),
      db.meta.clear(),
    ])
    const ws = createWorkspace({ id: 'ws_tbl', name: 'Table WS' })
    await db.workspaces.put(ws)
    useWorkspaceStore.setState({
      phase: 'ready',
      error: null,
      workspaces: [ws],
      activeId: ws.id,
    })
  })

  it('renders tasks directly in the Excel table without a List/Table view switcher', async () => {
    await taskRepo.create('ws_tbl', { title: 'کار تستی اول', status: 'planned' })

    render(
      <MemoryRouter>
        <TasksPage />
        <Toaster />
      </MemoryRouter>,
    )

    await waitFor(() => {
      expect(screen.getByRole('table')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'کار تستی اول' })).toBeInTheDocument()
    })

    // List/Table view switcher must not exist
    expect(screen.queryByRole('group', { name: 'حالت نمایش' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'لیست' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'جدول' })).not.toBeInTheDocument()
  })

  it('renders task metadata columns, toggles completion, and edits status/priority inline via taskRepo', async () => {
    const project = await projectRepo.create('ws_tbl', { name: 'پروژه طراحی', color: '#3b82f6' })
    const parent = await taskRepo.create('ws_tbl', {
      title: 'بازطراحی صفحه کارها',
      projectId: project.id,
      status: 'planned',
      priority: 'medium',
      dueDate: '2020-01-10T12:00:00.000Z', // overdue
      tags: ['ui', 'table'],
      estimatedDuration: 90,
    })
    await taskRepo.create('ws_tbl', {
      title: 'زیرکار اول',
      parentTaskId: parent.id,
      status: 'completed',
    })
    await taskRepo.create('ws_tbl', {
      title: 'زیرکار دوم',
      parentTaskId: parent.id,
      status: 'planned',
    })

    render(
      <MemoryRouter>
        <TasksPage />
        <Toaster />
      </MemoryRouter>,
    )

    // Verify table headers and row data
    await waitFor(() => {
      expect(screen.getByRole('table')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'بازطراحی صفحه کارها' })).toBeInTheDocument()
    })

    const table = screen.getByRole('table')
    expect(table).toHaveClass('table-fixed', 'w-full')
    expect(within(table).getByRole('columnheader', { name: 'عنوان کار' })).toBeInTheDocument()
    expect(within(table).getByRole('columnheader', { name: 'زیرکارها' })).toBeInTheDocument()
    const statusHeader = within(table).getByRole('columnheader', { name: 'وضعیت' })
    const priorityHeader = within(table).getByRole('columnheader', { name: 'اولویت' })
    expect(statusHeader).toHaveClass('min-w-[148px]', 'whitespace-nowrap')
    expect(priorityHeader).toHaveClass('min-w-[96px]', 'whitespace-nowrap')
    expect(within(table).getByRole('columnheader', { name: 'پروژه' })).toBeInTheDocument()
    expect(within(table).getByRole('columnheader', { name: 'سررسید' })).toBeInTheDocument()
    expect(within(table).getByText('پروژه طراحی')).toBeInTheDocument()
    expect(within(table).queryByText('1/2')).not.toBeInTheDocument()
    expect(within(table).getByText('زیرکار اول')).toBeInTheDocument()
    expect(within(table).getByText('زیرکار دوم')).toBeInTheDocument()
    expect(within(table).getByText('#ui')).toBeInTheDocument()

    // No "{n} باز" header pill and no inline quick-add input above the table
    expect(screen.queryByText(/^\d+\s+باز$/)).not.toBeInTheDocument()
    expect(screen.queryByPlaceholderText(/افزودن کار جدید/)).not.toBeInTheDocument()

    // Inline status change
    const statusSelect = within(table).getByLabelText(/تغییر وضعیت.*بازطراحی صفحه کارها/)
    expect(statusSelect).toHaveClass('whitespace-nowrap')
    expect(statusSelect.closest('td')).toHaveClass('min-w-[148px]', 'whitespace-nowrap')
    fireEvent.change(statusSelect, { target: { value: 'in_progress' } })
    await waitFor(async () => {
      expect((await taskRepo.get(parent.id))?.status).toBe('in_progress')
    })

    // Inline priority change
    const prioritySelect = within(table).getByLabelText(/تغییر اولویت.*بازطراحی صفحه کارها/)
    expect(prioritySelect).toHaveClass('whitespace-nowrap')
    expect(prioritySelect.closest('td')).toHaveClass('min-w-[96px]', 'whitespace-nowrap')
    fireEvent.change(prioritySelect, { target: { value: 'critical' } })
    await waitFor(async () => {
      expect((await taskRepo.get(parent.id))?.priority).toBe('critical')
    })

    // Toggle completion checkbox in table row
    const checkbox = within(table).getByRole('checkbox', { name: /^انجام.*بازطراحی صفحه کارها/ })
    fireEvent.click(checkbox)
    await waitFor(async () => {
      expect((await taskRepo.get(parent.id))?.status).toBe('completed')
    })

    // Switch filter to Done so completed task remains visible and check line-through styling
    fireEvent.click(screen.getByRole('button', { name: 'انجام‌شده' }))
    await waitFor(() => {
      const titleBtn = screen.getByRole('button', { name: 'بازطراحی صفحه کارها' })
      expect(titleBtn).toHaveClass('line-through')
    })

    // Opening a task opens centered TaskEditorModal (same compact md size as QuickAddDialog)
    fireEvent.click(screen.getByRole('button', { name: 'بازطراحی صفحه کارها' }))
    let dialogEl!: HTMLElement
    await waitFor(() => {
      dialogEl = screen.getByRole('dialog')
      expect(dialogEl).toHaveClass('max-w-lg')
      expect(dialogEl.parentElement).toHaveClass('justify-center')
    })

    fireEvent.click(within(dialogEl).getByRole('button', { name: 'بستن' }))

    // Bulk select bar opens priority & project menus upward
    fireEvent.click(screen.getByRole('button', { name: 'انتخاب همه' }))
    const moveProjectBtn = await screen.findByRole('button', { name: 'انتقال به پروژه' })
    fireEvent.click(moveProjectBtn)
    const projectMenu = await screen.findByRole('menu')
    expect(projectMenu).toHaveClass('bottom-full')

    const clearButtons = screen.getAllByRole('button', { name: 'لغو انتخاب' })
    fireEvent.click(clearButtons[0])
  })

  it('allows selecting existing tags or typing new tags in QuickAddDialog', async () => {
    await taskRepo.create('ws_tbl', { title: 'کار قدیمی', tags: ['backend', 'urgent'] })

    render(
      <MemoryRouter>
        <QuickAddDialog open={true} onClose={() => {}} />
        <Toaster />
      </MemoryRouter>,
    )

    const existingTagBtn = await screen.findByRole('button', { name: '#backend' })
    fireEvent.click(existingTagBtn)

    const tagsInput = screen.getByLabelText('برچسب‌ها') as HTMLInputElement
    expect(tagsInput.value).toBe('backend')
    fireEvent.change(tagsInput, { target: { value: 'backend, api' } })

    const titleInput = screen.getByPlaceholderText('چه کاری باید انجام شود؟')
    fireEvent.change(titleInput, { target: { value: 'ساخت سرویس جدید' } })
    fireEvent.click(screen.getByRole('button', { name: 'افزودن کار' }))

    await waitFor(async () => {
      const all = await taskRepo.allForWorkspace('ws_tbl')
      const created = all.find((item) => item.title === 'ساخت سرویس جدید')
      expect(created).toBeDefined()
      expect(created?.tags).toEqual(['backend', 'api'])
    })
  })

  it('caps subtasks column at 2 items with +N more indicator and opens modal on click', async () => {
    const parent = await taskRepo.create('ws_tbl', {
      title: 'کار دارای پنج زیرکار',
      status: 'planned',
    })
    for (let i = 1; i <= 5; i++) {
      await taskRepo.create('ws_tbl', {
        title: `زیرکار شماره ${i}`,
        parentTaskId: parent.id,
        status: 'planned',
        order: i,
      })
    }

    render(
      <MemoryRouter>
        <TasksPage />
        <Toaster />
      </MemoryRouter>,
    )

    const table = await screen.findByRole('table')
    await waitFor(() => {
      expect(within(table).getByText('زیرکار شماره 1')).toBeInTheDocument()
    })
    expect(within(table).getByText('زیرکار شماره 2')).toBeInTheDocument()
    expect(within(table).queryByText('زیرکار شماره 3')).not.toBeInTheDocument()
    expect(within(table).queryByText('زیرکار شماره 5')).not.toBeInTheDocument()

    const moreBtn = within(table).getByRole('button', { name: /\+.*۳.*مورد دیگر/ })
    expect(moreBtn).toBeInTheDocument()
    fireEvent.click(moreBtn)

    await waitFor(() => {
      expect(screen.getByRole('dialog')).toBeInTheDocument()
    })
  })

  it('supports RTL/LTR Excel-like column resize, double-click auto-fit, isolated localStorage persistence, and reset', async () => {
    const { applyLanguage } = await import('@/i18n')
    applyLanguage('fa')
    await taskRepo.create('ws_tbl', {
      title: 'عنوان بسیار طولانی برای بررسی تنظیم خودکار عرض ستون در جدول تسک‌ها',
      status: 'planned',
    })

    const { unmount } = render(
      <MemoryRouter>
        <TasksPage />
        <Toaster />
      </MemoryRouter>,
    )

    const table = await screen.findByRole('table')
    const titleHeader = within(table).getByRole('columnheader', { name: 'عنوان کار' })
    const resizer = within(titleHeader).getByRole('separator')
    const initialWidth = Number(resizer.getAttribute('aria-valuenow'))

    const pointerEvt = (type: 'pointerdown' | 'pointermove' | 'pointerup', clientX?: number) =>
      new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX })

    // In RTL, dragging left (smaller clientX) widens the column
    fireEvent(resizer, pointerEvt('pointerdown', 500))
    fireEvent(window, pointerEvt('pointermove', 420))
    fireEvent(window, pointerEvt('pointerup'))

    const widenedWidth = Number(resizer.getAttribute('aria-valuenow'))
    expect(widenedWidth).toBe(initialWidth + 80)

    const savedRaw = mockStorage.getItem('flowos.taskTable.widths.tasks-page')
    expect(savedRaw).toBeTruthy()
    expect(JSON.parse(savedRaw!).title).toBe(widenedWidth)
    expect(mockStorage.getItem('flowos.taskTable.widths.project-tasks')).toBeNull()

    // Double-click auto-fits to content width
    fireEvent.doubleClick(resizer)
    const autoFittedWidth = Number(resizer.getAttribute('aria-valuenow'))
    expect(autoFittedWidth).toBeGreaterThanOrEqual(180)
    expect(JSON.parse(mockStorage.getItem('flowos.taskTable.widths.tasks-page')!).title).toBe(
      autoFittedWidth,
    )

    // Re-mounting restores persisted width
    unmount()
    render(
      <MemoryRouter>
        <TasksPage />
        <Toaster />
      </MemoryRouter>,
    )
    const table2 = await screen.findByRole('table')
    const resizer2 = within(within(table2).getByRole('columnheader', { name: 'عنوان کار' })).getByRole('separator')
    expect(Number(resizer2.getAttribute('aria-valuenow'))).toBe(autoFittedWidth)

    // Clicking "Reset column widths" clears localStorage and restores computed initial width
    fireEvent.click(screen.getByRole('button', { name: 'بازنشانی عرض ستون‌ها' }))
    expect(mockStorage.getItem('flowos.taskTable.widths.tasks-page')).toBeNull()
    expect(Number(resizer2.getAttribute('aria-valuenow'))).toBe(initialWidth)

    // In LTR, dragging right (larger clientX) widens the column
    useI18n.getState().setLanguage('en')
    applyLanguage('en')
    const enTitleHeader = await within(table2).findByRole('columnheader', { name: 'Task Title' })
    const enResizer = within(enTitleHeader).getByRole('separator')
    const enStart = Number(enResizer.getAttribute('aria-valuenow'))
    fireEvent(enResizer, pointerEvt('pointerdown', 200))
    fireEvent(window, pointerEvt('pointermove', 260))
    fireEvent(window, pointerEvt('pointerup'))
    expect(Number(enResizer.getAttribute('aria-valuenow'))).toBe(enStart + 60)

    // Restore fa for subsequent tests
    useI18n.getState().setLanguage('fa')
    applyLanguage('fa')
  })

  it('paginates TasksPage at 50 items per page with sticky header and no virtual spacers', async () => {
    for (let i = 0; i < 112; i++) {
      await taskRepo.create('ws_tbl', {
        title: `تسک صفحه‌بندی ${String(i + 1).padStart(3, '0')}`,
        status: 'planned',
        order: i,
      })
    }

    render(
      <MemoryRouter>
        <TasksPage />
        <Toaster />
      </MemoryRouter>,
    )

    const table = await screen.findByRole('table')
    await waitFor(() => {
      expect(within(table).getByRole('button', { name: 'تسک صفحه‌بندی 001' })).toBeInTheDocument()
    })

    const tbody = table.querySelector('tbody')!
    expect(tbody.querySelector('tr[data-virtual-spacer]')).toBeNull()
    expect(tbody.querySelectorAll('tr')).toHaveLength(50)
    expect(within(table).queryByRole('button', { name: 'تسک صفحه‌بندی 051' })).not.toBeInTheDocument()

    // Sticky thead + single scroll flow (no max-h-[72vh] overflow-y-auto trap)
    expect(table.querySelector('thead')).toHaveClass('sticky', 'top-0')
    expect(table.parentElement).not.toHaveClass('max-h-[72vh]')

    const nav = screen.getByRole('navigation', { name: 'صفحه‌بندی کارها' })
    fireEvent.click(within(nav).getByRole('button', { name: 'بعدی' }))

    await waitFor(() => {
      expect(within(table).getByRole('button', { name: 'تسک صفحه‌بندی 051' })).toBeInTheDocument()
    })
    expect(tbody.querySelectorAll('tr')).toHaveLength(50)

    // Go to page 3 (last 12 tasks)
    fireEvent.click(within(nav).getByRole('button', { name: '۳' }))
    await waitFor(() => {
      expect(within(table).getByRole('button', { name: 'تسک صفحه‌بندی 112' })).toBeInTheDocument()
    })
    expect(tbody.querySelectorAll('tr')).toHaveLength(12)
  })
})
