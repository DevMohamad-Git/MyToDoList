// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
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

describe('Sidebar & Quick Search (Ctrl+K)', () => {
  let db: typeof import('@/database/db').db
  let driverMod: typeof import('@/storage/driver')
  let createTask: typeof import('@/database/factories').createTask
  let createWorkspace: typeof import('@/database/factories').createWorkspace
  let useWorkspaceStore: typeof import('@/stores/workspace').useWorkspaceStore
  let useI18n: typeof import('@/i18n').useI18n
  let AppShell: typeof import('@/components/layout/AppShell').AppShell

  beforeAll(async () => {
    ;({ db } = await import('@/database/db'))
    driverMod = await import('@/storage/driver')
    ;({ createTask, createWorkspace } = await import('@/database/factories'))
    ;({ useWorkspaceStore } = await import('@/stores/workspace'))
    ;({ useI18n } = await import('@/i18n'))
    ;({ AppShell } = await import('@/components/layout/AppShell'))
  })

  afterEach(() => {
    cleanup()
    driverMod.resetDriverForTests()
  })

  beforeEach(async () => {
    mockStorage.clear()
    driverMod.setStorageDriverForTests('browser')
    useI18n.getState().setLanguage('fa')
    await Promise.all([db.workspaces.clear(), db.tasks.clear(), db.meta.clear()])
    const ws = createWorkspace({ id: 'ws_nav', name: 'Nav WS' })
    await db.workspaces.put(ws)
    await db.tasks.put(createTask(ws.id, { id: 't_search_1', title: 'خرید کتاب برنامه‌نویسی' }))
    useWorkspaceStore.setState({
      phase: 'ready',
      error: null,
      workspaces: [ws],
      activeId: ws.id,
    })
  })

  function LocationProbe() {
    const loc = useLocation()
    return <div data-testid="loc">{loc.pathname + loc.search}</div>
  }

  it('groups sidebar with More collapsed by default and persists toggle in localStorage', () => {
    render(
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route element={<AppShell />}>
            <Route path="*" element={<LocationProbe />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    )

    // Primary 5 pages always visible
    expect(screen.getByText('داشبورد')).toBeInTheDocument()
    expect(screen.getByText('کارها')).toBeInTheDocument()
    expect(screen.getByText('برنامه‌ریز')).toBeInTheDocument()
    expect(screen.getByText('پروژه‌ها')).toBeInTheDocument()
    expect(screen.getByText('تمرکز')).toBeInTheDocument()

    // "بیشتر" group collapsed by default
    expect(screen.queryByText('عادت‌ها')).not.toBeInTheDocument()
    expect(screen.queryByText('اهداف')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /بیشتر/ }))
    expect(screen.getByText('عادت‌ها')).toBeInTheDocument()
    expect(screen.getByText('اهداف')).toBeInTheDocument()
    expect(screen.getByText('مرورها')).toBeInTheDocument()
    expect(screen.getByText('تحلیل‌ها')).toBeInTheDocument()
    expect(screen.getByText('دستاوردها')).toBeInTheDocument()
    expect(mockStorage.getItem('flowos.sidebar.moreOpen')).toBe('true')
  })

  it('opens Quick Search on Ctrl+K and jumps to pages or matching tasks', async () => {
    render(
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route element={<AppShell />}>
            <Route path="*" element={<LocationProbe />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    )

    fireEvent.keyDown(document, { key: 'k', ctrlKey: true })
    const input = await screen.findByPlaceholderText('پرش به صفحه یا جستجو در کارها…')
    fireEvent.change(input, { target: { value: 'برنامه‌نویسی' } })

    const taskResult = await screen.findByText('خرید کتاب برنامه‌نویسی')
    fireEvent.click(taskResult)

    await waitFor(() => {
      expect(screen.getByTestId('loc')).toHaveTextContent('/tasks?task=t_search_1')
    })
  })
})
