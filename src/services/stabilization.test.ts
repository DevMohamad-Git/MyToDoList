// @vitest-environment jsdom
import 'fake-indexeddb/auto'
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

Object.defineProperty(window, 'localStorage', {
  value: mockStorage,
  configurable: true,
  writable: true,
})
Object.defineProperty(globalThis, 'localStorage', {
  value: mockStorage,
  configurable: true,
  writable: true,
})

let db: typeof import('@/database/db').db
let driverMod: typeof import('@/storage/driver')
let createGoal: typeof import('@/database/factories').createGoal
let createTask: typeof import('@/database/factories').createTask
let createWorkspace: typeof import('@/database/factories').createWorkspace
let defaultWorkspaceSettings: typeof import('@/config/constants').defaultWorkspaceSettings
let goalStats: typeof import('@/services/progress').goalStats
let exportWorkspace: typeof import('@/services/importExport').exportWorkspace
let importBundle: typeof import('@/services/importExport').importBundle
let validateBundle: typeof import('@/services/importExport').validateBundle
let taskRepo: typeof import('@/storage/taskRepo').taskRepo
let focusRepo: typeof import('@/storage/timeRepo').focusRepo
let workspaceRepo: typeof import('@/storage/workspaceRepo').workspaceRepo
let useAppearance: typeof import('@/stores/appearance').useAppearance
let useI18n: typeof import('@/i18n').useI18n

describe('FlowOS stabilization & data reliability', () => {
  beforeAll(async () => {
    ;({ db } = await import('@/database/db'))
    driverMod = await import('@/storage/driver')
    ;({ createGoal, createTask, createWorkspace } = await import('@/database/factories'))
    ;({ defaultWorkspaceSettings } = await import('@/config/constants'))
    ;({ goalStats } = await import('@/services/progress'))
    ;({ exportWorkspace, importBundle, validateBundle } = await import('@/services/importExport'))
    ;({ taskRepo } = await import('@/storage/taskRepo'))
    ;({ focusRepo } = await import('@/storage/timeRepo'))
    ;({ workspaceRepo } = await import('@/storage/workspaceRepo'))
    ;({ useAppearance } = await import('@/stores/appearance'))
    ;({ useI18n } = await import('@/i18n'))
  })

  afterEach(() => {
    driverMod.resetDriverForTests()
  })

  beforeEach(async () => {
    mockStorage.clear()
    driverMod.setStorageDriverForTests('browser')
    await Promise.all([
      db.workspaces.clear(),
      db.projects.clear(),
      db.tasks.clear(),
      db.attachments.clear(),
      db.blobs.clear(),
      db.timeEntries.clear(),
      db.focusSessions.clear(),
      db.goals.clear(),
      db.habits.clear(),
      db.habitEntries.clear(),
      db.dailyReviews.clear(),
      db.weeklyReviews.clear(),
      db.achievements.clear(),
      db.activity.clear(),
      db.meta.clear(),
    ])
  })

  it('computes goalStats progress from linkedHabitIds for habit goals', () => {
    const goal = createGoal('ws1', {
      title: 'Daily Reading',
      targetType: 'habit',
      linkedHabitIds: ['h1', 'h2'],
    })
    const consistency = new Map([
      ['h1', 80],
      ['h2', 60],
    ])

    const stats = goalStats(goal, [], [], new Map(), new Date(), consistency)
    expect(stats.linkedHabits).toBe(2)
    expect(stats.progress).toBe(70)
  })

  it('restores subtasks, attachments/blobs, and timeEntries on task Undo', async () => {
    const ws = createWorkspace({ id: 'ws_undo', name: 'Undo WS' })
    await db.workspaces.put(ws)

    const parent = createTask(ws.id, { id: 't_parent', title: 'Parent Task' })
    const child = createTask(ws.id, {
      id: 't_child',
      title: 'Child Task',
      parentTaskId: parent.id,
    })
    await db.tasks.bulkPut([parent, child])

    const blob = new Blob(['hello world'], { type: 'text/plain' })
    await db.blobs.put({ key: 'blob-att1', workspaceId: ws.id, blob })
    await db.attachments.put({
      id: 'att1',
      workspaceId: ws.id,
      taskId: parent.id,
      projectId: null,
      filename: 'notes.txt',
      mimeType: 'text/plain',
      size: blob.size,
      storage: 'indexeddb',
      blobKey: 'blob-att1',
      filePath: null,
      createdAt: parent.createdAt,
    })

    await db.timeEntries.put({
      id: 'te1',
      workspaceId: ws.id,
      taskId: child.id,
      projectId: null,
      startTime: parent.createdAt,
      endTime: parent.createdAt,
      duration: 25,
      sessionType: 'focus',
      note: '',
      day: '2026-12-11',
      createdAt: parent.createdAt,
    })

    const impact = await taskRepo.remove(parent.id)
    expect(impact.tasks).toBe(2)
    expect(impact.attachments).toBe(1)
    expect(impact.timeEntries).toBe(1)
    expect(await db.tasks.count()).toBe(0)
    expect(await db.attachments.count()).toBe(0)
    expect(await db.blobs.count()).toBe(0)
    expect(await db.timeEntries.count()).toBe(0)

    await taskRepo.restore(impact.snapshot!)
    expect(await db.tasks.count()).toBe(2)
    expect(await db.attachments.count()).toBe(1)
    expect(await db.blobs.count()).toBe(1)
    expect(await db.timeEntries.count()).toBe(1)
  })

  it('sweeps snapshot_* and assistant_conv_* from db.meta on workspace clearContent & remove', async () => {
    const ws1 = createWorkspace({ id: 'ws_1', name: 'One' })
    const ws2 = createWorkspace({ id: 'ws_2', name: 'Two' })
    await db.workspaces.bulkPut([ws1, ws2])

    await db.meta.bulkPut([
      { key: 'snapshot_ws_1_snap_1', value: { meta: { id: 'snap_1' } } },
      { key: 'snapshot_workspace_ws_1', value: { meta: { id: 'legacy' } } },
      { key: 'assistant_conv_ws_1_c1', value: { id: 'c1' } },
      { key: 'snapshot_ws_2_snap_2', value: { meta: { id: 'snap_2' } } },
      { key: 'assistant_conv_ws_2_c2', value: { id: 'c2' } },
    ])

    await workspaceRepo.clearContent(ws1.id)
    expect(await db.meta.get('snapshot_ws_1_snap_1')).toBeUndefined()
    expect(await db.meta.get('snapshot_workspace_ws_1')).toBeUndefined()
    expect(await db.meta.get('assistant_conv_ws_1_c1')).toBeUndefined()
    expect(await db.meta.get('snapshot_ws_2_snap_2')).toBeDefined()
    expect(await db.meta.get('assistant_conv_ws_2_c2')).toBeDefined()

    await workspaceRepo.remove(ws2.id)
    expect(await db.meta.get('snapshot_ws_2_snap_2')).toBeUndefined()
    expect(await db.meta.get('assistant_conv_ws_2_c2')).toBeUndefined()
  })

  it('exports/imports scratchpads and UI preferences while excluding AI keys', async () => {
    const ws = createWorkspace({ id: 'ws_exp', name: 'Export WS' })
    // Simulate legacy AI key polluted onto workspace.settings
    ;(ws.settings as unknown as Record<string, unknown>).ai = {
      apiKey: 'secret-should-not-leak',
      providers: [{ apiKey: 'sk-12345' }],
    }
    await db.workspaces.put(ws)

    localStorage.setItem('flowos_scratchpad_ws_exp_2026-12-11', 'یادداشت سریع امروز')
    useI18n.getState().setLanguage('en')
    useAppearance.getState().setTheme('dark')

    const bundle = await exportWorkspace(ws.id)
    const serialized = JSON.stringify(bundle)
    expect(serialized).not.toContain('secret-should-not-leak')
    expect(serialized).not.toContain('sk-12345')
    expect(bundle.scratchpads?.['2026-12-11']).toBe('یادداشت سریع امروز')
    expect(bundle.preferences?.language).toBe('en')
    expect(bundle.preferences?.appearance?.theme).toBe('dark')

    // Reset local state before importing into a new workspace
    localStorage.clear()
    useI18n.getState().setLanguage('fa')
    useAppearance.getState().setTheme('light')

    const validated = validateBundle(JSON.parse(serialized))
    expect(validated.valid).toBe(true)

    const imported = await importBundle(validated.bundle!, 'new_workspace')
    expect(localStorage.getItem(`flowos_scratchpad_${imported.workspaceId}_2026-12-11`)).toBe(
      'یادداشت سریع امروز',
    )
    expect(useI18n.getState().language).toBe('en')
    expect(useAppearance.getState().theme).toBe('dark')
  })

  it('defaults activityRetentionDays to 0 (keep all) and persists changes', async () => {
    expect(defaultWorkspaceSettings().activityRetentionDays).toBe(0)

    const ws = createWorkspace({ id: 'ws_ret', name: 'Retention WS' })
    await db.workspaces.put(ws)
    expect(ws.settings.activityRetentionDays).toBe(0)

    const updated = await workspaceRepo.updateSettings(ws.id, { activityRetentionDays: 90 })
    expect(updated?.settings.activityRetentionDays).toBe(90)

    const reloaded = await workspaceRepo.get(ws.id)
    expect(reloaded?.settings.activityRetentionDays).toBe(90)
  })

  it('persists focus session reflection rating and preserves it on export/import', async () => {
    const ws = createWorkspace({ id: 'ws_focus', name: 'Focus WS' })
    await db.workspaces.put(ws)

    const start = new Date('2026-12-11T09:00:00.000Z')
    const end = new Date('2026-12-11T09:25:00.000Z')
    const saved = await focusRepo.save({
      workspaceId: ws.id,
      taskId: null,
      start,
      end,
      mode: 'pomodoro',
      plannedDuration: 25,
      focusedMinutes: 25,
      pomodoroCycle: 1,
      completed: true,
      interruptions: 0,
    })
    expect(saved.reflection).toBeNull()

    const updated = await focusRepo.updateReflection(saved.id, 'deep')
    expect(updated?.reflection).toBe('deep')

    const stored = await db.focusSessions.get(saved.id)
    expect(stored?.reflection).toBe('deep')

    const bundle = await exportWorkspace(ws.id)
    const validated = validateBundle(JSON.parse(JSON.stringify(bundle)))
    expect(validated.valid).toBe(true)

    const imported = await importBundle(validated.bundle!, 'new_workspace')
    const importedSessions = await db.focusSessions
      .where('workspaceId')
      .equals(imported.workspaceId)
      .toArray()
    expect(importedSessions).toHaveLength(1)
    expect(importedSessions[0].reflection).toBe('deep')
  })
})
