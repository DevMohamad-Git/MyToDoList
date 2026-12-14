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

describe('Phase 4-3: TasksPage Table View & persistent view switcher', () => {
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

  it('switches between List and Table views, persists choice in localStorage, and restores it on remount', async () => {
    await taskRepo.create('ws_tbl', { title: 'کار تستی اول', status: 'planned' })

    const { unmount } = render(
      <MemoryRouter>
        <TasksPage />
        <Toaster />
      </MemoryRouter>,
    )

    const listBtn = await screen.findByRole('button', { name: 'لیست' })
    const tableBtn = screen.getByRole('button', { name: 'جدول' })
    expect(listBtn).toHaveAttribute('aria-pressed', 'true')
    expect(tableBtn).toHaveAttribute('aria-pressed', 'false')
    expect(screen.queryByRole('table')).not.toBeInTheDocument()

    // Switch to Table view
    fireEvent.click(tableBtn)
    await waitFor(() => {
      expect(screen.getByRole('table')).toBeInTheDocument()
    })
    expect(tableBtn).toHaveAttribute('aria-pressed', 'true')
    expect(mockStorage.getItem('flowos.tasks.viewMode')).toBe('table')

    // Remount and verify Table view is restored
    unmount()
    render(
      <MemoryRouter>
        <TasksPage />
        <Toaster />
      </MemoryRouter>,
    )

    await waitFor(() => {
      expect(screen.getByRole('table')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'جدول' })).toHaveAttribute('aria-pressed', 'true')
    })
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

    mockStorage.setItem('flowos.tasks.viewMode', 'table')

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
    expect(within(table).getByRole('columnheader', { name: 'عنوان کار' })).toBeInTheDocument()
    expect(within(table).getByRole('columnheader', { name: 'زیرکارها' })).toBeInTheDocument()
    expect(within(table).getByRole('columnheader', { name: 'وضعیت' })).toBeInTheDocument()
    expect(within(table).getByRole('columnheader', { name: 'اولویت' })).toBeInTheDocument()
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
    fireEvent.change(statusSelect, { target: { value: 'in_progress' } })
    await waitFor(async () => {
      expect((await taskRepo.get(parent.id))?.status).toBe('in_progress')
    })

    // Inline priority change
    const prioritySelect = within(table).getByLabelText(/تغییر اولویت.*بازطراحی صفحه کارها/)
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
})
