import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { startFlowOSServer } from './app.mjs'
import { createSnapshotServer, restoreSnapshotServer } from './db/maintenance.mjs'
import { buildWorkspaceExportBundle } from './storage/backups.mjs'

describe('Project Hub Stage 4: attachment clientVisible, PATCH /api/attachments/:id, stream download, and backup/snapshot', () => {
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

  async function bootServer() {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'flowos-hub-s4-'))
    const distDir = path.join(tempRoot, 'dist')
    const dataDir = path.join(tempRoot, 'FlowOS-Data')
    fs.mkdirSync(distDir, { recursive: true })
    fs.writeFileSync(path.join(distDir, 'index.html'), '<!doctype html><html><body>FlowOS</body></html>')
    serverInstance = await startFlowOSServer({
      host: '127.0.0.1',
      port: 0,
      distDir,
      dataDir,
    })
    return { baseUrl: `http://127.0.0.1:${serverInstance.port}`, dataDir }
  }

  it('supports clientVisible on upload, PATCH /api/attachments/:id, content streaming, and backup/snapshot round-trip', async () => {
    const { baseUrl, dataDir } = await bootServer()

    const ws = await (
      await fetch(`${baseUrl}/api/workspaces`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Files WS' }),
      })
    ).json()

    const proj = await (
      await fetch(`${baseUrl}/api/workspaces/${ws.id}/projects`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Design Hub', projectType: 'client' }),
      })
    ).json()

    // 1. Upload attachment with default clientVisible (false)
    const uploadDefaultRes = await fetch(
      `${baseUrl}/api/workspaces/${ws.id}/attachments?projectId=${encodeURIComponent(proj.id)}&filename=${encodeURIComponent('spec.txt')}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: 'Project specification bytes',
      },
    )
    expect(uploadDefaultRes.status).toBe(201)
    const attDefault = await uploadDefaultRes.json()
    expect(attDefault.projectId).toBe(proj.id)
    expect(attDefault.clientVisible).toBe(false)

    // 2. Upload attachment with explicit clientVisible=true
    const uploadVisibleRes = await fetch(
      `${baseUrl}/api/workspaces/${ws.id}/attachments?projectId=${encodeURIComponent(proj.id)}&filename=${encodeURIComponent('deliverable.txt')}&clientVisible=true`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: 'Client deliverable content',
      },
    )
    expect(uploadVisibleRes.status).toBe(201)
    const attVisible = await uploadVisibleRes.json()
    expect(attVisible.clientVisible).toBe(true)

    // 3. PATCH /api/attachments/:id to toggle clientVisible and rename filename
    const patchRes = await fetch(`${baseUrl}/api/attachments/${attDefault.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clientVisible: true, filename: 'spec-v2.txt' }),
    })
    expect(patchRes.status).toBe(200)
    const patched = await patchRes.json()
    expect(patched.clientVisible).toBe(true)
    expect(patched.filename).toBe('spec-v2.txt')

    // Validation & 404 checks
    const badPatchRes = await fetch(`${baseUrl}/api/attachments/${attDefault.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filename: '   ' }),
    })
    expect(badPatchRes.status).toBe(400)

    const notFoundRes = await fetch(`${baseUrl}/api/attachments/non-existent-id`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clientVisible: false }),
    })
    expect(notFoundRes.status).toBe(404)

    // 4. Verify content stream & download endpoints remain intact
    const streamRes = await fetch(`${baseUrl}/api/attachments/${attDefault.id}/content`)
    expect(streamRes.status).toBe(200)
    expect(streamRes.headers.get('content-disposition')).toContain('inline')
    expect(await streamRes.text()).toBe('Project specification bytes')

    const dlRes = await fetch(`${baseUrl}/api/attachments/${attVisible.id}/download`)
    expect(dlRes.status).toBe(200)
    expect(dlRes.headers.get('content-disposition')).toContain('attachment')
    expect(await dlRes.text()).toBe('Client deliverable content')

    // 5. Verify backup export & snapshot restore preserve clientVisible
    const bundle = buildWorkspaceExportBundle(serverInstance.db, ws.id)
    expect(bundle.attachments).toHaveLength(2)
    const exportedDefault = bundle.attachments.find((a) => a.filename === 'spec-v2.txt')
    expect(exportedDefault?.clientVisible).toBe(true)

    const snap = createSnapshotServer(serverInstance.db, ws.id, 'stage4-snap')
    await fetch(`${baseUrl}/api/attachments/${attDefault.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clientVisible: false }),
    })
    expect(serverInstance.store.attachments.get(attDefault.id).clientVisible).toBe(false)

    const restored = restoreSnapshotServer(serverInstance.db, dataDir, ws.id, snap.id)
    expect(restored).toBe(true)
    const afterRestore = serverInstance.store.attachments.list(ws.id)
    expect(afterRestore.every((a) => a.clientVisible === true)).toBe(true)
  })
})
