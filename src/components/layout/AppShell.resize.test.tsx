// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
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

describe('AppShell resizable sidebar', () => {
  let db: typeof import('@/database/db').db
  let driverMod: typeof import('@/storage/driver')
  let createWorkspace: typeof import('@/database/factories').createWorkspace
  let useWorkspaceStore: typeof import('@/stores/workspace').useWorkspaceStore
  let useI18n: typeof import('@/i18n').useI18n
  let applyLanguage: typeof import('@/i18n').applyLanguage
  let AppShell: typeof import('@/components/layout/AppShell').AppShell

  beforeAll(async () => {
    ;({ db } = await import('@/database/db'))
    driverMod = await import('@/storage/driver')
    ;({ createWorkspace } = await import('@/database/factories'))
    ;({ useWorkspaceStore } = await import('@/stores/workspace'))
    ;({ useI18n, applyLanguage } = await import('@/i18n'))
    ;({ AppShell } = await import('@/components/layout/AppShell'))
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    driverMod.resetDriverForTests()
  })

  beforeEach(async () => {
    mockStorage.clear()
    driverMod.setStorageDriverForTests('browser')
    useI18n.getState().setLanguage('fa')
    applyLanguage('fa')
    await Promise.all([db.workspaces.clear(), db.tasks.clear(), db.meta.clear()])
    const ws = createWorkspace({ id: 'ws_resize', name: 'Resize WS' })
    await db.workspaces.put(ws)
    useWorkspaceStore.setState({
      phase: 'ready',
      error: null,
      workspaces: [ws],
      activeId: ws.id,
    })
  })

  function renderShell() {
    return render(
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route element={<AppShell />}>
            <Route path="*" element={<div>Body</div>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    )
  }

  function pointerEvent(type: 'pointerdown' | 'pointermove' | 'pointerup', clientX?: number) {
    return new MouseEvent(type, {
      bubbles: true,
      cancelable: true,
      button: 0,
      clientX,
    })
  }

  it('defaults to 212px, resizes in RTL, clamps within [176, 300], persists, and resets on double-click', () => {
    const { container } = renderShell()
    const aside = container.querySelector('aside')!
    expect(aside.style.getPropertyValue('--sidebar-w')).toBe('212px')

    const resizer = screen.getByRole('separator', { name: 'تغییر عرض منو' })
    expect(resizer).toHaveAttribute('aria-valuenow', '212')

    // In RTL, dragging left (smaller clientX) widens the sidebar
    fireEvent(resizer, pointerEvent('pointerdown', 500))
    fireEvent(window, pointerEvent('pointermove', 450))
    expect(aside.style.getPropertyValue('--sidebar-w')).toBe('262px')

    // Clamp at max 300px
    fireEvent(window, pointerEvent('pointermove', 300))
    expect(aside.style.getPropertyValue('--sidebar-w')).toBe('300px')
    fireEvent(window, pointerEvent('pointerup'))
    expect(mockStorage.getItem('flowos.sidebar.width')).toBe('300')

    // Collapse preserves stored width when re-expanded
    const collapseBtn = screen.getByRole('button', { name: 'جمع کردن منو' })
    fireEvent.click(collapseBtn)
    expect(screen.queryByRole('separator')).not.toBeInTheDocument()
    expect(mockStorage.getItem('flowos.sidebar.collapsed')).toBe('true')

    const expandBtn = screen.getByRole('button', { name: 'باز کردن منو' })
    fireEvent.click(expandBtn)
    expect(aside.style.getPropertyValue('--sidebar-w')).toBe('300px')

    // Double-click resets width to 212px
    fireEvent.doubleClick(screen.getByRole('separator', { name: 'تغییر عرض منو' }))
    expect(aside.style.getPropertyValue('--sidebar-w')).toBe('212px')
    expect(mockStorage.getItem('flowos.sidebar.width')).toBe('212')
  })

  it('restores clamped width from localStorage and resizes properly in LTR', () => {
    mockStorage.setItem('flowos.sidebar.width', '120')
    useI18n.getState().setLanguage('en')
    applyLanguage('en')

    const { container } = renderShell()
    const aside = container.querySelector('aside')!
    expect(aside.style.getPropertyValue('--sidebar-w')).toBe('176px')

    const resizer = screen.getByRole('separator', { name: 'Resize sidebar' })
    // In LTR, dragging right (larger clientX) widens the sidebar
    fireEvent(resizer, pointerEvent('pointerdown', 176))
    fireEvent(window, pointerEvent('pointermove', 230))
    fireEvent(window, pointerEvent('pointerup'))

    expect(aside.style.getPropertyValue('--sidebar-w')).toBe('230px')
    expect(mockStorage.getItem('flowos.sidebar.width')).toBe('230')
  })

  it('cleans up window pointer listeners when unmounted mid-drag', () => {
    const addSpy = vi.spyOn(window, 'addEventListener')
    const removeSpy = vi.spyOn(window, 'removeEventListener')

    const { unmount } = renderShell()
    const resizer = screen.getByRole('separator', { name: 'تغییر عرض منو' })
    fireEvent(resizer, pointerEvent('pointerdown', 500))

    expect(addSpy).toHaveBeenCalledWith('pointermove', expect.any(Function))
    expect(addSpy).toHaveBeenCalledWith('pointerup', expect.any(Function))

    unmount()

    expect(removeSpy).toHaveBeenCalledWith('pointermove', expect.any(Function))
    expect(removeSpy).toHaveBeenCalledWith('pointerup', expect.any(Function))
  })
})
