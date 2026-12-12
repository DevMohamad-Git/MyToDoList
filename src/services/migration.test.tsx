// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import '@testing-library/jest-dom/vitest'
import { Blob as NodeBlob, File as NodeFile } from 'node:buffer'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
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
// Use Node's native Blob/File so fake-indexeddb structuredClone preserves bytes cleanly in jsdom.
Object.defineProperty(window, 'Blob', { value: NodeBlob, configurable: true, writable: true })
Object.defineProperty(globalThis, 'Blob', { value: NodeBlob, configurable: true, writable: true })
Object.defineProperty(window, 'File', { value: NodeFile, configurable: true, writable: true })
Object.defineProperty(globalThis, 'File', { value: NodeFile, configurable: true, writable: true })

describe('Stage 4: Non-destructive Browser -> Server Migration & Server-First Startup', () => {
  let db: typeof import('@/database/db').db
  let factories: typeof import('@/database/factories')
  let driverMod: typeof import('@/storage/driver')
  let migrationMod: typeof import('@/services/migration')
  let useWorkspaceStore: typeof import('@/stores/workspace').useWorkspaceStore
  let useI18n: typeof import('@/i18n').useI18n
  let App: typeof import('@/App').App
  let SettingsPage: typeof import('@/pages/SettingsPage').SettingsPage
  let startFlowOSServer: (opts: {
    host?: string
    port?: number
    distDir?: string
    dataDir?: string
  }) => Promise<{ port: number; dataDir: string; close: () => Promise<void> }>

  let tempRoot = ''
  let serverInstance: { port: number; dataDir: string; close: () => Promise<void> } | null = null

  beforeAll(async () => {
    ;({ db } = await import('@/database/db'))
    factories = await import('@/database/factories')
    driverMod = await import('@/storage/driver')
    migrationMod = await import('@/services/migration')
    ;({ useWorkspaceStore } = await import('@/stores/workspace'))
    ;({ useI18n } = await import('@/i18n'))
    ;({ App } = await import('@/App'))
    ;({ SettingsPage } = await import('@/pages/SettingsPage'))
    // @ts-expect-error -- untyped ESM server module used in integration tests
    const serverApp = (await import('../../server/app.mjs')) as {
      startFlowOSServer: typeof startFlowOSServer
    }
    startFlowOSServer = serverApp.startFlowOSServer
  })

  async function clearIndexedDb() {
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
      db.folders.clear(),
    ])
  }

  beforeEach(async () => {
    mockStorage.clear()
    window.history.replaceState(null, '', '/')
    driverMod.resetDriverUrlSyncForTests()
    driverMod.setApiBaseUrl('')
    useI18n.getState().setLanguage('fa')
    useWorkspaceStore.setState({ phase: 'loading', error: null, workspaces: [], activeId: null })
    await clearIndexedDb()
  })

  afterEach(async () => {
    cleanup()
    driverMod.resetDriverUrlSyncForTests()
    driverMod.setApiBaseUrl('')
    window.history.replaceState(null, '', '/')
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
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'flowos-migrate-test-'))
    const distDir = path.join(tempRoot, 'dist')
    const dataDir = path.join(tempRoot, 'TempFlowOSData')
    fs.mkdirSync(distDir, { recursive: true })
    fs.writeFileSync(path.join(distDir, 'index.html'), '<!doctype html><html><body>FlowOS</body></html>')
    serverInstance = await startFlowOSServer({ host: '127.0.0.1', port: 0, distDir, dataDir })
    driverMod.setApiBaseUrl(`http://127.0.0.1:${serverInstance.port}`)
    return { dataDir, baseUrl: `http://127.0.0.1:${serverInstance.port}` }
  }

  async function seedRichBrowserData() {
    const ws1 = factories.createWorkspace({ id: 'ws_mig_1', name: 'فضای اصلی' })
    const ws2 = factories.createWorkspace({ id: 'ws_mig_2', name: 'فضای دوم' })
    await db.workspaces.bulkPut([ws1, ws2])
    await db.meta.put({ key: 'activeWorkspaceId', value: ws1.id })
    await db.meta.put({
      key: `assistant_conv_${ws1.id}_conv1`,
      value: { id: 'conv1', workspaceId: ws1.id, title: 'گفتگو', messages: [], createdAt: ws1.createdAt, updatedAt: ws1.updatedAt },
    })

    const proj1 = factories.createProject(ws1.id, { id: 'proj_mig_1', name: 'پروژه ۱' })
    const goal1 = factories.createGoal(ws1.id, { id: 'goal_mig_1', title: 'هدف ۱', linkedProjectIds: [proj1.id] })
    const habit1 = factories.createHabit(ws1.id, { id: 'hab_mig_1', title: 'عادت ۱' })
    await db.projects.put(proj1)
    await db.goals.put(goal1)
    await db.habits.put(habit1)
    await db.habitEntries.put({
      id: 'he_mig_1',
      workspaceId: ws1.id,
      habitId: habit1.id,
      day: '2026-12-11',
      count: 1,
      note: 'عالی',
      createdAt: ws1.createdAt,
    })

    const task1 = factories.createTask(ws1.id, {
      id: 'task_mig_1',
      projectId: proj1.id,
      goalId: goal1.id,
      title: 'کار اصلی',
      status: 'planned',
    })
    const subtask1 = factories.createTask(ws1.id, {
      id: 'task_mig_sub_1',
      projectId: proj1.id,
      parentTaskId: task1.id,
      title: 'زیرکار ۱',
    })
    const task2 = factories.createTask(ws2.id, {
      id: 'task_mig_2',
      title: 'کار فضای دوم',
    })
    await db.tasks.bulkPut([task1, subtask1, task2])

    await db.timeEntries.put({
      id: 'te_mig_1',
      workspaceId: ws1.id,
      taskId: task1.id,
      projectId: proj1.id,
      startTime: '2026-12-11T09:00:00.000Z',
      endTime: '2026-12-11T09:30:00.000Z',
      duration: 30,
      sessionType: 'focus',
      note: 'ثبت زمان',
      day: '2026-12-11',
      createdAt: ws1.createdAt,
    })

    await db.focusSessions.put({
      id: 'fs_mig_1',
      workspaceId: ws1.id,
      taskId: task1.id,
      projectId: proj1.id,
      startTime: '2026-12-11T10:00:00.000Z',
      endTime: '2026-12-11T10:25:00.000Z',
      duration: 25,
      mode: 'pomodoro',
      pomodoroCycle: 1,
      plannedDuration: 25,
      completed: true,
      interruptions: 0,
      reflection: 'deep',
      day: '2026-12-11',
      createdAt: ws1.createdAt,
    })

    await db.dailyReviews.put({
      id: 'dr_mig_1',
      workspaceId: ws1.id,
      day: '2026-12-11',
      score: 85,
      completedTaskIds: [task1.id],
      incompleteTaskIds: [],
      selfRating: 4,
      wentWell: 'پیشرفت خوب',
      blockers: '',
      improve: '',
      notes: '',
      createdAt: ws1.createdAt,
      updatedAt: ws1.updatedAt,
    })

    await db.weeklyReviews.put({
      id: 'wr_mig_1',
      workspaceId: ws1.id,
      weekStart: '2026-12-05',
      score: 80,
      completionRate: 75,
      focusMinutes: 120,
      bestDay: '2026-12-11',
      weakestDay: null,
      highlights: 'عالی',
      challenges: '',
      nextWeekFocus: '',
      notes: '',
      aiAnalysis: null,
      createdAt: ws1.createdAt,
      updatedAt: ws1.updatedAt,
    })

    await db.achievements.put({
      id: 'ach_mig_1',
      workspaceId: ws1.id,
      achievementKey: 'first_task',
      earnedAt: ws1.createdAt,
      value: 1,
    })

    await db.activity.put({
      id: 'act_mig_1',
      workspaceId: ws1.id,
      type: 'task_created',
      entityKind: 'task',
      entityId: task1.id,
      summary: 'ایجاد کار اصلی',
      meta: {},
      createdAt: ws1.createdAt,
      day: '2026-12-11',
    })

    const blob1 = new Blob(['محتوای فایل پیوست اول'], { type: 'text/plain' })
    const blob2 = new Blob(['محتوای فایل پیوست دوم'], { type: 'text/plain' })
    await db.blobs.bulkPut([
      { key: 'blob_att_1', workspaceId: ws1.id, blob: blob1 },
      { key: 'blob_att_2', workspaceId: ws1.id, blob: blob2 },
    ])
    await db.attachments.bulkPut([
      {
        id: 'att_mig_1',
        workspaceId: ws1.id,
        taskId: task1.id,
        projectId: null,
        filename: 'doc1.txt',
        mimeType: 'text/plain',
        size: blob1.size,
        storage: 'indexeddb',
        blobKey: 'blob_att_1',
        filePath: null,
        createdAt: ws1.createdAt,
      },
      {
        id: 'att_mig_2',
        workspaceId: ws2.id,
        taskId: task2.id,
        projectId: null,
        filename: 'doc2.txt',
        mimeType: 'text/plain',
        size: blob2.size,
        storage: 'indexeddb',
        blobKey: 'blob_att_2',
        filePath: null,
        createdAt: ws2.createdAt,
      },
    ])

    // Scratchpad + secret API key in localStorage
    mockStorage.setItem(`flowos_scratchpad_${ws1.id}_2026-12-11`, 'یادداشت مهم داشبورد')
    mockStorage.setItem(
      'flowos-assistant-store',
      JSON.stringify({ state: { settings: { providers: { openrouter: { apiKey: 'sk-secret-must-not-leak' } } } } }),
    )
  }

  it('shows migration wizard when server is empty and IndexedDB has data, migrates everything non-destructively, verifies counts, and allows returning to browser mode', async () => {
    const { dataDir } = await bootTempServer()
    await seedRichBrowserData()

    render(<App />)

    // Wizard opens automatically with expected Persian title
    expect(
      await screen.findByText('داده‌های قبلی در مرورگر پیدا شد — انتقال به D'),
    ).toBeInTheDocument()

    // Click Migrate button
    fireEvent.click(screen.getByRole('button', { name: /انتقال به سرور/ }))

    // Wait for completion message & Continue button
    expect(
      await screen.findByText(/انتقال با موفقیت انجام شد و تعداد تمام رکوردها برابر است/),
    ).toBeInTheDocument()

    // Comparison table shows all 12 rows matched
    expect(screen.getAllByText('برابر')).toHaveLength(12)
    expect(driverMod.getStorageDriver()).toBe('server')

    // Pre-migration backup exists in temp backups/ and does NOT contain any API key
    const backupsDir = path.join(dataDir, 'backups')
    const backupFiles = fs.readdirSync(backupsDir).filter((f) => f.startsWith('pre-migration-') && f.endsWith('.json'))
    expect(backupFiles).toHaveLength(1)
    const backupText = fs.readFileSync(path.join(backupsDir, backupFiles[0]), 'utf8')
    expect(backupText).not.toContain('sk-secret-must-not-leak')
    expect(backupText).toContain('یادداشت مهم داشبورد')
    expect(backupText).toContain('کار اصلی')

    // Server attachment blobs written under temp dataDir/blobs with original IDs
    const blobFile1 = path.join(dataDir, 'blobs', 'ws_mig_1', 'att_mig_1')
    expect(fs.existsSync(blobFile1)).toBe(true)
    expect(fs.readFileSync(blobFile1, 'utf8')).toBe('محتوای فایل پیوست اول')

    // IndexedDB was NOT touched or deleted
    expect(await db.workspaces.count()).toBe(2)
    expect(await db.tasks.count()).toBe(3)
    expect(await db.attachments.count()).toBe(2)
    expect(await db.activity.count()).toBe(1)

    // Continue into app & verify Settings -> Data & Maintenance has "بازگشت به حالت مرورگر"
    fireEvent.click(screen.getByRole('button', { name: /ادامه با سرور محلی/ }))
    await waitFor(() => {
      expect(useWorkspaceStore.getState().phase).toBe('ready')
      expect(useWorkspaceStore.getState().workspaces.map((w) => w.id)).toContain('ws_mig_1')
    })

    cleanup()
    render(<SettingsPage />)
    fireEvent.click(screen.getByRole('tab', { name: 'داده و نگهداری' }))
    const backBtn = await screen.findByRole('button', { name: /بازگشت به حالت مرورگر/ })
    fireEvent.click(backBtn)

    await waitFor(() => {
      expect(driverMod.getStorageDriver()).toBe('browser')
    })
  })

  it('is idempotent when re-run and creates zero duplicate records', async () => {
    await bootTempServer()
    await seedRichBrowserData()

    const first = await migrationMod.migrateBrowserToServer()
    expect(first.ok).toBe(true)
    expect(first.allMatched).toBe(true)
    expect(driverMod.getStorageDriver()).toBe('server')

    // Re-run migration after resetting to browser mode
    driverMod.setStorageDriver('browser')
    const second = await migrationMod.migrateBrowserToServer()
    expect(second.ok).toBe(true)
    expect(second.allMatched).toBe(true)
    expect(second.serverCounts).toEqual(first.browserCounts)
    expect(second.comparison.every((r) => r.matched)).toBe(true)
  })

  it('stays in browser mode with a clear error when migration fails mid-way and recovers cleanly on retry without duplicates', async () => {
    await bootTempServer()
    await seedRichBrowserData()

    // Fail mid-way right before uploading the 2nd attachment
    const failed = await migrationMod.migrateBrowserToServer({
      beforeAttachmentUpload: (idx) => {
        if (idx === 1) throw new Error('Simulated disk write interruption')
      },
    })

    expect(failed.ok).toBe(false)
    expect(failed.allMatched).toBe(false)
    expect(failed.error).toContain('Simulated disk write interruption')
    // Must stay in browser mode and preserve IndexedDB
    expect(driverMod.getStorageDriver()).toBe('browser')
    expect(await db.tasks.count()).toBe(3)
    expect(await db.attachments.count()).toBe(2)

    // Retry succeeds cleanly without creating duplicate workspaces, tasks, or attachments
    const retried = await migrationMod.migrateBrowserToServer()
    expect(retried.ok).toBe(true)
    expect(retried.allMatched).toBe(true)
    expect(retried.serverCounts).toEqual(retried.browserCounts)
    expect(driverMod.getStorageDriver()).toBe('server')
  })

  it('switches automatically to server mode on clean browser startup when server already has data', async () => {
    await bootTempServer()
    await seedRichBrowserData()
    await migrationMod.migrateBrowserToServer()

    // Simulate clean browser origin (no stored driver choice, empty IndexedDB)
    mockStorage.clear()
    driverMod.resetDriverUrlSyncForTests()
    await clearIndexedDb()

    const resolution = await migrationMod.detectStartupStorageState()
    expect(resolution.action).toBe('switched_to_server')
    expect(driverMod.getStorageDriver()).toBe('server')
  })
})
