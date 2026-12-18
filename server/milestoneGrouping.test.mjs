import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { startFlowOSServer } from './app.mjs'
import { migrateSchema, openFlowDatabase } from './db/database.mjs'
import { createSnapshotServer, restoreSnapshotServer } from './db/maintenance.mjs'
import { createFlowStore } from './db/store.mjs'
import { buildWorkspaceExportBundle } from './storage/backups.mjs'

describe('Milestone Grouping: safe SQLite migration, CRUD cleanup, and backup/restore', () => {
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

  it('safely adds tasks.milestoneId to an existing DB without losing legacy milestones or tasks', async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'flowos-ms-mig-'))
    const dataDir = path.join(tempRoot, 'FlowOS-Data')
    fs.mkdirSync(dataDir, { recursive: true })
    const dbPath = path.join(dataDir, 'flowos.db')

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
        projectType TEXT NOT NULL DEFAULT 'personal',
        hasFinance INTEGER NOT NULL DEFAULT 0,
        contractAmount INTEGER,
        clientName TEXT NOT NULL DEFAULT '',
        clientContact TEXT NOT NULL DEFAULT '',
        "order" INTEGER NOT NULL DEFAULT 0,
        createdAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL,
        completedAt TEXT
      );
      CREATE TABLE goals (
        id TEXT PRIMARY KEY,
        workspaceId TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'active',
        priority TEXT NOT NULL DEFAULT 'medium',
        deadline TEXT,
        milestones TEXT NOT NULL DEFAULT '[]',
        linkedProjectIds TEXT NOT NULL DEFAULT '[]',
        linkedHabitIds TEXT NOT NULL DEFAULT '[]',
        targetType TEXT DEFAULT 'standard',
        targetAmount REAL,
        currentAmount REAL,
        unit TEXT DEFAULT '',
        financialTransactions TEXT NOT NULL DEFAULT '[]',
        manualProgress REAL,
        notes TEXT NOT NULL DEFAULT '',
        color TEXT NOT NULL DEFAULT '#10b981',
        "order" INTEGER NOT NULL DEFAULT 0,
        createdAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL,
        achievedAt TEXT
      );
      CREATE TABLE tasks (
        id TEXT PRIMARY KEY,
        workspaceId TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        projectId TEXT REFERENCES projects(id) ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED,
        parentTaskId TEXT REFERENCES tasks(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
        goalId TEXT REFERENCES goals(id) ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'inbox',
        priority TEXT NOT NULL DEFAULT 'medium',
        tags TEXT NOT NULL DEFAULT '[]',
        startDate TEXT,
        dueDate TEXT,
        estimatedDuration REAL,
        actualDuration REAL NOT NULL DEFAULT 0,
        manualProgress REAL,
        scoreWeight REAL NOT NULL DEFAULT 1,
        recurrence TEXT,
        dependencies TEXT NOT NULL DEFAULT '[]',
        links TEXT NOT NULL DEFAULT '[]',
        notes TEXT NOT NULL DEFAULT '',
        "order" INTEGER NOT NULL DEFAULT 0,
        archived INTEGER NOT NULL DEFAULT 0,
        recurrenceSourceId TEXT,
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
        clientVisible INTEGER NOT NULL DEFAULT 0,
        createdAt TEXT NOT NULL
      );
    `)
    const now = '2026-12-10T10:00:00.000Z'
    const legacyMilestones = JSON.stringify([
      { id: 'ms-legacy-wfwf', title: 'wfwf', completed: false, dueDate: null, completedAt: null, order: 0 },
    ])
    legacyDb
      .prepare('INSERT INTO workspaces (id, name, createdAt, updatedAt) VALUES (?, ?, ?, ?)')
      .run('ws_1', 'Main WS', now, now)
    legacyDb
      .prepare('INSERT INTO projects (id, workspaceId, name, milestones, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?)')
      .run('proj_1', 'ws_1', 'Existing Project', legacyMilestones, now, now)
    legacyDb
      .prepare('INSERT INTO tasks (id, workspaceId, projectId, title, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?)')
      .run('task_1', 'ws_1', 'proj_1', 'Existing Task', now, now)
    legacyDb.close()

    const opened = await openFlowDatabase(dataDir)
    const store = createFlowStore(opened.db, dataDir)

    const cols = opened.db.prepare('PRAGMA table_info(tasks)').all().map((c) => c.name)
    expect(cols).toContain('milestoneId')

    // Existing legacy milestone (like wfwf without color/description) and task survive intact
    const proj = store.projects.get('proj_1')
    expect(proj?.milestones).toHaveLength(1)
    expect(proj?.milestones[0]?.title).toBe('wfwf')
    expect(proj?.milestones[0]?.description).toBeUndefined()
    expect(proj?.milestones[0]?.color).toBeUndefined()

    const task = store.tasks.get('task_1')
    expect(task?.title).toBe('Existing Task')
    expect(task?.milestoneId).toBeNull()

    // Idempotent second run
    const secondRun = await migrateSchema(opened.db, dataDir)
    expect(secondRun.migrated).toBe(false)

    opened.close()
  })

  it('persists milestoneId, clears it on milestone removal or project change, and preserves it in backup/restore', async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'flowos-ms-api-'))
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

    const ws = await (
      await fetch(`${baseUrl}/api/workspaces`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'MS WS' }),
      })
    ).json()

    const proj = await (
      await fetch(`${baseUrl}/api/workspaces/${ws.id}/projects`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Project Alpha',
          milestones: [
            {
              id: 'ms-1',
              title: 'Phase 1',
              description: 'Initial delivery',
              color: '#6366f1',
              completed: false,
              dueDate: null,
              completedAt: null,
              order: 0,
            },
            {
              id: 'ms-2',
              title: 'Phase 2',
              description: 'Final polish',
              color: '#22c55e',
              completed: false,
              dueDate: null,
              completedAt: null,
              order: 1,
            },
          ],
        }),
      })
    ).json()

    const task = await (
      await fetch(`${baseUrl}/api/workspaces/${ws.id}/tasks`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Build API',
          projectId: proj.id,
          milestoneId: 'ms-1',
        }),
      })
    ).json()
    expect(task.milestoneId).toBe('ms-1')

    // Export bundle preserves task.milestoneId and milestone description/color
    const bundle = buildWorkspaceExportBundle(serverInstance.db, ws.id)
    expect(bundle.tasks[0].milestoneId).toBe('ms-1')
    expect(bundle.projects[0].milestones[0].description).toBe('Initial delivery')
    expect(bundle.projects[0].milestones[0].color).toBe('#6366f1')

    // Snapshot & restore remaps IDs cleanly and preserves milestone link + metadata
    const snap = createSnapshotServer(serverInstance.db, ws.id)
    expect(snap).toBeTruthy()
    const restoredOk = restoreSnapshotServer(serverInstance.db, dataDir, ws.id, snap.id)
    expect(restoredOk).toBe(true)

    const restoredProjects = serverInstance.store.projects.list(ws.id)
    const restoredTasks = serverInstance.store.tasks.list(ws.id)
    expect(restoredProjects[0].milestones[0].description).toBe('Initial delivery')
    expect(restoredProjects[0].milestones[0].color).toBe('#6366f1')
    expect(restoredTasks[0].milestoneId).toBe(restoredProjects[0].milestones[0].id)
    expect(restoredTasks[0].milestoneId).not.toBe('ms-1')

    // Removing the milestone from project clears task.milestoneId cleanly
    const updatedProj = await (
      await fetch(`${baseUrl}/api/projects/${restoredProjects[0].id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          milestones: [restoredProjects[0].milestones[1]],
        }),
      })
    ).json()
    expect(updatedProj.milestones).toHaveLength(1)

    const afterMsDelete = await (await fetch(`${baseUrl}/api/tasks/${restoredTasks[0].id}`)).json()
    expect(afterMsDelete.milestoneId).toBeNull()
  })
})
