import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { startFlowOSServer } from './app.mjs'
import { getDatabaseDiagnostics, runTransaction } from './db/database.mjs'
import { EXPECTED_TABLES } from './db/schema.mjs'
import { ensureDataDir, getDataDirAttributes } from './storage/dataDir.mjs'
import { writeFileAtomicSync } from './storage/safeFs.mjs'

function findMissingWindowsDrive() {
  for (const letter of ['Q', 'R', 'V', 'W', 'X', 'Y', 'Z']) {
    const root = `${letter}:\\`
    if (!fs.existsSync(root)) return root
  }
  return null
}

describe('FlowOS local server (Stage 2: SQLite, blobs, REST, SSE, management)', () => {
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
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'flowos-stage2-'))
    const distDir = path.join(tempRoot, 'dist')
    const dataDir = path.join(tempRoot, 'FlowOS-Data')
    fs.mkdirSync(distDir, { recursive: true })
    fs.writeFileSync(path.join(distDir, 'index.html'), '<!doctype html><html><body>FlowOS</body></html>')
    return { distDir, dataDir }
  }

  it('creates dataDir with Hidden (+h, no +s), preserves existing files, and rejects missing drive', async () => {
    const { distDir, dataDir } = setupTempPaths()

    // Pre-create dataDir with a sentinel file to ensure existing content is never overwritten.
    fs.mkdirSync(dataDir, { recursive: true })
    const existingFile = path.join(dataDir, 'keep-existing.txt')
    fs.writeFileSync(existingFile, 'preserve-me', 'utf8')

    serverInstance = await startFlowOSServer({
      host: '127.0.0.1',
      port: 0,
      distDir,
      dataDir,
    })

    expect(fs.readFileSync(existingFile, 'utf8')).toBe('preserve-me')
    expect(fs.existsSync(path.join(dataDir, 'blobs'))).toBe(true)
    expect(fs.existsSync(path.join(dataDir, 'backups'))).toBe(true)
    expect(fs.existsSync(path.join(dataDir, 'flowos.db'))).toBe(true)

    if (process.platform === 'win32') {
      const attrs = getDataDirAttributes(dataDir)
      expect(attrs.exists).toBe(true)
      expect(attrs.hidden).toBe(true)
      expect(attrs.system).toBe(false)

      const missingRoot = findMissingWindowsDrive()
      if (missingRoot) {
        const badPath = path.join(missingRoot, 'FlowOS-Data')
        expect(() => ensureDataDir(badPath)).toThrow(/Refusing to fall back to C:/i)
      }
    }
  })

  it('initializes all 16 SQLite tables in WAL mode with foreign keys and atomic transactions', async () => {
    const { distDir, dataDir } = setupTempPaths()
    serverInstance = await startFlowOSServer({
      host: '127.0.0.1',
      port: 0,
      distDir,
      dataDir,
    })

    const diag = getDatabaseDiagnostics(serverInstance.db, path.join(dataDir, 'flowos.db'))
    expect(diag.ok).toBe(true)
    expect(diag.missingTables).toEqual([])
    expect(diag.tablesCount).toBe(EXPECTED_TABLES.length)
    expect(diag.journalMode).toBe('wal')
    expect(diag.foreignKeys).toBe(true)

    // Verify atomic rollback inside runTransaction
    const ws = serverInstance.store.workspaces.create({ name: 'Tx Test' })
    expect(() =>
      runTransaction(serverInstance.db, () => {
        serverInstance.store.projects.create(ws.id, { name: 'Should Rollback' })
        throw new Error('force rollback')
      }),
    ).toThrow('force rollback')
    expect(serverInstance.store.projects.list(ws.id)).toHaveLength(0)

    // Verify atomic file write leaves no temp files
    const targetFile = path.join(dataDir, 'backups', 'atomic-check.json')
    writeFileAtomicSync(targetFile, JSON.stringify({ ok: true }))
    expect(JSON.parse(fs.readFileSync(targetFile, 'utf8'))).toEqual({ ok: true })
    const backupEntries = fs.readdirSync(path.join(dataDir, 'backups'))
    expect(backupEntries.some((f) => f.includes('.tmp.'))).toBe(false)
  })

  it('supports REST CRUD across all entities and transactional cascading deletes', async () => {
    const { distDir, dataDir } = setupTempPaths()
    serverInstance = await startFlowOSServer({
      host: '127.0.0.1',
      port: 0,
      distDir,
      dataDir,
    })
    const baseUrl = `http://127.0.0.1:${serverInstance.port}`

    // 1. Workspace
    const wsRes = await fetch(`${baseUrl}/api/workspaces`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'کار و زندگی', settings: { pomodoro: { workMinutes: 25 } } }),
    })
    expect(wsRes.status).toBe(201)
    const ws = await wsRes.json()

    // 2. Project & Goal & Habit
    const proj = await (
      await fetch(`${baseUrl}/api/workspaces/${ws.id}/projects`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'پروژه سرور', status: 'active' }),
      })
    ).json()

    const goal = await (
      await fetch(`${baseUrl}/api/workspaces/${ws.id}/goals`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'هدف اول', linkedProjectIds: [proj.id] }),
      })
    ).json()

    const habit = await (
      await fetch(`${baseUrl}/api/workspaces/${ws.id}/habits`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'مطالعه روزانه', target: 1 }),
      })
    ).json()

    await fetch(`${baseUrl}/api/workspaces/${ws.id}/habit-entries`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ habitId: habit.id, day: '2026-12-11', count: 1 }),
    })

    // 3. Parent task, subtask, dependent task, timeEntry, focusSession, attachment
    const parentTask = await (
      await fetch(`${baseUrl}/api/workspaces/${ws.id}/tasks`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'کار اصلی', projectId: proj.id, goalId: goal.id }),
      })
    ).json()

    const subTask = await (
      await fetch(`${baseUrl}/api/workspaces/${ws.id}/tasks`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'زیرکار', parentTaskId: parentTask.id, projectId: proj.id }),
      })
    ).json()

    const dependentTask = await (
      await fetch(`${baseUrl}/api/workspaces/${ws.id}/tasks`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'کار وابسته', dependencies: [parentTask.id, subTask.id] }),
      })
    ).json()

    const timeEntry = await (
      await fetch(`${baseUrl}/api/workspaces/${ws.id}/time-entries`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          taskId: parentTask.id,
          startTime: '2026-12-11T10:00:00.000Z',
          endTime: '2026-12-11T10:30:00.000Z',
        }),
      })
    ).json()
    expect(timeEntry.duration).toBe(30)

    const updatedParent = await (await fetch(`${baseUrl}/api/tasks/${parentTask.id}`)).json()
    expect(updatedParent.actualDuration).toBe(30)

    const focusSession = await (
      await fetch(`${baseUrl}/api/workspaces/${ws.id}/focus-sessions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          taskId: parentTask.id,
          duration: 25,
          mode: 'pomodoro',
          completed: true,
        }),
      })
    ).json()

    const form = new FormData()
    form.append('taskId', subTask.id)
    form.append('file', new Blob(['hello-blob-bytes'], { type: 'text/plain' }), 'notes.txt')
    const att = await (
      await fetch(`${baseUrl}/api/workspaces/${ws.id}/attachments`, {
        method: 'POST',
        body: form,
      })
    ).json()

    const expectedBlobPath = path.join(dataDir, 'blobs', ws.id, att.id)
    expect(fs.existsSync(expectedBlobPath)).toBe(true)

    const downloadedRes = await fetch(`${baseUrl}/api/attachments/${att.id}/content`)
    expect(downloadedRes.status).toBe(200)
    expect(await downloadedRes.text()).toBe('hello-blob-bytes')

    // 4. Reviews, achievements, meta, folders
    const dailyRev = await (
      await fetch(`${baseUrl}/api/workspaces/${ws.id}/daily-reviews/2026-12-11`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ score: 88, selfRating: 4, wentWell: 'پیشرفت عالی' }),
      })
    ).json()
    expect(dailyRev.score).toBe(88)

    await fetch(`${baseUrl}/api/workspaces/${ws.id}/weekly-reviews/2026-12-07`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ score: 90, completionRate: 0.9 }),
    })

    await fetch(`${baseUrl}/api/workspaces/${ws.id}/achievements`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ achievementKey: 'first_task', value: 1, title: 'اولین کار' }),
    })

    await fetch(`${baseUrl}/api/meta/activeWorkspaceId`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ value: ws.id }),
    })
    const metaRow = await (await fetch(`${baseUrl}/api/meta/activeWorkspaceId`)).json()
    expect(metaRow.value).toBe(ws.id)

    await fetch(`${baseUrl}/api/folders/${ws.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'FlowOS', path: dataDir }),
    })

    // 5. Cascade delete task: removes subtree, attachments + blob on disk, timeEntries,
    //    nullifies focusSessions.taskId, and cleans dependency edges.
    const delTaskRes = await fetch(`${baseUrl}/api/tasks/${parentTask.id}`, { method: 'DELETE' })
    expect(delTaskRes.status).toBe(200)
    const delSummary = await delTaskRes.json()
    expect(delSummary.tasks).toBe(2)
    expect(delSummary.attachments).toBe(1)
    expect(delSummary.timeEntries).toBe(1)

    expect(fs.existsSync(expectedBlobPath)).toBe(false)
    expect((await fetch(`${baseUrl}/api/tasks/${subTask.id}`)).status).toBe(404)
    expect((await fetch(`${baseUrl}/api/time-entries/${timeEntry.id}`)).status).toBe(404)

    const survivingSession = await (await fetch(`${baseUrl}/api/focus-sessions/${focusSession.id}`)).json()
    expect(survivingSession.taskId).toBeNull()

    const refreshedDep = await (await fetch(`${baseUrl}/api/tasks/${dependentTask.id}`)).json()
    expect(refreshedDep.dependencies).toEqual([])

    // 6. Delete goal unlinks task; delete project detaches tasks and unlinks from goal; delete workspace sweeps everything
    await fetch(`${baseUrl}/api/goals/${goal.id}`, { method: 'DELETE' })
    expect((await fetch(`${baseUrl}/api/goals/${goal.id}`)).status).toBe(404)

    await fetch(`${baseUrl}/api/projects/${proj.id}?taskStrategy=detach`, { method: 'DELETE' })
    expect((await fetch(`${baseUrl}/api/projects/${proj.id}`)).status).toBe(404)

    await fetch(`${baseUrl}/api/habits/${habit.id}`, { method: 'DELETE' })
    expect(await (await fetch(`${baseUrl}/api/workspaces/${ws.id}/habit-entries`)).json()).toEqual([])

    const activityList = await (await fetch(`${baseUrl}/api/workspaces/${ws.id}/activity`)).json()
    expect(activityList.length).toBeGreaterThan(0)

    const delWsRes = await fetch(`${baseUrl}/api/workspaces/${ws.id}`, { method: 'DELETE' })
    expect(delWsRes.status).toBe(200)
    expect((await fetch(`${baseUrl}/api/workspaces/${ws.id}`)).status).toBe(404)
  })

  it('streams SSE change events on mutations and supports storage management endpoints', async () => {
    const { distDir, dataDir } = setupTempPaths()
    const openExplorerSpy = vi.fn(() => ({ unref: vi.fn() }))

    serverInstance = await startFlowOSServer({
      host: '127.0.0.1',
      port: 0,
      distDir,
      dataDir,
      openExplorerFn: openExplorerSpy,
    })
    const baseUrl = `http://127.0.0.1:${serverInstance.port}`

    // Subscribe to SSE /api/events
    const ac = new AbortController()
    const sseRes = await fetch(`${baseUrl}/api/events`, { signal: ac.signal })
    expect(sseRes.status).toBe(200)
    expect(sseRes.headers.get('content-type')).toContain('text/event-stream')

    const reader = sseRes.body.getReader()
    const decoder = new TextDecoder()
    const firstChunk = await reader.read()
    expect(decoder.decode(firstChunk.value)).toContain('event: ready')

    // Trigger mutation and verify SSE event arrives
    const ws = await (
      await fetch(`${baseUrl}/api/workspaces`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'SSE Workspace' }),
      })
    ).json()

    let receivedText = ''
    for (let i = 0; i < 5; i++) {
      const next = await reader.read()
      receivedText += decoder.decode(next.value || new Uint8Array())
      if (receivedText.includes('event: change')) break
    }
    expect(receivedText).toContain('event: change')
    expect(receivedText).toContain(ws.id)
    ac.abort()

    // Upload attachment so storage status shows non-zero attachments count & bytes
    await fetch(`${baseUrl}/api/workspaces/${ws.id}/attachments?filename=test.bin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: Buffer.from('1234567890'),
    })

    const statusRes = await (await fetch(`${baseUrl}/api/storage/status`)).json()
    expect(statusRes.ok).toBe(true)
    expect(statusRes.dataDir).toBe(dataDir)
    expect(statusRes.attachments.fileCount).toBe(1)
    expect(statusRes.attachments.totalBytes).toBe(10)
    expect(statusRes.database.sizeBytes).toBeGreaterThan(0)

    if (process.platform === 'win32') {
      expect(statusRes.hidden).toBe(true)
      expect(statusRes.system).toBe(false)

      const showRes = await (await fetch(`${baseUrl}/api/storage/show`, { method: 'POST' })).json()
      expect(showRes.ok).toBe(true)
      expect(showRes.hidden).toBe(false)
      expect(showRes.system).toBe(false)

      const hideRes = await (await fetch(`${baseUrl}/api/storage/hide`, { method: 'POST' })).json()
      expect(hideRes.ok).toBe(true)
      expect(hideRes.hidden).toBe(true)
      expect(hideRes.system).toBe(false)
    }

    const openRes = await (await fetch(`${baseUrl}/api/storage/open`, { method: 'POST' })).json()
    expect(openRes.ok).toBe(true)
    if (process.platform === 'win32') {
      expect(openExplorerSpy).toHaveBeenCalledTimes(1)
      expect(openExplorerSpy.mock.calls[0][0]).toBe('explorer.exe')
      expect(openExplorerSpy.mock.calls[0][1]).toEqual([dataDir])
    }
  })
})
