import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { startFlowOSServer } from './app.mjs'
import { createSnapshotServer, diagnoseWorkspaceServer, optimizeWorkspaceServer, restoreSnapshotServer } from './db/maintenance.mjs'
import { buildWorkspaceExportBundle } from './storage/backups.mjs'

describe('Project Hub Stage 2: finance SQLite tables, REST validation, backup, snapshot, and delete', () => {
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
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'flowos-hub-s2-'))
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

  it('supports CRUD for installments & expenses, validates non-negative integer Toman amounts, and clears milestoneId on milestone removal', async () => {
    const { baseUrl, dataDir } = await bootServer()

    const ws = await (
      await fetch(`${baseUrl}/api/workspaces`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Finance WS' }),
      })
    ).json()

    const proj = await (
      await fetch(`${baseUrl}/api/workspaces/${ws.id}/projects`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Portal',
          projectType: 'client',
          contractAmount: 50_000_000,
          milestones: [
            { id: 'ms-1', title: 'Phase 1', completed: false, dueDate: null, completedAt: null, order: 0 },
          ],
        }),
      })
    ).json()

    // Reject non-integer or negative amounts
    const badInstRes = await fetch(`${baseUrl}/api/workspaces/${ws.id}/projects/${proj.id}/installments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Bad', amount: 12.5 }),
    })
    expect(badInstRes.status).toBe(400)

    const badExpRes = await fetch(`${baseUrl}/api/workspaces/${ws.id}/projects/${proj.id}/expenses`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ amount: -100, category: 'server_domain' }),
    })
    expect(badExpRes.status).toBe(400)

    // Create valid installment linked to ms-1
    const instRes = await fetch(`${baseUrl}/api/workspaces/${ws.id}/projects/${proj.id}/installments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Advance',
        amount: 20_000_000,
        status: 'pending',
        dueDate: new Date().toISOString(),
        milestoneId: 'ms-1',
      }),
    })
    expect(instRes.status).toBe(201)
    const inst = await instRes.json()
    expect(inst.milestoneId).toBe('ms-1')

    // Create valid expense
    const expRes = await fetch(`${baseUrl}/api/workspaces/${ws.id}/projects/${proj.id}/expenses`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        amount: 1_500_000,
        date: new Date().toISOString(),
        description: 'Domain',
        category: 'server_domain',
      }),
    })
    expect(expRes.status).toBe(201)

    // Workspace-level pending filter works
    const wsPending = await (
      await fetch(`${baseUrl}/api/workspaces/${ws.id}/installments?status=pending`)
    ).json()
    expect(wsPending).toHaveLength(1)

    // Backup export includes installments and expenses
    const bundle = buildWorkspaceExportBundle(serverInstance.db, ws.id)
    expect(bundle.projectInstallments).toHaveLength(1)
    expect(bundle.projectExpenses).toHaveLength(1)

    // Snapshot & restore remaps projectId and milestoneId cleanly
    const snapMeta = createSnapshotServer(serverInstance.db, ws.id)
    expect(snapMeta).toBeTruthy()
    const restoredOk = restoreSnapshotServer(serverInstance.db, dataDir, ws.id, snapMeta.id)
    expect(restoredOk).toBe(true)

    const restoredProjects = serverInstance.store.projects.list(ws.id)
    const restoredInstallments = serverInstance.store.projectInstallments.listByWorkspace(ws.id)
    expect(restoredProjects).toHaveLength(1)
    expect(restoredInstallments).toHaveLength(1)
    expect(restoredInstallments[0].projectId).toBe(restoredProjects[0].id)
    expect(restoredInstallments[0].milestoneId).toBe(restoredProjects[0].milestones[0].id)
    expect(restoredInstallments[0].milestoneId).not.toBe('ms-1')

    // Removing milestone clears milestoneId on linked installment
    const updatedProj = serverInstance.store.projects.update(restoredProjects[0].id, { milestones: [] })
    expect(updatedProj.milestones).toHaveLength(0)
    const afterMsClear = serverInstance.store.projectInstallments.listByProject(restoredProjects[0].id)
    expect(afterMsClear[0].milestoneId).toBeNull()

    // Diagnose and optimize run cleanly
    const diag = diagnoseWorkspaceServer(
      serverInstance.db,
      dataDir,
      { ok: true, journalMode: 'wal', foreignKeys: true, tablesCount: 18 },
      ws.id,
    )
    expect(diag.anomalies.orphanedFinanceRecordsCount).toBe(0)
    const opt = optimizeWorkspaceServer(
      serverInstance.db,
      dataDir,
      path.join(dataDir, 'flowos.db'),
      ws.id,
    )
    expect(opt.fixedFinanceRecords).toBe(0)

    // Deleting project atomically deletes installments and expenses
    const delRes = await fetch(`${baseUrl}/api/projects/${restoredProjects[0].id}`, {
      method: 'DELETE',
    })
    expect(delRes.status).toBe(200)
    const delBody = await delRes.json()
    expect(delBody.installments).toBe(1)
    expect(delBody.expenses).toBe(1)
    expect(serverInstance.store.projectInstallments.listByWorkspace(ws.id)).toHaveLength(0)
    expect(serverInstance.store.projectExpenses.listByWorkspace(ws.id)).toHaveLength(0)
  })
})
