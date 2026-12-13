// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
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

describe('AssistantSettingsCard & AI Client Stage 6 (secrets.json vault, proxy injection, localStorage migration)', () => {
  let tempRoot = ''
  let serverInstance: { port: number; dataDir: string; close: () => Promise<void> } | null = null
  let startFlowOSServer: (opts: {
    host?: string
    port?: number
    distDir?: string
    dataDir?: string
    autoBackupEnabled?: boolean
    fetchFn?: (url: string, init: RequestInit) => Promise<Response>
  }) => Promise<{ port: number; dataDir: string; close: () => Promise<void> }>

  let driverMod: typeof import('@/storage/driver')
  let assistantStoreMod: typeof import('@/stores/assistantStore')
  let aiClientMod: typeof import('@/services/ai/aiClient')
  let webSearchMod: typeof import('@/services/ai/webSearch')
  let providersMod: typeof import('@/services/ai/providers')
  let useI18n: typeof import('@/i18n').useI18n
  let AssistantSettingsCard: typeof import('./AssistantSettingsCard').AssistantSettingsCard

  const capturedUpstream: Array<{ url: string; headers: Headers; body: string }> = []

  beforeAll(async () => {
    driverMod = await import('@/storage/driver')
    assistantStoreMod = await import('@/stores/assistantStore')
    aiClientMod = await import('@/services/ai/aiClient')
    webSearchMod = await import('@/services/ai/webSearch')
    providersMod = await import('@/services/ai/providers')
    ;({ useI18n } = await import('@/i18n'))
    ;({ AssistantSettingsCard } = await import('./AssistantSettingsCard'))
    // @ts-expect-error -- untyped ESM server module used in integration tests
    const serverApp = (await import('../../../server/app.mjs')) as {
      startFlowOSServer: typeof startFlowOSServer
    }
    startFlowOSServer = serverApp.startFlowOSServer
  })

  beforeEach(() => {
    mockStorage.clear()
    capturedUpstream.length = 0
    driverMod.resetDriverForTests()
    useI18n.getState().setLanguage('fa')

    assistantStoreMod.useAssistantStore.setState({
      settings: {
        activeProviderId: 'openrouter',
        providers: { ...providersMod.DEFAULT_AI_PROVIDERS },
        search: {
          provider: 'tavily',
          apiKey: '',
          enabledDefault: false,
        },
        directCreationMode: false,
        autoSwitchOnQuota: true,
        customInstructions: '',
      },
      serverSecrets: {
        providers: {
          openrouter: { hasKey: false, last4: null },
          groq: { hasKey: false, last4: null },
          gemini: { hasKey: false, last4: null },
          mistral: { hasKey: false, last4: null },
          cerebras: { hasKey: false, last4: null },
          custom: { hasKey: false, last4: null },
        },
        search: {
          tavily: { hasKey: false, last4: null },
          serper: { hasKey: false, last4: null },
          exa: { hasKey: false, last4: null },
          jina: { hasKey: false, last4: null },
        },
      },
      secretsLoaded: false,
      legacyLocalKeys: { providers: {}, search: {}, count: 0, hasAny: false },
      conversations: [],
      activeConversationId: null,
      isGenerating: false,
      activeError: null,
    })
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

  async function bootServer() {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'flowos-ui-s6-'))
    const distDir = path.join(tempRoot, 'dist')
    const dataDir = path.join(tempRoot, 'FlowOS-Data')
    fs.mkdirSync(distDir, { recursive: true })
    fs.writeFileSync(path.join(distDir, 'index.html'), '<!doctype html><html><body>FlowOS</body></html>')

    const mockUpstreamFetch = async (url: string, init: RequestInit) => {
      const headers = new Headers(init.headers)
      const body = init.body ? Buffer.from(init.body as ArrayBuffer).toString('utf8') : ''
      capturedUpstream.push({ url, headers, body })

      if (url.includes('/models') && !url.includes(':generateContent')) {
        if (url.includes('generativelanguage.googleapis.com')) {
          return new Response(
            JSON.stringify({
              models: [
                { name: 'models/gemini-2.0-flash', supportedGenerationMethods: ['generateContent'] },
              ],
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          )
        }
        return new Response(
          JSON.stringify({
            data: [{ id: 'meta-llama/llama-3.3-70b-instruct:free' }],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }

      if (url.includes(':generateContent')) {
        return new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: '{"message":"پاسخ Gemini"}' }] } }],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }

      if (url.includes('api.tavily.com/search')) {
        return new Response(
          JSON.stringify({
            results: [{ title: 'Tavily Result', url: 'https://example.com', content: 'Snippet' }],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }

      return new Response(
        JSON.stringify({
          choices: [{ message: { content: '{"message":"پاسخ سرور"}' } }],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )
    }

    serverInstance = await startFlowOSServer({
      host: '127.0.0.1',
      port: 0,
      distDir,
      dataDir,
      autoBackupEnabled: false,
      fetchFn: mockUpstreamFetch,
    })

    driverMod.setApiBaseUrl(`http://127.0.0.1:${serverInstance.port}`)
    return { dataDir }
  }

  it('displays masked server status, saves new keys only to secrets.json (never localStorage), tests draft & saved keys, and deletes via ConfirmDialog', async () => {
    const { dataDir } = await bootServer()

    render(<AssistantSettingsCard workspaceId="ws_s6" />)

    // Initially shows "تنظیم نشده"
    expect((await screen.findAllByText('تنظیم نشده')).length).toBeGreaterThan(0)

    // Enter a draft key and test connection BEFORE saving
    const input = screen.getByLabelText('کلید API:') as HTMLInputElement
    fireEvent.change(input, { target: { value: 'sk-or-draft-unsaved-9999' } })

    const testBtn = screen.getByRole('button', { name: /تست اتصال/ })
    fireEvent.click(testBtn)

    await waitFor(() => {
      expect(capturedUpstream.length).toBe(1)
      expect(capturedUpstream[0].headers.get('authorization')).toBe('Bearer sk-or-draft-unsaved-9999')
    })

    // Save the key to server (secrets.json)
    const saveBtns = screen.getAllByRole('button', { name: 'ذخیره روی سرور' })
    fireEvent.click(saveBtns[0])

    await waitFor(() => {
      expect(screen.getAllByText(/ذخیره شده روی سرور.*9999/).length).toBeGreaterThan(0)
    })

    // Verify secrets.json on disk contains the key, while localStorage NEVER contains it
    const secretsOnDisk = JSON.parse(fs.readFileSync(path.join(dataDir, 'secrets.json'), 'utf8'))
    expect(secretsOnDisk.providers.openrouter).toBe('sk-or-draft-unsaved-9999')

    const persistedLocal = mockStorage.getItem(assistantStoreMod.ASSISTANT_STORAGE_KEY) || ''
    expect(persistedLocal).not.toContain('sk-or-draft-unsaved-9999')
    expect(assistantStoreMod.useAssistantStore.getState().settings.providers.openrouter.apiKey).toBe('')

    // Draft input is cleared after save; testing connection & fetching models now use server-injected secret
    expect(input.value).toBe('')
    fireEvent.click(screen.getByRole('button', { name: /تست اتصال/ }))
    await waitFor(() => {
      expect(capturedUpstream.length).toBe(2)
      expect(capturedUpstream[1].headers.get('authorization')).toBe('Bearer sk-or-draft-unsaved-9999')
    })

    fireEvent.click(screen.getByRole('button', { name: /به‌روزرسانی مدل‌ها/ }))
    await waitFor(() => {
      expect(capturedUpstream.length).toBe(3)
      expect(capturedUpstream[2].url).toBe('https://openrouter.ai/api/v1/models')
      expect(capturedUpstream[2].headers.get('authorization')).toBe('Bearer sk-or-draft-unsaved-9999')
    })

    // Also test Web Search key save & executeWebSearch with server-injected key
    const searchInput = screen.getByLabelText('کلید API جستجو:') as HTMLInputElement
    fireEvent.change(searchInput, { target: { value: 'tvly-server-key-4567' } })
    fireEvent.click(saveBtns[1])

    await waitFor(() => {
      expect(screen.getByText(/ذخیره شده روی سرور.*4567/)).toBeInTheDocument()
    })
    expect(mockStorage.getItem(assistantStoreMod.ASSISTANT_STORAGE_KEY) || '').not.toContain('tvly-server-key-4567')

    const searchResults = await webSearchMod.executeWebSearch(
      'flowos docs',
      { provider: 'tavily', apiKey: '', enabledDefault: true },
      true,
    )
    expect(searchResults).toHaveLength(1)
    expect(JSON.parse(capturedUpstream.at(-1)!.body).api_key).toBe('tvly-server-key-4567')

    // Delete OpenRouter key via ConfirmDialog
    const deleteBtns = screen.getAllByRole('button', { name: /حذف کلید/ })
    fireEvent.click(deleteBtns[0])

    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('حذف کلید API از سرور')).toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole('button', { name: 'حذف' }))

    await waitFor(() => {
      const updatedDisk = JSON.parse(fs.readFileSync(path.join(dataDir, 'secrets.json'), 'utf8'))
      expect(updatedDisk.providers.openrouter).toBeUndefined()
    })
  })

  it('migrates legacy localStorage keys non-destructively to secrets.json and clears localStorage ONLY after explicit user confirmation', async () => {
    const { dataDir } = await bootServer()

    // Seed old localStorage format with raw keys
    mockStorage.setItem(
      assistantStoreMod.ASSISTANT_STORAGE_KEY,
      JSON.stringify({
        state: {
          settings: {
            activeProviderId: 'openrouter',
            providers: {
              openrouter: {
                ...providersMod.DEFAULT_AI_PROVIDERS.openrouter,
                apiKey: 'sk-or-legacy-browser-1234',
              },
              gemini: {
                ...providersMod.DEFAULT_AI_PROVIDERS.gemini,
                apiKey: 'AIza-legacy-gemini-5678',
              },
            },
            search: {
              provider: 'tavily',
              apiKey: 'tvly-legacy-search-9012',
              enabledDefault: true,
            },
            directCreationMode: false,
            autoSwitchOnQuota: true,
            customInstructions: '',
          },
        },
        version: 0,
      }),
    )

    render(<AssistantSettingsCard workspaceId="ws_s6_mig" />)

    // Keys are copied to secrets.json automatically & masked status is shown
    await waitFor(() => {
      expect(screen.getAllByText(/ذخیره شده روی سرور.*1234/).length).toBeGreaterThan(0)
      expect(screen.getByText(/ذخیره شده روی سرور.*5678/)).toBeInTheDocument()
      expect(screen.getByText(/ذخیره شده روی سرور.*9012/)).toBeInTheDocument()
    })

    const secretsOnDisk = JSON.parse(fs.readFileSync(path.join(dataDir, 'secrets.json'), 'utf8'))
    expect(secretsOnDisk.providers.openrouter).toBe('sk-or-legacy-browser-1234')
    expect(secretsOnDisk.providers.gemini).toBe('AIza-legacy-gemini-5678')
    expect(secretsOnDisk.search.tavily).toBe('tvly-legacy-search-9012')

    // CRITICAL: localStorage MUST NOT be cleared automatically!
    const afterAutoMigRaw = mockStorage.getItem(assistantStoreMod.ASSISTANT_STORAGE_KEY) || ''
    expect(afterAutoMigRaw).toContain('sk-or-legacy-browser-1234')
    expect(afterAutoMigRaw).toContain('AIza-legacy-gemini-5678')
    expect(afterAutoMigRaw).toContain('tvly-legacy-search-9012')

    // Changing another setting (like customInstructions or activeProvider) still must NOT erase legacy localStorage keys
    assistantStoreMod.useAssistantStore.getState().setActiveProvider('gemini')
    const afterPrefChangeRaw = mockStorage.getItem(assistantStoreMod.ASSISTANT_STORAGE_KEY) || ''
    expect(afterPrefChangeRaw).toContain('sk-or-legacy-browser-1234')
    expect(afterPrefChangeRaw).toContain('tvly-legacy-search-9012')

    // Test Gemini connection using server secret (no raw key in browser store)
    const geminiTestRes = await aiClientMod.testProviderConnection(
      assistantStoreMod.useAssistantStore.getState().settings.providers.gemini,
      true,
    )
    expect(geminiTestRes.ok).toBe(true)
    expect(capturedUpstream.at(-1)!.url).toContain('?key=AIza-legacy-gemini-5678')

    // Legacy notice banner offers explicit "پاک کردن کلیدهای قدیمی از حافظه مرورگر" button
    const clearBtn = await screen.findByRole('button', {
      name: 'پاک کردن کلیدهای قدیمی از حافظه مرورگر',
    })
    fireEvent.click(clearBtn)

    // Cancel in ConfirmDialog -> localStorage stays intact
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'انصراف' }))
    expect(mockStorage.getItem(assistantStoreMod.ASSISTANT_STORAGE_KEY) || '').toContain(
      'sk-or-legacy-browser-1234',
    )

    // Re-open and confirm -> localStorage keys are cleared while secrets.json remains intact
    fireEvent.click(clearBtn)
    const dialog2 = await screen.findByRole('dialog')
    fireEvent.click(within(dialog2).getByRole('button', { name: 'پاک کردن از مرورگر' }))

    await waitFor(() => {
      const clearedRaw = mockStorage.getItem(assistantStoreMod.ASSISTANT_STORAGE_KEY) || ''
      expect(clearedRaw).not.toContain('sk-or-legacy-browser-1234')
      expect(clearedRaw).not.toContain('AIza-legacy-gemini-5678')
      expect(clearedRaw).not.toContain('tvly-legacy-search-9012')
    })

    // Server secrets.json is still intact
    const diskAfterClear = JSON.parse(fs.readFileSync(path.join(dataDir, 'secrets.json'), 'utf8'))
    expect(diskAfterClear.providers.openrouter).toBe('sk-or-legacy-browser-1234')
    expect(diskAfterClear.providers.gemini).toBe('AIza-legacy-gemini-5678')
    expect(diskAfterClear.search.tavily).toBe('tvly-legacy-search-9012')
  })
})
