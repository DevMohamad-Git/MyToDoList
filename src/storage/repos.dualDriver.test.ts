// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { Blob as NodeBlob, File as NodeFile } from 'node:buffer'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'

const store: Record<string, string> = {}
const mockStorage = {
  getItem: (key: string) => (key in store ? store[key] : null),
  setItem: (key: string, value: string) => {
    store[key] = String(value)
  },
  removeItem: (key: string) => {
    delete store[key]
  },
  clear: () => {
    for (const k of Object.keys(store)) delete store[k]
  },
  get length() {
    return Object.keys(store).length
  },
  key: (index: number) => Object.keys(store)[index] ?? null,
}

Object.defineProperty(window, 'localStorage', { value: mockStorage, configurable: true, writable: true })
Object.defineProperty(globalThis, 'localStorage', { value: mockStorage, configurable: true, writable: true })
// Use Node's native Blob/File so fake-indexeddb structuredClone preserves bytes cleanly in jsdom.
Object.defineProperty(window, 'Blob', { value: NodeBlob, configurable: true, writable: true })
Object.defineProperty(globalThis, 'Blob', { value: NodeBlob, configurable: true, writable: true })
Object.defineProperty(window, 'File', { value: NodeFile, configurable: true, writable: true })
Object.defineProperty(globalThis, 'File', { value: NodeFile, configurable: true, writable: true })

async function readBlobText(blob: Blob): Promise<string> {
  if (typeof blob.text === 'function') return blob.text()
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result ?? ''))
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read blob'))
    reader.readAsText(blob)
  })
}

describe.each(['browser', 'server'] as const)(
  'Dual-driver repository & service parity (%s driver)',
  (driver) => {
    let db: typeof import('@/database/db').db
    let driverMod: typeof import('@/storage/driver')
    let workspaceRepo: typeof import('@/storage/workspaceRepo').workspaceRepo
    let projectRepo: typeof import('@/storage/projectRepo').projectRepo
    let taskRepo: typeof import('@/storage/taskRepo').taskRepo
    let goalRepo: typeof import('@/storage/goalRepo').goalRepo
    let habitRepo: typeof import('@/storage/habitRepo').habitRepo
    let timeRepo: typeof import('@/storage/timeRepo').timeRepo
    let focusRepo: typeof import('@/storage/timeRepo').focusRepo
    let reviewRepo: typeof import('@/storage/reviewRepo').reviewRepo
    let achievementRepo: typeof import('@/storage/reviewRepo').achievementRepo
    let attachmentRepo: typeof import('@/storage/attachmentRepo').attachmentRepo
    let activityRepo: typeof import('@/storage/activityRepo').activityRepo
    let logActivity: typeof import('@/storage/activityRepo').logActivity
    let assistantRepo: typeof import('@/storage/assistantRepo').assistantRepo
    let loadSnapshot: typeof import('@/services/analytics').loadSnapshot
    let exportWorkspace: typeof import('@/services/importExport').exportWorkspace
    let importBundle: typeof import('@/services/importExport').importBundle
    let validateBundle: typeof import('@/services/importExport').validateBundle
    let diagnoseWorkspace: typeof import('@/services/dbMaintenance').diagnoseWorkspace
    let optimizeAndVacuumWorkspace: typeof import('@/services/dbMaintenance').optimizeAndVacuumWorkspace
    let createLocalSnapshot: typeof import('@/services/dbMaintenance').createLocalSnapshot
    let listSnapshots: typeof import('@/services/dbMaintenance').listSnapshots
    let restoreFromSnapshot: typeof import('@/services/dbMaintenance').restoreFromSnapshot
    let deleteSnapshot: typeof import('@/services/dbMaintenance').deleteSnapshot
    let clearAllSnapshots: typeof import('@/services/dbMaintenance').clearAllSnapshots
    let queryWorkspaceData: typeof import('@/services/ai/queryData').queryWorkspaceData
    let executeProposal: typeof import('@/services/ai/actionExecutor').executeProposal
    let rollbackGranular: typeof import('@/services/ai/actionExecutor').rollbackGranular
    let seedDemoWorkspace: typeof import('@/database/seed').seedDemoWorkspace

    let startFlowOSServer: (opts: {
      host?: string
      port?: number
      distDir?: string
      dataDir?: string
    }) => Promise<{ port: number; dataDir: string; close: () => Promise<void> }>

    let tempRoot = ''
    let serverInstance: { port: number; dataDir: string; close: () => Promise<void> } | null = null

    beforeAll(async () => {
      ;({ db } = await import('@/database/db'))
      driverMod = await import('@/storage/driver')
      ;({ workspaceRepo } = await import('@/storage/workspaceRepo'))
      ;({ projectRepo } = await import('@/storage/projectRepo'))
      ;({ taskRepo } = await import('@/storage/taskRepo'))
      ;({ goalRepo } = await import('@/storage/goalRepo'))
      ;({ habitRepo } = await import('@/storage/habitRepo'))
      ;({ timeRepo, focusRepo } = await import('@/storage/timeRepo'))
      ;({ reviewRepo, achievementRepo } = await import('@/storage/reviewRepo'))
      ;({ attachmentRepo } = await import('@/storage/attachmentRepo'))
      ;({ activityRepo, logActivity } = await import('@/storage/activityRepo'))
      ;({ assistantRepo } = await import('@/storage/assistantRepo'))
      ;({ loadSnapshot } = await import('@/services/analytics'))
      ;({ exportWorkspace, importBundle, validateBundle } = await import('@/services/importExport'))
      ;({
        diagnoseWorkspace,
        optimizeAndVacuumWorkspace,
        createLocalSnapshot,
        listSnapshots,
        restoreFromSnapshot,
        deleteSnapshot,
        clearAllSnapshots,
      } = await import('@/services/dbMaintenance'))
      ;({ queryWorkspaceData } = await import('@/services/ai/queryData'))
      ;({ executeProposal, rollbackGranular } = await import('@/services/ai/actionExecutor'))
      ;({ seedDemoWorkspace } = await import('@/database/seed'))

      // @ts-expect-error -- untyped ESM server module used only in integration tests
      const serverApp = (await import('../../server/app.mjs')) as {
        startFlowOSServer: typeof startFlowOSServer
      }
      startFlowOSServer = serverApp.startFlowOSServer
    })

    beforeEach(async () => {
      mockStorage.clear()
      window.history.replaceState(null, '', '/')
      driverMod.resetDriverForTests()
      driverMod.setApiBaseUrl('')

      await Promise.all([
        db.workspaces.clear(),
        db.projects.clear(),
        db.tasks.clear(),
        db.attachments.clear(),
        db.blobs.clear(),
        db.timeEntries.clear(),
        db.focusSessions.clear(),
        db.goals.clear(),
        db.habits.clear(),
        db.habitEntries.clear(),
        db.dailyReviews.clear(),
        db.weeklyReviews.clear(),
        db.achievements.clear(),
        db.activity.clear(),
        db.meta.clear(),
        db.folders.clear(),
      ])

      if (driver === 'server') {
        // Always isolate test server in a temporary directory — NEVER D:\FlowOS-Data
        tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'flowos-dual-test-'))
        const distDir = path.join(tempRoot, 'dist')
        const dataDir = path.join(tempRoot, 'FlowOS-Data')
        fs.mkdirSync(distDir, { recursive: true })
        fs.writeFileSync(path.join(distDir, 'index.html'), '<!doctype html><html><body>FlowOS</body></html>')
        serverInstance = await startFlowOSServer({ host: '127.0.0.1', port: 0, distDir, dataDir })
        expect(serverInstance.dataDir).toBe(dataDir)
        expect(serverInstance.dataDir.toLowerCase()).not.toContain('d:\\flowos-data')
        driverMod.setApiBaseUrl(`http://127.0.0.1:${serverInstance.port}`)
        driverMod.setStorageDriverForTests('server')
      } else {
        driverMod.setStorageDriverForTests('browser')
      }
    })

    afterEach(async () => {
      driverMod.resetDriverForTests()
      driverMod.setApiBaseUrl('')
      if (serverInstance) {
        await serverInstance.close()
        serverInstance = null
      }
      if (tempRoot && fs.existsSync(tempRoot)) {
        fs.rmSync(tempRoot, { recursive: true, force: true })
        tempRoot = ''
      }
    })

    it('supports workspace CRUD, deep settings merge, meta isolation, clearContent, and remove', async () => {
      const ws1 = await workspaceRepo.create({ name: 'WS One' })
      const ws2 = await workspaceRepo.create({ name: 'WS Two' })

      expect(await workspaceRepo.count()).toBe(2)
      expect((await workspaceRepo.list()).map((w) => w.name)).toEqual(['WS One', 'WS Two'])

      await workspaceRepo.setActiveId(ws1.id)
      expect(await workspaceRepo.getActiveId()).toBe(ws1.id)

      const patched = await workspaceRepo.updateSettings(ws1.id, {
        planning: { workingHours: { start: 480 } },
        activityRetentionDays: 90,
      })
      expect(patched?.settings.planning.workingHours.start).toBe(480)
      expect(patched?.settings.planning.workingHours.end).toBe(ws1.settings.planning.workingHours.end)
      expect(patched?.settings.activityRetentionDays).toBe(90)

      await workspaceRepo.resetSettings(ws1.id)
      expect((await workspaceRepo.get(ws1.id))?.settings.activityRetentionDays).toBe(0)

      await projectRepo.create(ws1.id, { name: 'P1' })
      await taskRepo.create(ws1.id, { title: 'T1' })
      await workspaceRepo.setMeta(`snapshot_${ws1.id}_snap1`, { meta: { id: 'snap1' } })
      await workspaceRepo.setMeta(`assistant_conv_${ws1.id}_c1`, { id: 'c1' })
      await workspaceRepo.setMeta(`snapshot_${ws2.id}_snap2`, { meta: { id: 'snap2' } })

      const statsBefore = await workspaceRepo.stats(ws1.id)
      expect(statsBefore.projects).toBe(1)
      expect(statsBefore.tasks).toBe(1)

      await workspaceRepo.clearContent(ws1.id)
      expect(await workspaceRepo.get(ws1.id)).toBeDefined()
      expect(await projectRepo.list(ws1.id)).toHaveLength(0)
      expect(await taskRepo.allForWorkspace(ws1.id)).toHaveLength(0)
      expect(await workspaceRepo.getMeta(`snapshot_${ws1.id}_snap1`)).toBeUndefined()
      expect(await workspaceRepo.getMeta(`assistant_conv_${ws1.id}_c1`)).toBeUndefined()
      expect(await workspaceRepo.getMeta(`snapshot_${ws2.id}_snap2`)).toBeDefined()

      await workspaceRepo.remove(ws2.id)
      expect(await workspaceRepo.get(ws2.id)).toBeUndefined()
      expect(await workspaceRepo.getMeta(`snapshot_${ws2.id}_snap2`)).toBeUndefined()
    })

    it('supports project lifecycle, milestones, reorder, impact, and detach/delete strategies', async () => {
      const ws = await workspaceRepo.create({ name: 'Projects WS' })
      const p1 = await projectRepo.create(ws.id, { name: 'Alpha', status: 'active', order: 0 })
      const p2 = await projectRepo.create(ws.id, { name: 'Beta', status: 'planning', order: 1 })
      const p3 = await projectRepo.create(ws.id, { name: 'Archived', status: 'archived', order: 2 })

      expect((await projectRepo.active(ws.id)).map((p) => p.id)).toEqual([p1.id, p2.id])

      await projectRepo.setMilestones(p1.id, [
        { id: 'm1', title: 'First', completed: false, dueDate: null, completedAt: null, order: 0 },
      ])
      await projectRepo.toggleMilestone(p1.id, 'm1')
      expect((await projectRepo.get(p1.id))?.milestones[0].completed).toBe(true)

      await projectRepo.reorder([p2.id, p1.id, p3.id])
      expect((await projectRepo.list(ws.id)).map((p) => p.id)).toEqual([p2.id, p1.id, p3.id])

      const completed = await projectRepo.update(p1.id, { status: 'completed' })
      expect(completed?.completedAt).not.toBeNull()

      const tDetach = await taskRepo.create(ws.id, { title: 'Keep me', projectId: p2.id })
      await taskRepo.create(ws.id, { title: 'Delete me', projectId: p3.id })

      const impact = await projectRepo.deletionImpact(p2.id)
      expect(impact.tasks).toBe(1)

      await projectRepo.remove(p2.id, { deleteTasks: false })
      expect(await projectRepo.get(p2.id)).toBeUndefined()
      expect((await taskRepo.get(tDetach.id))?.projectId).toBeNull()

      await projectRepo.remove(p3.id, { deleteTasks: true })
      expect(await taskRepo.allForWorkspace(ws.id)).toHaveLength(1)
    })

    it('supports project deleteTasks=false (default) and deleteTasks=true with subtasks, attachments, time entries, and dependencies', async () => {
      const ws = await workspaceRepo.create({ name: 'Project Cascade WS' })
      const pDefault = await projectRepo.create(ws.id, { name: 'Default Detach' })
      const pDelete = await projectRepo.create(ws.id, { name: 'Cascade Delete' })
      const goal = await goalRepo.create(ws.id, { title: 'Goal Ref' })
      await goalRepo.linkProject(goal.id, pDelete.id)

      // 1. Default remove (no options) detaches tasks safely
      const detachedTask = await taskRepo.create(ws.id, { title: 'Detached Task', projectId: pDefault.id })
      await projectRepo.remove(pDefault.id)
      expect(await projectRepo.get(pDefault.id)).toBeUndefined()
      const afterDetach = await taskRepo.get(detachedTask.id)
      expect(afterDetach).toBeDefined()
      expect(afterDetach?.projectId).toBeNull()

      // 2. deleteTasks: true removes project, its tasks, subtasks (even with null projectId),
      //    attachments, timeEntries, focusSession links, goal links, and dangling dependencies.
      const rootTask = await taskRepo.create(ws.id, { title: 'Project Root Task', projectId: pDelete.id })
      const subTask = await taskRepo.create(ws.id, {
        title: 'Nested Subtask Without ProjectId',
        parentTaskId: rootTask.id,
        projectId: null,
      })
      const survivingTask = await taskRepo.create(ws.id, {
        title: 'Surviving Dependent',
        dependencies: [rootTask.id, subTask.id],
      })

      const file = new File(['proj-task-bytes'], 'plan.txt', { type: 'text/plain' })
      const taskAtt = await attachmentRepo.add(ws.id, { taskId: rootTask.id }, file)
      const projAtt = await attachmentRepo.add(ws.id, { projectId: pDelete.id }, file)
      expect(taskAtt.ok).toBe(true)
      expect(projAtt.ok).toBe(true)

      await timeRepo.log({
        workspaceId: ws.id,
        taskId: subTask.id,
        projectId: pDelete.id,
        start: new Date('2026-12-10T09:00:00.000Z'),
        end: new Date('2026-12-10T09:30:00.000Z'),
      })
      await focusRepo.save({
        workspaceId: ws.id,
        taskId: rootTask.id,
        projectId: pDelete.id,
        start: new Date('2026-12-10T10:00:00.000Z'),
        end: new Date('2026-12-10T10:25:00.000Z'),
        mode: 'pomodoro',
        plannedDuration: 25,
        focusedMinutes: 25,
        pomodoroCycle: 1,
        completed: true,
        interruptions: 0,
      })

      await projectRepo.remove(pDelete.id, { deleteTasks: true })

      expect(await projectRepo.get(pDelete.id)).toBeUndefined()
      expect(await taskRepo.get(rootTask.id)).toBeUndefined()
      expect(await taskRepo.get(subTask.id)).toBeUndefined()
      expect(await attachmentRepo.forTask(rootTask.id)).toHaveLength(0)
      expect(await attachmentRepo.forProject(pDelete.id)).toHaveLength(0)
      expect(await timeRepo.forWorkspace(ws.id)).toHaveLength(0)

      const sessions = await focusRepo.forWorkspace(ws.id)
      expect(sessions).toHaveLength(1)
      expect(sessions[0].taskId).toBeNull()
      expect(sessions[0].projectId).toBeNull()

      const refreshedSurviving = await taskRepo.get(survivingTask.id)
      expect(refreshedSurviving?.dependencies).toEqual([])

      const refreshedGoal = await goalRepo.get(goal.id)
      expect(refreshedGoal?.linkedProjectIds).toEqual([])
    })

    it('supports task filtering, status cascades, recurrence, bulk schedule, and full Undo restore', async () => {
      const ws = await workspaceRepo.create({ name: 'Tasks WS' })
      const proj = await projectRepo.create(ws.id, { name: 'Proj' })

      const parent = await taskRepo.create(ws.id, {
        title: 'Parent Task',
        projectId: proj.id,
        status: 'planned',
        priority: 'high',
        tags: ['deep', 'code'],
        startDate: '2026-12-10T09:00:00.000Z',
        dueDate: '2026-12-10T18:00:00.000Z',
        estimatedDuration: 60,
      })
      const child = await taskRepo.create(ws.id, {
        title: 'Child Subtask',
        parentTaskId: parent.id,
        projectId: proj.id,
        status: 'planned',
      })
      const dependent = await taskRepo.create(ws.id, {
        title: 'Dependent Task',
        dependencies: [parent.id],
        status: 'blocked',
      })

      const file = new File(['task-blob-bytes'], 'spec.txt', { type: 'text/plain' })
      const attRes = await attachmentRepo.add(ws.id, { taskId: parent.id }, file)
      expect(attRes.ok).toBe(true)

      await timeRepo.log({
        workspaceId: ws.id,
        taskId: child.id,
        start: new Date('2026-12-10T10:00:00.000Z'),
        end: new Date('2026-12-10T10:25:00.000Z'),
      })
      expect((await taskRepo.get(child.id))?.actualDuration).toBe(25)

      await focusRepo.save({
        workspaceId: ws.id,
        taskId: parent.id,
        start: new Date('2026-12-10T11:00:00.000Z'),
        end: new Date('2026-12-10T11:20:00.000Z'),
        mode: 'pomodoro',
        plannedDuration: 25,
        focusedMinutes: 20,
        pomodoroCycle: 1,
        completed: true,
        interruptions: 0,
      })
      expect((await taskRepo.get(parent.id))?.actualDuration).toBe(20)

      // Filters, counts, metadataCounts
      expect((await taskRepo.list(ws.id, { search: 'parent' })).map((t) => t.id)).toEqual([parent.id])
      expect((await taskRepo.list(ws.id, { tags: ['deep'] })).map((t) => t.id)).toEqual([parent.id])
      expect(await taskRepo.allTags(ws.id)).toEqual(['code', 'deep'])

      const counts = await taskRepo.workspaceCounts(ws.id)
      expect(counts.blocked).toBe(1)
      expect(counts.open).toBe(3)

      const meta = await taskRepo.getMetadataCounts(ws.id)
      expect(meta.subtasks.get(parent.id)).toEqual({ total: 1, completed: 0 })
      expect(meta.attachments.get(parent.id)).toBe(1)

      // Remove + Restore (Undo)
      const impact = await taskRepo.remove(parent.id)
      expect(impact.tasks).toBe(2)
      expect(impact.attachments).toBe(1)
      expect(impact.timeEntries).toBe(2)
      expect((await taskRepo.get(dependent.id))?.dependencies).toEqual([])
      expect((await focusRepo.forWorkspace(ws.id))[0].taskId).toBeNull()

      await taskRepo.restore(impact.snapshot!)
      expect(await taskRepo.get(parent.id)).toBeDefined()
      expect(await taskRepo.get(child.id)).toBeDefined()
      expect((await taskRepo.get(dependent.id))?.dependencies).toEqual([parent.id])
      expect((await focusRepo.forWorkspace(ws.id))[0].taskId).toBe(parent.id)

      const restoredAtts = await attachmentRepo.forTask(parent.id)
      expect(restoredAtts).toHaveLength(1)
      const resolved = await attachmentRepo.resolveBlob(restoredAtts[0])
      expect(resolved.ok).toBe(true)
      if (resolved.ok) {
        expect(await readBlobText(resolved.blob)).toBe('task-blob-bytes')
      }

      // Status cascade & recurrence
      const recurring = await taskRepo.create(ws.id, {
        title: 'Daily Standup',
        status: 'planned',
        startDate: '2026-12-10T09:00:00.000Z',
        recurrence: {
          frequency: 'daily',
          interval: 1,
          weekDays: [],
          monthDay: null,
          until: null,
          count: 3,
          generated: 0,
        },
      })
      await taskRepo.setStatus(parent.id, 'completed')
      expect((await taskRepo.get(child.id))?.status).toBe('completed')

      await taskRepo.setStatus(recurring.id, 'completed')
      const allAfterRec = await taskRepo.allForWorkspace(ws.id)
      const nextRec = allAfterRec.find((t) => t.recurrenceSourceId === recurring.id)
      expect(nextRec).toBeDefined()
      expect(nextRec?.recurrence?.generated).toBe(1)

      // Duplicate & bulkUpdateSchedule
      const dup = await taskRepo.duplicate(parent.id)
      expect(dup?.title).toBe('Parent Task (copy)')
      await taskRepo.bulkUpdateSchedule([
        { id: dependent.id, startDate: '2026-12-12T08:00:00.000Z', status: 'planned' },
      ])
      expect((await taskRepo.get(dependent.id))?.status).toBe('planned')
    })

    it('supports goals, habits, time/focus, reviews, achievements, activity, and assistant repos', async () => {
      const ws = await workspaceRepo.create({ name: 'Domain WS' })
      const proj = await projectRepo.create(ws.id, { name: 'Goal Proj' })
      const habit = await habitRepo.create(ws.id, { title: 'Read', target: 2 })

      // Goals + financial transactions
      const goal = await goalRepo.create(ws.id, {
        title: 'Save',
        targetType: 'financial',
        targetAmount: 1000,
        currentAmount: 100,
      })
      await goalRepo.linkProject(goal.id, proj.id)
      await goalRepo.linkHabit(goal.id, habit.id)
      const afterDep = await goalRepo.addTransaction(goal.id, { type: 'deposit', amount: 250, note: 'Bonus' })
      expect(afterDep?.currentAmount).toBe(350)
      const txId = afterDep!.financialTransactions![0].id

      const afterEditDeposit = await goalRepo.updateFinancialTransaction(goal.id, txId, {
        amount: 400,
        note: 'Updated Bonus',
      })
      expect(afterEditDeposit?.currentAmount).toBe(500)
      expect(afterEditDeposit?.financialTransactions?.[0].note).toBe('Updated Bonus')

      const afterEditToWithdraw = await goalRepo.updateFinancialTransaction(goal.id, txId, {
        type: 'withdrawal',
        amount: 50,
      })
      expect(afterEditToWithdraw?.currentAmount).toBe(50)
      expect(afterEditToWithdraw?.financialTransactions?.[0].type).toBe('withdrawal')

      const afterDelTx = await goalRepo.deleteTransaction(goal.id, txId)
      expect(afterDelTx?.currentAmount).toBe(100)

      // Habits cycle / setCount / note / reorder / move
      expect(await habitRepo.cycle(ws.id, habit.id, '2026-12-10', 2)).toBe(1)
      expect(await habitRepo.cycle(ws.id, habit.id, '2026-12-10', 2)).toBe(2)
      expect(await habitRepo.cycle(ws.id, habit.id, '2026-12-10', 2)).toBe(0)
      await habitRepo.setCount(ws.id, habit.id, '2026-12-11', 2)
      await habitRepo.setEntryNote(ws.id, habit.id, '2026-12-11', 'Great session')
      expect((await habitRepo.entryFor(habit.id, '2026-12-11'))?.note).toBe('Great session')

      // Reviews & Achievements
      const daily = await reviewRepo.saveDaily(ws.id, '2026-12-10', {
        score: 85,
        completedTaskIds: [],
        incompleteTaskIds: [],
        selfRating: 4,
        wentWell: 'Focused well',
        blockers: '',
        improve: '',
        notes: '',
      })
      expect(daily.score).toBe(85)
      expect((await reviewRepo.dailyFor(ws.id, '2026-12-10'))?.wentWell).toBe('Focused well')

      await reviewRepo.saveWeekly(ws.id, '2026-12-07', {
        score: 88,
        completionRate: 0.9,
        focusMinutes: 180,
        bestDay: '2026-12-10',
        weakestDay: null,
        highlights: 'Shipped',
        challenges: '',
        nextWeekFocus: '',
        notes: '',
        aiAnalysis: null,
      })
      expect((await reviewRepo.weeklyFor(ws.id, '2026-12-07'))?.highlights).toBe('Shipped')

      const firstAch = await achievementRepo.award(ws.id, 'first_task', 1, 'First Task')
      const dupAch = await achievementRepo.award(ws.id, 'first_task', 1, 'First Task')
      expect(firstAch).not.toBeNull()
      expect(dupAch).toBeNull()
      const synced = await achievementRepo.syncUnlocked(ws.id, [
        { key: 'first_task', value: 1, title: 'First Task' },
        { key: 'streak_7', value: 7, title: '7 Day Streak' },
      ])
      expect(synced.map((a) => a.achievementKey)).toEqual(['streak_7'])

      // Activity & Assistant conversations
      await logActivity(ws.id, 'task_updated', 'workspace', ws.id, 'Custom activity')
      expect((await activityRepo.recent(ws.id, 10)).length).toBeGreaterThan(0)

      await assistantRepo.saveConversation({
        id: 'conv_fresh',
        workspaceId: ws.id,
        title: 'Fresh',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        webSearchEnabled: false,
        messages: [],
      })
      await assistantRepo.saveConversation({
        id: 'conv_expired',
        workspaceId: ws.id,
        title: 'Expired',
        createdAt: '2020-01-01T00:00:00.000Z',
        updatedAt: '2020-01-01T00:00:00.000Z',
        webSearchEnabled: false,
        messages: [],
      })
      const loadedConvs = await assistantRepo.loadConversations(ws.id)
      expect(loadedConvs.map((c) => c.id)).toEqual(['conv_fresh'])
    })

    it(
      'runs seed, snapshot, import/export, dbMaintenance, and AI services identically on both drivers',
      async () => {
      const demo = await seedDemoWorkspace('Demo Dual')
      const snapshot = await loadSnapshot(demo)
      expect(snapshot.projects.length).toBe(4)
      expect(snapshot.goals.length).toBe(2)
      expect(snapshot.habits.length).toBe(4)
      expect(snapshot.tasks.length).toBeGreaterThan(20)

      const summary = await queryWorkspaceData(demo.id)
      expect(summary.projects).toHaveLength(4)
      expect(summary.goals).toHaveLength(2)

      // Export & Import round-trip
      const file = new File(['attachment-content'], 'doc.txt', { type: 'text/plain' })
      await attachmentRepo.add(demo.id, { taskId: snapshot.tasks[0].id }, file)
      const bundle = await exportWorkspace(demo.id, { includeAttachments: true, includeActivity: true })
      const validated = validateBundle(JSON.parse(JSON.stringify(bundle)))
      expect(validated.valid).toBe(true)

      const imported = await importBundle(validated.bundle!, 'new_workspace')
      expect(imported.counts.projects).toBe(4)
      expect(imported.counts.tasks).toBe(snapshot.tasks.length)
      expect(imported.counts.attachments).toBe(1)

      // Diagnostics, optimization & local snapshot restore
      const diag = await diagnoseWorkspace(demo.id)
      expect(diag.healthScore).toBeGreaterThanOrEqual(90)
      const opt = await optimizeAndVacuumWorkspace(demo.id)
      expect(opt.removedOrphanHabitEntries).toBe(0)

      const snapMeta = await createLocalSnapshot(demo.id)
      expect((await listSnapshots(demo.id)).map((s) => s.id)).toContain(snapMeta.id)

      const rootTask = snapshot.tasks.find((t) => !t.parentTaskId)!
      await taskRepo.remove(rootTask.id)
      expect((await taskRepo.allForWorkspace(demo.id)).length).toBeLessThan(snapshot.tasks.length)

      expect(await restoreFromSnapshot(demo.id, snapMeta.id)).toBe(true)
      expect((await taskRepo.allForWorkspace(demo.id)).length).toBe(snapshot.tasks.length)

      await deleteSnapshot(demo.id, snapMeta.id)
      expect(await clearAllSnapshots(demo.id)).toBe(0)

      // AI actionExecutor + rollbackGranular
      const exec = await executeProposal(demo.id, {
        type: 'create_project_tasks',
        assumptions: [],
        project: { name: 'AI Project' },
        tasks: [{ title: 'AI Task', priority: 'medium', subtasks: [{ title: 'AI Subtask' }] }],
      })
      expect(exec.success).toBe(true)
      expect(exec.createdProjectId).toBeDefined()
      await rollbackGranular(exec.undoLog)
      expect(await projectRepo.get(exec.createdProjectId!)).toBeUndefined()

      await workspaceRepo.clearContent(demo.id)
      expect(await taskRepo.allForWorkspace(demo.id)).toHaveLength(0)
    },
    30_000,
    )
  },
)
