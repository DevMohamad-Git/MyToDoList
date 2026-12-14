// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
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

describe('FocusPage task estimatedDuration timer sync', () => {
  let db: typeof import('@/database/db').db
  let driverMod: typeof import('@/storage/driver')
  let createTask: typeof import('@/database/factories').createTask
  let createWorkspace: typeof import('@/database/factories').createWorkspace
  let useWorkspaceStore: typeof import('@/stores/workspace').useWorkspaceStore
  let useFocusStore: typeof import('@/stores/focusStore').useFocusStore
  let useI18n: typeof import('@/i18n').useI18n
  let FocusPage: typeof import('@/pages/FocusPage').FocusPage

  beforeAll(async () => {
    ;({ db } = await import('@/database/db'))
    driverMod = await import('@/storage/driver')
    ;({ createTask, createWorkspace } = await import('@/database/factories'))
    ;({ useWorkspaceStore } = await import('@/stores/workspace'))
    ;({ useFocusStore } = await import('@/stores/focusStore'))
    ;({ useI18n } = await import('@/i18n'))
    ;({ FocusPage } = await import('@/pages/FocusPage'))
  })

  afterEach(() => {
    cleanup()
    useFocusStore.getState().reset()
    driverMod.resetDriverForTests()
  })

  beforeEach(async () => {
    mockStorage.clear()
    driverMod.setStorageDriverForTests('browser')
    useI18n.getState().setLanguage('fa')
    await Promise.all([db.workspaces.clear(), db.tasks.clear(), db.focusSessions.clear(), db.meta.clear()])
    const ws = createWorkspace({ id: 'ws_focus_est', name: 'Focus Est WS' })
    await db.workspaces.put(ws)
    useWorkspaceStore.setState({
      phase: 'ready',
      error: null,
      workspaces: [ws],
      activeId: ws.id,
    })
    useFocusStore.setState({
      mode: 'pomodoro',
      phase: 'work',
      running: false,
      elapsedSeconds: 0,
      taskId: '',
      taskTitle: '',
      countdownMinutes: 25,
    })
  })

  it('sets countdown timer to selected task estimatedDuration (5 min or 20 min)', async () => {
    await db.tasks.bulkPut([
      createTask('ws_focus_est', {
        id: 't_5m',
        title: 'کار کوتاه ۵ دقیقه‌ای',
        status: 'planned',
        estimatedDuration: 5,
      }),
      createTask('ws_focus_est', {
        id: 't_20m',
        title: 'کار ۲۰ دقیقه‌ای',
        status: 'planned',
        estimatedDuration: 20,
      }),
    ])

    render(
      <MemoryRouter>
        <FocusPage />
      </MemoryRouter>,
    )

    const taskSelect = await screen.findByLabelText('در حال انجام')
    await waitFor(() => {
      expect(taskSelect.querySelectorAll('option').length).toBeGreaterThanOrEqual(3)
    })

    fireEvent.change(taskSelect, { target: { value: 't_5m' } })
    await waitFor(() => {
      expect(useFocusStore.getState().mode).toBe('countdown')
      expect(useFocusStore.getState().countdownMinutes).toBe(5)
      expect(screen.getByRole('timer')).toHaveAttribute('aria-label', '05:00')
    })

    fireEvent.change(taskSelect, { target: { value: 't_20m' } })
    await waitFor(() => {
      expect(useFocusStore.getState().mode).toBe('countdown')
      expect(useFocusStore.getState().countdownMinutes).toBe(20)
      expect(screen.getByRole('timer')).toHaveAttribute('aria-label', '20:00')
    })
  })
})
