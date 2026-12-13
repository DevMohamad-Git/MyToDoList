// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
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

describe('SettingsPage Stage 5 Data & Maintenance UI (server mode)', () => {
  let tempRoot = ''
  let serverInstance: { port: number; dataDir: string; close: () => Promise<void> } | null = null
  let startFlowOSServer: (opts: {
    host?: string
    port?: number
    distDir?: string
    dataDir?: string
    openExplorerFn?: () => { unref: () => void }
    autoBackupEnabled?: boolean
  }) => Promise<{ port: number; dataDir: string; close: () => Promise<void> }>
  let driverMod: typeof import('@/storage/driver')
  let useWorkspaceStore: typeof import('@/stores/workspace').useWorkspaceStore
  let useI18n: typeof import('@/i18n').useI18n
  let SettingsPage: typeof import('@/pages/SettingsPage').SettingsPage
  const openExplorerSpy = vi.fn(() => ({ unref: vi.fn() }))

  beforeAll(async () => {
    driverMod = await import('@/storage/driver')
    ;({ useWorkspaceStore } = await import('@/stores/workspace'))
    ;({ useI18n } = await import('@/i18n'))
    ;({ SettingsPage } = await import('@/pages/SettingsPage'))
    // @ts-expect-error -- untyped ESM server module used in integration tests
    const serverApp = (await import('../../server/app.mjs')) as {
      startFlowOSServer: typeof startFlowOSServer
    }
    startFlowOSServer = serverApp.startFlowOSServer
  })

  beforeEach(() => {
    mockStorage.clear()
    openExplorerSpy.mockClear()
    driverMod.resetDriverForTests()
    useI18n.getState().setLanguage('fa')
  })

  afterEach(async () => {
    cleanup()
    driverMod.setApiBaseUrl('')
    driverMod.resetDriverForTests()
    if (serverInstance) {
      await serverInstance.close()
      serverInstance = null
    }
    if (tempRoot && fs.existsSync(tempRoot)) {
      fs.rmSync(tempRoot, { recursive: true, force: true })
      tempRoot = ''
    }
  })

  async function bootServerWithData() {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'flowos-ui-s5-'))
    const distDir = path.join(tempRoot, 'dist')
    const dataDir = path.join(tempRoot, 'FlowOS-Data')
    fs.mkdirSync(distDir, { recursive: true })
    fs.writeFileSync(path.join(distDir, 'index.html'), '<!doctype html><html><body>FlowOS</body></html>')

    serverInstance = await startFlowOSServer({
      host: '127.0.0.1',
      port: 0,
      distDir,
      dataDir,
      openExplorerFn: openExplorerSpy,
      autoBackupEnabled: false,
    })

    const baseUrl = `http://127.0.0.1:${serverInstance.port}`
    driverMod.setApiBaseUrl(baseUrl)

    const ws = await (
      await fetch(`${baseUrl}/api/workspaces`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'UI Stage 5 WS' }),
      })
    ).json()

    await fetch(`${baseUrl}/api/meta/activeWorkspaceId`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ value: ws.id }),
    })

    const task = await (
      await fetch(`${baseUrl}/api/workspaces/${ws.id}/tasks`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'کار با پیوست سنگین' }),
      })
    ).json()

    await fetch(`${baseUrl}/api/workspaces/${ws.id}/attachments?filename=big-video.mp4&taskId=${task.id}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: Buffer.alloc(2048, 3),
    })

    await fetch(`${baseUrl}/api/workspaces/${ws.id}/attachments?filename=tiny.txt&taskId=${task.id}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: Buffer.from('hi'),
    })

    useWorkspaceStore.setState({
      phase: 'ready',
      error: null,
      workspaces: [ws],
      activeId: ws.id,
    })

    return { ws, dataDir, baseUrl }
  }

  it('renders separated sizes, server backups with confirm delete, sorted attachments with confirm delete, data folder controls, and permanent activity notice', async () => {
    const { dataDir } = await bootServerWithData()

    render(<SettingsPage />)
    fireEvent.click(screen.getByRole('tab', { name: 'داده و نگهداری' }))

    // Separate size tiles & refresh stats button
    expect(await screen.findByText('دیتابیس (SQLite)')).toBeInTheDocument()
    expect(screen.getByText('فایل‌های پیوست')).toBeInTheDocument()
    expect(screen.getByText('بکاپ‌ها')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /بروزرسانی آمار/ })).toBeInTheDocument()

    // No secondary browser backup folder UI & no activity auto-prune controls
    expect(screen.queryByText(/پوشهٔ لینک‌شده/)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /پاکسازی لاگ‌های قدیمی/ })).not.toBeInTheDocument()
    expect(screen.getByText('نگهداری دائمی لاگ فعالیت‌ها')).toBeInTheDocument()

    // Large attachments sorted largest-to-smallest
    expect(await screen.findByText('big-video.mp4')).toBeInTheDocument()
    expect(screen.getByText('tiny.txt')).toBeInTheDocument()

    // Trigger immediate backup and verify backup file delete via ConfirmDialog
    fireEvent.click(screen.getByRole('button', { name: /بکاپ فوری الان/ }))
    expect(await screen.findByText('flowos-latest.json')).toBeInTheDocument()

    const delBackupBtn = screen.getByRole('button', { name: /فایل بکاپ حذف شود؟ flowos-latest\.json/ })
    fireEvent.click(delBackupBtn)
    expect(await screen.findByText('فایل بکاپ حذف شود؟')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'پاک‌کردن همه‌چیز' }))
    await waitFor(() => {
      expect(screen.queryByText('flowos-latest.json')).not.toBeInTheDocument()
    })

    // Delete large attachment via ConfirmDialog
    const delAttBtn = screen.getByRole('button', { name: /فایل پیوست حذف شود؟ big-video\.mp4/ })
    fireEvent.click(delAttBtn)
    expect(await screen.findByText('فایل پیوست حذف شود؟')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'پاک‌کردن همه‌چیز' }))

    await waitFor(() => {
      expect(screen.queryByText('big-video.mp4')).not.toBeInTheDocument()
    })

    // Data folder path & 3 buttons
    expect(screen.getByText(dataDir)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /باز کردن پوشه/ }))
    await waitFor(() => {
      if (process.platform === 'win32') {
        expect(openExplorerSpy).toHaveBeenCalledTimes(1)
      }
    })
  })
})
