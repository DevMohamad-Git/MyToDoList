// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import '@testing-library/jest-dom/vitest'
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

describe('Stage 3 Part 1: Storage driver, API client, useReactiveQuery, and server fallback UI', () => {
  let driverMod: typeof import('@/storage/driver')
  let clientMod: typeof import('@/api/client')
  let useReactiveQuery: typeof import('@/hooks/useReactiveQuery').useReactiveQuery
  let useWorkspaceStore: typeof import('@/stores/workspace').useWorkspaceStore
  let useI18n: typeof import('@/i18n').useI18n
  let db: typeof import('@/database/db').db
  let App: typeof import('@/App').App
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
    ;({ useWorkspaceStore } = await import('@/stores/workspace'))
    ;({ useI18n } = await import('@/i18n'))
    ;({ db } = await import('@/database/db'))
    ;({ App } = await import('@/App'))
    // @ts-expect-error -- untyped ESM server module used only in integration tests
    const serverApp = (await import('../../server/app.mjs')) as {
      startFlowOSServer: typeof startFlowOSServer
    }
    startFlowOSServer = serverApp.startFlowOSServer
  })

  beforeEach(async () => {
    mockStorage.clear()
    window.history.replaceState(null, '', '/')
    driverMod.resetDriverUrlSyncForTests()
    driverMod.setApiBaseUrl('')
    useI18n.getState().setLanguage('fa')
    await db.workspaces.clear()
    await db.meta.clear()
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
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'flowos-part1-'))
    const distDir = path.join(tempRoot, 'dist')
    const dataDir = path.join(tempRoot, 'FlowOS-Data')
    fs.mkdirSync(distDir, { recursive: true })
    fs.writeFileSync(path.join(distDir, 'index.html'), '<!doctype html><html><body>FlowOS</body></html>')
    serverInstance = await startFlowOSServer({ host: '127.0.0.1', port: 0, distDir, dataDir })
    driverMod.setApiBaseUrl(`http://127.0.0.1:${serverInstance.port}`)
    return `http://127.0.0.1:${serverInstance.port}`
  }

  it('defaults to browser mode and switches cleanly via ?storage=server and ?storage=browser', () => {
    expect(driverMod.getStorageDriver()).toBe('browser')
    expect(driverMod.isServerStorage()).toBe(false)

    window.history.replaceState(null, '', '/?storage=server')
    expect(driverMod.getStorageDriver()).toBe('server')
    expect(driverMod.isServerStorage()).toBe(true)
    expect(mockStorage.getItem(driverMod.STORAGE_DRIVER_STORAGE_KEY)).toBe('server')

    // Persists across clean URL navigation
    window.history.replaceState(null, '', '/')
    expect(driverMod.getStorageDriver()).toBe('server')

    // Switches back via ?storage=browser
    window.history.replaceState(null, '', '/?storage=browser')
    expect(driverMod.getStorageDriver()).toBe('browser')
    expect(mockStorage.getItem(driverMod.STORAGE_DRIVER_STORAGE_KEY)).toBe('browser')
  })

  it('uploads and downloads attachments and checks health via API client against temp server', async () => {
    await bootTempServer()
    const health = await clientMod.checkServerHealth()
    expect(health.ok).toBe(true)

    const ws = await clientMod.apiPost<{ id: string; name: string }>('/api/workspaces', {
      name: 'API Test WS',
    })
    expect(ws.name).toBe('API Test WS')

    const att = await clientMod.uploadAttachment(ws.id, {
      filename: 'سلام.txt',
      mimeType: 'text/plain',
      data: new Blob(['محتوای پیوست آزمایشی'], { type: 'text/plain' }),
    })
    expect(att.filename).toBe('سلام.txt')

    const downloaded = await clientMod.downloadAttachmentBlob(att.id, att.mimeType)
    const downloadedText =
      typeof downloaded.text === 'function'
        ? await downloaded.text()
        : await new Promise<string>((resolve, reject) => {
            const reader = new FileReader()
            reader.onload = () => resolve(String(reader.result ?? ''))
            reader.onerror = () => reject(reader.error ?? new Error('Failed to read blob'))
            reader.readAsText(downloaded)
          })
    expect(downloadedText).toBe('محتوای پیوست آزمایشی')
  })

  it('connects to SSE /api/events via EventSource when available and shows indicator in Settings', async () => {
    const baseUrl = await bootTempServer()
    driverMod.setStorageDriver('server')

    // Minimal EventSource adapter backed by fetch stream for jsdom verification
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

    const origEventSource = globalThis.EventSource
    Object.defineProperty(globalThis, 'EventSource', {
      value: FetchEventSource,
      configurable: true,
      writable: true,
    })

    try {
      const ws = await clientMod.apiPost<{ id: string }>('/api/workspaces', { name: 'SSE Stream WS' })
      function SseProbe() {
        const projects =
          useReactiveQuery(
            () => clientMod.apiGet<Array<{ id: string; name: string }>>(`/api/workspaces/${ws.id}/projects`),
            [ws.id],
            [],
          ) ?? []
        return <div>{projects.map((p) => p.name).join(',')}</div>
      }

      render(<SseProbe />)

      // Wait until EventSource has connected and received `event: ready`
      await waitFor(() => {
        expect(driverMod.useStorageRuntimeStore.getState().sseConnected).toBe(true)
      })

      // Mutate directly via raw fetch (no local notifyDataChanged) -> must arrive over SSE!
      await fetch(`${baseUrl}/api/workspaces/${ws.id}/projects`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'پروژه_SSE_واقعی' }),
      })

      await waitFor(
        () => {
          expect(screen.getByText('پروژه_SSE_واقعی')).toBeInTheDocument()
        },
        { timeout: 4000 },
      )
    } finally {
      driverMod.closeServerEventStream()
      Object.defineProperty(globalThis, 'EventSource', {
        value: origEventSource,
        configurable: true,
        writable: true,
      })
    }
  })

  it('shows compact browser/server indicator in Settings Data & Maintenance tab', async () => {
    const { SettingsPage } = await import('@/pages/SettingsPage')
    const { createWorkspace } = await import('@/database/factories')
    const ws = createWorkspace({ id: 'ws_ind', name: 'Indicator WS' })
    await db.workspaces.put(ws)
    useWorkspaceStore.setState({
      phase: 'ready',
      error: null,
      workspaces: [ws],
      activeId: ws.id,
    })

    render(<SettingsPage />)
    fireEvent.click(screen.getByRole('tab', { name: 'داده و نگهداری' }))
    const indicator = screen.getByTestId('storage-driver-indicator')
    expect(indicator).toHaveTextContent(/browser/i)

    driverMod.setStorageDriver('server')
    await waitFor(() => {
      expect(screen.getByTestId('storage-driver-indicator')).toHaveTextContent(/server/i)
    })
  })

  it('updates useReactiveQuery reactively in server mode on API mutations and SSE events', async () => {
    const baseUrl = await bootTempServer()
    driverMod.setStorageDriver('server')

    const ws = await clientMod.apiPost<{ id: string }>('/api/workspaces', { name: 'SSE React WS' })

    function Probe() {
      const projects =
        useReactiveQuery(
          () => clientMod.apiGet<Array<{ id: string; name: string }>>(`/api/workspaces/${ws.id}/projects`),
          [ws.id],
          [],
        ) ?? []
      return (
        <ul>
          {projects.map((p) => (
            <li key={p.id}>{p.name}</li>
          ))}
        </ul>
      )
    }

    render(<Probe />)

    // External mutation (bypassing clientMod notifyDataChanged to simulate SSE or direct server change)
    await fetch(`${baseUrl}/api/workspaces/${ws.id}/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'پروژه واکنش‌پذیر' }),
    })
    // Trigger notification (SSE in real browser, local event bus in jsdom when EventSource is absent)
    driverMod.notifyDataChanged({ entity: 'project', workspaceId: ws.id })

    await waitFor(() => {
      expect(screen.getByText('پروژه واکنش‌پذیر')).toBeInTheDocument()
    })
  })

  it('shows clear server unavailable error with Return to browser mode button and recovers safely', async () => {
    // Point to an unused local port where no server is listening
    driverMod.setApiBaseUrl('http://127.0.0.1:1')
    window.history.replaceState(null, '', '/?storage=server')
    useWorkspaceStore.setState({ phase: 'loading', error: null, workspaces: [], activeId: null })

    render(<App />)

    expect(await screen.findByText('سرور محلی در دسترس نیست')).toBeInTheDocument()
    const backBtn = screen.getByRole('button', { name: /بازگشت به حالت مرورگر/ })
    expect(backBtn).toBeInTheDocument()

    // Click Return to browser mode -> falls back to IndexedDB without throwing
    fireEvent.click(backBtn)

    await waitFor(() => {
      expect(driverMod.getStorageDriver()).toBe('browser')
      expect(window.location.search).not.toContain('storage=server')
      expect(useWorkspaceStore.getState().phase).toBe('ready')
    })
  })
})
