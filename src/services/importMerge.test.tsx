// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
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

describe('Section 4: Import merge mode & external export format', () => {
  let db: typeof import('@/database/db').db
  let driverMod: typeof import('@/storage/driver')
  let createProject: typeof import('@/database/factories').createProject
  let createTask: typeof import('@/database/factories').createTask
  let createWorkspace: typeof import('@/database/factories').createWorkspace
  let parseAndValidate: typeof import('@/services/importExport').parseAndValidate
  let importBundle: typeof import('@/services/importExport').importBundle
  let useWorkspaceStore: typeof import('@/stores/workspace').useWorkspaceStore
  let useI18n: typeof import('@/i18n').useI18n
  let fileSystem: typeof import('@/storage/fileSystem')
  let SettingsPage: typeof import('@/pages/SettingsPage').SettingsPage

  beforeAll(async () => {
    ;({ db } = await import('@/database/db'))
    driverMod = await import('@/storage/driver')
    ;({ createProject, createTask, createWorkspace } = await import('@/database/factories'))
    ;({ parseAndValidate, importBundle } = await import('@/services/importExport'))
    ;({ useWorkspaceStore } = await import('@/stores/workspace'))
    ;({ useI18n } = await import('@/i18n'))
    fileSystem = await import('@/storage/fileSystem')
    ;({ SettingsPage } = await import('@/pages/SettingsPage'))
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
  })

  it('merges a minimal external flow-os.workspace JSON into current workspace with fresh IDs and no overwrites', async () => {
    const ws = createWorkspace({ id: 'ws_cur', name: 'Current WS' })
    await db.workspaces.put(ws)
    await db.projects.put(createProject(ws.id, { id: 'proj-1', name: 'Existing Project' }))
    await db.tasks.put(createTask(ws.id, { id: 'task-1', title: 'Existing Task', projectId: 'proj-1' }))

    const externalJson = JSON.stringify({
      format: 'flow-os.workspace',
      version: 1,
      workspace: { name: 'External Import' },
      projects: [{ id: 'proj-1', name: 'Imported Project', status: 'active', priority: 'high' }],
      tasks: [
        { id: 'task-1', title: 'Imported Task', status: 'planned', priority: 'high', projectId: 'proj-1' },
      ],
      habits: [{ id: 'habit-1', title: 'Read 15m', frequency: 'daily', target: 1 }],
    })

    const validated = parseAndValidate(externalJson)
    expect(validated.valid).toBe(true)
    expect(validated.summary?.projects).toBe(1)
    expect(validated.summary?.tasks).toBe(1)
    expect(validated.summary?.habits).toBe(1)

    const result = await importBundle(validated.bundle!, 'merge', ws.id)
    expect(result.workspaceId).toBe(ws.id)
    expect(result.counts.projects).toBe(1)
    expect(result.counts.tasks).toBe(1)
    expect(result.counts.habits).toBe(1)

    const projects = await db.projects.where('workspaceId').equals(ws.id).toArray()
    const tasks = await db.tasks.where('workspaceId').equals(ws.id).toArray()
    const habits = await db.habits.where('workspaceId').equals(ws.id).toArray()

    expect(projects.map((p) => p.name).sort()).toEqual(['Existing Project', 'Imported Project'])
    expect(tasks.map((t) => t.title).sort()).toEqual(['Existing Task', 'Imported Task'])
    expect(habits.map((h) => h.title)).toEqual(['Read 15m'])

    // Original records with colliding IDs ('proj-1', 'task-1') were NOT overwritten
    const origProj = projects.find((p) => p.id === 'proj-1')
    const impProj = projects.find((p) => p.name === 'Imported Project')
    expect(origProj?.name).toBe('Existing Project')
    expect(impProj?.id).not.toBe('proj-1')

    const impTask = tasks.find((t) => t.title === 'Imported Task')
    expect(impTask?.id).not.toBe('task-1')
    expect(impTask?.projectId).toBe(impProj?.id)
  })

  it('shows import summary counts and lets user merge into current workspace from Settings UI', async () => {
    const ws = createWorkspace({ id: 'ws_ui_merge', name: 'My Active WS' })
    await db.workspaces.put(ws)
    await db.tasks.put(createTask(ws.id, { id: 'existing-t', title: 'Keep Me' }))
    useWorkspaceStore.setState({
      phase: 'ready',
      error: null,
      workspaces: [ws],
      activeId: ws.id,
    })

    const externalBundleText = JSON.stringify({
      format: 'flow-os.workspace',
      version: 1,
      workspace: { name: 'External Pack' },
      projects: [{ id: 'p1', name: 'Added Project' }],
      tasks: [
        { id: 't1', title: 'Added Task 1', projectId: 'p1' },
        { id: 't2', title: 'Added Task 2', projectId: 'p1' },
      ],
      habits: [{ id: 'h1', title: 'Added Habit' }],
    })

    const pickSpy = vi.spyOn(fileSystem, 'pickTextFile').mockResolvedValue({
      text: async () => externalBundleText,
    } as unknown as File)

    try {
      render(<SettingsPage />)
      fireEvent.click(screen.getByRole('tab', { name: 'داده و نگهداری' }))
      fireEvent.click(screen.getByRole('button', { name: /درون‌ریزی از فایل/ }))

      await screen.findByText('درون‌ریزی داده‌ها')
      expect(screen.getByText(/1.*پروژه/)).toBeInTheDocument()
      expect(screen.getByText(/2.*کار/)).toBeInTheDocument()
      expect(screen.getByText(/1.*عادت/)).toBeInTheDocument()

      fireEvent.click(screen.getByRole('button', { name: /افزودن به فضای کاری فعلی/ }))
      const confirmBtns = screen.getAllByRole('button', { name: /افزودن به فضای کاری فعلی/ })
      fireEvent.click(confirmBtns[confirmBtns.length - 1])

      await waitFor(async () => {
        const tasks = await db.tasks.where('workspaceId').equals(ws.id).toArray()
        expect(tasks.length).toBe(3)
        expect(tasks.some((t) => t.title === 'Keep Me')).toBe(true)
        expect(tasks.some((t) => t.title === 'Added Task 1')).toBe(true)
      })
    } finally {
      pickSpy.mockRestore()
    }
  })
})
