import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { startFlowOSServer } from './app.mjs'
import { createSnapshotServer, diagnoseWorkspaceServer, restoreSnapshotServer } from './db/maintenance.mjs'
import { buildWorkspaceExportBundle } from './storage/backups.mjs'

describe('Project Hub Stage 3: projectLinks & projectNotes SQLite tables, URL validation, backup, snapshot, and delete', () => {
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
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'flowos-hub-s3-'))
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

  it('supports CRUD for links & notes, validates safe HTTP/HTTPS URLs, integrates with backup/snapshot, and deletes with project', async () => {
    const { baseUrl, dataDir } = await bootServer()

    const ws = await (
      await fetch(`${baseUrl}/api/workspaces`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Docs WS' }),
      })
    ).json()

    const proj = await (
      await fetch(`${baseUrl}/api/workspaces/${ws.id}/projects`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Client Portal',
          projectType: 'client',
          clientName: 'Acme Co',
          clientContact: '09120000000',
        }),
      })
    ).json()

    // Reject dangerous URL schemes
    const badJsRes = await fetch(`${baseUrl}/api/workspaces/${ws.id}/projects/${proj.id}/links`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'XSS', url: 'javascript:alert(1)', icon: 'globe' }),
    })
    expect(badJsRes.status).toBe(400)

    const badDataRes = await fetch(`${baseUrl}/api/workspaces/${ws.id}/projects/${proj.id}/links`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Data', url: 'data:text/html,hello', icon: 'globe' }),
    })
    expect(badDataRes.status).toBe(400)

    // Auto-prepend https:// when scheme is missing
    const createdLinkRes = await fetch(`${baseUrl}/api/workspaces/${ws.id}/projects/${proj.id}/links`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Repo', url: 'github.com/acme/portal', icon: 'github' }),
    })
    expect(createdLinkRes.status).toBe(201)
    const link = await createdLinkRes.json()
    expect(link.url).toBe('https://github.com/acme/portal')
    expect(link.icon).toBe('github')

    // Reject unsafe URL on PATCH
    const badPatchRes = await fetch(`${baseUrl}/api/project-links/${link.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'javascript:void(0)' }),
    })
    expect(badPatchRes.status).toBe(400)

    // Update link cleanly
    const updatedLinkRes = await fetch(`${baseUrl}/api/project-links/${link.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'GitHub Repo', url: 'https://github.com/acme/portal-v2' }),
    })
    expect(updatedLinkRes.status).toBe(200)
    const updatedLink = await updatedLinkRes.json()
    expect(updatedLink.title).toBe('GitHub Repo')
    expect(updatedLink.url).toBe('https://github.com/acme/portal-v2')

    // Create normal and decision notes
    const note1Res = await fetch(`${baseUrl}/api/workspaces/${ws.id}/projects/${proj.id}/notes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Kickoff Notes',
        content: '# Summary\n- Item 1\n**Important**',
        noteType: 'normal',
        noteDate: '2026-12-10T10:00:00.000Z',
        pinned: false,
      }),
    })
    expect(note1Res.status).toBe(201)
    const note1 = await note1Res.json()

    const note2Res = await fetch(`${baseUrl}/api/workspaces/${ws.id}/projects/${proj.id}/notes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Phase 1 Scope Agreement',
        content: '> Approved by client',
        noteType: 'decision',
        noteDate: '2026-12-12T10:00:00.000Z',
        pinned: true,
      }),
    })
    expect(note2Res.status).toBe(201)
    const note2 = await note2Res.json()

    // List project notes (pinned first)
    const notesList = await (
      await fetch(`${baseUrl}/api/workspaces/${ws.id}/projects/${proj.id}/notes`)
    ).json()
    expect(notesList.length).toBe(2)
    expect(notesList[0].id).toBe(note2.id)

    // Filter workspace notes by noteType=decision
    const decisionsList = await (
      await fetch(`${baseUrl}/api/workspaces/${ws.id}/project-notes?noteType=decision`)
    ).json()
    expect(decisionsList.length).toBe(1)
    expect(decisionsList[0].id).toBe(note2.id)

    // Verify activity logs on project
    const actList = await (
      await fetch(`${baseUrl}/api/workspaces/${ws.id}/activity?entityId=${proj.id}`)
    ).json()
    expect(actList.some((a) => a.type === 'project_link_added')).toBe(true)
    expect(actList.some((a) => a.type === 'project_note_added')).toBe(true)

    // Backup bundle + snapshot + restore + diagnose
    const bundle = buildWorkspaceExportBundle(serverInstance.db, ws.id)
    expect(bundle.projectLinks.length).toBe(1)
    expect(bundle.projectNotes.length).toBe(2)

    const snapMeta = createSnapshotServer(serverInstance.db, ws.id)
    expect(snapMeta.id).toBeTruthy()

    const diag = diagnoseWorkspaceServer(
      serverInstance.db,
      dataDir,
      { ok: true, journalMode: 'wal', foreignKeys: true, tablesCount: 20 },
      ws.id,
    )
    expect(diag.breakdown.projectLinksCount).toBe(1)
    expect(diag.breakdown.projectNotesCount).toBe(2)

    // Delete note1 and verify
    const delNoteRes = await fetch(`${baseUrl}/api/project-notes/${note1.id}`, { method: 'DELETE' })
    expect(delNoteRes.status).toBe(200)

    // Restore snapshot brings note1 back
    const restoredOk = restoreSnapshotServer(serverInstance.db, dataDir, ws.id, snapMeta.id)
    expect(restoredOk).toBe(true)
    const restoredNotes = await (
      await fetch(`${baseUrl}/api/workspaces/${ws.id}/project-notes`)
    ).json()
    expect(restoredNotes.length).toBe(2)

    // Delete restored project cascades links & notes
    const restoredProjects = serverInstance.store.projects.list(ws.id)
    expect(restoredProjects).toHaveLength(1)
    const delProjRes = await fetch(`${baseUrl}/api/projects/${restoredProjects[0].id}`, { method: 'DELETE' })
    expect(delProjRes.status).toBe(200)
    const delSummary = await delProjRes.json()
    expect(delSummary.links).toBe(1)
    expect(delSummary.notes).toBe(2)

    const linksAfter = await (await fetch(`${baseUrl}/api/workspaces/${ws.id}/project-links`)).json()
    const notesAfter = await (await fetch(`${baseUrl}/api/workspaces/${ws.id}/project-notes`)).json()
    expect(linksAfter).toEqual([])
    expect(notesAfter).toEqual([])
  })
})
