// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import '@testing-library/jest-dom/vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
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

// Minimal EventSource adapter backed by fetch stream for jsdom SSE tests
class FetchEventSource {
  readyState = 1
  private closed = false
  private reader: ReadableStreamDefaultReader<Uint8Array> | null = null
  private listeners = new Map<string, Array<(ev: MessageEvent) => void>>()
  onerror: ((ev: Event) => void) | null = null

  constructor(url: string) {
    void (async () => {
      try {
        const res = await fetch(url)
        const reader = res.body?.getReader()
        if (!reader) return
        this.reader = reader
        const decoder = new TextDecoder()
        let buf = ''
        while (!this.closed) {
          const { value, done } = await reader.read()
          if (done) break
          buf += decoder.decode(value, { stream: true })
          const frames = buf.split('\n\n')
          buf = frames.pop() ?? ''
          for (const frame of frames) {
            let eventName = 'message'
            let data = ''
            for (const line of frame.split('\n')) {
              if (line.startsWith('event:')) eventName = line.slice(6).trim()
              else if (line.startsWith('data:')) data += line.slice(5).trim()
            }
            if (data) {
              for (const cb of this.listeners.get(eventName) ?? []) {
                cb({ data } as MessageEvent)
              }
            }
          }
        }
      } catch {
        // Closed on cancel
      }
    })()
  }

  addEventListener(type: string, cb: (ev: MessageEvent) => void) {
    const list = this.listeners.get(type) ?? []
    list.push(cb)
    this.listeners.set(type, list)
  }

  close() {
    this.closed = true
    this.readyState = 2
    void this.reader?.cancel().catch(() => {})
  }
}

describe('Stage 6-1: Live sync optimization, query deduplication, and consolidated page reads', () => {
  let driverMod: typeof import('@/storage/driver')
  let clientMod: typeof import('@/api/client')
  let useReactiveQuery: typeof import('@/hooks/useReactiveQuery').useReactiveQuery
  let taskRepo: typeof import('@/storage/taskRepo').taskRepo
  let projectRepo: typeof import('@/storage/projectRepo').projectRepo
  let habitRepo: typeof import('@/storage/habitRepo').habitRepo
  let useWorkspaceStore: typeof import('@/stores/workspace').useWorkspaceStore
  let useI18n: typeof import('@/i18n').useI18n
  let createWorkspace: typeof import('@/database/factories').createWorkspace
  let defaultWorkspaceSettings: typeof import('@/config/constants').defaultWorkspaceSettings
  let refreshCurrentDay: typeof import('@/hooks/useCurrentDay').refreshCurrentDay
  let TasksPage: typeof import('@/pages/TasksPage').TasksPage
  let PlannerPage: typeof import('@/pages/PlannerPage').PlannerPage
  let HabitsPage: typeof import('@/pages/HabitsPage').HabitsPage
  let ReviewsPage: typeof import('@/pages/ReviewsPage').ReviewsPage
  let AchievementsPage: typeof import('@/pages/AchievementsPage').AchievementsPage
  let Toaster: typeof import('@/components/ui').Toaster
  let startFlowOSServer: (opts: {
    host?: string
    port?: number
    distDir?: string
    dataDir?: string
  }) => Promise<{ port: number; close: () => Promise<void> }>

  let tempRoot = ''
  let serverInstance: { port: number; close: () => Promise<void> } | null = null

  beforeAll(async () => {
    driverMod = await import('@/storage/driver')
    clientMod = await import('@/api/client')
    ;({ useReactiveQuery } = await import('@/hooks/useReactiveQuery'))
    ;({ taskRepo } = await import('@/storage/taskRepo'))
    ;({ projectRepo } = await import('@/storage/projectRepo'))
    ;({ habitRepo } = await import('@/storage/habitRepo'))
    ;({ useWorkspaceStore } = await import('@/stores/workspace'))
    ;({ useI18n } = await import('@/i18n'))
    ;({ createWorkspace } = await import('@/database/factories'))
    ;({ defaultWorkspaceSettings } = await import('@/config/constants'))
    ;({ refreshCurrentDay } = await import('@/hooks/useCurrentDay'))
    ;({ TasksPage } = await import('@/pages/TasksPage'))
    ;({ PlannerPage } = await import('@/pages/PlannerPage'))
    ;({ HabitsPage } = await import('@/pages/HabitsPage'))
    ;({ ReviewsPage } = await import('@/pages/ReviewsPage'))
    ;({ AchievementsPage } = await import('@/pages/AchievementsPage'))
    ;({ Toaster } = await import('@/components/ui'))
    // @ts-expect-error -- untyped ESM server module used only in integration tests
    const serverApp = (await import('../../server/app.mjs')) as {
      startFlowOSServer: typeof startFlowOSServer
    }
    startFlowOSServer = serverApp.startFlowOSServer
  })

  beforeEach(() => {
    mockStorage.clear()
    driverMod.resetDriverForTests()
    driverMod.setApiBaseUrl('')
    useI18n.getState().setLanguage('fa')
  })

  afterEach(async () => {
    cleanup()
    vi.restoreAllMocks()
    driverMod.closeServerEventStream()
    driverMod.resetDriverForTests()
    driverMod.setApiBaseUrl('')
    if (serverInstance) {
      await serverInstance.close()
      serverInstance = null
    }
    if (tempRoot && fs.existsSync(tempRoot)) {
      fs.rmSync(tempRoot, { recursive: true, force: true })
      tempRoot = ''
    }
  })

  async function bootTempServer() {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'flowos-stage6-1-'))
    const distDir = path.join(tempRoot, 'dist')
    const dataDir = path.join(tempRoot, 'FlowOS-Data')
    fs.mkdirSync(distDir, { recursive: true })
    fs.writeFileSync(path.join(distDir, 'index.html'), '<!doctype html><html><body>FlowOS</body></html>')
    serverInstance = await startFlowOSServer({ host: '127.0.0.1', port: 0, distDir, dataDir })
    const baseUrl = `http://127.0.0.1:${serverInstance.port}`
    driverMod.setApiBaseUrl(baseUrl)
    return baseUrl
  }

  async function seedServerWorkspace(id = 'ws_s6', name = 'Stage 6 WS') {
    const baseSettings = defaultWorkspaceSettings()
    const payload = createWorkspace({
      id,
      name,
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
    const ws = await clientMod.apiPost<typeof payload>('/api/workspaces', payload)
    useWorkspaceStore.setState({
      phase: 'ready',
      error: null,
      workspaces: [ws],
      activeId: ws.id,
    })
    return ws
  }

  it('filters useReactiveQuery events by entities and workspaceId, allowing wildcard events', async () => {
    const querier = vi.fn(async () => 'ok')

    function FilteredProbe({ wsId }: { wsId: string }) {
      const val = useReactiveQuery(querier, [wsId], 'init', {
        entities: ['task', 'project'],
        workspaceId: wsId,
      })
      return <div>{val}</div>
    }

    render(<FilteredProbe wsId="ws_1" />)
    await waitFor(() => expect(querier).toHaveBeenCalledTimes(1))

    // Unrelated entity -> ignored
    act(() => {
      driverMod.notifyDataChanged({ entity: 'habit', action: 'created', workspaceId: 'ws_1', id: 'h1' })
      driverMod.notifyDataChanged({ entity: 'activity', action: 'created', workspaceId: 'ws_1', id: 'a1' })
    })
    await new Promise((r) => setTimeout(r, 40))
    expect(querier).toHaveBeenCalledTimes(1)

    // Different workspaceId -> ignored
    act(() => {
      driverMod.notifyDataChanged({ entity: 'task', action: 'created', workspaceId: 'ws_2', id: 't_other' })
    })
    await new Promise((r) => setTimeout(r, 40))
    expect(querier).toHaveBeenCalledTimes(1)

    // Matching entity + workspaceId -> refreshes
    act(() => {
      driverMod.notifyDataChanged({ entity: 'task', action: 'created', workspaceId: 'ws_1', id: 't1' })
    })
    await waitFor(() => expect(querier).toHaveBeenCalledTimes(2))

    // Global wildcard event (e.g. import/restore) -> refreshes even with entities filter
    act(() => {
      driverMod.notifyDataChanged({ entity: '*', action: 'restored', workspaceId: 'ws_1' })
    })
    await waitFor(() => expect(querier).toHaveBeenCalledTimes(3))

    // General event with empty entity -> refreshes
    act(() => {
      driverMod.notifyDataChanged({ entity: '', workspaceId: null })
    })
    await waitFor(() => expect(querier).toHaveBeenCalledTimes(4))
  })

  it('deduplicates local + SSE echo waves into one refresh while preserving real remote/subsequent SSE changes', async () => {
    const baseUrl = await bootTempServer()
    const origEventSource = globalThis.EventSource
    Object.defineProperty(globalThis, 'EventSource', {
      value: FetchEventSource,
      configurable: true,
      writable: true,
    })

    try {
      const ws = await seedServerWorkspace('ws_dedup', 'Dedup WS')
      const querier = vi.fn(() =>
        clientMod.apiGet<Array<{ id: string; title: string }>>(`/api/workspaces/${ws.id}/tasks`),
      )

      function TaskProbe() {
        const items = useReactiveQuery(querier, [ws.id], [], {
          entities: ['task'],
          workspaceId: ws.id,
        })
        return <div>{items.map((t) => t.title).join(',')}</div>
      }

      render(<TaskProbe />)
      await waitFor(() => {
        expect(driverMod.useStorageRuntimeStore.getState().sseConnected).toBe(true)
        expect(querier).toHaveBeenCalledTimes(1)
      })

      // 1) Local mutation via taskRepo -> triggers local notify AND server SSE broadcast.
      // Should refresh only ONCE (total calls = 2, not 3).
      const created = await taskRepo.create(ws.id, { title: 'کار اول' })
      await waitFor(() => {
        expect(screen.getByText('کار اول')).toBeInTheDocument()
      })
      await new Promise((r) => setTimeout(r, 80))
      expect(querier).toHaveBeenCalledTimes(2)

      // 2) Wait past 12ms timer, then perform local PATCH -> still only 1 refresh (total = 3).
      await taskRepo.update(created.id, { title: 'کار ویرایش‌شده' })
      await waitFor(() => {
        expect(screen.getByText('کار ویرایش‌شده')).toBeInTheDocument()
      })
      await new Promise((r) => setTimeout(r, 80))
      expect(querier).toHaveBeenCalledTimes(3)

      // 3) External mutation (simulating another browser tab via raw fetch) -> SSE must still refresh! (total = 4)
      await fetch(`${baseUrl}/api/tasks/${encodeURIComponent(created.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'ویرایش از تب دیگر' }),
      })
      await waitFor(() => {
        expect(screen.getByText('ویرایش از تب دیگر')).toBeInTheDocument()
      })
      expect(querier).toHaveBeenCalledTimes(4)

      // 4) Unrelated habit mutation from server -> ignored by task-only query (still 4)
      await fetch(`${baseUrl}/api/workspaces/${ws.id}/habits`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'عادت بی‌ربط' }),
      })
      await new Promise((r) => setTimeout(r, 80))
      expect(querier).toHaveBeenCalledTimes(4)
    } finally {
      driverMod.closeServerEventStream()
      Object.defineProperty(globalThis, 'EventSource', {
        value: origEventSource,
        configurable: true,
        writable: true,
      })
    }
  })

  it('toggleComplete executes only one GET /api/tasks/:id before PATCH', async () => {
    await bootTempServer()
    const ws = await seedServerWorkspace('ws_toggle', 'Toggle WS')
    const task = await taskRepo.create(ws.id, { title: 'کار تستی تاگل', status: 'planned' })

    const realFetch = globalThis.fetch.bind(globalThis)
    const calls: Array<{ method: string; pathname: string }> = []
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input)
      const parsed = new URL(url, 'http://127.0.0.1')
      calls.push({ method: (init?.method ?? 'GET').toUpperCase(), pathname: parsed.pathname })
      return realFetch(input, init)
    })

    const completed = await taskRepo.toggleComplete(task.id)
    expect(completed?.status).toBe('completed')

    const getsForTask = calls.filter(
      (c) => c.method === 'GET' && c.pathname === `/api/tasks/${task.id}`,
    )
    const patchesForTask = calls.filter(
      (c) => c.method === 'PATCH' && c.pathname === `/api/tasks/${task.id}`,
    )
    expect(getsForTask).toHaveLength(1)
    expect(patchesForTask).toHaveLength(1)

    const reopened = await taskRepo.toggleComplete(task.id)
    expect(reopened?.status).toBe('planned')
  })

  it('TasksPage reads workspace tasks only once and derives KPIs, tags, filters, and table view in memory', async () => {
    await bootTempServer()
    const ws = await seedServerWorkspace('ws_tasks_opt', 'Tasks Opt WS')
    const project = await projectRepo.create(ws.id, { name: 'پروژه اصلی', color: '#3b82f6' })
    const parent = await taskRepo.create(ws.id, {
      title: 'کار فعال نمونه',
      projectId: project.id,
      status: 'inbox',
      priority: 'high',
      tags: ['urgent'],
    })
    await taskRepo.create(ws.id, {
      title: 'زیرکار انجام‌شده',
      parentTaskId: parent.id,
      status: 'completed',
    })
    await taskRepo.create(ws.id, {
      title: 'کار مسدود',
      status: 'blocked',
      tags: ['blocker'],
    })

    const realFetch = globalThis.fetch.bind(globalThis)
    const taskListFetches: string[] = []
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input)
      const parsed = new URL(url, 'http://127.0.0.1')
      if ((init?.method ?? 'GET').toUpperCase() === 'GET' && parsed.pathname === `/api/workspaces/${ws.id}/tasks`) {
        taskListFetches.push(parsed.pathname + parsed.search)
      }
      return realFetch(input, init)
    })

    render(
      <MemoryRouter>
        <TasksPage />
        <Toaster />
      </MemoryRouter>,
    )

    await waitFor(() => {
      expect(screen.getByText('کار فعال نمونه')).toBeInTheDocument()
      expect(screen.getByText('کار مسدود')).toBeInTheDocument()
    })

    // Single read of /tasks on mount (previously 4 separate reads!)
    expect(taskListFetches).toHaveLength(1)

    // Filter interactions (status tab, search, table view) trigger zero extra /tasks HTTP requests
    fireEvent.click(screen.getByRole('button', { name: 'صندوق ورودی' }))
    await waitFor(() => {
      expect(screen.getByText('کار فعال نمونه')).toBeInTheDocument()
      expect(screen.queryByText('کار مسدود')).not.toBeInTheDocument()
    })

    fireEvent.click(screen.getByRole('button', { name: 'جدول' }))
    await waitFor(() => {
      expect(screen.getByRole('table')).toBeInTheDocument()
    })
    expect(taskListFetches).toHaveLength(1)
  })

  it('PlannerPage reads workspace tasks only once across Day, Week, Month views and Auto-Plan', async () => {
    await bootTempServer()
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 11, 14, 10, 0, 0, 0))
    refreshCurrentDay()

    const ws = await seedServerWorkspace('ws_planner_opt', 'Planner Opt WS')
    await taskRepo.create(ws.id, {
      title: 'کار زمان‌بندی‌شده امروز',
      status: 'planned',
      startDate: new Date(2026, 11, 14, 11, 0, 0, 0).toISOString(),
      estimatedDuration: 45,
    })
    await taskRepo.create(ws.id, {
      title: 'کار بک‌لاگ تست',
      status: 'planned',
      estimatedDuration: 30,
    })

    const realFetch = globalThis.fetch.bind(globalThis)
    const taskListFetches: string[] = []
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input)
      const parsed = new URL(url, 'http://127.0.0.1')
      if ((init?.method ?? 'GET').toUpperCase() === 'GET' && parsed.pathname === `/api/workspaces/${ws.id}/tasks`) {
        taskListFetches.push(parsed.pathname + parsed.search)
      }
      return realFetch(input, init)
    })

    render(
      <MemoryRouter>
        <PlannerPage />
        <Toaster />
      </MemoryRouter>,
    )

    await waitFor(() => {
      expect(screen.getByText('کار زمان‌بندی‌شده امروز')).toBeInTheDocument()
      expect(screen.getByText('کار بک‌لاگ تست')).toBeInTheDocument()
    })

    expect(taskListFetches).toHaveLength(1)

    // Auto-Plan preview works from derived in-memory tasks
    fireEvent.click(screen.getByRole('button', { name: /برنامه‌ریزی خودکار روز/ }))
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /اعمال .* تغییر زمان‌بندی/ })).toBeInTheDocument()
    })
    fireEvent.click(screen.getByRole('button', { name: 'انصراف' }))

    // Switch Day -> Week -> Month -> zero extra /tasks requests
    fireEvent.click(screen.getByRole('button', { name: 'هفتگی' }))
    expect(screen.getByText('۲۱ تا ۲۷ آذر ۱۴۰۵')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'ماهانه' }))
    expect(screen.getByText('آذر ۱۴۰۵')).toBeInTheDocument()

    expect(taskListFetches).toHaveLength(1)
  })

  it('HabitsPage and ReviewsPage reuse useSnapshot() without duplicate habits/dailyReviews/habitEntries queries', async () => {
    await bootTempServer()
    const ws = await seedServerWorkspace('ws_snap_pages', 'Snapshot Pages WS')
    await habitRepo.create(ws.id, { title: 'مطالعه روزانه', target: 1 })

    const realFetch = globalThis.fetch.bind(globalThis)
    const gets: string[] = []
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input)
      const parsed = new URL(url, 'http://127.0.0.1')
      if ((init?.method ?? 'GET').toUpperCase() === 'GET') {
        gets.push(parsed.pathname)
      }
      return realFetch(input, init)
    })

    const { unmount: unmountHabits } = render(
      <MemoryRouter>
        <HabitsPage />
        <Toaster />
      </MemoryRouter>,
    )

    await waitFor(() => {
      expect(screen.getByText('مطالعه روزانه')).toBeInTheDocument()
    })
    expect(gets.filter((p) => p === `/api/workspaces/${ws.id}/habits`)).toHaveLength(1)

    unmountHabits()
    gets.length = 0

    const { unmount: unmountReviews } = render(
      <MemoryRouter>
        <ReviewsPage />
        <Toaster />
      </MemoryRouter>,
    )

    await waitFor(() => {
      expect(screen.getByText('مطالعه روزانه')).toBeInTheDocument()
    })
    expect(gets.filter((p) => p === `/api/workspaces/${ws.id}/daily-reviews`)).toHaveLength(1)
    expect(gets.filter((p) => p === `/api/workspaces/${ws.id}/habit-entries`)).toHaveLength(1)

    unmountReviews()
    gets.length = 0

    // Create a completed task so AchievementsPage unlocks 'first_task' and triggers achievement POST
    await taskRepo.create(ws.id, { title: 'اولین کار تکمیل‌شده', status: 'completed', completedAt: new Date().toISOString() })
    gets.length = 0

    render(
      <MemoryRouter>
        <AchievementsPage />
        <Toaster />
      </MemoryRouter>,
    )

    await waitFor(() => {
      expect(gets.filter((p) => p === `/api/workspaces/${ws.id}/achievements`).length).toBeGreaterThanOrEqual(1)
      expect(gets.filter((p) => p === `/api/workspaces/${ws.id}/tasks`)).toHaveLength(1)
    })
    await new Promise((r) => setTimeout(r, 80))
    // Unlocking an achievement must NOT cause useSnapshot() to re-fetch all 8 tables (tasks stays 1)!
    expect(gets.filter((p) => p === `/api/workspaces/${ws.id}/tasks`)).toHaveLength(1)
  })
})
