import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { startFlowOSServer } from './app.mjs'
import { getSecretsFilePath } from './storage/secrets.mjs'

describe('FlowOS local server (Stage 6: secrets.json vault & proxy secret injection)', () => {
  let tempRoot = ''
  let serverInstance = null

  afterEach(async () => {
    if (serverInstance) {
      await serverInstance.close()
      serverInstance = null
    }
    if (tempRoot && fs.existsSync(tempRoot)) {
      fs.rmSync(tempRoot, { recursive: true, force: true })
      tempRoot = ''
    }
  })

  function setupTempEnv() {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'flowos-stage6-'))
    const distDir = path.join(tempRoot, 'dist')
    const dataDir = path.join(tempRoot, 'FlowOS-Data')
    fs.mkdirSync(distDir, { recursive: true })
    fs.writeFileSync(path.join(distDir, 'index.html'), '<!doctype html><html><body>FlowOS</body></html>')
    return { distDir, dataDir }
  }

  it('stores secrets atomically in secrets.json and never returns raw keys from API', async () => {
    const { distDir, dataDir } = setupTempEnv()
    serverInstance = await startFlowOSServer({
      host: '127.0.0.1',
      port: 0,
      distDir,
      dataDir,
      autoBackupEnabled: false,
    })

    const baseUrl = `http://127.0.0.1:${serverInstance.port}`

    // Initial status: all false
    const initRes = await fetch(`${baseUrl}/api/secrets/status`)
    expect(initRes.status).toBe(200)
    const initBody = await initRes.json()
    expect(initBody.ok).toBe(true)
    expect(initBody.providers.openrouter).toEqual({ hasKey: false, last4: null })
    expect(initBody.search.tavily).toEqual({ hasKey: false, last4: null })

    // Save multiple AI and search secrets
    const rawOpenRouter = 'sk-or-v1-supersecret-9876'
    const rawGemini = 'AIzaSyTestSecretKey-1234'
    const rawTavily = 'tvly-secret-4321'
    const rawShort = 'abcd'

    const putRes = await fetch(`${baseUrl}/api/secrets`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        providers: {
          openrouter: rawOpenRouter,
          gemini: rawGemini,
          custom: rawShort,
        },
        search: {
          tavily: rawTavily,
        },
      }),
    })
    expect(putRes.status).toBe(200)
    const putText = await putRes.text()
    expect(putText).not.toContain(rawOpenRouter)
    expect(putText).not.toContain(rawGemini)
    expect(putText).not.toContain(rawTavily)
    expect(putText).not.toContain(rawShort)

    const putBody = JSON.parse(putText)
    expect(putBody.providers.openrouter).toEqual({ hasKey: true, last4: '9876' })
    expect(putBody.providers.gemini).toEqual({ hasKey: true, last4: '1234' })
    expect(putBody.providers.custom).toEqual({ hasKey: true, last4: null })
    expect(putBody.search.tavily).toEqual({ hasKey: true, last4: '4321' })

    // Verify secrets.json exists on disk with no leftover .tmp files
    const secretsPath = getSecretsFilePath(dataDir)
    expect(fs.existsSync(secretsPath)).toBe(true)
    const dirFiles = fs.readdirSync(dataDir)
    expect(dirFiles.some((f) => f.includes('.tmp.'))).toBe(false)

    const diskJson = JSON.parse(fs.readFileSync(secretsPath, 'utf8'))
    expect(diskJson.providers.openrouter).toBe(rawOpenRouter)
    expect(diskJson.providers.gemini).toBe(rawGemini)
    expect(diskJson.search.tavily).toBe(rawTavily)

    // GET /api/secrets/status never returns raw keys
    const statusRes = await fetch(`${baseUrl}/api/secrets/status`)
    const statusText = await statusRes.text()
    expect(statusText).not.toContain(rawOpenRouter)
    expect(statusText).not.toContain(rawGemini)
    expect(statusText).not.toContain(rawTavily)
    expect(statusText).not.toContain(rawShort)

    // Delete one key and verify other keys are preserved
    const delRes = await fetch(`${baseUrl}/api/secrets/openrouter`, { method: 'DELETE' })
    expect(delRes.status).toBe(200)
    const delBody = await delRes.json()
    expect(delBody.deleted).toBe(true)
    expect(delBody.providers.openrouter).toEqual({ hasKey: false, last4: null })
    expect(delBody.providers.gemini).toEqual({ hasKey: true, last4: '1234' })

    // Reject unknown providers and non-localhost Host headers
    const badProviderRes = await fetch(`${baseUrl}/api/secrets`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ providers: { unknown_ai: 'secret' } }),
    })
    expect(badProviderRes.status).toBe(400)

    const forbiddenStatus = await new Promise((resolve, reject) => {
      const req = http.request(
        {
          hostname: '127.0.0.1',
          port: serverInstance.port,
          path: '/api/secrets/status',
          method: 'GET',
          headers: { Host: 'evil.example.com' },
        },
        (res) => {
          res.resume()
          resolve(res.statusCode)
        },
      )
      req.on('error', reject)
      req.end()
    })
    expect(forbiddenStatus).toBe(403)
  })

  it('injects stored secrets in /api-proxy/* for Bearer, Gemini, Serper, Exa, Tavily, Jina, and Custom while preserving explicit client keys', async () => {
    const captured = []
    const mockFetch = async (url, init) => {
      captured.push({
        url,
        method: init.method,
        headers: new Headers(init.headers),
        body: init.body ? Buffer.from(init.body).toString('utf8') : '',
      })
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }

    const { distDir, dataDir } = setupTempEnv()
    serverInstance = await startFlowOSServer({
      host: '127.0.0.1',
      port: 0,
      distDir,
      dataDir,
      autoBackupEnabled: false,
      fetchFn: mockFetch,
    })

    const baseUrl = `http://127.0.0.1:${serverInstance.port}`

    await fetch(`${baseUrl}/api/secrets`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        providers: {
          openrouter: 'sk-or-saved-1111',
          groq: 'gsk-saved-2222',
          gemini: 'gm-saved-3333',
          custom: 'cust-saved-4444',
        },
        search: {
          tavily: 'tvly-saved-5555',
          serper: 'serper-saved-6666',
          exa: 'exa-saved-7777',
          jina: 'jina-saved-8888',
        },
      }),
    })

    // 1. OpenRouter without Authorization -> injects Bearer
    await fetch(`${baseUrl}/api-proxy/openrouter/models`)
    expect(captured.at(-1).url).toBe('https://openrouter.ai/api/v1/models')
    expect(captured.at(-1).headers.get('authorization')).toBe('Bearer sk-or-saved-1111')

    // 2. OpenRouter WITH explicit Authorization (testing unsaved key) -> preserves client key
    await fetch(`${baseUrl}/api-proxy/openrouter/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer sk-or-unsaved-draft',
      },
      body: JSON.stringify({ model: 'test', messages: [] }),
    })
    expect(captured.at(-1).headers.get('authorization')).toBe('Bearer sk-or-unsaved-draft')

    // 3. Gemini without ?key= -> injects ?key=...
    await fetch(`${baseUrl}/api-proxy/gemini/v1beta/models/gemini-2.0-flash:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ contents: [] }),
    })
    expect(captured.at(-1).url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=gm-saved-3333',
    )

    // 4. Gemini WITH explicit ?key= -> preserves client key
    await fetch(
      `${baseUrl}/api-proxy/gemini/v1beta/models/gemini-2.0-flash:generateContent?key=gm-draft-key`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contents: [] }),
      },
    )
    expect(captured.at(-1).url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=gm-draft-key',
    )

    // 5. Custom provider via X-FlowOS-Target-Url -> strips internal header and injects Bearer
    await fetch(`${baseUrl}/api-proxy/custom/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-FlowOS-Target-Url': 'http://localhost:11434/v1',
      },
      body: JSON.stringify({ model: 'llama3', messages: [] }),
    })
    expect(captured.at(-1).url).toBe('http://localhost:11434/v1/chat/completions')
    expect(captured.at(-1).headers.get('authorization')).toBe('Bearer cust-saved-4444')
    expect(captured.at(-1).headers.get('x-flowos-target-url')).toBeNull()

    // 6. Serper -> injects X-API-KEY
    await fetch(`${baseUrl}/api-proxy/serper/search`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ q: 'flowos' }),
    })
    expect(captured.at(-1).headers.get('x-api-key')).toBe('serper-saved-6666')

    // 7. Exa -> injects x-api-key
    await fetch(`${baseUrl}/api-proxy/exa/search`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'flowos' }),
    })
    expect(captured.at(-1).headers.get('x-api-key')).toBe('exa-saved-7777')

    // 8. Tavily -> injects api_key into JSON body
    await fetch(`${baseUrl}/api-proxy/tavily/search`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'flowos', max_results: 5 }),
    })
    expect(JSON.parse(captured.at(-1).body)).toEqual({
      query: 'flowos',
      max_results: 5,
      api_key: 'tvly-saved-5555',
    })

    // 9. Jina -> injects Authorization Bearer
    await fetch(`${baseUrl}/api-proxy/jina/flowos`)
    expect(captured.at(-1).headers.get('authorization')).toBe('Bearer jina-saved-8888')

    // 10. Deleting a key stops injection
    await fetch(`${baseUrl}/api/secrets/groq`, { method: 'DELETE' })
    await fetch(`${baseUrl}/api-proxy/groq/models`)
    expect(captured.at(-1).headers.get('authorization')).toBeNull()
  })

  it('never leaks secrets from secrets.json into manual backups or backups list', async () => {
    const { distDir, dataDir } = setupTempEnv()
    serverInstance = await startFlowOSServer({
      host: '127.0.0.1',
      port: 0,
      distDir,
      dataDir,
      autoBackupEnabled: false,
    })

    const baseUrl = `http://127.0.0.1:${serverInstance.port}`

    const secretMarker = 'sk-or-top-secret-never-backup-7777'
    await fetch(`${baseUrl}/api/secrets`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        providers: { openrouter: secretMarker },
        search: { serper: 'serper-secret-never-backup-8888' },
      }),
    })

    const ws = await (
      await fetch(`${baseUrl}/api/workspaces`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Stage 6 Backup Isolation WS' }),
      })
    ).json()

    await fetch(`${baseUrl}/api/workspaces/${ws.id}/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Safe task' }),
    })

    const backupRes = await fetch(`${baseUrl}/api/backups/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspaceId: ws.id }),
    })
    expect(backupRes.status).toBe(200)

    const backupsDir = path.join(dataDir, 'backups')
    const jsonBackups = fs.readdirSync(backupsDir).filter((f) => f.endsWith('.json'))
    expect(jsonBackups.length).toBeGreaterThanOrEqual(2)

    for (const file of jsonBackups) {
      const content = fs.readFileSync(path.join(backupsDir, file), 'utf8')
      expect(content).not.toContain(secretMarker)
      expect(content).not.toContain('serper-secret-never-backup-8888')
    }
  })
})
