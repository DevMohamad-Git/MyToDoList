import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { startFlowOSServer } from './app.mjs'
import { migrateSchema, openFlowDatabase } from './db/database.mjs'
import { createFlowStore } from './db/store.mjs'

describe('Project Hub Stage 1: safe SQLite migration & projectType/hasFinance persistence', () => {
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

  it('backs up legacy DB via sqliteBackup and idempotently adds missing columns with safe defaults', async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'flowos-hub-s1-mig-'))
    const dataDir = path.join(tempRoot, 'FlowOS-Data')
    fs.mkdirSync(dataDir, { recursive: true })
    const dbPath = path.join(dataDir, 'flowos.db')

    // Create a legacy database without the new Project Hub columns
    const legacyDb = new DatabaseSync(dbPath)
    legacyDb.exec(`
      CREATE TABLE workspaces (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        color TEXT NOT NULL DEFAULT '#3b82f6',
        icon TEXT NOT NULL DEFAULT 'briefcase',
        isDemo INTEGER NOT NULL DEFAULT 0,
        settings TEXT NOT NULL DEFAULT '{}',
        createdAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL
      );
      CREATE TABLE projects (
        id TEXT PRIMARY KEY,
        workspaceId TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        color TEXT NOT NULL DEFAULT '#3b82f6',
        icon TEXT NOT NULL DEFAULT 'folder',
        status TEXT NOT NULL DEFAULT 'active',
        priority TEXT NOT NULL DEFAULT 'medium',
        startDate TEXT,
        deadline TEXT,
        manualProgress REAL,
        tags TEXT NOT NULL DEFAULT '[]',
        milestones TEXT NOT NULL DEFAULT '[]',
        "order" INTEGER NOT NULL DEFAULT 0,
        createdAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL,
        completedAt TEXT
      );
      CREATE TABLE attachments (
        id TEXT PRIMARY KEY,
        workspaceId TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        taskId TEXT,
        projectId TEXT,
        filename TEXT NOT NULL,
        mimeType TEXT NOT NULL DEFAULT 'application/octet-stream',
        size INTEGER NOT NULL DEFAULT 0,
        storage TEXT NOT NULL DEFAULT 'filesystem',
        blobKey TEXT,
        filePath TEXT,
        createdAt TEXT NOT NULL
      );
    `)
    const now = '2026-01-10T10:00:00.000Z'
    legacyDb
      .prepare('INSERT INTO workspaces (id, name, createdAt, updatedAt) VALUES (?, ?, ?, ?)')
      .run('ws_legacy', 'Legacy WS', now, now)
    legacyDb
      .prepare('INSERT INTO projects (id, workspaceId, name, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?)')
      .run('proj_legacy', 'ws_legacy', 'Old Personal Project', now, now)
    legacyDb
      .prepare('INSERT INTO attachments (id, workspaceId, projectId, filename, createdAt) VALUES (?, ?, ?, ?, ?)')
      .run('att_legacy', 'ws_legacy', 'proj_legacy', 'spec.pdf', now)
    legacyDb.close()

    // Open with openFlowDatabase (runs migrateSchema automatically)
    const opened = await openFlowDatabase(dataDir)
    const store = createFlowStore(opened.db, dataDir)

    const backupsDir = path.join(dataDir, 'backups')
    const backupFiles = fs.readdirSync(backupsDir)
    const preHubBackup = backupFiles.find((f) => /^pre-hub-migration-\d{4}-\d{2}-\d{2}\.db$/.test(f))
    expect(preHubBackup).toBeDefined()

    // Verify backup contains the original pre-migration project
    const backupDb = new DatabaseSync(path.join(backupsDir, preHubBackup))
    const backupCols = backupDb.prepare('PRAGMA table_info(projects)').all().map((c) => c.name)
    expect(backupCols).not.toContain('projectType')
    const backupProj = backupDb.prepare('SELECT name FROM projects WHERE id = ?').get('proj_legacy')
    expect(backupProj?.name).toBe('Old Personal Project')
    backupDb.close()

    // Verify existing project received deterministic defaults
    const migratedProject = store.projects.get('proj_legacy')
    expect(migratedProject).toBeDefined()
    expect(migratedProject?.projectType).toBe('personal')
    expect(migratedProject?.hasFinance).toBe(false)
    expect(migratedProject?.contractAmount).toBeNull()
    expect(migratedProject?.clientName).toBe('')
    expect(migratedProject?.clientContact).toBe('')

    const migratedAttachment = store.attachments.get('att_legacy')
    expect(migratedAttachment?.clientVisible).toBe(false)

    // Verify idempotency: running migrateSchema again does nothing and writes no extra backup
    const secondRun = await migrateSchema(opened.db, dataDir)
    expect(secondRun.migrated).toBe(false)
    expect(secondRun.backupPath).toBeNull()
    expect(fs.readdirSync(backupsDir)).toEqual(backupFiles)

    opened.close()
  })

  it('persists projectType, hasFinance defaults, and client info via REST API', async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'flowos-hub-s1-api-'))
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
    const baseUrl = `http://127.0.0.1:${serverInstance.port}`

    const wsRes = await fetch(`${baseUrl}/api/workspaces`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Hub WS' }),
    })
    const ws = await wsRes.json()

    // Client project defaults hasFinance = true
    const clientRes = await fetch(`${baseUrl}/api/workspaces/${ws.id}/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Client Website', projectType: 'client', clientName: 'Acme' }),
    })
    expect(clientRes.status).toBe(201)
    const clientProj = await clientRes.json()
    expect(clientProj.projectType).toBe('client')
    expect(clientProj.hasFinance).toBe(true)
    expect(clientProj.clientName).toBe('Acme')

    // University project defaults hasFinance = false
    const uniRes = await fetch(`${baseUrl}/api/workspaces/${ws.id}/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Thesis', projectType: 'university' }),
    })
    const uniProj = await uniRes.json()
    expect(uniProj.projectType).toBe('university')
    expect(uniProj.hasFinance).toBe(false)

    // Toggle hasFinance off while preserving client info
    const patchRes = await fetch(`${baseUrl}/api/projects/${clientProj.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ hasFinance: false, clientContact: '@acme' }),
    })
    const patched = await patchRes.json()
    expect(patched.hasFinance).toBe(false)
    expect(patched.clientName).toBe('Acme')
    expect(patched.clientContact).toBe('@acme')
  })
})
