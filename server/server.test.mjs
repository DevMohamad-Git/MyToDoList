import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { startFlowOSServer } from './app.mjs'
import { resolveDataDir } from './config.mjs'
import { EXPECTED_TABLES } from './db/schema.mjs'
import { resolveProxyTarget } from './proxy.mjs'

describe('FlowOS local server (Stage 1 core)', () => {
  let tempDistDir = ''
  let tempDataDir = ''
  let serverInstance = null

  afterEach(async () => {
    if (serverInstance) {
      await serverInstance.close()
      serverInstance = null
    }
    if (tempDistDir && fs.existsSync(tempDistDir)) {
      fs.rmSync(tempDistDir, { recursive: true, force: true })
      tempDistDir = ''
    }
    if (tempDataDir && fs.existsSync(tempDataDir)) {
      fs.rmSync(tempDataDir, { recursive: true, force: true })
      tempDataDir = ''
    }
  })

  function createTempEnv() {
    tempDistDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowos-dist-test-'))
    fs.mkdirSync(path.join(tempDistDir, 'assets'), { recursive: true })
    fs.writeFileSync(path.join(tempDistDir, 'index.html'), '<!doctype html><html><body>FlowOS</body></html>')
    fs.writeFileSync(path.join(tempDistDir, 'sw.js'), 'self.skipWaiting();')
    fs.writeFileSync(path.join(tempDistDir, 'workbox-abcd1234.js'), '// workbox')
    fs.writeFileSync(path.join(tempDistDir, 'assets', 'app.js'), 'console.log("flowos");')
    fs.writeFileSync(path.join(tempDistDir, 'assets', 'index-Ab12Cd34.js'), 'console.log("hashed");')
    fs.writeFileSync(path.join(tempDistDir, 'assets', 'index-Xy98Zw76.css'), 'body{}')
    tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowos-data-test-'))
    return { distDir: tempDistDir, dataDir: tempDataDir }
  }

  it('resolves default dataDir to D:\\FlowOS-Data and honors FLOWOS_DATA_DIR', () => {
    expect(resolveDataDir({})).toBe('D:\\FlowOS-Data')
    expect(resolveDataDir({ FLOWOS_DATA_DIR: tempDataDir || os.tmpdir() })).toBe(
      path.resolve(tempDataDir || os.tmpdir()),
    )
  })

  it('serves /api/health with dataDir/db info and returns 404 for unknown /api routes', async () => {
    const { distDir, dataDir } = createTempEnv()
    serverInstance = await startFlowOSServer({
      host: '127.0.0.1',
      port: 0,
      distDir,
      dataDir,
    })

    const baseUrl = `http://127.0.0.1:${serverInstance.port}`
    const healthRes = await fetch(`${baseUrl}/api/health`)
    expect(healthRes.status).toBe(200)
    const health = await healthRes.json()
    expect(health.ok).toBe(true)
    expect(health.service).toBe('flowos-server')
    expect(health.stage).toBe(2)
    expect(health.distExists).toBe(true)
    expect(health.sqliteAvailable).toBe(true)
    expect(health.dataDir).toBe(dataDir)
    expect(health.dataDirExists).toBe(true)
    expect(health.database.ok).toBe(true)
    expect(health.database.journalMode).toBe('wal')
    expect(health.database.foreignKeys).toBe(true)
    expect(health.database.tablesCount).toBe(EXPECTED_TABLES.length)

    const missingApiRes = await fetch(`${baseUrl}/api/unknown`)
    expect(missingApiRes.status).toBe(404)
  })

  it('serves dist static assets, handles SPA fallback, and blocks traversal', async () => {
    const { distDir, dataDir } = createTempEnv()
    serverInstance = await startFlowOSServer({
      host: '127.0.0.1',
      port: 0,
      distDir,
      dataDir,
    })

    const baseUrl = `http://127.0.0.1:${serverInstance.port}`

    const rootRes = await fetch(`${baseUrl}/`)
    expect(rootRes.status).toBe(200)
    expect(rootRes.headers.get('content-type')).toContain('text/html')
    expect(rootRes.headers.get('cache-control')).toBe('no-cache')
    expect(await rootRes.text()).toContain('FlowOS')

    const assetRes = await fetch(`${baseUrl}/assets/app.js`)
    expect(assetRes.status).toBe(200)
    expect(assetRes.headers.get('content-type')).toContain('application/javascript')
    expect(assetRes.headers.get('cache-control')).toContain('immutable')

    const hashedJsRes = await fetch(`${baseUrl}/assets/index-Ab12Cd34.js`)
    expect(hashedJsRes.status).toBe(200)
    expect(hashedJsRes.headers.get('cache-control')).toBe('public, max-age=31536000, immutable')

    const hashedCssRes = await fetch(`${baseUrl}/assets/index-Xy98Zw76.css`)
    expect(hashedCssRes.status).toBe(200)
    expect(hashedCssRes.headers.get('cache-control')).toBe('public, max-age=31536000, immutable')

    const swRes = await fetch(`${baseUrl}/sw.js`)
    expect(swRes.status).toBe(200)
    expect(swRes.headers.get('cache-control')).toBe('no-cache')

    const wbRes = await fetch(`${baseUrl}/workbox-abcd1234.js`)
    expect(wbRes.status).toBe(200)
    expect(wbRes.headers.get('cache-control')).toBe('no-cache')

    const spaRes = await fetch(`${baseUrl}/planner`)
    expect(spaRes.status).toBe(200)
    expect(spaRes.headers.get('cache-control')).toBe('no-cache')
    expect(await spaRes.text()).toContain('FlowOS')

    const missingAssetRes = await fetch(`${baseUrl}/assets/missing.js`)
    expect(missingAssetRes.status).toBe(404)

    const traversalRes = await fetch(`${baseUrl}/..%2Fpackage.json`)
    expect(traversalRes.status).toBe(400)
  })

  it('resolves and forwards /api-proxy/* requests for AI and web search providers', async () => {
    expect(resolveProxyTarget('/api-proxy/openrouter/chat/completions', '')).toEqual({
      provider: 'openrouter',
      upstreamUrl: 'https://openrouter.ai/api/v1/chat/completions',
    })
    expect(resolveProxyTarget('/api-proxy/gemini/v1beta/models', '?key=abc')).toEqual({
      provider: 'gemini',
      upstreamUrl: 'https://generativelanguage.googleapis.com/v1beta/models?key=abc',
    })
    expect(resolveProxyTarget('/api-proxy/tavily/search', '')).toEqual({
      provider: 'tavily',
      upstreamUrl: 'https://api.tavily.com/search',
    })
    expect(resolveProxyTarget('/api-proxy/jina/test%20query', '')).toEqual({
      provider: 'jina',
      upstreamUrl: 'https://s.jina.ai/test%20query',
    })
    expect(resolveProxyTarget('/api-proxy/unknown/path', '')).toBeNull()

    const captured = []
    const mockFetch = async (url, init) => {
      captured.push({ url, method: init.method, headers: init.headers, body: init.body?.toString('utf8') })
      return new Response(JSON.stringify({ id: 'mock-resp', ok: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }

    const { distDir, dataDir } = createTempEnv()
    serverInstance = await startFlowOSServer({
      host: '127.0.0.1',
      port: 0,
      distDir,
      dataDir,
      fetchFn: mockFetch,
    })

    const baseUrl = `http://127.0.0.1:${serverInstance.port}`

    const proxyRes = await fetch(`${baseUrl}/api-proxy/openrouter/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer sk-test-123',
        'HTTP-Referer': 'https://flowos.local',
      },
      body: JSON.stringify({ model: 'test-model', messages: [] }),
    })

    expect(proxyRes.status).toBe(200)
    expect(await proxyRes.json()).toEqual({ id: 'mock-resp', ok: true })
    expect(captured).toHaveLength(1)
    expect(captured[0].url).toBe('https://openrouter.ai/api/v1/chat/completions')
    expect(captured[0].method).toBe('POST')
    expect(captured[0].headers.get('authorization')).toBe('Bearer sk-test-123')
    expect(captured[0].headers.get('http-referer')).toBe('https://flowos.local')
    expect(captured[0].body).toContain('test-model')

    const unknownProxyRes = await fetch(`${baseUrl}/api-proxy/not-a-provider/test`)
    expect(unknownProxyRes.status).toBe(404)
  })

  it('returns 502 when upstream proxy fetch throws', async () => {
    const { distDir, dataDir } = createTempEnv()
    serverInstance = await startFlowOSServer({
      host: '127.0.0.1',
      port: 0,
      distDir,
      dataDir,
      fetchFn: async () => {
        throw new Error('Network unreachable')
      },
    })

    const baseUrl = `http://127.0.0.1:${serverInstance.port}`
    const res = await fetch(`${baseUrl}/api-proxy/groq/models`)
    expect(res.status).toBe(502)
    const body = await res.json()
    expect(body.ok).toBe(false)
    expect(body.provider).toBe('groq')
  })
})
