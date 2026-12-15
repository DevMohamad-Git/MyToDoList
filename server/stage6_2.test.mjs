import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { startFlowOSServer } from './app.mjs'
import { openFlowDatabase } from './db/database.mjs'
import { computeBundleHash, createAutoBackupManager, formatLocalDayKey } from './storage/backups.mjs'
import { walkDirectoryStatsAsync } from './storage/dataDir.mjs'
import { writeFileAtomic } from './storage/safeFs.mjs'
import { validateBundle } from '../src/services/importExport'

describe('FlowOS Phase 6 Step 6-2: indexes, non-blocking backups, async scans & pagination, streamed attachments', () => {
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

  function setupTempPaths() {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'flowos-stage6-2-'))
    const distDir = path.join(tempRoot, 'dist')
    const dataDir = path.join(tempRoot, 'FlowOS-Data')
    fs.mkdirSync(distDir, { recursive: true })
    fs.writeFileSync(path.join(distDir, 'index.html'), '<!doctype html><html><body>FlowOS</body></html>')
    return { distDir, dataDir }
  }

  it('creates the 3 composite SQLite indexes in sqlite_master safely on new and existing databases', async () => {
    const { dataDir } = setupTempPaths()
    fs.mkdirSync(dataDir, { recursive: true })

    const first = await openFlowDatabase(dataDir)
    const indexesFirst = first.db
      .prepare("SELECT name, tbl_name, sql FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_%'")
      .all()
    const byName = new Map(indexesFirst.map((row) => [row.name, row]))

    expect(byName.get('idx_tasks_ws_archived_status')).toBeDefined()
    expect(byName.get('idx_tasks_ws_archived_status')?.tbl_name).toBe('tasks')
    expect(byName.get('idx_tasks_ws_archived_status')?.sql).toContain('(workspaceId, archived, status)')

    expect(byName.get('idx_timeEntries_ws_project')).toBeDefined()
    expect(byName.get('idx_timeEntries_ws_project')?.tbl_name).toBe('timeEntries')
    expect(byName.get('idx_timeEntries_ws_project')?.sql).toContain('(workspaceId, projectId)')

    expect(byName.get('idx_focusSessions_ws_project')).toBeDefined()
    expect(byName.get('idx_focusSessions_ws_project')?.tbl_name).toBe('focusSessions')
    expect(byName.get('idx_focusSessions_ws_project')?.sql).toContain('(workspaceId, projectId)')

    first.close()

    // Re-opening an existing DB with CREATE INDEX IF NOT EXISTS remains idempotent
    const second = await openFlowDatabase(dataDir)
    const countRows = second.db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'index' AND name IN ('idx_tasks_ws_archived_status', 'idx_timeEntries_ws_project', 'idx_focusSessions_ws_project')",
      )
      .all()
    expect(countRows).toHaveLength(3)
    second.close()
  })

  it('writes files asynchronously and atomically with writeFileAtomic without leaving temp files', async () => {
    const { dataDir } = setupTempPaths()
    const targetDir = path.join(dataDir, 'atomic-test')
    const targetFile = path.join(targetDir, 'payload.json')

    await writeFileAtomic(targetFile, JSON.stringify({ step: '6-2', ok: true }))
    expect(JSON.parse(fs.readFileSync(targetFile, 'utf8'))).toEqual({ step: '6-2', ok: true })

    // Overwrite atomically with binary Buffer
    const binaryPayload = crypto.randomBytes(8192)
    await writeFileAtomic(targetFile, binaryPayload)
    expect(fs.readFileSync(targetFile).equals(binaryPayload)).toBe(true)

    const entries = fs.readdirSync(targetDir)
    expect(entries).toEqual(['payload.json'])

    // Verify failure during atomic write rolls back cleanly and preserves previous file content
    const spyOpen = vi.spyOn(fs.promises, 'rename').mockRejectedValueOnce(new Error('Simulated rename failure'))
    await expect(writeFileAtomic(targetFile, Buffer.from('corrupt-should-rollback'))).rejects.toThrow(
      'Simulated rename failure',
    )
    spyOpen.mockRestore()

    expect(fs.readFileSync(targetFile).equals(binaryPayload)).toBe(true)
    expect(fs.readdirSync(targetDir).some((f) => f.includes('.tmp.'))).toBe(false)
  })

  it('writes compact flow-os.workspace v1 backups asynchronously without API keys, preserves activity, prevents concurrent runs, and respects cooldown', async () => {
    const { distDir, dataDir } = setupTempPaths()
    const fixedDay = formatLocalDayKey()

    serverInstance = await startFlowOSServer({
      host: '127.0.0.1',
      port: 0,
      distDir,
      dataDir,
      autoBackupDebounceMs: 60,
      autoBackupMinIntervalMs: 1200,
      todayKeyFn: () => fixedDay,
    })
    const baseUrl = `http://127.0.0.1:${serverInstance.port}`

    await fetch(`${baseUrl}/api/secrets`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        providers: { openrouter: 'sk-or-stage62-secret-1111' },
        search: { tavily: 'tvly-stage62-secret-2222' },
      }),
    })

    const ws = await (
      await fetch(`${baseUrl}/api/workspaces`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'فضای کاری ۶-۲',
          settings: {
            ai: { apiKey: 'legacy-ws-secret-3333' },
            apiKey: 'legacy-ws-secret-4444',
          },
        }),
      })
    ).json()

    await fetch(`${baseUrl}/api/meta/activeWorkspaceId`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ value: ws.id }),
    })

    const createdTask = await (
      await fetch(`${baseUrl}/api/workspaces/${ws.id}/tasks`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'تسک تستی بکاپ فشرده' }),
      })
    ).json()
    expect(createdTask.id).toBeTruthy()

    const backupsDir = path.join(dataDir, 'backups')
    const latestPath = path.join(backupsDir, 'flowos-latest.json')
    const dailyJsonPath = path.join(backupsDir, `flowos-${fixedDay}.json`)

    await vi.waitFor(
      () => {
        const status = serverInstance.autoBackup.getStatus()
        expect(fs.existsSync(latestPath)).toBe(true)
        expect(fs.existsSync(dailyJsonPath)).toBe(true)
        expect(status.lastBackupAt).toBeTruthy()
        expect(status.isBackingUp).toBe(false)
      },
      { timeout: 4000, interval: 30 },
    )

    const rawText = fs.readFileSync(latestPath, 'utf8')
    // Compact single-pass JSON (no indentation newlines)
    expect(rawText.includes('\n  ')).toBe(false)
    expect(rawText).not.toContain('sk-or-stage62-secret-1111')
    expect(rawText).not.toContain('tvly-stage62-secret-2222')
    expect(rawText).not.toContain('legacy-ws-secret-3333')
    expect(rawText).not.toContain('legacy-ws-secret-4444')

    const parsed = JSON.parse(rawText)
    const validation = validateBundle(parsed)
    expect(validation.valid).toBe(true)
    expect(parsed.format).toBe('flow-os.workspace')
    expect(parsed.version).toBe(1)
    expect(Array.isArray(parsed.activity)).toBe(true)
    expect(parsed.activity.length).toBeGreaterThan(0)
    expect(parsed.activity.some((a) => a.entityId === createdTask.id)).toBe(true)

    // Deterministic hash ignores volatile exportedAt timestamp
    const hash1 = computeBundleHash(parsed)
    const hash2 = computeBundleHash({ ...parsed, exportedAt: '2099-01-01T00:00:00.000Z' })
    expect(hash1).toBe(hash2)

    // Cooldown prevents immediate repeated auto-backup writes, while POST /api/backups/run executes immediately
    const mtimeBeforeCooldown = fs.statSync(latestPath).mtimeMs
    await fetch(`${baseUrl}/api/workspaces/${ws.id}/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'تغییر در بازه کول‌داون' }),
    })
    await new Promise((r) => setTimeout(r, 200))
    expect(fs.statSync(latestPath).mtimeMs).toBe(mtimeBeforeCooldown)

    // Manual backup bypasses debounce/cooldown immediately
    const manualRes = await (
      await fetch(`${baseUrl}/api/backups/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workspaceId: ws.id }),
      })
    ).json()
    expect(manualRes.ok).toBe(true)
    expect(manualRes.result.status).toBe('written')
    const afterManual = JSON.parse(fs.readFileSync(latestPath, 'utf8'))
    expect(afterManual.tasks.some((t) => t.title === 'تغییر در بازه کول‌داون')).toBe(true)

    // Concurrent runNow calls serialize cleanly without running two backups in parallel
    const mgr = createAutoBackupManager({
      db: serverInstance.db,
      dataDir,
      debounceMs: 50,
      minIntervalMs: 0,
      todayKeyFn: () => fixedDay,
    })
    const [r1, r2, r3] = await Promise.all([
      mgr.runNow({ force: true, workspaceId: ws.id }),
      mgr.runNow({ force: true, workspaceId: ws.id }),
      mgr.runNow({ force: true, workspaceId: ws.id }),
    ])
    expect([r1.status, r2.status, r3.status]).toEqual(['written', 'written', 'written'])
    expect(fs.readdirSync(backupsDir).some((f) => f.includes('.tmp.'))).toBe(false)
    await mgr.dispose()
  })

  it('scans directory stats asynchronously and paginates /api/storage/overview and /api/storage/attachments', async () => {
    const { distDir, dataDir } = setupTempPaths()
    serverInstance = await startFlowOSServer({
      host: '127.0.0.1',
      port: 0,
      distDir,
      dataDir,
      autoBackupEnabled: false,
      healthStatsCacheTtlMs: 10_000,
    })
    const baseUrl = `http://127.0.0.1:${serverInstance.port}`

    const ws = await (
      await fetch(`${baseUrl}/api/workspaces`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Storage Pagination WS' }),
      })
    ).json()

    // Create 5 attachments of distinct sizes
    const sizes = [120, 4096, 512, 8192, 2048]
    const createdAtts = []
    for (let i = 0; i < sizes.length; i += 1) {
      const att = await (
        await fetch(`${baseUrl}/api/workspaces/${ws.id}/attachments?filename=file-${i}.bin`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/octet-stream' },
          body: Buffer.alloc(sizes[i], i + 1),
        })
      ).json()
      createdAtts.push(att)
    }

    // Direct walkDirectoryStatsAsync check
    const walkResult = await walkDirectoryStatsAsync(path.join(dataDir, 'blobs'))
    expect(walkResult.fileCount).toBe(5)
    expect(walkResult.totalBytes).toBe(sizes.reduce((a, b) => a + b, 0))

    // /api/health and /api/storage/status reflect async stats, and /api/health invalidates after deletion
    const healthBefore = await (await fetch(`${baseUrl}/api/health`)).json()
    expect(healthBefore.ok).toBe(true)
    expect(healthBefore.attachments.fileCount).toBe(5)
    expect(healthBefore.attachments.totalBytes).toBe(14968)

    const statusRes = await (await fetch(`${baseUrl}/api/storage/status`)).json()
    expect(statusRes.ok).toBe(true)
    expect(statusRes.attachments.fileCount).toBe(5)
    expect(statusRes.attachments.totalBytes).toBe(14968)

    // /api/storage/overview with limit & offset
    const page1 = await (
      await fetch(`${baseUrl}/api/storage/overview?workspaceId=${ws.id}&limit=2&offset=0`)
    ).json()
    expect(page1.ok).toBe(true)
    expect(page1.attachmentsList).toHaveLength(2)
    expect(page1.attachmentsList.map((a) => a.size)).toEqual([8192, 4096])
    expect(page1.attachmentsList.every((a) => a.blobExists === true)).toBe(true)
    expect(page1.attachmentsPagination).toEqual({
      limit: 2,
      offset: 0,
      total: 5,
      hasMore: true,
    })

    const page2 = await (
      await fetch(`${baseUrl}/api/storage/overview?workspaceId=${ws.id}&limit=2&offset=2`)
    ).json()
    expect(page2.attachmentsList).toHaveLength(2)
    expect(page2.attachmentsList.map((a) => a.size)).toEqual([2048, 512])
    expect(page2.attachmentsPagination).toEqual({
      limit: 2,
      offset: 2,
      total: 5,
      hasMore: true,
    })

    // /api/storage/attachments last page + missing blob detection via fs.promises.access
    const smallest = createdAtts[0]
    fs.unlinkSync(path.join(dataDir, 'blobs', ws.id, smallest.id))

    const attPage3 = await (
      await fetch(`${baseUrl}/api/storage/attachments?workspaceId=${ws.id}&limit=2&offset=4`)
    ).json()
    expect(attPage3.ok).toBe(true)
    expect(attPage3.attachments).toHaveLength(1)
    expect(attPage3.attachments[0].id).toBe(smallest.id)
    expect(attPage3.attachments[0].blobExists).toBe(false)
    expect(attPage3.pagination).toEqual({
      limit: 2,
      offset: 4,
      total: 5,
      hasMore: false,
    })

    // Invalid limit/offset returns 400
    expect((await fetch(`${baseUrl}/api/storage/attachments?limit=0`)).status).toBe(400)
    expect((await fetch(`${baseUrl}/api/storage/attachments?offset=-1`)).status).toBe(400)

    // Deleting an attachment invalidates /api/health cache immediately
    await fetch(`${baseUrl}/api/storage/attachments/${createdAtts[3].id}`, { method: 'DELETE' })
    const healthAfter = await (await fetch(`${baseUrl}/api/health`)).json()
    expect(healthAfter.attachments.fileCount).toBe(3)
  })

  it('streams attachment downloads with exact Content-Length, Content-Type, and binary bytes', async () => {
    const { distDir, dataDir } = setupTempPaths()
    serverInstance = await startFlowOSServer({
      host: '127.0.0.1',
      port: 0,
      distDir,
      dataDir,
      autoBackupEnabled: false,
    })
    const baseUrl = `http://127.0.0.1:${serverInstance.port}`

    const ws = await (
      await fetch(`${baseUrl}/api/workspaces`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Stream WS' }),
      })
    ).json()

    // >256KB multi-chunk binary payload
    const binaryData = crypto.randomBytes(300 * 1024 + 137)
    const uploaded = await (
      await fetch(`${baseUrl}/api/workspaces/${ws.id}/attachments?filename=archive.bin`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: binaryData,
      })
    ).json()

    const res = await fetch(`${baseUrl}/api/attachments/${uploaded.id}/content`)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('application/octet-stream')
    expect(Number(res.headers.get('content-length'))).toBe(binaryData.length)
    expect(res.headers.get('content-disposition')).toContain('inline;')

    const downloaded = Buffer.from(await res.arrayBuffer())
    expect(downloaded.length).toBe(binaryData.length)
    expect(downloaded.equals(binaryData)).toBe(true)

    // /download endpoint sets attachment disposition
    const downloadRes = await fetch(`${baseUrl}/api/attachments/${uploaded.id}/download`)
    expect(downloadRes.status).toBe(200)
    expect(downloadRes.headers.get('content-disposition')).toContain('attachment;')
    expect(Number(downloadRes.headers.get('content-length'))).toBe(binaryData.length)
    await downloadRes.arrayBuffer()

    // Missing blob on disk returns 404 cleanly
    fs.unlinkSync(path.join(dataDir, 'blobs', ws.id, uploaded.id))
    const missingRes = await fetch(`${baseUrl}/api/attachments/${uploaded.id}/content`)
    expect(missingRes.status).toBe(404)
  })
})
