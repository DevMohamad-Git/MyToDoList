import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { startFlowOSServer } from './app.mjs'
import { formatLocalDayKey } from './storage/backups.mjs'
import { validateBundle } from '../src/services/importExport'

describe('FlowOS local server (Stage 5: auto-backup, storage overview, maintenance, snapshots, activity permanence)', () => {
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
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'flowos-stage5-'))
    const distDir = path.join(tempRoot, 'dist')
    const dataDir = path.join(tempRoot, 'FlowOS-Data')
    fs.mkdirSync(distDir, { recursive: true })
    fs.writeFileSync(path.join(distDir, 'index.html'), '<!doctype html><html><body>FlowOS</body></html>')
    return { distDir, dataDir }
  }

  it('runs debounced atomic auto-backup in flow-os.workspace v1 format without API keys and prunes >5 daily backups', async () => {
    const { distDir, dataDir } = setupTempPaths()
    const backupsDir = path.join(dataDir, 'backups')
    fs.mkdirSync(backupsDir, { recursive: true })

    // Write dummy secrets.json + older daily backups to verify secrets never leak and >5 daily files prune
    fs.writeFileSync(path.join(dataDir, 'secrets.json'), JSON.stringify({ openrouter: 'sk-or-secret-never-leak' }))
    for (const oldDay of ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05']) {
      fs.writeFileSync(path.join(backupsDir, `flowos-${oldDay}.json`), '{}')
      fs.writeFileSync(path.join(backupsDir, `flowos-${oldDay}.db`), 'db')
    }

    const fixedDay = formatLocalDayKey()
    serverInstance = await startFlowOSServer({
      host: '127.0.0.1',
      port: 0,
      distDir,
      dataDir,
      autoBackupDebounceMs: 80,
      todayKeyFn: () => fixedDay,
    })
    const baseUrl = `http://127.0.0.1:${serverInstance.port}`

    const ws = await (
      await fetch(`${baseUrl}/api/workspaces`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'فضای کاری بکاپ',
          settings: {
            ai: { apiKey: 'legacy-secret-key-999' },
            apiKeys: { gemini: 'gm-secret-888' },
          },
        }),
      })
    ).json()

    await fetch(`${baseUrl}/api/meta/activeWorkspaceId`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ value: ws.id }),
    })

    await fetch(`${baseUrl}/api/meta/${encodeURIComponent(`scratchpad_${ws.id}_${fixedDay}`)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ value: 'یادداشت فوری روزانه' }),
    })

    await fetch(`${baseUrl}/api/workspaces/${ws.id}/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'کار برای بکاپ خودکار' }),
    })

    // Wait for debounced auto-backup (80ms) + atomic write
    const latestPath = path.join(backupsDir, 'flowos-latest.json')
    const dailyJsonPath = path.join(backupsDir, `flowos-${fixedDay}.json`)
    const dailyDbPath = path.join(backupsDir, `flowos-${fixedDay}.db`)

    await vi.waitFor(
      () => {
        expect(fs.existsSync(latestPath)).toBe(true)
        expect(fs.existsSync(dailyJsonPath)).toBe(true)
        expect(fs.existsSync(dailyDbPath)).toBe(true)
        expect(fs.existsSync(path.join(backupsDir, 'flowos-2026-12-01.json'))).toBe(false)
        expect(fs.existsSync(path.join(backupsDir, 'flowos-2026-12-01.db'))).toBe(false)
      },
      { timeout: 4000, interval: 40 },
    )

    // No temp files remain
    const entries = fs.readdirSync(backupsDir)
    expect(entries.some((f) => f.includes('.tmp.'))).toBe(false)

    // Daily backups pruned to at most 5
    const dailyJsons = entries.filter((f) => /^flowos-\d{4}-\d{2}-\d{2}\.json$/.test(f))
    const dailyDbs = entries.filter((f) => /^flowos-\d{4}-\d{2}-\d{2}\.db$/.test(f))
    expect(dailyJsons.length).toBeLessThanOrEqual(5)
    expect(dailyDbs.length).toBeLessThanOrEqual(5)
    expect(entries).not.toContain('flowos-2026-12-01.json')

    // Validate 100% flow-os.workspace v1 compatibility and zero API key leakage
    const rawBackup = fs.readFileSync(latestPath, 'utf8')
    expect(rawBackup).not.toContain('sk-or-secret-never-leak')
    expect(rawBackup).not.toContain('legacy-secret-key-999')
    expect(rawBackup).not.toContain('gm-secret-888')

    const parsed = JSON.parse(rawBackup)
    const validation = validateBundle(parsed)
    expect(validation.valid).toBe(true)
    expect(parsed.format).toBe('flow-os.workspace')
    expect(parsed.version).toBe(1)
    expect(parsed.tasks.some((t) => t.title === 'کار برای بکاپ خودکار')).toBe(true)
    expect(parsed.scratchpads?.[fixedDay]).toBe('یادداشت فوری روزانه')

    // Unchanged run skips rewrite; forced run via POST /api/backups/run writes immediately
    const unchanged = await serverInstance.autoBackup.runNow({ force: false })
    expect(unchanged.status).toBe('unchanged')

    const manualRes = await (
      await fetch(`${baseUrl}/api/backups/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workspaceId: ws.id }),
      })
    ).json()
    expect(manualRes.ok).toBe(true)
    expect(manualRes.result.status).toBe('written')
    expect(manualRes.autoBackup.lastBackupAt).toBeTruthy()
  })

  it('computes separated sizes, lists backups & sorted attachments, safely deletes files, and blocks traversal', async () => {
    const { distDir, dataDir } = setupTempPaths()
    const openExplorerSpy = vi.fn(() => ({ unref: vi.fn() }))
    serverInstance = await startFlowOSServer({
      host: '127.0.0.1',
      port: 0,
      distDir,
      dataDir,
      openExplorerFn: openExplorerSpy,
      autoBackupEnabled: false,
    })
    const baseUrl = `http://127.0.0.1:${serverInstance.port}`

    const ws = await (
      await fetch(`${baseUrl}/api/workspaces`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Space WS' }),
      })
    ).json()

    const task = await (
      await fetch(`${baseUrl}/api/workspaces/${ws.id}/tasks`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'Task With Large File' }),
      })
    ).json()

    // Upload two attachments of different sizes
    const smallAtt = await (
      await fetch(`${baseUrl}/api/workspaces/${ws.id}/attachments?filename=small.txt&taskId=${task.id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: Buffer.from('abc'),
      })
    ).json()

    const largeAtt = await (
      await fetch(`${baseUrl}/api/workspaces/${ws.id}/attachments?filename=large.bin&taskId=${task.id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: Buffer.alloc(4096, 7),
      })
    ).json()

    // Trigger a manual backup
    await fetch(`${baseUrl}/api/backups/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspaceId: ws.id }),
    })

    const overview = await (
      await fetch(`${baseUrl}/api/storage/overview?workspaceId=${ws.id}`)
    ).json()
    expect(overview.ok).toBe(true)
    expect(overview.database.sizeBytes).toBeGreaterThan(0)
    expect(overview.database.totalBytes).toBeGreaterThanOrEqual(overview.database.sizeBytes)
    expect(overview.attachments.fileCount).toBe(2)
    expect(overview.attachments.totalBytes).toBe(4099)
    expect(overview.backups.fileCount).toBeGreaterThanOrEqual(2)
    expect(overview.backups.totalBytes).toBeGreaterThan(0)

    // Attachments sorted largest-to-smallest with task title
    expect(overview.attachmentsList).toHaveLength(2)
    expect(overview.attachmentsList[0].id).toBe(largeAtt.id)
    expect(overview.attachmentsList[0].size).toBe(4096)
    expect(overview.attachmentsList[0].taskTitle).toBe('Task With Large File')
    expect(overview.attachmentsList[1].id).toBe(smallAtt.id)

    // Path traversal deletion MUST be rejected with 400 and never delete flowos.db
    for (const badName of ['..%2Fflowos.db', '..%5Cflowos.db', 'nested%2Ffile.json', 'foo.tmp.123']) {
      const badRes = await fetch(`${baseUrl}/api/backups/${badName}`, { method: 'DELETE' })
      expect(badRes.status).toBe(400)
    }
    expect(fs.existsSync(path.join(dataDir, 'flowos.db'))).toBe(true)

    // Delete valid daily backup
    const dailyBackup = overview.backupsList.find((b) => b.kind === 'daily-json')
    expect(dailyBackup).toBeDefined()
    const delBackupRes = await fetch(`${baseUrl}/api/backups/${encodeURIComponent(dailyBackup.filename)}`, {
      method: 'DELETE',
    })
    expect(delBackupRes.status).toBe(200)
    expect(fs.existsSync(path.join(dataDir, 'backups', dailyBackup.filename))).toBe(false)

    // Delete large attachment -> removes both blob file on disk and DB row
    const largeBlobPath = path.join(dataDir, 'blobs', ws.id, largeAtt.id)
    expect(fs.existsSync(largeBlobPath)).toBe(true)
    const delAttRes = await fetch(`${baseUrl}/api/storage/attachments/${largeAtt.id}`, {
      method: 'DELETE',
    })
    expect(delAttRes.status).toBe(200)
    expect(fs.existsSync(largeBlobPath)).toBe(false)
    expect((await fetch(`${baseUrl}/api/attachments/${largeAtt.id}`)).status).toBe(404)

    // Non-localhost Host header rejected on folder endpoints (via node:http since Fetch strips Host)
    const nonLocalStatus = await new Promise((resolve, reject) => {
      const req = http.request(
        {
          hostname: '127.0.0.1',
          port: serverInstance.port,
          path: '/api/storage/show',
          method: 'POST',
          headers: { Host: '192.168.1.50:5173' },
        },
        (res) => resolve(res.statusCode),
      )
      req.on('error', reject)
      req.end()
    })
    expect(nonLocalStatus).toBe(403)
  })

  it('runs server diagnose, optimize (VACUUM + WAL checkpoint), snapshots, and NEVER deletes activity logs', async () => {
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
        body: JSON.stringify({ name: 'Maintenance WS' }),
      })
    ).json()

    const task = await (
      await fetch(`${baseUrl}/api/workspaces/${ws.id}/tasks`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'Tracked Task' }),
      })
    ).json()

    // Insert an old activity record (year 2020) -> MUST never be pruned or penalize health score
    serverInstance.db
      .prepare(
        `INSERT INTO activity (id, workspaceId, type, entityKind, entityId, summary, meta, createdAt, day)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        'act-ancient-1',
        ws.id,
        'task_created',
        'task',
        task.id,
        'Ancient permanent log',
        '{}',
        '2020-01-01T00:00:00.000Z',
        '2020-01-01',
      )

    // Create an orphan blob file on disk + desynced duration to test diagnose + optimize
    const orphanBlobDir = path.join(dataDir, 'blobs', ws.id)
    fs.mkdirSync(orphanBlobDir, { recursive: true })
    const orphanBlobPath = path.join(orphanBlobDir, 'orphan-blob-file')
    fs.writeFileSync(orphanBlobPath, Buffer.alloc(1024, 9))
    serverInstance.db.prepare('UPDATE tasks SET actualDuration = 999 WHERE id = ?').run(task.id)

    const diagBefore = await (
      await fetch(`${baseUrl}/api/workspaces/${ws.id}/maintenance/diagnose`)
    ).json()
    expect(diagBefore.ok).toBe(true)
    expect(diagBefore.anomalies.orphanedBlobsCount).toBe(1)
    expect(diagBefore.anomalies.desyncedDurationsCount).toBe(1)
    expect(diagBefore.anomalies.oldActivityLogsCount).toBe(1)

    // Even if pruneActivityDays is sent, server MUST keep all activity logs
    const optRes = await (
      await fetch(`${baseUrl}/api/workspaces/${ws.id}/maintenance/optimize`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          purgeOrphanBlobs: true,
          fixDanglingReferences: true,
          resyncDurations: true,
          pruneActivityDays: 7,
        }),
      })
    ).json()
    expect(optRes.ok).toBe(true)
    expect(optRes.removedOrphanBlobs).toBe(1)
    expect(optRes.resyncedDurations).toBe(1)
    expect(optRes.prunedActivityLogs).toBe(0)
    expect(fs.existsSync(orphanBlobPath)).toBe(false)

    // Verify ancient activity log still exists
    const ancientRow = serverInstance.db.prepare('SELECT id FROM activity WHERE id = ?').get('act-ancient-1')
    expect(ancientRow?.id).toBe('act-ancient-1')

    const diagAfter = await (
      await fetch(`${baseUrl}/api/workspaces/${ws.id}/maintenance/diagnose`)
    ).json()
    expect(diagAfter.healthScore).toBe(100)

    // Server snapshots: create -> mutate -> restore -> delete -> clear
    const snap = await (
      await fetch(`${baseUrl}/api/workspaces/${ws.id}/snapshots`, { method: 'POST' })
    ).json()
    expect(snap.id).toBeTruthy()
    expect(snap.tasksCount).toBe(1)

    await fetch(`${baseUrl}/api/tasks/${task.id}`, { method: 'DELETE' })
    expect(await (await fetch(`${baseUrl}/api/workspaces/${ws.id}/tasks`)).json()).toHaveLength(0)

    const restoreRes = await (
      await fetch(`${baseUrl}/api/workspaces/${ws.id}/snapshots/${snap.id}/restore`, { method: 'POST' })
    ).json()
    expect(restoreRes.ok).toBe(true)
    expect(await (await fetch(`${baseUrl}/api/workspaces/${ws.id}/tasks`)).json()).toHaveLength(1)

    const delSnapRes = await fetch(`${baseUrl}/api/workspaces/${ws.id}/snapshots/${snap.id}`, {
      method: 'DELETE',
    })
    expect(delSnapRes.status).toBe(200)
    expect(await (await fetch(`${baseUrl}/api/workspaces/${ws.id}/snapshots`)).json()).toEqual([])
  })
})
