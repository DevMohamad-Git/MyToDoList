import crypto from 'node:crypto'
import { deleteBlob, deleteWorkspaceBlobs, openBlobReadStream, readBlob, writeBlob } from '../storage/blobs.mjs'
import { runTransaction } from './database.mjs'

function nowISO() {
  return new Date().toISOString()
}

function toDayKey(iso) {
  return String(iso || nowISO()).slice(0, 10)
}

function newId() {
  return crypto.randomUUID()
}

function parseJson(raw, fallback) {
  if (raw === null || raw === undefined || raw === '') return fallback
  try {
    return JSON.parse(raw)
  } catch {
    return fallback
  }
}

function stringifyJson(val, fallback) {
  return JSON.stringify(val !== undefined ? val : fallback)
}

function mapWorkspace(row) {
  if (!row) return null
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    color: row.color,
    icon: row.icon,
    isDemo: Boolean(row.isDemo),
    settings: parseJson(row.settings, {}),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

const PROJECT_TYPES_SET = new Set(['university', 'personal', 'client'])
const INSTALLMENT_STATUSES_SET = new Set(['pending', 'received'])
const EXPENSE_CATEGORIES_SET = new Set([
  'server_domain',
  'software_license',
  'outsourcing',
  'hardware_tools',
  'commute_misc',
])
const PROJECT_LINK_ICONS_SET = new Set([
  'github',
  'figma',
  'server',
  'telegram',
  'docs',
  'drive',
  'globe',
  'other',
])
const PROJECT_NOTE_TYPES_SET = new Set(['normal', 'decision'])

function normalizeSafeHttpUrl(raw) {
  const trimmed = String(raw ?? '').trim()
  if (!trimmed) {
    const err = new Error('URL is required')
    err.statusCode = 400
    throw err
  }
  const hasScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)
  const candidate = hasScheme ? trimmed : trimmed.startsWith('//') ? `https:${trimmed}` : `https://${trimmed}`
  let parsed
  try {
    parsed = new URL(candidate)
  } catch {
    const err = new Error('Invalid URL')
    err.statusCode = 400
    throw err
  }
  if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || !parsed.hostname) {
    const err = new Error('Only http and https URLs are allowed')
    err.statusCode = 400
    throw err
  }
  return parsed.href
}

function assertNonNegativeInt(raw, fieldName = 'amount') {
  const num = Number(raw)
  if (!Number.isSafeInteger(num) || num < 0) {
    const err = new Error(`${fieldName} must be a non-negative integer`)
    err.statusCode = 400
    throw err
  }
  return num
}

function mapProject(row) {
  if (!row) return null
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    name: row.name,
    description: row.description,
    color: row.color,
    icon: row.icon,
    status: row.status,
    priority: row.priority,
    startDate: row.startDate ?? null,
    deadline: row.deadline ?? null,
    manualProgress: row.manualProgress ?? null,
    tags: parseJson(row.tags, []),
    milestones: parseJson(row.milestones, []),
    projectType: PROJECT_TYPES_SET.has(row.projectType) ? row.projectType : 'personal',
    hasFinance: Boolean(row.hasFinance),
    contractAmount: row.contractAmount ?? null,
    clientName: row.clientName ?? '',
    clientContact: row.clientContact ?? '',
    order: Number(row.order ?? 0),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    completedAt: row.completedAt ?? null,
  }
}

function mapProjectInstallment(row) {
  if (!row) return null
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    projectId: row.projectId,
    title: row.title,
    amount: Number(row.amount ?? 0),
    dueDate: row.dueDate ?? null,
    status: INSTALLMENT_STATUSES_SET.has(row.status) ? row.status : 'pending',
    receivedAt: row.receivedAt ?? null,
    milestoneId: row.milestoneId ?? null,
    note: row.note ?? '',
    order: Number(row.order ?? 0),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

function mapProjectExpense(row) {
  if (!row) return null
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    projectId: row.projectId,
    amount: Number(row.amount ?? 0),
    date: row.date,
    description: row.description ?? '',
    category: EXPENSE_CATEGORIES_SET.has(row.category) ? row.category : 'commute_misc',
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

function mapProjectLink(row) {
  if (!row) return null
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    projectId: row.projectId,
    title: row.title,
    url: row.url,
    icon: PROJECT_LINK_ICONS_SET.has(row.icon) ? row.icon : 'globe',
    order: Number(row.order ?? 0),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

function mapProjectNote(row) {
  if (!row) return null
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    projectId: row.projectId,
    title: row.title,
    content: row.content ?? '',
    noteType: PROJECT_NOTE_TYPES_SET.has(row.noteType) ? row.noteType : 'normal',
    noteDate: row.noteDate,
    pinned: Boolean(row.pinned),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

function mapTask(row) {
  if (!row) return null
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    projectId: row.projectId ?? null,
    milestoneId: row.milestoneId ?? null,
    parentTaskId: row.parentTaskId ?? null,
    goalId: row.goalId ?? null,
    title: row.title,
    description: row.description,
    status: row.status,
    priority: row.priority,
    tags: parseJson(row.tags, []),
    startDate: row.startDate ?? null,
    dueDate: row.dueDate ?? null,
    estimatedDuration: row.estimatedDuration ?? null,
    actualDuration: Number(row.actualDuration ?? 0),
    manualProgress: row.manualProgress ?? null,
    scoreWeight: Number(row.scoreWeight ?? 1),
    recurrence: row.recurrence ? parseJson(row.recurrence, null) : null,
    dependencies: parseJson(row.dependencies, []),
    links: parseJson(row.links, []),
    notes: row.notes,
    order: Number(row.order ?? 0),
    archived: Boolean(row.archived),
    recurrenceSourceId: row.recurrenceSourceId ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    completedAt: row.completedAt ?? null,
  }
}

function mapAttachment(row) {
  if (!row) return null
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    taskId: row.taskId ?? null,
    projectId: row.projectId ?? null,
    filename: row.filename,
    mimeType: row.mimeType,
    size: Number(row.size ?? 0),
    storage: row.storage,
    blobKey: row.blobKey ?? null,
    filePath: row.filePath ?? null,
    clientVisible: Boolean(row.clientVisible),
    createdAt: row.createdAt,
  }
}

function mapTimeEntry(row) {
  if (!row) return null
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    taskId: row.taskId ?? null,
    projectId: row.projectId ?? null,
    startTime: row.startTime,
    endTime: row.endTime,
    duration: Number(row.duration ?? 0),
    sessionType: row.sessionType,
    note: row.note,
    day: row.day,
    createdAt: row.createdAt,
  }
}

function mapFocusSession(row) {
  if (!row) return null
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    taskId: row.taskId ?? null,
    projectId: row.projectId ?? null,
    startTime: row.startTime,
    endTime: row.endTime,
    duration: Number(row.duration ?? 0),
    mode: row.mode,
    pomodoroCycle: row.pomodoroCycle ?? null,
    plannedDuration: Number(row.plannedDuration ?? 25),
    completed: Boolean(row.completed),
    interruptions: Number(row.interruptions ?? 0),
    reflection: row.reflection ?? null,
    day: row.day,
    createdAt: row.createdAt,
  }
}

function mapGoal(row) {
  if (!row) return null
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    title: row.title,
    description: row.description,
    status: row.status,
    priority: row.priority,
    deadline: row.deadline ?? null,
    milestones: parseJson(row.milestones, []),
    linkedProjectIds: parseJson(row.linkedProjectIds, []),
    linkedHabitIds: parseJson(row.linkedHabitIds, []),
    targetType: row.targetType ?? 'standard',
    targetAmount: row.targetAmount ?? null,
    currentAmount: row.currentAmount ?? null,
    unit: row.unit ?? '',
    financialTransactions: parseJson(row.financialTransactions, []),
    manualProgress: row.manualProgress ?? null,
    notes: row.notes,
    color: row.color,
    order: Number(row.order ?? 0),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    achievedAt: row.achievedAt ?? null,
  }
}

function mapHabit(row) {
  if (!row) return null
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    title: row.title,
    description: row.description,
    frequency: row.frequency,
    target: Number(row.target ?? 1),
    unit: row.unit ?? '',
    weekDays: parseJson(row.weekDays, []),
    color: row.color,
    icon: row.icon,
    archived: Boolean(row.archived),
    order: Number(row.order ?? 0),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

function mapHabitEntry(row) {
  if (!row) return null
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    habitId: row.habitId,
    day: row.day,
    count: Number(row.count ?? 0),
    note: row.note,
    createdAt: row.createdAt,
  }
}

function mapDailyReview(row) {
  if (!row) return null
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    day: row.day,
    score: Number(row.score ?? 0),
    completedTaskIds: parseJson(row.completedTaskIds, []),
    incompleteTaskIds: parseJson(row.incompleteTaskIds, []),
    selfRating: row.selfRating ?? null,
    wentWell: row.wentWell,
    blockers: row.blockers,
    improve: row.improve,
    notes: row.notes,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

function mapWeeklyReview(row) {
  if (!row) return null
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    weekStart: row.weekStart,
    score: Number(row.score ?? 0),
    completionRate: Number(row.completionRate ?? 0),
    focusMinutes: Number(row.focusMinutes ?? 0),
    bestDay: row.bestDay ?? null,
    weakestDay: row.weakestDay ?? null,
    highlights: row.highlights,
    challenges: row.challenges,
    nextWeekFocus: row.nextWeekFocus,
    notes: row.notes,
    aiAnalysis: row.aiAnalysis ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

function mapAchievement(row) {
  if (!row) return null
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    achievementKey: row.achievementKey,
    earnedAt: row.earnedAt,
    value: Number(row.value ?? 0),
  }
}

function mapActivity(row) {
  if (!row) return null
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    type: row.type,
    entityKind: row.entityKind,
    entityId: row.entityId,
    summary: row.summary,
    meta: parseJson(row.meta, {}),
    createdAt: row.createdAt,
    day: row.day,
  }
}

/**
 * Create the SQLite-backed store covering all 16 FlowOS tables + blob disk files.
 */
export function createFlowStore(db, dataDir) {
  function insertActivity(workspaceId, type, entityKind, entityId, summary, meta = {}) {
    const createdAt = nowISO()
    const record = {
      id: newId(),
      workspaceId,
      type,
      entityKind,
      entityId,
      summary,
      meta,
      createdAt,
      day: toDayKey(createdAt),
    }
    db.prepare(
      `INSERT INTO activity (id, workspaceId, type, entityKind, entityId, summary, meta, createdAt, day)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      record.id,
      record.workspaceId,
      record.type,
      record.entityKind,
      record.entityId,
      record.summary,
      stringifyJson(record.meta, {}),
      record.createdAt,
      record.day,
    )
    return record
  }

  function recalculateTaskActualDuration(taskId) {
    if (!taskId) return
    const sumRow = db
      .prepare('SELECT COALESCE(SUM(duration), 0) AS total FROM timeEntries WHERE taskId = ?')
      .get(taskId)
    const total = Number(sumRow?.total ?? 0)
    db.prepare('UPDATE tasks SET actualDuration = ?, updatedAt = ? WHERE id = ?').run(total, nowISO(), taskId)
  }

  function collectTaskSubtreeIds(workspaceId, rootId) {
    const rows = db.prepare('SELECT id, parentTaskId FROM tasks WHERE workspaceId = ?').all(workspaceId)
    const byParent = new Map()
    for (const r of rows) {
      if (!r.parentTaskId) continue
      const list = byParent.get(r.parentTaskId) ?? []
      list.push(r.id)
      byParent.set(r.parentTaskId, list)
    }

    const collected = []
    const visited = new Set()
    const queue = [rootId]
    while (queue.length > 0) {
      const current = queue.shift()
      if (visited.has(current)) continue
      visited.add(current)
      collected.push(current)
      const children = byParent.get(current) ?? []
      for (const childId of children) queue.push(childId)
    }
    return collected
  }

  function deleteAttachmentsForTaskIds(taskIds) {
    if (taskIds.length === 0) return []
    const removed = []
    const selectAtt = db.prepare('SELECT id, workspaceId, blobKey FROM attachments WHERE taskId = ?')
    const delBlobRow = db.prepare('DELETE FROM blobs WHERE key = ? OR attachmentId = ?')
    const delAtt = db.prepare('DELETE FROM attachments WHERE id = ?')

    for (const tid of taskIds) {
      const atts = selectAtt.all(tid)
      for (const att of atts) {
        delBlobRow.run(att.blobKey ?? '', att.id)
        delAtt.run(att.id)
        removed.push({ id: att.id, workspaceId: att.workspaceId })
      }
    }
    return removed
  }

  const workspaces = {
    list() {
      return db.prepare('SELECT * FROM workspaces ORDER BY createdAt ASC').all().map(mapWorkspace)
    },
    get(id) {
      return mapWorkspace(db.prepare('SELECT * FROM workspaces WHERE id = ?').get(id))
    },
    create(input) {
      const now = nowISO()
      const ws = {
        id: input.id || newId(),
        name: input.name,
        description: input.description ?? '',
        color: input.color ?? '#3b82f6',
        icon: input.icon ?? 'briefcase',
        isDemo: Boolean(input.isDemo),
        settings: input.settings ?? {},
        createdAt: input.createdAt || now,
        updatedAt: input.updatedAt || now,
      }
      db.prepare(
        `INSERT INTO workspaces (id, name, description, color, icon, isDemo, settings, createdAt, updatedAt)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        ws.id,
        ws.name,
        ws.description,
        ws.color,
        ws.icon,
        ws.isDemo ? 1 : 0,
        stringifyJson(ws.settings, {}),
        ws.createdAt,
        ws.updatedAt,
      )
      return ws
    },
    update(id, patch) {
      const before = workspaces.get(id)
      if (!before) return null
      const next = {
        ...before,
        ...patch,
        id: before.id,
        updatedAt: nowISO(),
      }
      db.prepare(
        `UPDATE workspaces
         SET name = ?, description = ?, color = ?, icon = ?, isDemo = ?, settings = ?, updatedAt = ?
         WHERE id = ?`,
      ).run(
        next.name,
        next.description,
        next.color,
        next.icon,
        next.isDemo ? 1 : 0,
        stringifyJson(next.settings, {}),
        next.updatedAt,
        id,
      )
      return next
    },
    remove(id) {
      const existing = workspaces.get(id)
      if (!existing) return false

      runTransaction(db, () => {
        const snapPrefix = `snapshot_${id}_`
        const legacyKey = `snapshot_workspace_${id}`
        const convPrefix = `assistant_conv_${id}_`
        db.prepare('DELETE FROM meta WHERE key = ? OR key LIKE ? OR key LIKE ?').run(
          legacyKey,
          `${snapPrefix}%`,
          `${convPrefix}%`,
        )
        db.prepare('DELETE FROM workspaces WHERE id = ?').run(id)
      })
      deleteWorkspaceBlobs(dataDir, id)
      return true
    },
    stats(id) {
      const count = (table) =>
        Number(db.prepare(`SELECT COUNT(*) AS cnt FROM ${table} WHERE workspaceId = ?`).get(id)?.cnt ?? 0)
      return {
        projects: count('projects'),
        tasks: count('tasks'),
        goals: count('goals'),
        habits: count('habits'),
        attachments: count('attachments'),
        focusSessions: count('focusSessions'),
        timeEntries: count('timeEntries'),
      }
    },
  }

  const projects = {
    list(workspaceId, statuses) {
      const rows = db
        .prepare('SELECT * FROM projects WHERE workspaceId = ? ORDER BY "order" ASC, createdAt ASC')
        .all(workspaceId)
        .map(mapProject)
      if (statuses?.length) {
        const set = new Set(statuses)
        return rows.filter((p) => set.has(p.status))
      }
      return rows
    },
    get(id) {
      return mapProject(db.prepare('SELECT * FROM projects WHERE id = ?').get(id))
    },
    create(workspaceId, input) {
      const now = nowISO()
      const projectType = PROJECT_TYPES_SET.has(input.projectType) ? input.projectType : 'personal'
      const hasFinance = input.hasFinance !== undefined ? Boolean(input.hasFinance) : projectType === 'client'
      const project = {
        id: input.id || newId(),
        workspaceId,
        name: input.name,
        description: input.description ?? '',
        color: input.color ?? '#3b82f6',
        icon: input.icon ?? 'folder',
        status: input.status ?? 'active',
        priority: input.priority ?? 'medium',
        startDate: input.startDate ?? null,
        deadline: input.deadline ?? null,
        manualProgress: input.manualProgress ?? null,
        tags: input.tags ?? [],
        milestones: input.milestones ?? [],
        projectType,
        hasFinance,
        contractAmount:
          input.contractAmount !== undefined && input.contractAmount !== null
            ? Math.max(0, Math.round(Number(input.contractAmount)))
            : null,
        clientName: typeof input.clientName === 'string' ? input.clientName : '',
        clientContact: typeof input.clientContact === 'string' ? input.clientContact : '',
        order: input.order ?? 0,
        createdAt: input.createdAt || now,
        updatedAt: input.updatedAt || now,
        completedAt: input.completedAt ?? null,
      }
      runTransaction(db, () => {
        db.prepare(
          `INSERT INTO projects (
            id, workspaceId, name, description, color, icon, status, priority,
            startDate, deadline, manualProgress, tags, milestones,
            projectType, hasFinance, contractAmount, clientName, clientContact,
            "order", createdAt, updatedAt, completedAt
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          project.id,
          project.workspaceId,
          project.name,
          project.description,
          project.color,
          project.icon,
          project.status,
          project.priority,
          project.startDate,
          project.deadline,
          project.manualProgress,
          stringifyJson(project.tags, []),
          stringifyJson(project.milestones, []),
          project.projectType,
          project.hasFinance ? 1 : 0,
          project.contractAmount,
          project.clientName,
          project.clientContact,
          project.order,
          project.createdAt,
          project.updatedAt,
          project.completedAt,
        )
        insertActivity(workspaceId, 'project_created', 'project', project.id, `Created project “${project.name}”`)
      })
      return project
    },
    update(id, patch) {
      const before = projects.get(id)
      if (!before) return null
      const completing = patch.status === 'completed' && before.status !== 'completed'
      const nextType =
        patch.projectType !== undefined
          ? PROJECT_TYPES_SET.has(patch.projectType)
            ? patch.projectType
            : before.projectType
          : before.projectType
      const next = {
        ...before,
        ...patch,
        id: before.id,
        workspaceId: before.workspaceId,
        projectType: nextType,
        hasFinance: patch.hasFinance !== undefined ? Boolean(patch.hasFinance) : before.hasFinance,
        contractAmount:
          patch.contractAmount !== undefined
            ? patch.contractAmount === null
              ? null
              : Math.max(0, Math.round(Number(patch.contractAmount)))
            : before.contractAmount,
        clientName: patch.clientName !== undefined ? String(patch.clientName ?? '') : before.clientName,
        clientContact: patch.clientContact !== undefined ? String(patch.clientContact ?? '') : before.clientContact,
        completedAt: completing
          ? nowISO()
          : patch.status && patch.status !== 'completed'
            ? null
            : before.completedAt,
        updatedAt: nowISO(),
      }
      runTransaction(db, () => {
        db.prepare(
          `UPDATE projects
           SET name = ?, description = ?, color = ?, icon = ?, status = ?, priority = ?,
               startDate = ?, deadline = ?, manualProgress = ?, tags = ?, milestones = ?,
               projectType = ?, hasFinance = ?, contractAmount = ?, clientName = ?, clientContact = ?,
               "order" = ?, updatedAt = ?, completedAt = ?
           WHERE id = ?`,
        ).run(
          next.name,
          next.description,
          next.color,
          next.icon,
          next.status,
          next.priority,
          next.startDate,
          next.deadline,
          next.manualProgress,
          stringifyJson(next.tags, []),
          stringifyJson(next.milestones, []),
          next.projectType,
          next.hasFinance ? 1 : 0,
          next.contractAmount,
          next.clientName,
          next.clientContact,
          next.order,
          next.updatedAt,
          next.completedAt,
          id,
        )
        if (Array.isArray(patch.milestones)) {
          const nextMilestoneIds = new Set(
            (Array.isArray(next.milestones) ? next.milestones : []).map((m) => m?.id).filter(Boolean),
          )
          const instRows = db
            .prepare('SELECT id, milestoneId FROM projectInstallments WHERE projectId = ? AND milestoneId IS NOT NULL')
            .all(id)
          const clearStmt = db.prepare('UPDATE projectInstallments SET milestoneId = NULL, updatedAt = ? WHERE id = ?')
          for (const ir of instRows) {
            if (!nextMilestoneIds.has(ir.milestoneId)) {
              clearStmt.run(next.updatedAt, ir.id)
            }
          }
          const taskRows = db
            .prepare('SELECT id, milestoneId FROM tasks WHERE projectId = ? AND milestoneId IS NOT NULL')
            .all(id)
          const clearTaskStmt = db.prepare('UPDATE tasks SET milestoneId = NULL, updatedAt = ? WHERE id = ?')
          for (const tr of taskRows) {
            if (!nextMilestoneIds.has(tr.milestoneId)) {
              clearTaskStmt.run(next.updatedAt, tr.id)
            }
          }
        }
        insertActivity(
          next.workspaceId,
          completing ? 'project_completed' : 'project_updated',
          'project',
          id,
          completing ? `Completed project “${next.name}”` : `Updated project “${next.name}”`,
        )
      })
      return next
    },
    reorder(workspaceId, ids) {
      runTransaction(db, () => {
        const stmt = db.prepare('UPDATE projects SET "order" = ?, updatedAt = ? WHERE id = ? AND workspaceId = ?')
        const now = nowISO()
        for (let i = 0; i < ids.length; i++) {
          stmt.run(i, now, ids[i], workspaceId)
        }
      })
    },
    remove(id, options = 'detach') {
      const deleteTasks = typeof options === 'string' ? options === 'delete' : Boolean(options?.deleteTasks)
      const taskStrategy = deleteTasks ? 'delete' : 'detach'
      const project = projects.get(id)
      if (!project) return null

      let removedBlobs = []
      let summary = { tasks: 0, attachments: 0, timeEntries: 0, installments: 0, expenses: 0, links: 0, notes: 0 }

      runTransaction(db, () => {
        const projectTasks = db
          .prepare('SELECT id FROM tasks WHERE workspaceId = ? AND projectId = ?')
          .all(project.workspaceId, id)
        const rootTaskIds = projectTasks.map((t) => t.id)

        if (taskStrategy === 'delete') {
          const allTaskIds = []
          const seen = new Set()
          for (const rootTid of rootTaskIds) {
            for (const subId of collectTaskSubtreeIds(project.workspaceId, rootTid)) {
              if (!seen.has(subId)) {
                seen.add(subId)
                allTaskIds.push(subId)
              }
            }
          }

          removedBlobs = removedBlobs.concat(deleteAttachmentsForTaskIds(allTaskIds))

          const delTime = db.prepare('DELETE FROM timeEntries WHERE taskId = ?')
          const clearFocus = db.prepare('UPDATE focusSessions SET taskId = NULL WHERE taskId = ?')
          const delTask = db.prepare('DELETE FROM tasks WHERE id = ?')
          for (const tid of allTaskIds) {
            const tr = delTime.run(tid)
            summary.timeEntries += Number(tr.changes ?? 0)
            clearFocus.run(tid)
            delTask.run(tid)
          }

          // Clean up dependency edges on surviving tasks in the workspace.
          if (seen.size > 0) {
            const wsTasks = db.prepare('SELECT id, dependencies FROM tasks WHERE workspaceId = ?').all(project.workspaceId)
            const updateDeps = db.prepare('UPDATE tasks SET dependencies = ?, updatedAt = ? WHERE id = ?')
            const depUpdatedAt = nowISO()
            for (const row of wsTasks) {
              const deps = parseJson(row.dependencies, [])
              if (deps.some((d) => seen.has(d))) {
                updateDeps.run(
                  stringifyJson(
                    deps.filter((d) => !seen.has(d)),
                    [],
                  ),
                  depUpdatedAt,
                  row.id,
                )
              }
            }
          }

          summary.tasks = allTaskIds.length
        } else {
          db.prepare('UPDATE tasks SET projectId = NULL, milestoneId = NULL, updatedAt = ? WHERE workspaceId = ? AND projectId = ?').run(
            nowISO(),
            project.workspaceId,
            id,
          )
          summary.tasks = rootTaskIds.length
        }

        const projectAtts = db.prepare('SELECT id, workspaceId, blobKey FROM attachments WHERE projectId = ?').all(id)
        const delBlobRow = db.prepare('DELETE FROM blobs WHERE key = ? OR attachmentId = ?')
        const delAtt = db.prepare('DELETE FROM attachments WHERE id = ?')
        for (const att of projectAtts) {
          delBlobRow.run(att.blobKey ?? '', att.id)
          delAtt.run(att.id)
          removedBlobs.push({ id: att.id, workspaceId: att.workspaceId })
        }
        summary.attachments = removedBlobs.length

        db.prepare('UPDATE timeEntries SET projectId = NULL WHERE projectId = ?').run(id)
        db.prepare('UPDATE focusSessions SET projectId = NULL WHERE projectId = ?').run(id)

        const wsGoals = db.prepare('SELECT id, linkedProjectIds FROM goals WHERE workspaceId = ?').all(project.workspaceId)
        const updateGoal = db.prepare('UPDATE goals SET linkedProjectIds = ?, updatedAt = ? WHERE id = ?')
        for (const g of wsGoals) {
          const linked = parseJson(g.linkedProjectIds, [])
          if (linked.includes(id)) {
            updateGoal.run(
              stringifyJson(
                linked.filter((pid) => pid !== id),
                [],
              ),
              nowISO(),
              g.id,
            )
          }
        }

        const delInst = db.prepare('DELETE FROM projectInstallments WHERE projectId = ?').run(id)
        summary.installments = Number(delInst.changes ?? 0)
        const delExp = db.prepare('DELETE FROM projectExpenses WHERE projectId = ?').run(id)
        summary.expenses = Number(delExp.changes ?? 0)
        const delLinks = db.prepare('DELETE FROM projectLinks WHERE projectId = ?').run(id)
        summary.links = Number(delLinks.changes ?? 0)
        const delNotes = db.prepare('DELETE FROM projectNotes WHERE projectId = ?').run(id)
        summary.notes = Number(delNotes.changes ?? 0)

        db.prepare('DELETE FROM projects WHERE id = ?').run(id)
        insertActivity(
          project.workspaceId,
          'project_deleted',
          'project',
          id,
          `Deleted project “${project.name}” (${taskStrategy === 'delete' ? `${summary.tasks} task(s) deleted` : `${summary.tasks} task(s) moved to Inbox`})`,
        )
      })

      for (const blob of removedBlobs) {
        deleteBlob(dataDir, blob.workspaceId, blob.id)
      }
      return summary
    },
  }

  const projectInstallments = {
    listByWorkspace(workspaceId, filters = {}) {
      const clauses = ['workspaceId = ?']
      const params = [workspaceId]
      if (filters.status && INSTALLMENT_STATUSES_SET.has(filters.status)) {
        clauses.push('status = ?')
        params.push(filters.status)
      }
      if (filters.projectId) {
        clauses.push('projectId = ?')
        params.push(filters.projectId)
      }
      return db
        .prepare(
          `SELECT * FROM projectInstallments WHERE ${clauses.join(' AND ')} ORDER BY "order" ASC, createdAt ASC`,
        )
        .all(...params)
        .map(mapProjectInstallment)
    },
    listByProject(projectId) {
      return db
        .prepare('SELECT * FROM projectInstallments WHERE projectId = ? ORDER BY "order" ASC, createdAt ASC')
        .all(projectId)
        .map(mapProjectInstallment)
    },
    get(id) {
      return mapProjectInstallment(db.prepare('SELECT * FROM projectInstallments WHERE id = ?').get(id))
    },
    create(workspaceId, projectId, input) {
      const proj = projects.get(projectId)
      if (!proj || proj.workspaceId !== workspaceId) {
        const err = new Error('Project not found in workspace')
        err.statusCode = 404
        throw err
      }
      const now = nowISO()
      const amount = assertNonNegativeInt(input.amount ?? 0, 'amount')
      const status = INSTALLMENT_STATUSES_SET.has(input.status) ? input.status : 'pending'
      const receivedAt =
        status === 'received' ? (input.receivedAt ?? now) : (input.receivedAt ?? null)
      const validMilestoneIds = new Set((proj.milestones ?? []).map((m) => m.id))
      const milestoneId =
        input.milestoneId && validMilestoneIds.has(input.milestoneId) ? input.milestoneId : null
      const record = {
        id: input.id || newId(),
        workspaceId,
        projectId,
        title: String(input.title || '').trim(),
        amount,
        dueDate: input.dueDate ?? null,
        status,
        receivedAt,
        milestoneId,
        note: typeof input.note === 'string' ? input.note : '',
        order: Number(input.order ?? 0),
        createdAt: input.createdAt || now,
        updatedAt: input.updatedAt || now,
      }
      runTransaction(db, () => {
        db.prepare(
          `INSERT INTO projectInstallments (
            id, workspaceId, projectId, title, amount, dueDate, status, receivedAt, milestoneId, note, "order", createdAt, updatedAt
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          record.id,
          record.workspaceId,
          record.projectId,
          record.title,
          record.amount,
          record.dueDate,
          record.status,
          record.receivedAt,
          record.milestoneId,
          record.note,
          record.order,
          record.createdAt,
          record.updatedAt,
        )
        insertActivity(
          workspaceId,
          record.status === 'received' ? 'installment_received' : 'installment_added',
          'project',
          projectId,
          `ثبت قسط «${record.title}» (${record.amount})`,
          { installmentId: record.id, amount: record.amount, status: record.status },
        )
      })
      return record
    },
    update(id, patch) {
      const before = projectInstallments.get(id)
      if (!before) return null
      const amount =
        patch.amount !== undefined ? assertNonNegativeInt(patch.amount, 'amount') : before.amount
      const status =
        patch.status !== undefined && INSTALLMENT_STATUSES_SET.has(patch.status)
          ? patch.status
          : before.status
      let receivedAt = patch.receivedAt !== undefined ? patch.receivedAt : before.receivedAt
      if (status === 'received' && before.status !== 'received' && patch.receivedAt === undefined) {
        receivedAt = nowISO()
      } else if (status === 'pending' && patch.receivedAt === undefined) {
        receivedAt = null
      }
      let milestoneId = patch.milestoneId !== undefined ? (patch.milestoneId || null) : before.milestoneId
      if (milestoneId) {
        const proj = projects.get(before.projectId)
        const validMilestoneIds = new Set((proj?.milestones ?? []).map((m) => m.id))
        if (!validMilestoneIds.has(milestoneId)) milestoneId = null
      }
      const next = {
        ...before,
        ...patch,
        id: before.id,
        workspaceId: before.workspaceId,
        projectId: before.projectId,
        title: patch.title !== undefined ? String(patch.title).trim() : before.title,
        amount,
        dueDate: patch.dueDate !== undefined ? patch.dueDate : before.dueDate,
        status,
        receivedAt,
        milestoneId,
        note: patch.note !== undefined ? String(patch.note ?? '') : before.note,
        order: patch.order !== undefined ? Number(patch.order) : before.order,
        updatedAt: nowISO(),
      }
      runTransaction(db, () => {
        db.prepare(
          `UPDATE projectInstallments
           SET title = ?, amount = ?, dueDate = ?, status = ?, receivedAt = ?, milestoneId = ?, note = ?, "order" = ?, updatedAt = ?
           WHERE id = ?`,
        ).run(
          next.title,
          next.amount,
          next.dueDate,
          next.status,
          next.receivedAt,
          next.milestoneId,
          next.note,
          next.order,
          next.updatedAt,
          id,
        )
        const becomingReceived = before.status !== 'received' && next.status === 'received'
        insertActivity(
          next.workspaceId,
          becomingReceived ? 'installment_received' : 'project_updated',
          'project',
          next.projectId,
          becomingReceived
            ? `دریافت قسط «${next.title}» (${next.amount})`
            : `به‌روزرسانی قسط «${next.title}»`,
          { installmentId: id, amount: next.amount, status: next.status },
        )
      })
      return next
    },
    remove(id) {
      const before = projectInstallments.get(id)
      if (!before) return false
      runTransaction(db, () => {
        db.prepare('DELETE FROM projectInstallments WHERE id = ?').run(id)
        insertActivity(
          before.workspaceId,
          'project_updated',
          'project',
          before.projectId,
          `حذف قسط «${before.title}»`,
          { installmentId: id },
        )
      })
      return true
    },
  }

  const projectExpenses = {
    listByWorkspace(workspaceId, filters = {}) {
      const clauses = ['workspaceId = ?']
      const params = [workspaceId]
      if (filters.projectId) {
        clauses.push('projectId = ?')
        params.push(filters.projectId)
      }
      return db
        .prepare(`SELECT * FROM projectExpenses WHERE ${clauses.join(' AND ')} ORDER BY date DESC, createdAt DESC`)
        .all(...params)
        .map(mapProjectExpense)
    },
    listByProject(projectId) {
      return db
        .prepare('SELECT * FROM projectExpenses WHERE projectId = ? ORDER BY date DESC, createdAt DESC')
        .all(projectId)
        .map(mapProjectExpense)
    },
    get(id) {
      return mapProjectExpense(db.prepare('SELECT * FROM projectExpenses WHERE id = ?').get(id))
    },
    create(workspaceId, projectId, input) {
      const proj = projects.get(projectId)
      if (!proj || proj.workspaceId !== workspaceId) {
        const err = new Error('Project not found in workspace')
        err.statusCode = 404
        throw err
      }
      const now = nowISO()
      const amount = assertNonNegativeInt(input.amount ?? 0, 'amount')
      const category = EXPENSE_CATEGORIES_SET.has(input.category) ? input.category : 'commute_misc'
      const record = {
        id: input.id || newId(),
        workspaceId,
        projectId,
        amount,
        date: input.date || now,
        description: typeof input.description === 'string' ? input.description : '',
        category,
        createdAt: input.createdAt || now,
        updatedAt: input.updatedAt || now,
      }
      runTransaction(db, () => {
        db.prepare(
          `INSERT INTO projectExpenses (
            id, workspaceId, projectId, amount, date, description, category, createdAt, updatedAt
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          record.id,
          record.workspaceId,
          record.projectId,
          record.amount,
          record.date,
          record.description,
          record.category,
          record.createdAt,
          record.updatedAt,
        )
        insertActivity(
          workspaceId,
          'expense_added',
          'project',
          projectId,
          `ثبت هزینه «${record.description || record.category}» (${record.amount})`,
          { expenseId: record.id, amount: record.amount, category: record.category },
        )
      })
      return record
    },
    update(id, patch) {
      const before = projectExpenses.get(id)
      if (!before) return null
      const amount =
        patch.amount !== undefined ? assertNonNegativeInt(patch.amount, 'amount') : before.amount
      const category =
        patch.category !== undefined && EXPENSE_CATEGORIES_SET.has(patch.category)
          ? patch.category
          : before.category
      const next = {
        ...before,
        ...patch,
        id: before.id,
        workspaceId: before.workspaceId,
        projectId: before.projectId,
        amount,
        date: patch.date !== undefined ? patch.date : before.date,
        description: patch.description !== undefined ? String(patch.description ?? '') : before.description,
        category,
        updatedAt: nowISO(),
      }
      runTransaction(db, () => {
        db.prepare(
          `UPDATE projectExpenses
           SET amount = ?, date = ?, description = ?, category = ?, updatedAt = ?
           WHERE id = ?`,
        ).run(next.amount, next.date, next.description, next.category, next.updatedAt, id)
        insertActivity(
          next.workspaceId,
          'project_updated',
          'project',
          next.projectId,
          `به‌روزرسانی هزینه «${next.description || next.category}»`,
          { expenseId: id, amount: next.amount },
        )
      })
      return next
    },
    remove(id) {
      const before = projectExpenses.get(id)
      if (!before) return false
      runTransaction(db, () => {
        db.prepare('DELETE FROM projectExpenses WHERE id = ?').run(id)
        insertActivity(
          before.workspaceId,
          'project_updated',
          'project',
          before.projectId,
          `حذف هزینه «${before.description || before.category}»`,
          { expenseId: id },
        )
      })
      return true
    },
  }

  const projectLinks = {
    listByWorkspace(workspaceId, filters = {}) {
      const clauses = ['workspaceId = ?']
      const params = [workspaceId]
      if (filters.projectId) {
        clauses.push('projectId = ?')
        params.push(filters.projectId)
      }
      return db
        .prepare(`SELECT * FROM projectLinks WHERE ${clauses.join(' AND ')} ORDER BY "order" ASC, createdAt ASC`)
        .all(...params)
        .map(mapProjectLink)
    },
    listByProject(projectId) {
      return db
        .prepare('SELECT * FROM projectLinks WHERE projectId = ? ORDER BY "order" ASC, createdAt ASC')
        .all(projectId)
        .map(mapProjectLink)
    },
    get(id) {
      return mapProjectLink(db.prepare('SELECT * FROM projectLinks WHERE id = ?').get(id))
    },
    create(workspaceId, projectId, input) {
      const proj = projects.get(projectId)
      if (!proj || proj.workspaceId !== workspaceId) {
        const err = new Error('Project not found in workspace')
        err.statusCode = 404
        throw err
      }
      const now = nowISO()
      const safeUrl = normalizeSafeHttpUrl(input.url)
      const icon = PROJECT_LINK_ICONS_SET.has(input.icon) ? input.icon : 'globe'
      const maxOrderRow = db
        .prepare('SELECT COALESCE(MAX("order"), -1) AS m FROM projectLinks WHERE projectId = ?')
        .get(projectId)
      const record = {
        id: input.id || newId(),
        workspaceId,
        projectId,
        title: String(input.title ?? '').trim() || new URL(safeUrl).hostname,
        url: safeUrl,
        icon,
        order: input.order !== undefined ? Number(input.order) : Number(maxOrderRow?.m ?? -1) + 1,
        createdAt: input.createdAt || now,
        updatedAt: input.updatedAt || now,
      }
      runTransaction(db, () => {
        db.prepare(
          `INSERT INTO projectLinks (
            id, workspaceId, projectId, title, url, icon, "order", createdAt, updatedAt
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          record.id,
          record.workspaceId,
          record.projectId,
          record.title,
          record.url,
          record.icon,
          record.order,
          record.createdAt,
          record.updatedAt,
        )
        insertActivity(
          workspaceId,
          'project_link_added',
          'project',
          projectId,
          `افزودن لینک «${record.title}»`,
          { linkId: record.id, title: record.title, icon: record.icon },
        )
      })
      return record
    },
    update(id, patch) {
      const before = projectLinks.get(id)
      if (!before) return null
      const url = patch.url !== undefined ? normalizeSafeHttpUrl(patch.url) : before.url
      const icon = patch.icon !== undefined && PROJECT_LINK_ICONS_SET.has(patch.icon) ? patch.icon : before.icon
      const next = {
        ...before,
        ...patch,
        id: before.id,
        workspaceId: before.workspaceId,
        projectId: before.projectId,
        title: patch.title !== undefined ? String(patch.title ?? '').trim() || before.title : before.title,
        url,
        icon,
        order: patch.order !== undefined ? Number(patch.order) : before.order,
        updatedAt: nowISO(),
      }
      runTransaction(db, () => {
        db.prepare(
          `UPDATE projectLinks
           SET title = ?, url = ?, icon = ?, "order" = ?, updatedAt = ?
           WHERE id = ?`,
        ).run(next.title, next.url, next.icon, next.order, next.updatedAt, id)
        insertActivity(
          next.workspaceId,
          'project_updated',
          'project',
          next.projectId,
          `به‌روزرسانی لینک «${next.title}»`,
          { linkId: id },
        )
      })
      return next
    },
    remove(id) {
      const before = projectLinks.get(id)
      if (!before) return false
      runTransaction(db, () => {
        db.prepare('DELETE FROM projectLinks WHERE id = ?').run(id)
        insertActivity(
          before.workspaceId,
          'project_updated',
          'project',
          before.projectId,
          `حذف لینک «${before.title}»`,
          { linkId: id },
        )
      })
      return true
    },
  }

  const projectNotes = {
    listByWorkspace(workspaceId, filters = {}) {
      const clauses = ['workspaceId = ?']
      const params = [workspaceId]
      if (filters.projectId) {
        clauses.push('projectId = ?')
        params.push(filters.projectId)
      }
      if (filters.noteType && PROJECT_NOTE_TYPES_SET.has(filters.noteType)) {
        clauses.push('noteType = ?')
        params.push(filters.noteType)
      }
      return db
        .prepare(`SELECT * FROM projectNotes WHERE ${clauses.join(' AND ')} ORDER BY pinned DESC, noteDate DESC, updatedAt DESC`)
        .all(...params)
        .map(mapProjectNote)
    },
    listByProject(projectId) {
      return db
        .prepare('SELECT * FROM projectNotes WHERE projectId = ? ORDER BY pinned DESC, noteDate DESC, updatedAt DESC')
        .all(projectId)
        .map(mapProjectNote)
    },
    get(id) {
      return mapProjectNote(db.prepare('SELECT * FROM projectNotes WHERE id = ?').get(id))
    },
    create(workspaceId, projectId, input) {
      const proj = projects.get(projectId)
      if (!proj || proj.workspaceId !== workspaceId) {
        const err = new Error('Project not found in workspace')
        err.statusCode = 404
        throw err
      }
      const now = nowISO()
      const noteType = PROJECT_NOTE_TYPES_SET.has(input.noteType) ? input.noteType : 'normal'
      const record = {
        id: input.id || newId(),
        workspaceId,
        projectId,
        title: String(input.title ?? '').trim() || 'یادداشت',
        content: typeof input.content === 'string' ? input.content : '',
        noteType,
        noteDate: input.noteDate || now,
        pinned: Boolean(input.pinned),
        createdAt: input.createdAt || now,
        updatedAt: input.updatedAt || now,
      }
      runTransaction(db, () => {
        db.prepare(
          `INSERT INTO projectNotes (
            id, workspaceId, projectId, title, content, noteType, noteDate, pinned, createdAt, updatedAt
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          record.id,
          record.workspaceId,
          record.projectId,
          record.title,
          record.content,
          record.noteType,
          record.noteDate,
          record.pinned ? 1 : 0,
          record.createdAt,
          record.updatedAt,
        )
        insertActivity(
          workspaceId,
          'project_note_added',
          'project',
          projectId,
          `ثبت ${record.noteType === 'decision' ? 'تصمیم و توافق' : 'یادداشت'} «${record.title}»`,
          { noteId: record.id, noteType: record.noteType },
        )
      })
      return record
    },
    update(id, patch) {
      const before = projectNotes.get(id)
      if (!before) return null
      const noteType =
        patch.noteType !== undefined && PROJECT_NOTE_TYPES_SET.has(patch.noteType)
          ? patch.noteType
          : before.noteType
      const next = {
        ...before,
        ...patch,
        id: before.id,
        workspaceId: before.workspaceId,
        projectId: before.projectId,
        title: patch.title !== undefined ? String(patch.title ?? '').trim() || before.title : before.title,
        content: patch.content !== undefined ? String(patch.content ?? '') : before.content,
        noteType,
        noteDate: patch.noteDate !== undefined ? patch.noteDate : before.noteDate,
        pinned: patch.pinned !== undefined ? Boolean(patch.pinned) : before.pinned,
        updatedAt: nowISO(),
      }
      runTransaction(db, () => {
        db.prepare(
          `UPDATE projectNotes
           SET title = ?, content = ?, noteType = ?, noteDate = ?, pinned = ?, updatedAt = ?
           WHERE id = ?`,
        ).run(
          next.title,
          next.content,
          next.noteType,
          next.noteDate,
          next.pinned ? 1 : 0,
          next.updatedAt,
          id,
        )
        insertActivity(
          next.workspaceId,
          'project_updated',
          'project',
          next.projectId,
          `به‌روزرسانی یادداشت «${next.title}»`,
          { noteId: id, noteType: next.noteType },
        )
      })
      return next
    },
    remove(id) {
      const before = projectNotes.get(id)
      if (!before) return false
      runTransaction(db, () => {
        db.prepare('DELETE FROM projectNotes WHERE id = ?').run(id)
        insertActivity(
          before.workspaceId,
          'project_updated',
          'project',
          before.projectId,
          `حذف یادداشت «${before.title}»`,
          { noteId: id },
        )
      })
      return true
    },
  }

  const tasks = {
    list(workspaceId, filters = {}) {
      const clauses = ['workspaceId = ?']
      const params = [workspaceId]
      if (filters.status) {
        clauses.push('status = ?')
        params.push(filters.status)
      }
      if (filters.projectId) {
        clauses.push('projectId = ?')
        params.push(filters.projectId)
      }
      if (filters.milestoneId !== undefined) {
        if (filters.milestoneId === null || filters.milestoneId === 'null') {
          clauses.push('milestoneId IS NULL')
        } else {
          clauses.push('milestoneId = ?')
          params.push(filters.milestoneId)
        }
      }
      if (filters.goalId) {
        clauses.push('goalId = ?')
        params.push(filters.goalId)
      }
      if (filters.parentTaskId !== undefined) {
        if (filters.parentTaskId === null || filters.parentTaskId === 'null') {
          clauses.push('parentTaskId IS NULL')
        } else {
          clauses.push('parentTaskId = ?')
          params.push(filters.parentTaskId)
        }
      }
      if (filters.archived !== undefined) {
        clauses.push('archived = ?')
        params.push(filters.archived ? 1 : 0)
      }
      const sql = `SELECT * FROM tasks WHERE ${clauses.join(' AND ')} ORDER BY "order" ASC, createdAt ASC`
      return db.prepare(sql).all(...params).map(mapTask)
    },
    get(id) {
      return mapTask(db.prepare('SELECT * FROM tasks WHERE id = ?').get(id))
    },
    create(workspaceId, input) {
      const now = nowISO()
      const task = {
        id: input.id || newId(),
        workspaceId,
        projectId: input.projectId ?? null,
        milestoneId: input.milestoneId ?? null,
        parentTaskId: input.parentTaskId ?? null,
        goalId: input.goalId ?? null,
        title: input.title,
        description: input.description ?? '',
        status: input.status ?? 'inbox',
        priority: input.priority ?? 'medium',
        tags: input.tags ?? [],
        startDate: input.startDate ?? null,
        dueDate: input.dueDate ?? null,
        estimatedDuration: input.estimatedDuration ?? null,
        actualDuration: input.actualDuration ?? 0,
        manualProgress: input.manualProgress ?? null,
        scoreWeight: input.scoreWeight ?? 1,
        recurrence: input.recurrence ?? null,
        dependencies: input.dependencies ?? [],
        links: input.links ?? [],
        notes: input.notes ?? '',
        order: input.order ?? 0,
        archived: Boolean(input.archived),
        recurrenceSourceId: input.recurrenceSourceId ?? null,
        createdAt: input.createdAt || now,
        updatedAt: input.updatedAt || now,
        completedAt: input.completedAt ?? null,
      }
      runTransaction(db, () => {
        db.prepare(
          `INSERT INTO tasks (
            id, workspaceId, projectId, milestoneId, parentTaskId, goalId, title, description, status, priority,
            tags, startDate, dueDate, estimatedDuration, actualDuration, manualProgress, scoreWeight,
            recurrence, dependencies, links, notes, "order", archived, recurrenceSourceId,
            createdAt, updatedAt, completedAt
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          task.id,
          task.workspaceId,
          task.projectId,
          task.milestoneId,
          task.parentTaskId,
          task.goalId,
          task.title,
          task.description,
          task.status,
          task.priority,
          stringifyJson(task.tags, []),
          task.startDate,
          task.dueDate,
          task.estimatedDuration,
          task.actualDuration,
          task.manualProgress,
          task.scoreWeight,
          task.recurrence ? stringifyJson(task.recurrence, null) : null,
          stringifyJson(task.dependencies, []),
          stringifyJson(task.links, []),
          task.notes,
          task.order,
          task.archived ? 1 : 0,
          task.recurrenceSourceId,
          task.createdAt,
          task.updatedAt,
          task.completedAt,
        )
        insertActivity(
          workspaceId,
          task.parentTaskId ? 'subtask_created' : 'task_created',
          'task',
          task.id,
          `Created ${task.parentTaskId ? 'subtask' : 'task'} “${task.title}”`,
          { priority: task.priority, projectId: task.projectId },
        )
      })
      return task
    },
    update(id, patch) {
      const before = tasks.get(id)
      if (!before) return null
      const next = {
        ...before,
        ...patch,
        id: before.id,
        workspaceId: before.workspaceId,
        updatedAt: nowISO(),
      }
      if (patch.projectId !== undefined && patch.projectId !== before.projectId && patch.milestoneId === undefined) {
        next.milestoneId = null
      }
      if (!next.projectId) {
        next.milestoneId = null
      }
      if (patch.status !== undefined) {
        if (patch.status === 'completed' && !next.completedAt) {
          next.completedAt = nowISO()
        } else if (patch.status !== 'completed' && patch.completedAt === undefined) {
          next.completedAt = null
        }
      }

      runTransaction(db, () => {
        db.prepare(
          `UPDATE tasks
           SET projectId = ?, milestoneId = ?, parentTaskId = ?, goalId = ?, title = ?, description = ?, status = ?, priority = ?,
               tags = ?, startDate = ?, dueDate = ?, estimatedDuration = ?, actualDuration = ?, manualProgress = ?,
               scoreWeight = ?, recurrence = ?, dependencies = ?, links = ?, notes = ?, "order" = ?, archived = ?,
               recurrenceSourceId = ?, updatedAt = ?, completedAt = ?
           WHERE id = ?`,
        ).run(
          next.projectId,
          next.milestoneId ?? null,
          next.parentTaskId,
          next.goalId,
          next.title,
          next.description,
          next.status,
          next.priority,
          stringifyJson(next.tags, []),
          next.startDate,
          next.dueDate,
          next.estimatedDuration,
          next.actualDuration,
          next.manualProgress,
          next.scoreWeight,
          next.recurrence ? stringifyJson(next.recurrence, null) : null,
          stringifyJson(next.dependencies, []),
          stringifyJson(next.links, []),
          next.notes,
          next.order,
          next.archived ? 1 : 0,
          next.recurrenceSourceId,
          next.updatedAt,
          next.completedAt,
          id,
        )

        if (patch.status === 'completed' && before.status !== 'completed') {
          insertActivity(next.workspaceId, 'task_completed', 'task', id, `Completed “${next.title}”`, {
            priority: next.priority,
          })
        } else if (patch.startDate !== undefined && patch.startDate !== before.startDate) {
          insertActivity(
            next.workspaceId,
            'task_rescheduled',
            'task',
            id,
            patch.startDate
              ? `Scheduled “${next.title}” for ${toDayKey(patch.startDate)}`
              : `Unscheduled “${next.title}”`,
            { from: before.startDate, to: patch.startDate },
          )
        } else if (patch.dueDate !== undefined && patch.dueDate !== before.dueDate) {
          insertActivity(
            next.workspaceId,
            'task_deadline_changed',
            'task',
            id,
            patch.dueDate
              ? `Deadline for “${next.title}” set to ${toDayKey(patch.dueDate)}`
              : `Deadline removed from “${next.title}”`,
            { from: before.dueDate, to: patch.dueDate },
          )
        } else if (patch.archived !== undefined && patch.archived !== before.archived) {
          insertActivity(
            next.workspaceId,
            'task_archived',
            'task',
            id,
            `${patch.archived ? 'Archived' : 'Restored'} “${next.title}”`,
          )
        } else {
          insertActivity(next.workspaceId, 'task_updated', 'task', id, `Updated “${next.title}”`)
        }
      })
      return next
    },
    bulkUpdateSchedule(workspaceId, patches) {
      if (!Array.isArray(patches) || patches.length === 0) return []
      return runTransaction(db, () => {
        const now = nowISO()
        const updated = []
        for (const p of patches) {
          const before = tasks.get(p.id)
          if (!before || before.workspaceId !== workspaceId) continue
          const nextStart = p.startDate !== undefined ? p.startDate : before.startDate
          const nextStatus = p.status !== undefined ? p.status : before.status
          const nextEst = p.estimatedDuration !== undefined ? p.estimatedDuration : before.estimatedDuration
          db.prepare('UPDATE tasks SET startDate = ?, status = ?, estimatedDuration = ?, updatedAt = ? WHERE id = ?').run(
            nextStart,
            nextStatus,
            nextEst,
            now,
            p.id,
          )
          if (p.startDate !== undefined && p.startDate !== before.startDate) {
            insertActivity(
              workspaceId,
              'task_rescheduled',
              'task',
              p.id,
              p.startDate ? `Scheduled “${before.title}” for ${toDayKey(p.startDate)}` : `Unscheduled “${before.title}”`,
              { from: before.startDate, to: p.startDate },
            )
          }
          updated.push({ ...before, startDate: nextStart, status: nextStatus, estimatedDuration: nextEst, updatedAt: now })
        }
        return updated
      })
    },
    remove(id) {
      const root = tasks.get(id)
      if (!root) return null

      let removedBlobs = []
      let summary = { tasks: 0, attachments: 0, timeEntries: 0, deletedIds: [] }

      runTransaction(db, () => {
        const ids = collectTaskSubtreeIds(root.workspaceId, id)
        const idSet = new Set(ids)
        removedBlobs = deleteAttachmentsForTaskIds(ids)

        const delTime = db.prepare('DELETE FROM timeEntries WHERE taskId = ?')
        const clearFocus = db.prepare('UPDATE focusSessions SET taskId = NULL WHERE taskId = ?')
        const delTask = db.prepare('DELETE FROM tasks WHERE id = ?')

        for (const tid of ids) {
          const tr = delTime.run(tid)
          summary.timeEntries += Number(tr.changes ?? 0)
          clearFocus.run(tid)
          delTask.run(tid)
        }

        const wsTasks = db.prepare('SELECT id, dependencies FROM tasks WHERE workspaceId = ?').all(root.workspaceId)
        const updateDeps = db.prepare('UPDATE tasks SET dependencies = ?, updatedAt = ? WHERE id = ?')
        for (const row of wsTasks) {
          const deps = parseJson(row.dependencies, [])
          if (deps.some((d) => idSet.has(d))) {
            updateDeps.run(
              stringifyJson(
                deps.filter((d) => !idSet.has(d)),
                [],
              ),
              nowISO(),
              row.id,
            )
          }
        }

        insertActivity(
          root.workspaceId,
          'task_deleted',
          'task',
          id,
          `Deleted “${root.title}”${ids.length > 1 ? ` and ${ids.length - 1} subtask(s)` : ''}`,
        )

        summary.tasks = ids.length
        summary.attachments = removedBlobs.length
        summary.deletedIds = ids
      })

      for (const blob of removedBlobs) {
        deleteBlob(dataDir, blob.workspaceId, blob.id)
      }
      return summary
    },
  }

  const attachments = {
    list(workspaceId, filters = {}) {
      const clauses = ['workspaceId = ?']
      const params = [workspaceId]
      if (filters.taskId) {
        clauses.push('taskId = ?')
        params.push(filters.taskId)
      }
      if (filters.projectId) {
        clauses.push('projectId = ?')
        params.push(filters.projectId)
      }
      return db
        .prepare(`SELECT * FROM attachments WHERE ${clauses.join(' AND ')} ORDER BY createdAt ASC`)
        .all(...params)
        .map(mapAttachment)
    },
    get(id) {
      return mapAttachment(db.prepare('SELECT * FROM attachments WHERE id = ?').get(id))
    },
    createWithBlob(workspaceId, { id, taskId = null, projectId = null, filename, mimeType, clientVisible = false, buffer }) {
      const attachmentId = id || newId()
      const blobKey = `blob-${attachmentId}`
      const createdAt = nowISO()

      const written = writeBlob(dataDir, workspaceId, attachmentId, buffer)
      const record = {
        id: attachmentId,
        workspaceId,
        taskId: taskId ?? null,
        projectId: projectId ?? null,
        filename: filename || 'attachment.bin',
        mimeType: mimeType || 'application/octet-stream',
        size: written.size,
        storage: 'filesystem',
        blobKey,
        filePath: written.relativePath,
        clientVisible: Boolean(clientVisible),
        createdAt,
      }

      try {
        runTransaction(db, () => {
          db.prepare(
            `INSERT INTO attachments (
              id, workspaceId, taskId, projectId, filename, mimeType, size, storage, blobKey, filePath, clientVisible, createdAt
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          ).run(
            record.id,
            record.workspaceId,
            record.taskId,
            record.projectId,
            record.filename,
            record.mimeType,
            record.size,
            record.storage,
            record.blobKey,
            record.filePath,
            record.clientVisible ? 1 : 0,
            record.createdAt,
          )
          db.prepare(
            `INSERT INTO blobs (key, workspaceId, attachmentId, filePath, mimeType, size, createdAt)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
          ).run(blobKey, workspaceId, record.id, written.relativePath, record.mimeType, record.size, createdAt)

          insertActivity(
            workspaceId,
            'attachment_added',
            record.taskId ? 'task' : 'project',
            record.taskId ?? record.projectId ?? record.id,
            `Attached “${record.filename}”`,
            { size: record.size, storage: record.storage },
          )
        })
      } catch (err) {
        deleteBlob(dataDir, workspaceId, attachmentId)
        throw err
      }

      return record
    },
    readContent(id) {
      const att = attachments.get(id)
      if (!att) return null
      const buffer = readBlob(dataDir, att.workspaceId, att.id)
      if (!buffer) return null
      return { attachment: att, buffer }
    },
    async openContentStream(id) {
      const att = attachments.get(id)
      if (!att) return null
      const blob = await openBlobReadStream(dataDir, att.workspaceId, att.id)
      if (!blob) return null
      return { attachment: att, ...blob }
    },
    update(id, patch = {}) {
      const existing = attachments.get(id)
      if (!existing) return null
      const nextFilename =
        typeof patch.filename === 'string' && patch.filename.trim().length > 0
          ? patch.filename.trim()
          : existing.filename
      const nextClientVisible =
        typeof patch.clientVisible === 'boolean' ? patch.clientVisible : Boolean(existing.clientVisible)
      db.prepare('UPDATE attachments SET filename = ?, clientVisible = ? WHERE id = ?').run(
        nextFilename,
        nextClientVisible ? 1 : 0,
        id,
      )
      return attachments.get(id)
    },
    remove(id) {
      const att = attachments.get(id)
      if (!att) return false
      runTransaction(db, () => {
        db.prepare('DELETE FROM blobs WHERE key = ? OR attachmentId = ?').run(att.blobKey ?? '', id)
        db.prepare('DELETE FROM attachments WHERE id = ?').run(id)
        insertActivity(
          att.workspaceId,
          'attachment_removed',
          att.taskId ? 'task' : 'project',
          att.taskId ?? att.projectId ?? id,
          `Removed attachment “${att.filename}”`,
        )
      })
      deleteBlob(dataDir, att.workspaceId, att.id)
      return true
    },
  }

  const timeEntries = {
    list(workspaceId, filters = {}) {
      const clauses = ['workspaceId = ?']
      const params = [workspaceId]
      if (filters.taskId) {
        clauses.push('taskId = ?')
        params.push(filters.taskId)
      }
      if (filters.day) {
        clauses.push('day = ?')
        params.push(filters.day)
      }
      if (filters.startDay && filters.endDay) {
        clauses.push('day >= ? AND day <= ?')
        params.push(filters.startDay, filters.endDay)
      }
      return db
        .prepare(`SELECT * FROM timeEntries WHERE ${clauses.join(' AND ')} ORDER BY startTime ASC`)
        .all(...params)
        .map(mapTimeEntry)
    },
    get(id) {
      return mapTimeEntry(db.prepare('SELECT * FROM timeEntries WHERE id = ?').get(id))
    },
    create(workspaceId, input) {
      const now = nowISO()
      const startTime = input.startTime || now
      const endTime = input.endTime || startTime
      const duration =
        input.duration !== undefined
          ? Number(input.duration)
          : Math.max(0, Math.round((new Date(endTime).getTime() - new Date(startTime).getTime()) / 60_000))

      const entry = {
        id: input.id || newId(),
        workspaceId,
        taskId: input.taskId ?? null,
        projectId: input.projectId ?? null,
        startTime,
        endTime,
        duration,
        sessionType: input.sessionType ?? 'focus',
        note: input.note ?? '',
        day: input.day || toDayKey(startTime),
        createdAt: input.createdAt || now,
      }

      runTransaction(db, () => {
        if (!entry.projectId && entry.taskId) {
          const t = tasks.get(entry.taskId)
          if (t) entry.projectId = t.projectId
        }
        db.prepare(
          `INSERT INTO timeEntries (id, workspaceId, taskId, projectId, startTime, endTime, duration, sessionType, note, day, createdAt)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          entry.id,
          entry.workspaceId,
          entry.taskId,
          entry.projectId,
          entry.startTime,
          entry.endTime,
          entry.duration,
          entry.sessionType,
          entry.note,
          entry.day,
          entry.createdAt,
        )
        if (entry.taskId) recalculateTaskActualDuration(entry.taskId)
        insertActivity(
          workspaceId,
          'time_logged',
          'task',
          entry.taskId ?? entry.id,
          `Logged ${entry.duration}m of work`,
          { duration: entry.duration, sessionType: entry.sessionType },
        )
      })
      return entry
    },
    update(id, patch) {
      const before = timeEntries.get(id)
      if (!before) return null
      const next = { ...before, ...patch, id: before.id, workspaceId: before.workspaceId }
      if (patch.startTime || patch.endTime) {
        if (patch.duration === undefined) {
          next.duration = Math.max(
            0,
            Math.round((new Date(next.endTime).getTime() - new Date(next.startTime).getTime()) / 60_000),
          )
        }
        next.day = toDayKey(next.startTime)
      }
      runTransaction(db, () => {
        db.prepare(
          `UPDATE timeEntries
           SET taskId = ?, projectId = ?, startTime = ?, endTime = ?, duration = ?, sessionType = ?, note = ?, day = ?
           WHERE id = ?`,
        ).run(
          next.taskId,
          next.projectId,
          next.startTime,
          next.endTime,
          next.duration,
          next.sessionType,
          next.note,
          next.day,
          id,
        )
        if (next.taskId) recalculateTaskActualDuration(next.taskId)
        if (before.taskId && before.taskId !== next.taskId) recalculateTaskActualDuration(before.taskId)
      })
      return next
    },
    remove(id) {
      const existing = timeEntries.get(id)
      if (!existing) return false
      runTransaction(db, () => {
        db.prepare('DELETE FROM timeEntries WHERE id = ?').run(id)
        if (existing.taskId) recalculateTaskActualDuration(existing.taskId)
      })
      return true
    },
  }

  const focusSessions = {
    list(workspaceId, filters = {}) {
      const clauses = ['workspaceId = ?']
      const params = [workspaceId]
      if (filters.taskId) {
        clauses.push('taskId = ?')
        params.push(filters.taskId)
      }
      if (filters.day) {
        clauses.push('day = ?')
        params.push(filters.day)
      }
      if (filters.startDay && filters.endDay) {
        clauses.push('day >= ? AND day <= ?')
        params.push(filters.startDay, filters.endDay)
      }
      return db
        .prepare(`SELECT * FROM focusSessions WHERE ${clauses.join(' AND ')} ORDER BY startTime DESC`)
        .all(...params)
        .map(mapFocusSession)
    },
    get(id) {
      return mapFocusSession(db.prepare('SELECT * FROM focusSessions WHERE id = ?').get(id))
    },
    create(workspaceId, input) {
      const now = nowISO()
      const startTime = input.startTime || now
      const session = {
        id: input.id || newId(),
        workspaceId,
        taskId: input.taskId ?? null,
        projectId: input.projectId ?? null,
        startTime,
        endTime: input.endTime || startTime,
        duration: Math.max(0, Number(input.duration ?? 0)),
        mode: input.mode ?? 'pomodoro',
        pomodoroCycle: input.pomodoroCycle ?? null,
        plannedDuration: Number(input.plannedDuration ?? 25),
        completed: Boolean(input.completed),
        interruptions: Number(input.interruptions ?? 0),
        reflection: input.reflection ?? null,
        day: input.day || toDayKey(startTime),
        createdAt: input.createdAt || now,
      }
      runTransaction(db, () => {
        if (!session.projectId && session.taskId) {
          const t = tasks.get(session.taskId)
          if (t) session.projectId = t.projectId
        }
        db.prepare(
          `INSERT INTO focusSessions (
            id, workspaceId, taskId, projectId, startTime, endTime, duration, mode,
            pomodoroCycle, plannedDuration, completed, interruptions, reflection, day, createdAt
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          session.id,
          session.workspaceId,
          session.taskId,
          session.projectId,
          session.startTime,
          session.endTime,
          session.duration,
          session.mode,
          session.pomodoroCycle,
          session.plannedDuration,
          session.completed ? 1 : 0,
          session.interruptions,
          session.reflection,
          session.day,
          session.createdAt,
        )
        insertActivity(
          workspaceId,
          'focus_completed',
          'focus',
          session.id,
          `${session.completed ? 'Completed' : 'Ended'} a ${session.duration}m focus session`,
          { mode: session.mode, duration: session.duration, completed: session.completed },
        )
      })
      return session
    },
    update(id, patch) {
      const before = focusSessions.get(id)
      if (!before) return null
      const next = { ...before, ...patch, id: before.id, workspaceId: before.workspaceId }
      db.prepare(
        `UPDATE focusSessions
         SET taskId = ?, projectId = ?, startTime = ?, endTime = ?, duration = ?, mode = ?,
             pomodoroCycle = ?, plannedDuration = ?, completed = ?, interruptions = ?, reflection = ?, day = ?
         WHERE id = ?`,
      ).run(
        next.taskId,
        next.projectId,
        next.startTime,
        next.endTime,
        next.duration,
        next.mode,
        next.pomodoroCycle,
        next.plannedDuration,
        next.completed ? 1 : 0,
        next.interruptions,
        next.reflection,
        next.day,
        id,
      )
      return next
    },
    remove(id) {
      const res = db.prepare('DELETE FROM focusSessions WHERE id = ?').run(id)
      return Number(res.changes ?? 0) > 0
    },
  }

  const goals = {
    list(workspaceId, statuses) {
      const rows = db
        .prepare('SELECT * FROM goals WHERE workspaceId = ? ORDER BY "order" ASC, createdAt ASC')
        .all(workspaceId)
        .map(mapGoal)
      if (statuses?.length) {
        const set = new Set(statuses)
        return rows.filter((g) => set.has(g.status))
      }
      return rows
    },
    get(id) {
      return mapGoal(db.prepare('SELECT * FROM goals WHERE id = ?').get(id))
    },
    create(workspaceId, input) {
      const now = nowISO()
      const goal = {
        id: input.id || newId(),
        workspaceId,
        title: input.title,
        description: input.description ?? '',
        status: input.status ?? 'active',
        priority: input.priority ?? 'medium',
        deadline: input.deadline ?? null,
        milestones: input.milestones ?? [],
        linkedProjectIds: input.linkedProjectIds ?? [],
        linkedHabitIds: input.linkedHabitIds ?? [],
        targetType: input.targetType ?? 'standard',
        targetAmount: input.targetAmount ?? null,
        currentAmount: input.currentAmount ?? null,
        unit: input.unit ?? '',
        financialTransactions: input.financialTransactions ?? [],
        manualProgress: input.manualProgress ?? null,
        notes: input.notes ?? '',
        color: input.color ?? '#10b981',
        order: input.order ?? 0,
        createdAt: input.createdAt || now,
        updatedAt: input.updatedAt || now,
        achievedAt: input.achievedAt ?? null,
      }
      runTransaction(db, () => {
        db.prepare(
          `INSERT INTO goals (
            id, workspaceId, title, description, status, priority, deadline, milestones,
            linkedProjectIds, linkedHabitIds, targetType, targetAmount, currentAmount, unit,
            financialTransactions, manualProgress, notes, color, "order", createdAt, updatedAt, achievedAt
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          goal.id,
          goal.workspaceId,
          goal.title,
          goal.description,
          goal.status,
          goal.priority,
          goal.deadline,
          stringifyJson(goal.milestones, []),
          stringifyJson(goal.linkedProjectIds, []),
          stringifyJson(goal.linkedHabitIds, []),
          goal.targetType,
          goal.targetAmount,
          goal.currentAmount,
          goal.unit,
          stringifyJson(goal.financialTransactions, []),
          goal.manualProgress,
          goal.notes,
          goal.color,
          goal.order,
          goal.createdAt,
          goal.updatedAt,
          goal.achievedAt,
        )
        insertActivity(workspaceId, 'goal_created', 'goal', goal.id, `Created goal “${goal.title}”`)
      })
      return goal
    },
    update(id, patch) {
      const before = goals.get(id)
      if (!before) return null
      const achieving = patch.status === 'achieved' && before.status !== 'achieved'
      const next = {
        ...before,
        ...patch,
        id: before.id,
        workspaceId: before.workspaceId,
        achievedAt: achieving
          ? nowISO()
          : patch.status && patch.status !== 'achieved'
            ? null
            : before.achievedAt,
        updatedAt: nowISO(),
      }
      runTransaction(db, () => {
        db.prepare(
          `UPDATE goals
           SET title = ?, description = ?, status = ?, priority = ?, deadline = ?, milestones = ?,
               linkedProjectIds = ?, linkedHabitIds = ?, targetType = ?, targetAmount = ?, currentAmount = ?,
               unit = ?, financialTransactions = ?, manualProgress = ?, notes = ?, color = ?, "order" = ?,
               updatedAt = ?, achievedAt = ?
           WHERE id = ?`,
        ).run(
          next.title,
          next.description,
          next.status,
          next.priority,
          next.deadline,
          stringifyJson(next.milestones, []),
          stringifyJson(next.linkedProjectIds, []),
          stringifyJson(next.linkedHabitIds, []),
          next.targetType,
          next.targetAmount,
          next.currentAmount,
          next.unit,
          stringifyJson(next.financialTransactions, []),
          next.manualProgress,
          next.notes,
          next.color,
          next.order,
          next.updatedAt,
          next.achievedAt,
          id,
        )
        insertActivity(
          next.workspaceId,
          achieving ? 'goal_achieved' : 'goal_updated',
          'goal',
          id,
          achieving ? `Achieved goal “${next.title}”` : `Updated goal “${next.title}”`,
        )
      })
      return next
    },
    reorder(workspaceId, ids) {
      runTransaction(db, () => {
        const stmt = db.prepare('UPDATE goals SET "order" = ?, updatedAt = ? WHERE id = ? AND workspaceId = ?')
        const now = nowISO()
        for (let i = 0; i < ids.length; i++) {
          stmt.run(i, now, ids[i], workspaceId)
        }
      })
    },
    remove(id) {
      const goal = goals.get(id)
      if (!goal) return false
      runTransaction(db, () => {
        const linked = db
          .prepare('UPDATE tasks SET goalId = NULL, updatedAt = ? WHERE workspaceId = ? AND goalId = ?')
          .run(nowISO(), goal.workspaceId, id)
        db.prepare('DELETE FROM goals WHERE id = ?').run(id)
        const unlinkedCount = Number(linked.changes ?? 0)
        insertActivity(
          goal.workspaceId,
          'goal_updated',
          'goal',
          id,
          `Deleted goal “${goal.title}”${unlinkedCount ? ` (${unlinkedCount} task(s) unlinked)` : ''}`,
        )
      })
      return true
    },
  }

  const habits = {
    list(workspaceId, includeArchived = false) {
      const sql = includeArchived
        ? 'SELECT * FROM habits WHERE workspaceId = ? ORDER BY "order" ASC, createdAt ASC'
        : 'SELECT * FROM habits WHERE workspaceId = ? AND archived = 0 ORDER BY "order" ASC, createdAt ASC'
      return db.prepare(sql).all(workspaceId).map(mapHabit)
    },
    get(id) {
      return mapHabit(db.prepare('SELECT * FROM habits WHERE id = ?').get(id))
    },
    create(workspaceId, input) {
      const now = nowISO()
      const habit = {
        id: input.id || newId(),
        workspaceId,
        title: input.title,
        description: input.description ?? '',
        frequency: input.frequency ?? 'daily',
        target: Number(input.target ?? 1),
        unit: input.unit ?? '',
        weekDays: input.weekDays ?? [],
        color: input.color ?? '#8b5cf6',
        icon: input.icon ?? 'check',
        archived: Boolean(input.archived),
        order: input.order ?? 0,
        createdAt: input.createdAt || now,
        updatedAt: input.updatedAt || now,
      }
      runTransaction(db, () => {
        db.prepare(
          `INSERT INTO habits (
            id, workspaceId, title, description, frequency, target, unit, weekDays, color, icon, archived, "order", createdAt, updatedAt
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          habit.id,
          habit.workspaceId,
          habit.title,
          habit.description,
          habit.frequency,
          habit.target,
          habit.unit,
          stringifyJson(habit.weekDays, []),
          habit.color,
          habit.icon,
          habit.archived ? 1 : 0,
          habit.order,
          habit.createdAt,
          habit.updatedAt,
        )
        insertActivity(workspaceId, 'habit_created', 'habit', habit.id, `Created habit “${habit.title}”`)
      })
      return habit
    },
    update(id, patch) {
      const before = habits.get(id)
      if (!before) return null
      const next = { ...before, ...patch, id: before.id, workspaceId: before.workspaceId, updatedAt: nowISO() }
      db.prepare(
        `UPDATE habits
         SET title = ?, description = ?, frequency = ?, target = ?, unit = ?, weekDays = ?,
             color = ?, icon = ?, archived = ?, "order" = ?, updatedAt = ?
         WHERE id = ?`,
      ).run(
        next.title,
        next.description,
        next.frequency,
        next.target,
        next.unit,
        stringifyJson(next.weekDays, []),
        next.color,
        next.icon,
        next.archived ? 1 : 0,
        next.order,
        next.updatedAt,
        id,
      )
      return next
    },
    remove(id) {
      const habit = habits.get(id)
      if (!habit) return false
      runTransaction(db, () => {
        db.prepare('DELETE FROM habitEntries WHERE habitId = ?').run(id)
        db.prepare('DELETE FROM habits WHERE id = ?').run(id)
      })
      return true
    },
  }

  const habitEntries = {
    list(workspaceId, filters = {}) {
      const clauses = ['workspaceId = ?']
      const params = [workspaceId]
      if (filters.habitId) {
        clauses.push('habitId = ?')
        params.push(filters.habitId)
      }
      if (filters.day) {
        clauses.push('day = ?')
        params.push(filters.day)
      }
      if (filters.startDay && filters.endDay) {
        clauses.push('day >= ? AND day <= ?')
        params.push(filters.startDay, filters.endDay)
      }
      return db
        .prepare(`SELECT * FROM habitEntries WHERE ${clauses.join(' AND ')} ORDER BY day ASC`)
        .all(...params)
        .map(mapHabitEntry)
    },
    upsert(workspaceId, input) {
      const existing = db
        .prepare('SELECT * FROM habitEntries WHERE habitId = ? AND day = ?')
        .get(input.habitId, input.day)
      if (existing) {
        const nextCount = input.count !== undefined ? Number(input.count) : existing.count
        const nextNote = input.note !== undefined ? input.note : existing.note
        db.prepare('UPDATE habitEntries SET count = ?, note = ? WHERE id = ?').run(nextCount, nextNote, existing.id)
        return mapHabitEntry(db.prepare('SELECT * FROM habitEntries WHERE id = ?').get(existing.id))
      }
      const entry = {
        id: input.id || newId(),
        workspaceId,
        habitId: input.habitId,
        day: input.day,
        count: Number(input.count ?? 0),
        note: input.note ?? '',
        createdAt: input.createdAt || nowISO(),
      }
      runTransaction(db, () => {
        db.prepare(
          `INSERT INTO habitEntries (id, workspaceId, habitId, day, count, note, createdAt)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        ).run(entry.id, entry.workspaceId, entry.habitId, entry.day, entry.count, entry.note, entry.createdAt)
        const habit = habits.get(entry.habitId)
        if (habit && entry.count > 0) {
          insertActivity(workspaceId, 'habit_logged', 'habit', habit.id, `Logged “${habit.title}”`, { day: entry.day })
        }
      })
      return entry
    },
    update(id, patch) {
      const existing = mapHabitEntry(db.prepare('SELECT * FROM habitEntries WHERE id = ?').get(id))
      if (!existing) return null
      const next = { ...existing, ...patch, id: existing.id, workspaceId: existing.workspaceId }
      db.prepare('UPDATE habitEntries SET count = ?, note = ? WHERE id = ?').run(next.count, next.note, id)
      return next
    },
    remove(id) {
      const res = db.prepare('DELETE FROM habitEntries WHERE id = ?').run(id)
      return Number(res.changes ?? 0) > 0
    },
  }

  const dailyReviews = {
    list(workspaceId, filters = {}) {
      const clauses = ['workspaceId = ?']
      const params = [workspaceId]
      if (filters.day) {
        clauses.push('day = ?')
        params.push(filters.day)
      }
      if (filters.startDay && filters.endDay) {
        clauses.push('day >= ? AND day <= ?')
        params.push(filters.startDay, filters.endDay)
      }
      return db
        .prepare(`SELECT * FROM dailyReviews WHERE ${clauses.join(' AND ')} ORDER BY day DESC`)
        .all(...params)
        .map(mapDailyReview)
    },
    upsert(workspaceId, day, input) {
      const existing = db
        .prepare('SELECT * FROM dailyReviews WHERE workspaceId = ? AND day = ?')
        .get(workspaceId, day)
      const now = nowISO()
      const record = {
        id: existing?.id || input.id || newId(),
        workspaceId,
        day,
        score: Number(input.score ?? existing?.score ?? 0),
        completedTaskIds: input.completedTaskIds ?? (existing ? parseJson(existing.completedTaskIds, []) : []),
        incompleteTaskIds: input.incompleteTaskIds ?? (existing ? parseJson(existing.incompleteTaskIds, []) : []),
        selfRating: input.selfRating !== undefined ? input.selfRating : (existing?.selfRating ?? null),
        wentWell: input.wentWell ?? existing?.wentWell ?? '',
        blockers: input.blockers ?? existing?.blockers ?? '',
        improve: input.improve ?? existing?.improve ?? '',
        notes: input.notes ?? existing?.notes ?? '',
        createdAt: existing?.createdAt || input.createdAt || now,
        updatedAt: now,
      }
      runTransaction(db, () => {
        if (existing) {
          db.prepare(
            `UPDATE dailyReviews
             SET score = ?, completedTaskIds = ?, incompleteTaskIds = ?, selfRating = ?,
                 wentWell = ?, blockers = ?, improve = ?, notes = ?, updatedAt = ?
             WHERE id = ?`,
          ).run(
            record.score,
            stringifyJson(record.completedTaskIds, []),
            stringifyJson(record.incompleteTaskIds, []),
            record.selfRating,
            record.wentWell,
            record.blockers,
            record.improve,
            record.notes,
            record.updatedAt,
            record.id,
          )
        } else {
          db.prepare(
            `INSERT INTO dailyReviews (
              id, workspaceId, day, score, completedTaskIds, incompleteTaskIds, selfRating,
              wentWell, blockers, improve, notes, createdAt, updatedAt
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          ).run(
            record.id,
            record.workspaceId,
            record.day,
            record.score,
            stringifyJson(record.completedTaskIds, []),
            stringifyJson(record.incompleteTaskIds, []),
            record.selfRating,
            record.wentWell,
            record.blockers,
            record.improve,
            record.notes,
            record.createdAt,
            record.updatedAt,
          )
        }
        insertActivity(
          workspaceId,
          'review_saved',
          'review',
          record.id,
          `${existing ? 'Updated' : 'Completed'} daily review for ${day}`,
          { score: record.score, selfRating: record.selfRating },
        )
      })
      return record
    },
    remove(id) {
      const res = db.prepare('DELETE FROM dailyReviews WHERE id = ?').run(id)
      return Number(res.changes ?? 0) > 0
    },
  }

  const weeklyReviews = {
    list(workspaceId, weekStart) {
      if (weekStart) {
        return db
          .prepare('SELECT * FROM weeklyReviews WHERE workspaceId = ? AND weekStart = ?')
          .all(workspaceId, weekStart)
          .map(mapWeeklyReview)
      }
      return db
        .prepare('SELECT * FROM weeklyReviews WHERE workspaceId = ? ORDER BY weekStart DESC')
        .all(workspaceId)
        .map(mapWeeklyReview)
    },
    upsert(workspaceId, weekStart, input) {
      const existing = db
        .prepare('SELECT * FROM weeklyReviews WHERE workspaceId = ? AND weekStart = ?')
        .get(workspaceId, weekStart)
      const now = nowISO()
      const record = {
        id: existing?.id || input.id || newId(),
        workspaceId,
        weekStart,
        score: Number(input.score ?? existing?.score ?? 0),
        completionRate: Number(input.completionRate ?? existing?.completionRate ?? 0),
        focusMinutes: Number(input.focusMinutes ?? existing?.focusMinutes ?? 0),
        bestDay: input.bestDay !== undefined ? input.bestDay : (existing?.bestDay ?? null),
        weakestDay: input.weakestDay !== undefined ? input.weakestDay : (existing?.weakestDay ?? null),
        highlights: input.highlights ?? existing?.highlights ?? '',
        challenges: input.challenges ?? existing?.challenges ?? '',
        nextWeekFocus: input.nextWeekFocus ?? existing?.nextWeekFocus ?? '',
        notes: input.notes ?? existing?.notes ?? '',
        aiAnalysis: input.aiAnalysis !== undefined ? input.aiAnalysis : (existing?.aiAnalysis ?? null),
        createdAt: existing?.createdAt || input.createdAt || now,
        updatedAt: now,
      }
      runTransaction(db, () => {
        if (existing) {
          db.prepare(
            `UPDATE weeklyReviews
             SET score = ?, completionRate = ?, focusMinutes = ?, bestDay = ?, weakestDay = ?,
                 highlights = ?, challenges = ?, nextWeekFocus = ?, notes = ?, aiAnalysis = ?, updatedAt = ?
             WHERE id = ?`,
          ).run(
            record.score,
            record.completionRate,
            record.focusMinutes,
            record.bestDay,
            record.weakestDay,
            record.highlights,
            record.challenges,
            record.nextWeekFocus,
            record.notes,
            record.aiAnalysis,
            record.updatedAt,
            record.id,
          )
        } else {
          db.prepare(
            `INSERT INTO weeklyReviews (
              id, workspaceId, weekStart, score, completionRate, focusMinutes, bestDay, weakestDay,
              highlights, challenges, nextWeekFocus, notes, aiAnalysis, createdAt, updatedAt
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          ).run(
            record.id,
            record.workspaceId,
            record.weekStart,
            record.score,
            record.completionRate,
            record.focusMinutes,
            record.bestDay,
            record.weakestDay,
            record.highlights,
            record.challenges,
            record.nextWeekFocus,
            record.notes,
            record.aiAnalysis,
            record.createdAt,
            record.updatedAt,
          )
        }
        insertActivity(
          workspaceId,
          'review_saved',
          'review',
          record.id,
          `${existing ? 'Updated' : 'Completed'} weekly review for week of ${weekStart}`,
          { score: record.score },
        )
      })
      return record
    },
    remove(id) {
      const res = db.prepare('DELETE FROM weeklyReviews WHERE id = ?').run(id)
      return Number(res.changes ?? 0) > 0
    },
  }

  const achievements = {
    list(workspaceId) {
      return db
        .prepare('SELECT * FROM achievements WHERE workspaceId = ? ORDER BY earnedAt DESC')
        .all(workspaceId)
        .map(mapAchievement)
    },
    award(workspaceId, { achievementKey, value = 0, title }) {
      const existing = db
        .prepare('SELECT * FROM achievements WHERE workspaceId = ? AND achievementKey = ?')
        .get(workspaceId, achievementKey)
      if (existing) {
        return { created: false, record: mapAchievement(existing) }
      }
      const record = {
        id: newId(),
        workspaceId,
        achievementKey,
        earnedAt: nowISO(),
        value: Number(value ?? 0),
      }
      runTransaction(db, () => {
        db.prepare(
          'INSERT INTO achievements (id, workspaceId, achievementKey, earnedAt, value) VALUES (?, ?, ?, ?, ?)',
        ).run(record.id, record.workspaceId, record.achievementKey, record.earnedAt, record.value)
        insertActivity(
          workspaceId,
          'achievement_earned',
          'workspace',
          record.id,
          `Earned achievement “${title || achievementKey}”`,
          { key: achievementKey, value: record.value },
        )
      })
      return { created: true, record }
    },
    remove(id) {
      const res = db.prepare('DELETE FROM achievements WHERE id = ?').run(id)
      return Number(res.changes ?? 0) > 0
    },
  }

  const activity = {
    list(workspaceId, filters = {}) {
      const clauses = ['workspaceId = ?']
      const params = [workspaceId]
      if (filters.entityId) {
        clauses.push('entityId = ?')
        params.push(filters.entityId)
      }
      if (filters.startDay && filters.endDay) {
        clauses.push('day >= ? AND day <= ?')
        params.push(filters.startDay, filters.endDay)
      }
      const limit = Number(filters.limit) > 0 ? Math.min(Number(filters.limit), 1000) : 200
      params.push(limit)
      return db
        .prepare(`SELECT * FROM activity WHERE ${clauses.join(' AND ')} ORDER BY createdAt DESC LIMIT ?`)
        .all(...params)
        .map(mapActivity)
    },
    create(workspaceId, input) {
      return insertActivity(
        workspaceId,
        input.type || 'task_updated',
        input.entityKind || 'workspace',
        input.entityId || workspaceId,
        input.summary || '',
        input.meta || {},
      )
    },
    remove(id) {
      const res = db.prepare('DELETE FROM activity WHERE id = ?').run(id)
      return Number(res.changes ?? 0) > 0
    },
  }

  const meta = {
    list() {
      return db
        .prepare('SELECT key, value FROM meta ORDER BY key ASC')
        .all()
        .map((r) => ({ key: r.key, value: parseJson(r.value, null) }))
    },
    get(key) {
      const row = db.prepare('SELECT key, value FROM meta WHERE key = ?').get(key)
      if (!row) return null
      return { key: row.key, value: parseJson(row.value, null) }
    },
    set(key, value) {
      db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(
        key,
        stringifyJson(value, null),
      )
      return { key, value }
    },
    remove(key) {
      const res = db.prepare('DELETE FROM meta WHERE key = ?').run(key)
      return Number(res.changes ?? 0) > 0
    },
  }

  const folders = {
    list() {
      return db
        .prepare('SELECT workspaceId, name, linkedAt, path FROM folders ORDER BY linkedAt DESC')
        .all()
        .map((r) => ({ ...r }))
    },
    set(workspaceId, input) {
      const record = {
        workspaceId,
        name: input.name ?? '',
        linkedAt: input.linkedAt || nowISO(),
        path: input.path ?? '',
      }
      db.prepare(
        `INSERT INTO folders (workspaceId, name, linkedAt, path)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(workspaceId) DO UPDATE SET name = excluded.name, linkedAt = excluded.linkedAt, path = excluded.path`,
      ).run(record.workspaceId, record.name, record.linkedAt, record.path)
      return record
    },
    remove(workspaceId) {
      const res = db.prepare('DELETE FROM folders WHERE workspaceId = ?').run(workspaceId)
      return Number(res.changes ?? 0) > 0
    },
  }

  const migration = {
    status() {
      const scalar = (sql) => Number(db.prepare(sql).get()?.c ?? 0)
      const workspacesCount = scalar('SELECT COUNT(*) AS c FROM workspaces')
      return {
        isEmpty: workspacesCount === 0,
        workspacesCount,
        counts: {
          workspaces: workspacesCount,
          projects: scalar('SELECT COUNT(*) AS c FROM projects'),
          tasks: scalar('SELECT COUNT(*) AS c FROM tasks WHERE parentTaskId IS NULL'),
          subtasks: scalar('SELECT COUNT(*) AS c FROM tasks WHERE parentTaskId IS NOT NULL'),
          attachments: scalar('SELECT COUNT(*) AS c FROM attachments'),
          timeEntries: scalar('SELECT COUNT(*) AS c FROM timeEntries'),
          focusSessions: scalar('SELECT COUNT(*) AS c FROM focusSessions'),
          goals: scalar('SELECT COUNT(*) AS c FROM goals'),
          habits: scalar('SELECT COUNT(*) AS c FROM habits'),
          habitEntries: scalar('SELECT COUNT(*) AS c FROM habitEntries'),
          reviews: scalar('SELECT COUNT(*) AS c FROM dailyReviews') + scalar('SELECT COUNT(*) AS c FROM weeklyReviews'),
          activity: scalar('SELECT COUNT(*) AS c FROM activity'),
        },
      }
    },
    importWorkspace(payload = {}) {
      const SAFE_SEG = /^[A-Za-z0-9._-]+$/
      const toSafeId = (raw, prefix) => {
        if (typeof raw === 'string' && raw.length > 0 && raw !== '.' && raw !== '..' && SAFE_SEG.test(raw)) {
          return raw
        }
        const hash = crypto.createHash('sha256').update(String(raw ?? newId())).digest('hex').slice(0, 12)
        return `${prefix}-${hash}`
      }

      const rawWs = payload.workspace
      if (!rawWs || typeof rawWs !== 'object') {
        throw new Error('Migration payload requires a workspace object')
      }

      const idMap = new Map()
      const wsId = toSafeId(rawWs.id, 'ws')
      if (rawWs.id) idMap.set(rawWs.id, wsId)

      const sanitizeSettings = (rawSettings) => {
        if (!rawSettings || typeof rawSettings !== 'object') return {}
        const clean = { ...rawSettings }
        delete clean.ai
        delete clean.apiKey
        delete clean.apiKeys
        return clean
      }

      const projectList = Array.isArray(payload.projects) ? payload.projects : []
      const projectInstallmentList = Array.isArray(payload.projectInstallments) ? payload.projectInstallments : []
      const projectExpenseList = Array.isArray(payload.projectExpenses) ? payload.projectExpenses : []
      const projectLinkList = Array.isArray(payload.projectLinks) ? payload.projectLinks : []
      const projectNoteList = Array.isArray(payload.projectNotes) ? payload.projectNotes : []
      const goalList = Array.isArray(payload.goals) ? payload.goals : []
      const habitList = Array.isArray(payload.habits) ? payload.habits : []
      const taskList = Array.isArray(payload.tasks) ? payload.tasks : []
      const habitEntryList = Array.isArray(payload.habitEntries) ? payload.habitEntries : []
      const timeEntryList = Array.isArray(payload.timeEntries) ? payload.timeEntries : []
      const focusSessionList = Array.isArray(payload.focusSessions) ? payload.focusSessions : []
      const dailyReviewList = Array.isArray(payload.dailyReviews) ? payload.dailyReviews : []
      const weeklyReviewList = Array.isArray(payload.weeklyReviews) ? payload.weeklyReviews : []
      const achievementList = Array.isArray(payload.achievements) ? payload.achievements : []
      const activityList = Array.isArray(payload.activity) ? payload.activity : []
      const metaList = Array.isArray(payload.meta) ? payload.meta : []

      runTransaction(db, () => {
        const ts = nowISO()
        db.prepare(
          `INSERT OR IGNORE INTO workspaces (id, name, description, color, icon, isDemo, settings, createdAt, updatedAt)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          wsId,
          rawWs.name || 'Personal',
          rawWs.description ?? '',
          rawWs.color ?? '#3b82f6',
          rawWs.icon ?? 'layers',
          rawWs.isDemo ? 1 : 0,
          stringifyJson(sanitizeSettings(rawWs.settings), {}),
          rawWs.createdAt || ts,
          rawWs.updatedAt || ts,
        )

        const insertProject = db.prepare(
          `INSERT OR IGNORE INTO projects (
            id, workspaceId, name, description, color, icon, status, priority,
            startDate, deadline, manualProgress, tags, milestones,
            projectType, hasFinance, contractAmount, clientName, clientContact,
            "order", createdAt, updatedAt, completedAt
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        const projectIds = new Set(
          db.prepare('SELECT id FROM projects WHERE workspaceId = ?').all(wsId).map((r) => r.id),
        )
        for (const p of projectList) {
          const pid = p.id || newId()
          if (p.id) idMap.set(p.id, pid)
          projectIds.add(pid)
          const pType = PROJECT_TYPES_SET.has(p.projectType) ? p.projectType : 'personal'
          const pHasFinance = p.hasFinance !== undefined ? Boolean(p.hasFinance) : false
          insertProject.run(
            pid,
            wsId,
            p.name || 'Untitled project',
            p.description ?? '',
            p.color ?? '#3b82f6',
            p.icon ?? 'folder',
            p.status ?? 'active',
            p.priority ?? 'medium',
            p.startDate ?? null,
            p.deadline ?? null,
            p.manualProgress ?? null,
            stringifyJson(p.tags, []),
            stringifyJson(p.milestones, []),
            pType,
            pHasFinance ? 1 : 0,
            p.contractAmount !== undefined && p.contractAmount !== null
              ? Math.max(0, Math.round(Number(p.contractAmount)))
              : null,
            typeof p.clientName === 'string' ? p.clientName : '',
            typeof p.clientContact === 'string' ? p.clientContact : '',
            Number(p.order ?? 0),
            p.createdAt || ts,
            p.updatedAt || ts,
            p.completedAt ?? null,
          )
        }

        const insertInst = db.prepare(
          `INSERT OR IGNORE INTO projectInstallments (
            id, workspaceId, projectId, title, amount, dueDate, status, receivedAt, milestoneId, note, "order", createdAt, updatedAt
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        for (const inst of projectInstallmentList) {
          const pid = inst.projectId ? (idMap.get(inst.projectId) ?? inst.projectId) : null
          if (!pid || !projectIds.has(pid)) continue
          const iid = inst.id || newId()
          if (inst.id) idMap.set(inst.id, iid)
          insertInst.run(
            iid,
            wsId,
            pid,
            inst.title || 'Installment',
            Math.max(0, Math.round(Number(inst.amount ?? 0))),
            inst.dueDate ?? null,
            INSTALLMENT_STATUSES_SET.has(inst.status) ? inst.status : 'pending',
            inst.receivedAt ?? null,
            inst.milestoneId ? (idMap.get(inst.milestoneId) ?? inst.milestoneId) : null,
            inst.note ?? '',
            Number(inst.order ?? 0),
            inst.createdAt || ts,
            inst.updatedAt || ts,
          )
        }

        const insertExp = db.prepare(
          `INSERT OR IGNORE INTO projectExpenses (
            id, workspaceId, projectId, amount, date, description, category, createdAt, updatedAt
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        for (const exp of projectExpenseList) {
          const pid = exp.projectId ? (idMap.get(exp.projectId) ?? exp.projectId) : null
          if (!pid || !projectIds.has(pid)) continue
          const eid = exp.id || newId()
          if (exp.id) idMap.set(exp.id, eid)
          insertExp.run(
            eid,
            wsId,
            pid,
            Math.max(0, Math.round(Number(exp.amount ?? 0))),
            exp.date || ts,
            exp.description ?? '',
            EXPENSE_CATEGORIES_SET.has(exp.category) ? exp.category : 'commute_misc',
            exp.createdAt || ts,
            exp.updatedAt || ts,
          )
        }

        const insertLink = db.prepare(
          `INSERT OR IGNORE INTO projectLinks (
            id, workspaceId, projectId, title, url, icon, "order", createdAt, updatedAt
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        for (const lnk of projectLinkList) {
          const pid = lnk.projectId ? (idMap.get(lnk.projectId) ?? lnk.projectId) : null
          if (!pid || !projectIds.has(pid)) continue
          let safeUrl
          try {
            safeUrl = normalizeSafeHttpUrl(lnk.url)
          } catch {
            continue
          }
          const lid = lnk.id || newId()
          if (lnk.id) idMap.set(lnk.id, lid)
          insertLink.run(
            lid,
            wsId,
            pid,
            String(lnk.title ?? '').trim() || new URL(safeUrl).hostname,
            safeUrl,
            PROJECT_LINK_ICONS_SET.has(lnk.icon) ? lnk.icon : 'globe',
            Number(lnk.order ?? 0),
            lnk.createdAt || ts,
            lnk.updatedAt || ts,
          )
        }

        const insertNote = db.prepare(
          `INSERT OR IGNORE INTO projectNotes (
            id, workspaceId, projectId, title, content, noteType, noteDate, pinned, createdAt, updatedAt
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        for (const nt of projectNoteList) {
          const pid = nt.projectId ? (idMap.get(nt.projectId) ?? nt.projectId) : null
          if (!pid || !projectIds.has(pid)) continue
          const nid = nt.id || newId()
          if (nt.id) idMap.set(nt.id, nid)
          insertNote.run(
            nid,
            wsId,
            pid,
            String(nt.title ?? '').trim() || 'یادداشت',
            typeof nt.content === 'string' ? nt.content : '',
            PROJECT_NOTE_TYPES_SET.has(nt.noteType) ? nt.noteType : 'normal',
            nt.noteDate || ts,
            nt.pinned ? 1 : 0,
            nt.createdAt || ts,
            nt.updatedAt || ts,
          )
        }

        const insertGoal = db.prepare(
          `INSERT OR IGNORE INTO goals (
            id, workspaceId, title, description, status, priority, deadline,
            milestones, linkedProjectIds, linkedHabitIds, targetType, targetAmount,
            currentAmount, unit, financialTransactions, manualProgress, notes,
            color, "order", createdAt, updatedAt, achievedAt
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        const goalIds = new Set(
          db.prepare('SELECT id FROM goals WHERE workspaceId = ?').all(wsId).map((r) => r.id),
        )
        for (const g of goalList) {
          const gid = g.id || newId()
          if (g.id) idMap.set(g.id, gid)
          goalIds.add(gid)
          insertGoal.run(
            gid,
            wsId,
            g.title || 'Untitled goal',
            g.description ?? '',
            g.status ?? 'active',
            g.priority ?? 'medium',
            g.deadline ?? null,
            stringifyJson(g.milestones, []),
            stringifyJson(
              Array.isArray(g.linkedProjectIds)
                ? g.linkedProjectIds.map((x) => idMap.get(x) ?? x).filter((x) => projectIds.has(x))
                : [],
              [],
            ),
            stringifyJson(Array.isArray(g.linkedHabitIds) ? g.linkedHabitIds : [], []),
            g.targetType ?? 'standard',
            g.targetAmount ?? null,
            g.currentAmount ?? null,
            g.unit ?? '',
            stringifyJson(g.financialTransactions, []),
            g.manualProgress ?? null,
            g.notes ?? '',
            g.color ?? '#10b981',
            Number(g.order ?? 0),
            g.createdAt || ts,
            g.updatedAt || ts,
            g.achievedAt ?? null,
          )
        }

        const insertHabit = db.prepare(
          `INSERT OR IGNORE INTO habits (
            id, workspaceId, title, description, frequency, target, unit,
            weekDays, color, icon, archived, "order", createdAt, updatedAt
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        const habitIds = new Set(
          db.prepare('SELECT id FROM habits WHERE workspaceId = ?').all(wsId).map((r) => r.id),
        )
        for (const h of habitList) {
          const hid = h.id || newId()
          if (h.id) idMap.set(h.id, hid)
          habitIds.add(hid)
          insertHabit.run(
            hid,
            wsId,
            h.title || 'Untitled habit',
            h.description ?? '',
            h.frequency ?? 'daily',
            Number(h.target ?? 1),
            h.unit ?? '',
            stringifyJson(h.weekDays, []),
            h.color ?? '#8b5cf6',
            h.icon ?? 'check',
            h.archived ? 1 : 0,
            Number(h.order ?? 0),
            h.createdAt || ts,
            h.updatedAt || ts,
          )
        }

        // Topologically sort tasks so parent tasks insert before subtasks.
        const rawTaskIds = new Set(
          db.prepare('SELECT id FROM tasks WHERE workspaceId = ?').all(wsId).map((r) => r.id),
        )
        for (const t of taskList) {
          const tid = t.id || newId()
          if (t.id) idMap.set(t.id, tid)
          rawTaskIds.add(tid)
        }
        const byTaskId = new Map(taskList.map((t) => [idMap.get(t.id) ?? t.id, t]))
        const depthMemo = new Map()
        const getDepth = (tid, stack = new Set()) => {
          if (depthMemo.has(tid)) return depthMemo.get(tid)
          const row = byTaskId.get(tid)
          if (!row?.parentTaskId || stack.has(tid)) {
            depthMemo.set(tid, 0)
            return 0
          }
          const nextParent = idMap.get(row.parentTaskId) ?? row.parentTaskId
          if (!byTaskId.has(nextParent)) {
            depthMemo.set(tid, 0)
            return 0
          }
          stack.add(tid)
          const d = 1 + getDepth(nextParent, stack)
          depthMemo.set(tid, d)
          return d
        }
        const sortedTasks = [...taskList].sort(
          (a, b) => getDepth(idMap.get(a.id) ?? a.id) - getDepth(idMap.get(b.id) ?? b.id),
        )

        const insertTask = db.prepare(
          `INSERT OR IGNORE INTO tasks (
            id, workspaceId, projectId, milestoneId, parentTaskId, goalId, title, description, status, priority,
            tags, startDate, dueDate, estimatedDuration, actualDuration, manualProgress, scoreWeight,
            recurrence, dependencies, links, notes, "order", archived, recurrenceSourceId,
            createdAt, updatedAt, completedAt
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        for (const t of sortedTasks) {
          const tid = idMap.get(t.id) ?? (t.id || newId())
          const pid = t.projectId ? (idMap.get(t.projectId) ?? t.projectId) : null
          const validPid = pid && projectIds.has(pid) ? pid : null
          const mid = validPid && t.milestoneId ? (idMap.get(t.milestoneId) ?? t.milestoneId) : null
          const gid = t.goalId ? (idMap.get(t.goalId) ?? t.goalId) : null
          const parentId = t.parentTaskId ? (idMap.get(t.parentTaskId) ?? t.parentTaskId) : null
          insertTask.run(
            tid,
            wsId,
            validPid,
            mid,
            parentId && rawTaskIds.has(parentId) && parentId !== tid ? parentId : null,
            gid && goalIds.has(gid) ? gid : null,
            t.title || 'Untitled task',
            t.description ?? '',
            t.status ?? 'inbox',
            t.priority ?? 'medium',
            stringifyJson(t.tags, []),
            t.startDate ?? null,
            t.dueDate ?? null,
            t.estimatedDuration ?? null,
            Number(t.actualDuration ?? 0),
            t.manualProgress ?? null,
            Number(t.scoreWeight ?? 1),
            t.recurrence ? stringifyJson(t.recurrence, null) : null,
            stringifyJson(
              Array.isArray(t.dependencies)
                ? t.dependencies.map((d) => idMap.get(d) ?? d).filter((d) => rawTaskIds.has(d))
                : [],
              [],
            ),
            stringifyJson(t.links, []),
            t.notes ?? '',
            Number(t.order ?? 0),
            t.archived ? 1 : 0,
            t.recurrenceSourceId ? (idMap.get(t.recurrenceSourceId) ?? t.recurrenceSourceId) : null,
            t.createdAt || ts,
            t.updatedAt || ts,
            t.completedAt ?? null,
          )
        }

        const insertHabitEntry = db.prepare(
          `INSERT OR IGNORE INTO habitEntries (id, workspaceId, habitId, day, count, note, createdAt)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        for (const he of habitEntryList) {
          const hid = he.habitId ? (idMap.get(he.habitId) ?? he.habitId) : null
          if (!hid || !habitIds.has(hid)) continue
          insertHabitEntry.run(
            he.id || newId(),
            wsId,
            hid,
            he.day,
            Number(he.count ?? 0),
            he.note ?? '',
            he.createdAt || ts,
          )
        }

        const insertTimeEntry = db.prepare(
          `INSERT OR IGNORE INTO timeEntries (
            id, workspaceId, taskId, projectId, startTime, endTime, duration, sessionType, note, day, createdAt
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        for (const te of timeEntryList) {
          const tid = te.taskId ? (idMap.get(te.taskId) ?? te.taskId) : null
          const pid = te.projectId ? (idMap.get(te.projectId) ?? te.projectId) : null
          const startTime = te.startTime || ts
          insertTimeEntry.run(
            te.id || newId(),
            wsId,
            tid && rawTaskIds.has(tid) ? tid : null,
            pid && projectIds.has(pid) ? pid : null,
            startTime,
            te.endTime || startTime,
            Number(te.duration ?? 0),
            te.sessionType ?? 'focus',
            te.note ?? '',
            te.day || toDayKey(startTime),
            te.createdAt || ts,
          )
        }

        const insertFocus = db.prepare(
          `INSERT OR IGNORE INTO focusSessions (
            id, workspaceId, taskId, projectId, startTime, endTime, duration, mode,
            pomodoroCycle, plannedDuration, completed, interruptions, reflection, day, createdAt
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        for (const fsRow of focusSessionList) {
          const tid = fsRow.taskId ? (idMap.get(fsRow.taskId) ?? fsRow.taskId) : null
          const pid = fsRow.projectId ? (idMap.get(fsRow.projectId) ?? fsRow.projectId) : null
          const startTime = fsRow.startTime || ts
          insertFocus.run(
            fsRow.id || newId(),
            wsId,
            tid && rawTaskIds.has(tid) ? tid : null,
            pid && projectIds.has(pid) ? pid : null,
            startTime,
            fsRow.endTime || startTime,
            Number(fsRow.duration ?? 0),
            fsRow.mode ?? 'pomodoro',
            fsRow.pomodoroCycle ?? null,
            Number(fsRow.plannedDuration ?? 25),
            fsRow.completed ? 1 : 0,
            Number(fsRow.interruptions ?? 0),
            fsRow.reflection ?? null,
            fsRow.day || toDayKey(startTime),
            fsRow.createdAt || ts,
          )
        }

        const insertDailyReview = db.prepare(
          `INSERT OR IGNORE INTO dailyReviews (
            id, workspaceId, day, score, completedTaskIds, incompleteTaskIds,
            selfRating, wentWell, blockers, improve, notes, createdAt, updatedAt
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        for (const dr of dailyReviewList) {
          insertDailyReview.run(
            dr.id || newId(),
            wsId,
            dr.day,
            Number(dr.score ?? 0),
            stringifyJson(
              Array.isArray(dr.completedTaskIds) ? dr.completedTaskIds.map((x) => idMap.get(x) ?? x) : [],
              [],
            ),
            stringifyJson(
              Array.isArray(dr.incompleteTaskIds) ? dr.incompleteTaskIds.map((x) => idMap.get(x) ?? x) : [],
              [],
            ),
            dr.selfRating ?? null,
            dr.wentWell ?? '',
            dr.blockers ?? '',
            dr.improve ?? '',
            dr.notes ?? '',
            dr.createdAt || ts,
            dr.updatedAt || ts,
          )
        }

        const insertWeeklyReview = db.prepare(
          `INSERT OR IGNORE INTO weeklyReviews (
            id, workspaceId, weekStart, score, completionRate, focusMinutes,
            bestDay, weakestDay, highlights, challenges, nextWeekFocus, notes, aiAnalysis,
            createdAt, updatedAt
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        for (const wr of weeklyReviewList) {
          insertWeeklyReview.run(
            wr.id || newId(),
            wsId,
            wr.weekStart,
            Number(wr.score ?? 0),
            Number(wr.completionRate ?? 0),
            Number(wr.focusMinutes ?? 0),
            wr.bestDay ?? null,
            wr.weakestDay ?? null,
            wr.highlights ?? '',
            wr.challenges ?? '',
            wr.nextWeekFocus ?? '',
            wr.notes ?? '',
            wr.aiAnalysis ?? null,
            wr.createdAt || ts,
            wr.updatedAt || ts,
          )
        }

        const insertAchievement = db.prepare(
          `INSERT OR IGNORE INTO achievements (id, workspaceId, achievementKey, earnedAt, value)
           VALUES (?, ?, ?, ?, ?)`,
        )
        for (const ach of achievementList) {
          insertAchievement.run(
            ach.id || newId(),
            wsId,
            ach.achievementKey,
            ach.earnedAt || ts,
            Number(ach.value ?? 0),
          )
        }

        const insertActivityRow = db.prepare(
          `INSERT OR IGNORE INTO activity (id, workspaceId, type, entityKind, entityId, summary, meta, createdAt, day)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        for (const act of activityList) {
          const createdAt = act.createdAt || ts
          insertActivityRow.run(
            act.id || newId(),
            wsId,
            act.type || 'task_updated',
            act.entityKind || 'workspace',
            act.entityId ? (idMap.get(act.entityId) ?? act.entityId) : wsId,
            act.summary ?? '',
            stringifyJson(act.meta, {}),
            createdAt,
            act.day || toDayKey(createdAt),
          )
        }

        const insertMeta = db.prepare('INSERT OR IGNORE INTO meta (key, value) VALUES (?, ?)')
        for (const m of metaList) {
          if (m && typeof m.key === 'string' && m.key.length > 0) {
            insertMeta.run(m.key, stringifyJson(m.value, null))
          }
        }
      })

      return {
        workspaceId: wsId,
        idMap: Object.fromEntries(idMap),
      }
    },
    importAttachment({
      id,
      workspaceId,
      taskId = null,
      projectId = null,
      filename,
      mimeType,
      size = 0,
      storage = 'indexeddb',
      blobKey = null,
      filePath = null,
      clientVisible = false,
      createdAt,
      buffer = null,
    }) {
      const SAFE_SEG = /^[A-Za-z0-9._-]+$/
      const toSafeId = (raw, prefix) => {
        if (typeof raw === 'string' && raw.length > 0 && raw !== '.' && raw !== '..' && SAFE_SEG.test(raw)) {
          return raw
        }
        const hash = crypto.createHash('sha256').update(String(raw ?? newId())).digest('hex').slice(0, 12)
        return `${prefix}-${hash}`
      }

      const attachmentId = toSafeId(id, 'att')
      const existing = attachments.get(attachmentId)
      if (existing) {
        if (!buffer || readBlob(dataDir, existing.workspaceId, attachmentId)) {
          return { ok: true, skipped: true, attachment: existing }
        }
      }

      const ts = createdAt || nowISO()
      const validTaskId = taskId && tasks.get(taskId) ? taskId : null
      const validProjectId = projectId && projects.get(projectId) ? projectId : null

      if (buffer) {
        const written = writeBlob(dataDir, workspaceId, attachmentId, buffer)
        const nextBlobKey = `blob-${attachmentId}`
        runTransaction(db, () => {
          db.prepare(
            `INSERT OR IGNORE INTO attachments (
              id, workspaceId, taskId, projectId, filename, mimeType, size, storage, blobKey, filePath, clientVisible, createdAt
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          ).run(
            attachmentId,
            workspaceId,
            validTaskId,
            validProjectId,
            filename || 'attachment.bin',
            mimeType || 'application/octet-stream',
            written.size,
            'filesystem',
            nextBlobKey,
            written.relativePath,
            clientVisible ? 1 : 0,
            ts,
          )
          db.prepare(
            `INSERT OR IGNORE INTO blobs (key, workspaceId, attachmentId, filePath, mimeType, size, createdAt)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
          ).run(
            nextBlobKey,
            workspaceId,
            attachmentId,
            written.relativePath,
            mimeType || 'application/octet-stream',
            written.size,
            ts,
          )
        })
      } else {
        db.prepare(
          `INSERT OR IGNORE INTO attachments (
            id, workspaceId, taskId, projectId, filename, mimeType, size, storage, blobKey, filePath, clientVisible, createdAt
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          attachmentId,
          workspaceId,
          validTaskId,
          validProjectId,
          filename || 'attachment.bin',
          mimeType || 'application/octet-stream',
          Number(size ?? 0),
          storage === 'filesystem' ? 'filesystem' : 'indexeddb',
          blobKey ?? null,
          filePath ?? null,
          clientVisible ? 1 : 0,
          ts,
        )
      }

      return { ok: true, skipped: false, attachment: attachments.get(attachmentId) }
    },
  }

  return {
    workspaces,
    projects,
    projectInstallments,
    projectExpenses,
    projectLinks,
    projectNotes,
    tasks,
    attachments,
    timeEntries,
    focusSessions,
    goals,
    habits,
    habitEntries,
    dailyReviews,
    weeklyReviews,
    achievements,
    activity,
    meta,
    folders,
    migration,
  }
}
