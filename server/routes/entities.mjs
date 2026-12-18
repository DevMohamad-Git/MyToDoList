import { readAttachmentUpload, readJsonBody, sendJson } from './httpUtils.mjs'

function decodeSeg(seg) {
  try {
    return decodeURIComponent(seg)
  } catch {
    return seg
  }
}

function splitCsvParam(val) {
  if (!val) return undefined
  return val
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
}

function isValidTomanInt(val) {
  const num = Number(val)
  return Number.isSafeInteger(num) && num >= 0
}

function mapSqliteErrorStatus(err) {
  const msg = err instanceof Error ? err.message : String(err)
  if (msg.includes('UNIQUE constraint failed') || msg.includes('PRIMARY KEY')) {
    return { status: 409, message: msg }
  }
  if (msg.includes('FOREIGN KEY constraint failed') || msg.includes('NOT NULL constraint failed')) {
    return { status: 400, message: msg }
  }
  return { status: err?.statusCode || 500, message: msg }
}

/**
 * Handle `/api/*` REST routes for all 16 FlowOS tables + attachment blobs.
 */
export function createEntitiesRouter(store, eventBus) {
  function notify(entity, action, workspaceId, id) {
    eventBus?.emit({ type: 'entity_changed', entity, action, workspaceId, id })
  }

  function ensureWorkspaceExists(workspaceId, res) {
    const ws = store.workspaces.get(workspaceId)
    if (!ws) {
      sendJson(res, 404, { ok: false, error: `Workspace "${workspaceId}" not found` })
      return false
    }
    return true
  }

  return async function handleEntitiesRoute(req, res, url) {
    const method = (req.method || 'GET').toUpperCase()
    const parts = url.pathname.split('/').filter(Boolean).map(decodeSeg)
    // All routes handled here start with `/api/...`
    if (parts[0] !== 'api') return false

    try {
      // --- Workspaces ---
      if (parts.length === 2 && parts[1] === 'workspaces') {
        if (method === 'GET') {
          sendJson(res, 200, store.workspaces.list())
          return true
        }
        if (method === 'POST') {
          const body = await readJsonBody(req)
          if (!body.name || typeof body.name !== 'string') {
            sendJson(res, 400, { ok: false, error: 'Workspace name is required' })
            return true
          }
          const created = store.workspaces.create(body)
          notify('workspace', 'created', created.id, created.id)
          sendJson(res, 201, created)
          return true
        }
      }

      if (parts.length === 3 && parts[1] === 'workspaces') {
        const id = parts[2]
        if (method === 'GET') {
          const ws = store.workspaces.get(id)
          if (!ws) {
            sendJson(res, 404, { ok: false, error: 'Workspace not found' })
            return true
          }
          sendJson(res, 200, ws)
          return true
        }
        if (method === 'PATCH') {
          const body = await readJsonBody(req)
          const updated = store.workspaces.update(id, body)
          if (!updated) {
            sendJson(res, 404, { ok: false, error: 'Workspace not found' })
            return true
          }
          notify('workspace', 'updated', id, id)
          sendJson(res, 200, updated)
          return true
        }
        if (method === 'DELETE') {
          const removed = store.workspaces.remove(id)
          if (!removed) {
            sendJson(res, 404, { ok: false, error: 'Workspace not found' })
            return true
          }
          notify('workspace', 'deleted', id, id)
          sendJson(res, 200, { ok: true, id })
          return true
        }
      }

      // --- Workspace-scoped routes: /api/workspaces/:wsId/<resource>(/...) ---
      if (parts[1] === 'workspaces' && parts.length >= 4) {
        const wsId = parts[2]
        const resource = parts[3]

        if (parts.length === 4 && resource === 'stats' && method === 'GET') {
          if (!ensureWorkspaceExists(wsId, res)) return true
          sendJson(res, 200, store.workspaces.stats(wsId))
          return true
        }

        if (parts.length === 4 && resource === 'projects') {
          if (method === 'GET') {
            if (!ensureWorkspaceExists(wsId, res)) return true
            const statuses = splitCsvParam(url.searchParams.get('status'))
            sendJson(res, 200, store.projects.list(wsId, statuses))
            return true
          }
          if (method === 'POST') {
            if (!ensureWorkspaceExists(wsId, res)) return true
            const body = await readJsonBody(req)
            if (!body.name || typeof body.name !== 'string') {
              sendJson(res, 400, { ok: false, error: 'Project name is required' })
              return true
            }
            const created = store.projects.create(wsId, body)
            notify('project', 'created', wsId, created.id)
            sendJson(res, 201, created)
            return true
          }
        }

        if (parts.length === 5 && resource === 'projects' && parts[4] === 'reorder' && method === 'POST') {
          if (!ensureWorkspaceExists(wsId, res)) return true
          const body = await readJsonBody(req)
          if (!Array.isArray(body.ids)) {
            sendJson(res, 400, { ok: false, error: 'ids array is required' })
            return true
          }
          store.projects.reorder(wsId, body.ids)
          notify('project', 'reordered', wsId, wsId)
          sendJson(res, 200, { ok: true })
          return true
        }

        if (parts.length === 4 && resource === 'installments' && method === 'GET') {
          if (!ensureWorkspaceExists(wsId, res)) return true
          sendJson(
            res,
            200,
            store.projectInstallments.listByWorkspace(wsId, {
              status: url.searchParams.get('status') || undefined,
              projectId: url.searchParams.get('projectId') || undefined,
            }),
          )
          return true
        }

        if (parts.length === 4 && resource === 'expenses' && method === 'GET') {
          if (!ensureWorkspaceExists(wsId, res)) return true
          sendJson(
            res,
            200,
            store.projectExpenses.listByWorkspace(wsId, {
              projectId: url.searchParams.get('projectId') || undefined,
            }),
          )
          return true
        }

        if (parts.length === 4 && resource === 'project-links' && method === 'GET') {
          if (!ensureWorkspaceExists(wsId, res)) return true
          sendJson(
            res,
            200,
            store.projectLinks.listByWorkspace(wsId, {
              projectId: url.searchParams.get('projectId') || undefined,
            }),
          )
          return true
        }

        if (parts.length === 4 && resource === 'project-notes' && method === 'GET') {
          if (!ensureWorkspaceExists(wsId, res)) return true
          sendJson(
            res,
            200,
            store.projectNotes.listByWorkspace(wsId, {
              projectId: url.searchParams.get('projectId') || undefined,
              noteType: url.searchParams.get('noteType') || undefined,
            }),
          )
          return true
        }

        if (parts.length === 6 && resource === 'projects' && parts[5] === 'installments') {
          const projectId = parts[4]
          if (!ensureWorkspaceExists(wsId, res)) return true
          const proj = store.projects.get(projectId)
          if (!proj || proj.workspaceId !== wsId) {
            sendJson(res, 404, { ok: false, error: 'Project not found' })
            return true
          }
          if (method === 'GET') {
            sendJson(res, 200, store.projectInstallments.listByProject(projectId))
            return true
          }
          if (method === 'POST') {
            const body = await readJsonBody(req)
            if (!body.title || typeof body.title !== 'string' || !body.title.trim()) {
              sendJson(res, 400, { ok: false, error: 'Installment title is required' })
              return true
            }
            if (body.amount === undefined || !isValidTomanInt(body.amount)) {
              sendJson(res, 400, { ok: false, error: 'Installment amount must be a non-negative integer' })
              return true
            }
            const created = store.projectInstallments.create(wsId, projectId, body)
            notify('projectInstallment', 'created', wsId, created.id)
            sendJson(res, 201, created)
            return true
          }
        }

        if (parts.length === 6 && resource === 'projects' && parts[5] === 'expenses') {
          const projectId = parts[4]
          if (!ensureWorkspaceExists(wsId, res)) return true
          const proj = store.projects.get(projectId)
          if (!proj || proj.workspaceId !== wsId) {
            sendJson(res, 404, { ok: false, error: 'Project not found' })
            return true
          }
          if (method === 'GET') {
            sendJson(res, 200, store.projectExpenses.listByProject(projectId))
            return true
          }
          if (method === 'POST') {
            const body = await readJsonBody(req)
            if (body.amount === undefined || !isValidTomanInt(body.amount)) {
              sendJson(res, 400, { ok: false, error: 'Expense amount must be a non-negative integer' })
              return true
            }
            const created = store.projectExpenses.create(wsId, projectId, body)
            notify('projectExpense', 'created', wsId, created.id)
            sendJson(res, 201, created)
            return true
          }
        }

        if (parts.length === 6 && resource === 'projects' && parts[5] === 'links') {
          const projectId = parts[4]
          if (!ensureWorkspaceExists(wsId, res)) return true
          const proj = store.projects.get(projectId)
          if (!proj || proj.workspaceId !== wsId) {
            sendJson(res, 404, { ok: false, error: 'Project not found' })
            return true
          }
          if (method === 'GET') {
            sendJson(res, 200, store.projectLinks.listByProject(projectId))
            return true
          }
          if (method === 'POST') {
            const body = await readJsonBody(req)
            if (!body.url || typeof body.url !== 'string' || !body.url.trim()) {
              sendJson(res, 400, { ok: false, error: 'Link URL is required' })
              return true
            }
            const created = store.projectLinks.create(wsId, projectId, body)
            notify('projectLink', 'created', wsId, created.id)
            sendJson(res, 201, created)
            return true
          }
        }

        if (parts.length === 6 && resource === 'projects' && parts[5] === 'notes') {
          const projectId = parts[4]
          if (!ensureWorkspaceExists(wsId, res)) return true
          const proj = store.projects.get(projectId)
          if (!proj || proj.workspaceId !== wsId) {
            sendJson(res, 404, { ok: false, error: 'Project not found' })
            return true
          }
          if (method === 'GET') {
            sendJson(res, 200, store.projectNotes.listByProject(projectId))
            return true
          }
          if (method === 'POST') {
            const body = await readJsonBody(req)
            if (!body.title || typeof body.title !== 'string' || !body.title.trim()) {
              sendJson(res, 400, { ok: false, error: 'Note title is required' })
              return true
            }
            const created = store.projectNotes.create(wsId, projectId, body)
            notify('projectNote', 'created', wsId, created.id)
            sendJson(res, 201, created)
            return true
          }
        }

        if (parts.length === 4 && resource === 'tasks') {
          if (method === 'GET') {
            if (!ensureWorkspaceExists(wsId, res)) return true
            const archivedParam = url.searchParams.get('archived')
            const filters = {
              status: url.searchParams.get('status') || undefined,
              projectId: url.searchParams.get('projectId') || undefined,
              milestoneId: url.searchParams.has('milestoneId') ? url.searchParams.get('milestoneId') : undefined,
              goalId: url.searchParams.get('goalId') || undefined,
              parentTaskId: url.searchParams.has('parentTaskId') ? url.searchParams.get('parentTaskId') : undefined,
              archived: archivedParam === null ? undefined : archivedParam === 'true' || archivedParam === '1',
            }
            sendJson(res, 200, store.tasks.list(wsId, filters))
            return true
          }
          if (method === 'POST') {
            if (!ensureWorkspaceExists(wsId, res)) return true
            const body = await readJsonBody(req)
            if (!body.title || typeof body.title !== 'string') {
              sendJson(res, 400, { ok: false, error: 'Task title is required' })
              return true
            }
            const created = store.tasks.create(wsId, body)
            notify('task', 'created', wsId, created.id)
            sendJson(res, 201, created)
            return true
          }
        }

        if (parts.length === 5 && resource === 'tasks' && parts[4] === 'bulk-schedule' && method === 'POST') {
          if (!ensureWorkspaceExists(wsId, res)) return true
          const body = await readJsonBody(req)
          if (!Array.isArray(body.patches)) {
            sendJson(res, 400, { ok: false, error: 'patches array is required' })
            return true
          }
          const updated = store.tasks.bulkUpdateSchedule(wsId, body.patches)
          notify('task', 'updated', wsId, wsId)
          sendJson(res, 200, updated)
          return true
        }

        if (parts.length === 4 && resource === 'attachments') {
          if (method === 'GET') {
            if (!ensureWorkspaceExists(wsId, res)) return true
            sendJson(
              res,
              200,
              store.attachments.list(wsId, {
                taskId: url.searchParams.get('taskId') || undefined,
                projectId: url.searchParams.get('projectId') || undefined,
              }),
            )
            return true
          }
          if (method === 'POST') {
            if (!ensureWorkspaceExists(wsId, res)) return true
            const upload = await readAttachmentUpload(req, url)
            const created = store.attachments.createWithBlob(wsId, upload)
            notify('attachment', 'created', wsId, created.id)
            sendJson(res, 201, created)
            return true
          }
        }

        if (parts.length === 4 && resource === 'time-entries') {
          if (method === 'GET') {
            if (!ensureWorkspaceExists(wsId, res)) return true
            sendJson(
              res,
              200,
              store.timeEntries.list(wsId, {
                taskId: url.searchParams.get('taskId') || undefined,
                day: url.searchParams.get('day') || undefined,
                startDay: url.searchParams.get('startDay') || undefined,
                endDay: url.searchParams.get('endDay') || undefined,
              }),
            )
            return true
          }
          if (method === 'POST') {
            if (!ensureWorkspaceExists(wsId, res)) return true
            const body = await readJsonBody(req)
            const created = store.timeEntries.create(wsId, body)
            notify('timeEntry', 'created', wsId, created.id)
            sendJson(res, 201, created)
            return true
          }
        }

        if (parts.length === 4 && resource === 'focus-sessions') {
          if (method === 'GET') {
            if (!ensureWorkspaceExists(wsId, res)) return true
            sendJson(
              res,
              200,
              store.focusSessions.list(wsId, {
                taskId: url.searchParams.get('taskId') || undefined,
                day: url.searchParams.get('day') || undefined,
                startDay: url.searchParams.get('startDay') || undefined,
                endDay: url.searchParams.get('endDay') || undefined,
              }),
            )
            return true
          }
          if (method === 'POST') {
            if (!ensureWorkspaceExists(wsId, res)) return true
            const body = await readJsonBody(req)
            const created = store.focusSessions.create(wsId, body)
            notify('focusSession', 'created', wsId, created.id)
            sendJson(res, 201, created)
            return true
          }
        }

        if (parts.length === 4 && resource === 'goals') {
          if (method === 'GET') {
            if (!ensureWorkspaceExists(wsId, res)) return true
            const statuses = splitCsvParam(url.searchParams.get('status'))
            sendJson(res, 200, store.goals.list(wsId, statuses))
            return true
          }
          if (method === 'POST') {
            if (!ensureWorkspaceExists(wsId, res)) return true
            const body = await readJsonBody(req)
            if (!body.title || typeof body.title !== 'string') {
              sendJson(res, 400, { ok: false, error: 'Goal title is required' })
              return true
            }
            const created = store.goals.create(wsId, body)
            notify('goal', 'created', wsId, created.id)
            sendJson(res, 201, created)
            return true
          }
        }

        if (parts.length === 5 && resource === 'goals' && parts[4] === 'reorder' && method === 'POST') {
          if (!ensureWorkspaceExists(wsId, res)) return true
          const body = await readJsonBody(req)
          if (!Array.isArray(body.ids)) {
            sendJson(res, 400, { ok: false, error: 'ids array is required' })
            return true
          }
          store.goals.reorder(wsId, body.ids)
          notify('goal', 'reordered', wsId, wsId)
          sendJson(res, 200, { ok: true })
          return true
        }

        if (parts.length === 4 && resource === 'habits') {
          if (method === 'GET') {
            if (!ensureWorkspaceExists(wsId, res)) return true
            const includeArchived = url.searchParams.get('includeArchived') === 'true'
            sendJson(res, 200, store.habits.list(wsId, includeArchived))
            return true
          }
          if (method === 'POST') {
            if (!ensureWorkspaceExists(wsId, res)) return true
            const body = await readJsonBody(req)
            if (!body.title || typeof body.title !== 'string') {
              sendJson(res, 400, { ok: false, error: 'Habit title is required' })
              return true
            }
            const created = store.habits.create(wsId, body)
            notify('habit', 'created', wsId, created.id)
            sendJson(res, 201, created)
            return true
          }
        }

        if (parts.length === 4 && resource === 'habit-entries') {
          if (method === 'GET') {
            if (!ensureWorkspaceExists(wsId, res)) return true
            sendJson(
              res,
              200,
              store.habitEntries.list(wsId, {
                habitId: url.searchParams.get('habitId') || undefined,
                day: url.searchParams.get('day') || undefined,
                startDay: url.searchParams.get('startDay') || undefined,
                endDay: url.searchParams.get('endDay') || undefined,
              }),
            )
            return true
          }
          if (method === 'POST') {
            if (!ensureWorkspaceExists(wsId, res)) return true
            const body = await readJsonBody(req)
            if (!body.habitId || !body.day) {
              sendJson(res, 400, { ok: false, error: 'habitId and day are required' })
              return true
            }
            const entry = store.habitEntries.upsert(wsId, body)
            notify('habitEntry', 'upserted', wsId, entry.id)
            sendJson(res, 201, entry)
            return true
          }
        }

        if (resource === 'daily-reviews') {
          if (parts.length === 4 && method === 'GET') {
            if (!ensureWorkspaceExists(wsId, res)) return true
            sendJson(
              res,
              200,
              store.dailyReviews.list(wsId, {
                day: url.searchParams.get('day') || undefined,
                startDay: url.searchParams.get('startDay') || undefined,
                endDay: url.searchParams.get('endDay') || undefined,
              }),
            )
            return true
          }
          if (parts.length === 4 && method === 'POST') {
            if (!ensureWorkspaceExists(wsId, res)) return true
            const body = await readJsonBody(req)
            if (!body.day) {
              sendJson(res, 400, { ok: false, error: 'day is required' })
              return true
            }
            const saved = store.dailyReviews.upsert(wsId, body.day, body)
            notify('dailyReview', 'upserted', wsId, saved.id)
            sendJson(res, 200, saved)
            return true
          }
          if (parts.length === 5 && method === 'PUT') {
            if (!ensureWorkspaceExists(wsId, res)) return true
            const body = await readJsonBody(req)
            const saved = store.dailyReviews.upsert(wsId, parts[4], body)
            notify('dailyReview', 'upserted', wsId, saved.id)
            sendJson(res, 200, saved)
            return true
          }
        }

        if (resource === 'weekly-reviews') {
          if (parts.length === 4 && method === 'GET') {
            if (!ensureWorkspaceExists(wsId, res)) return true
            sendJson(res, 200, store.weeklyReviews.list(wsId, url.searchParams.get('weekStart') || undefined))
            return true
          }
          if (parts.length === 4 && method === 'POST') {
            if (!ensureWorkspaceExists(wsId, res)) return true
            const body = await readJsonBody(req)
            if (!body.weekStart) {
              sendJson(res, 400, { ok: false, error: 'weekStart is required' })
              return true
            }
            const saved = store.weeklyReviews.upsert(wsId, body.weekStart, body)
            notify('weeklyReview', 'upserted', wsId, saved.id)
            sendJson(res, 200, saved)
            return true
          }
          if (parts.length === 5 && method === 'PUT') {
            if (!ensureWorkspaceExists(wsId, res)) return true
            const body = await readJsonBody(req)
            const saved = store.weeklyReviews.upsert(wsId, parts[4], body)
            notify('weeklyReview', 'upserted', wsId, saved.id)
            sendJson(res, 200, saved)
            return true
          }
        }

        if (parts.length === 4 && resource === 'achievements') {
          if (method === 'GET') {
            if (!ensureWorkspaceExists(wsId, res)) return true
            sendJson(res, 200, store.achievements.list(wsId))
            return true
          }
          if (method === 'POST') {
            if (!ensureWorkspaceExists(wsId, res)) return true
            const body = await readJsonBody(req)
            if (!body.achievementKey) {
              sendJson(res, 400, { ok: false, error: 'achievementKey is required' })
              return true
            }
            const result = store.achievements.award(wsId, body)
            if (result.created) notify('achievement', 'created', wsId, result.record.id)
            sendJson(res, result.created ? 201 : 200, result.record)
            return true
          }
        }

        if (parts.length === 4 && resource === 'activity') {
          if (method === 'GET') {
            if (!ensureWorkspaceExists(wsId, res)) return true
            sendJson(
              res,
              200,
              store.activity.list(wsId, {
                entityId: url.searchParams.get('entityId') || undefined,
                startDay: url.searchParams.get('startDay') || undefined,
                endDay: url.searchParams.get('endDay') || undefined,
                limit: url.searchParams.get('limit') || undefined,
              }),
            )
            return true
          }
          if (method === 'POST') {
            if (!ensureWorkspaceExists(wsId, res)) return true
            const body = await readJsonBody(req)
            const created = store.activity.create(wsId, body)
            notify('activity', 'created', wsId, created.id)
            sendJson(res, 201, created)
            return true
          }
        }
      }

      // --- Item-level routes by ID: /api/<collection>/<id> ---
      if (parts.length === 3 && parts[1] === 'projects') {
        const id = parts[2]
        if (method === 'GET') {
          const item = store.projects.get(id)
          if (!item) return sendJson(res, 404, { ok: false, error: 'Project not found' }), true
          sendJson(res, 200, item)
          return true
        }
        if (method === 'PATCH') {
          const body = await readJsonBody(req)
          if (body.contractAmount !== undefined && body.contractAmount !== null && !isValidTomanInt(body.contractAmount)) {
            sendJson(res, 400, { ok: false, error: 'contractAmount must be a non-negative integer' })
            return true
          }
          const updated = store.projects.update(id, body)
          if (!updated) return sendJson(res, 404, { ok: false, error: 'Project not found' }), true
          notify('project', 'updated', updated.workspaceId, id)
          sendJson(res, 200, updated)
          return true
        }
        if (method === 'DELETE') {
          const before = store.projects.get(id)
          if (!before) return sendJson(res, 404, { ok: false, error: 'Project not found' }), true
          const deleteTasksParam = url.searchParams.get('deleteTasks')
          const taskStrategyParam = url.searchParams.get('taskStrategy')
          const deleteTasks =
            deleteTasksParam === 'true' || deleteTasksParam === '1' || taskStrategyParam === 'delete'
          const summary = store.projects.remove(id, { deleteTasks })
          notify('project', 'deleted', before.workspaceId, id)
          sendJson(res, 200, { ok: true, id, ...summary })
          return true
        }
      }

      if (parts.length === 3 && parts[1] === 'installments') {
        const id = parts[2]
        if (method === 'GET') {
          const item = store.projectInstallments.get(id)
          if (!item) return sendJson(res, 404, { ok: false, error: 'Installment not found' }), true
          sendJson(res, 200, item)
          return true
        }
        if (method === 'PATCH') {
          const body = await readJsonBody(req)
          if (body.amount !== undefined && !isValidTomanInt(body.amount)) {
            sendJson(res, 400, { ok: false, error: 'Installment amount must be a non-negative integer' })
            return true
          }
          const updated = store.projectInstallments.update(id, body)
          if (!updated) return sendJson(res, 404, { ok: false, error: 'Installment not found' }), true
          notify('projectInstallment', 'updated', updated.workspaceId, id)
          sendJson(res, 200, updated)
          return true
        }
        if (method === 'DELETE') {
          const before = store.projectInstallments.get(id)
          if (!before) return sendJson(res, 404, { ok: false, error: 'Installment not found' }), true
          store.projectInstallments.remove(id)
          notify('projectInstallment', 'deleted', before.workspaceId, id)
          sendJson(res, 200, { ok: true, id })
          return true
        }
      }

      if (parts.length === 3 && parts[1] === 'expenses') {
        const id = parts[2]
        if (method === 'GET') {
          const item = store.projectExpenses.get(id)
          if (!item) return sendJson(res, 404, { ok: false, error: 'Expense not found' }), true
          sendJson(res, 200, item)
          return true
        }
        if (method === 'PATCH') {
          const body = await readJsonBody(req)
          if (body.amount !== undefined && !isValidTomanInt(body.amount)) {
            sendJson(res, 400, { ok: false, error: 'Expense amount must be a non-negative integer' })
            return true
          }
          const updated = store.projectExpenses.update(id, body)
          if (!updated) return sendJson(res, 404, { ok: false, error: 'Expense not found' }), true
          notify('projectExpense', 'updated', updated.workspaceId, id)
          sendJson(res, 200, updated)
          return true
        }
        if (method === 'DELETE') {
          const before = store.projectExpenses.get(id)
          if (!before) return sendJson(res, 404, { ok: false, error: 'Expense not found' }), true
          store.projectExpenses.remove(id)
          notify('projectExpense', 'deleted', before.workspaceId, id)
          sendJson(res, 200, { ok: true, id })
          return true
        }
      }

      if (parts.length === 3 && parts[1] === 'project-links') {
        const id = parts[2]
        if (method === 'GET') {
          const item = store.projectLinks.get(id)
          if (!item) return sendJson(res, 404, { ok: false, error: 'Link not found' }), true
          sendJson(res, 200, item)
          return true
        }
        if (method === 'PATCH') {
          const body = await readJsonBody(req)
          const updated = store.projectLinks.update(id, body)
          if (!updated) return sendJson(res, 404, { ok: false, error: 'Link not found' }), true
          notify('projectLink', 'updated', updated.workspaceId, id)
          sendJson(res, 200, updated)
          return true
        }
        if (method === 'DELETE') {
          const before = store.projectLinks.get(id)
          if (!before) return sendJson(res, 404, { ok: false, error: 'Link not found' }), true
          store.projectLinks.remove(id)
          notify('projectLink', 'deleted', before.workspaceId, id)
          sendJson(res, 200, { ok: true, id })
          return true
        }
      }

      if (parts.length === 3 && parts[1] === 'project-notes') {
        const id = parts[2]
        if (method === 'GET') {
          const item = store.projectNotes.get(id)
          if (!item) return sendJson(res, 404, { ok: false, error: 'Note not found' }), true
          sendJson(res, 200, item)
          return true
        }
        if (method === 'PATCH') {
          const body = await readJsonBody(req)
          const updated = store.projectNotes.update(id, body)
          if (!updated) return sendJson(res, 404, { ok: false, error: 'Note not found' }), true
          notify('projectNote', 'updated', updated.workspaceId, id)
          sendJson(res, 200, updated)
          return true
        }
        if (method === 'DELETE') {
          const before = store.projectNotes.get(id)
          if (!before) return sendJson(res, 404, { ok: false, error: 'Note not found' }), true
          store.projectNotes.remove(id)
          notify('projectNote', 'deleted', before.workspaceId, id)
          sendJson(res, 200, { ok: true, id })
          return true
        }
      }

      if (parts.length === 3 && parts[1] === 'tasks') {
        const id = parts[2]
        if (method === 'GET') {
          const item = store.tasks.get(id)
          if (!item) return sendJson(res, 404, { ok: false, error: 'Task not found' }), true
          sendJson(res, 200, item)
          return true
        }
        if (method === 'PATCH') {
          const body = await readJsonBody(req)
          const updated = store.tasks.update(id, body)
          if (!updated) return sendJson(res, 404, { ok: false, error: 'Task not found' }), true
          notify('task', 'updated', updated.workspaceId, id)
          sendJson(res, 200, updated)
          return true
        }
        if (method === 'DELETE') {
          const before = store.tasks.get(id)
          if (!before) return sendJson(res, 404, { ok: false, error: 'Task not found' }), true
          const summary = store.tasks.remove(id)
          notify('task', 'deleted', before.workspaceId, id)
          sendJson(res, 200, { ok: true, id, ...summary })
          return true
        }
      }

      if (parts.length === 3 && parts[1] === 'installments') {
        const id = parts[2]
        if (method === 'GET') {
          const item = store.projectInstallments.get(id)
          if (!item) return sendJson(res, 404, { ok: false, error: 'Installment not found' }), true
          sendJson(res, 200, item)
          return true
        }
        if (method === 'PATCH') {
          const body = await readJsonBody(req)
          if (body.amount !== undefined && !isValidTomanInt(body.amount)) {
            sendJson(res, 400, { ok: false, error: 'Installment amount must be a non-negative integer' })
            return true
          }
          const updated = store.projectInstallments.update(id, body)
          if (!updated) return sendJson(res, 404, { ok: false, error: 'Installment not found' }), true
          notify('projectInstallment', 'updated', updated.workspaceId, id)
          sendJson(res, 200, updated)
          return true
        }
        if (method === 'DELETE') {
          const before = store.projectInstallments.get(id)
          if (!before) return sendJson(res, 404, { ok: false, error: 'Installment not found' }), true
          store.projectInstallments.remove(id)
          notify('projectInstallment', 'deleted', before.workspaceId, id)
          sendJson(res, 200, { ok: true, id })
          return true
        }
      }

      if (parts.length === 3 && parts[1] === 'expenses') {
        const id = parts[2]
        if (method === 'GET') {
          const item = store.projectExpenses.get(id)
          if (!item) return sendJson(res, 404, { ok: false, error: 'Expense not found' }), true
          sendJson(res, 200, item)
          return true
        }
        if (method === 'PATCH') {
          const body = await readJsonBody(req)
          if (body.amount !== undefined && !isValidTomanInt(body.amount)) {
            sendJson(res, 400, { ok: false, error: 'Expense amount must be a non-negative integer' })
            return true
          }
          const updated = store.projectExpenses.update(id, body)
          if (!updated) return sendJson(res, 404, { ok: false, error: 'Expense not found' }), true
          notify('projectExpense', 'updated', updated.workspaceId, id)
          sendJson(res, 200, updated)
          return true
        }
        if (method === 'DELETE') {
          const before = store.projectExpenses.get(id)
          if (!before) return sendJson(res, 404, { ok: false, error: 'Expense not found' }), true
          store.projectExpenses.remove(id)
          notify('projectExpense', 'deleted', before.workspaceId, id)
          sendJson(res, 200, { ok: true, id })
          return true
        }
      }

      if (parts.length === 3 && parts[1] === 'project-links') {
        const id = parts[2]
        if (method === 'GET') {
          const item = store.projectLinks.get(id)
          if (!item) return sendJson(res, 404, { ok: false, error: 'Link not found' }), true
          sendJson(res, 200, item)
          return true
        }
        if (method === 'PATCH') {
          const body = await readJsonBody(req)
          const updated = store.projectLinks.update(id, body)
          if (!updated) return sendJson(res, 404, { ok: false, error: 'Link not found' }), true
          notify('projectLink', 'updated', updated.workspaceId, id)
          sendJson(res, 200, updated)
          return true
        }
        if (method === 'DELETE') {
          const before = store.projectLinks.get(id)
          if (!before) return sendJson(res, 404, { ok: false, error: 'Link not found' }), true
          store.projectLinks.remove(id)
          notify('projectLink', 'deleted', before.workspaceId, id)
          sendJson(res, 200, { ok: true, id })
          return true
        }
      }

      if (parts.length === 3 && parts[1] === 'project-notes') {
        const id = parts[2]
        if (method === 'GET') {
          const item = store.projectNotes.get(id)
          if (!item) return sendJson(res, 404, { ok: false, error: 'Note not found' }), true
          sendJson(res, 200, item)
          return true
        }
        if (method === 'PATCH') {
          const body = await readJsonBody(req)
          const updated = store.projectNotes.update(id, body)
          if (!updated) return sendJson(res, 404, { ok: false, error: 'Note not found' }), true
          notify('projectNote', 'updated', updated.workspaceId, id)
          sendJson(res, 200, updated)
          return true
        }
        if (method === 'DELETE') {
          const before = store.projectNotes.get(id)
          if (!before) return sendJson(res, 404, { ok: false, error: 'Note not found' }), true
          store.projectNotes.remove(id)
          notify('projectNote', 'deleted', before.workspaceId, id)
          sendJson(res, 200, { ok: true, id })
          return true
        }
      }

      if (parts[1] === 'attachments' && (parts.length === 3 || (parts.length === 4 && (parts[3] === 'content' || parts[3] === 'download')))) {
        const id = parts[2]
        if (parts.length === 4 && method === 'GET') {
          const opened = await store.attachments.openContentStream(id)
          if (!opened) {
            sendJson(res, 404, { ok: false, error: 'Attachment not found' })
            return true
          }
          const { attachment, stream, size } = opened
          const safeFilename = encodeURIComponent(attachment.filename || 'attachment')
          const disposition = parts[3] === 'download' ? 'attachment' : 'inline'

          await new Promise((resolve) => {
            let settled = false
            const cleanup = () => {
              res.off('close', onResClose)
              res.off('error', onResError)
              res.off('finish', onResFinish)
              stream.off('error', onStreamError)
              stream.off('open', onStreamOpen)
            }
            const done = () => {
              if (settled) return
              settled = true
              cleanup()
              resolve()
            }
            const onResFinish = () => {
              done()
            }
            const onResClose = () => {
              if (!res.writableFinished) {
                stream.destroy()
              }
              done()
            }
            const onResError = () => {
              stream.destroy()
              done()
            }
            const onStreamError = (err) => {
              stream.destroy()
              if (!res.headersSent) {
                if (err && err.code === 'ENOENT') {
                  sendJson(res, 404, { ok: false, error: 'Attachment not found' })
                } else {
                  sendJson(res, 500, {
                    ok: false,
                    error: err instanceof Error ? err.message : 'Failed to stream attachment',
                  })
                }
              } else if (!res.writableEnded) {
                res.destroy(err)
              }
              done()
            }
            const onStreamOpen = () => {
              if (settled || res.destroyed) {
                stream.destroy()
                done()
                return
              }
              res.writeHead(200, {
                'Content-Type': attachment.mimeType || 'application/octet-stream',
                'Content-Length': size,
                'Content-Disposition': `${disposition}; filename*=UTF-8''${safeFilename}`,
                'Cache-Control': 'no-store',
              })
              stream.pipe(res)
            }

            res.on('close', onResClose)
            res.on('error', onResError)
            res.on('finish', onResFinish)
            stream.on('error', onStreamError)
            stream.once('open', onStreamOpen)
          })
          return true
        }
        if (parts.length === 3 && method === 'GET') {
          const item = store.attachments.get(id)
          if (!item) return sendJson(res, 404, { ok: false, error: 'Attachment not found' }), true
          sendJson(res, 200, item)
          return true
        }
        if (parts.length === 3 && method === 'PATCH') {
          const body = await readJsonBody(req)
          if (!body || typeof body !== 'object' || Array.isArray(body)) {
            return sendJson(res, 400, { ok: false, error: 'Invalid JSON body' }), true
          }
          if (body.clientVisible !== undefined && typeof body.clientVisible !== 'boolean') {
            return sendJson(res, 400, { ok: false, error: 'clientVisible must be a boolean' }), true
          }
          if (
            body.filename !== undefined &&
            (typeof body.filename !== 'string' || body.filename.trim().length === 0)
          ) {
            return sendJson(res, 400, { ok: false, error: 'filename must be a non-empty string' }), true
          }
          const updated = store.attachments.update(id, {
            ...(body.clientVisible !== undefined ? { clientVisible: body.clientVisible } : {}),
            ...(body.filename !== undefined ? { filename: body.filename } : {}),
          })
          if (!updated) return sendJson(res, 404, { ok: false, error: 'Attachment not found' }), true
          notify('attachment', 'updated', updated.workspaceId, id)
          sendJson(res, 200, updated)
          return true
        }
        if (parts.length === 3 && method === 'DELETE') {
          const before = store.attachments.get(id)
          if (!before) return sendJson(res, 404, { ok: false, error: 'Attachment not found' }), true
          store.attachments.remove(id)
          notify('attachment', 'deleted', before.workspaceId, id)
          sendJson(res, 200, { ok: true, id })
          return true
        }
      }

      if (parts.length === 3 && parts[1] === 'time-entries') {
        const id = parts[2]
        if (method === 'GET') {
          const item = store.timeEntries.get(id)
          if (!item) return sendJson(res, 404, { ok: false, error: 'Time entry not found' }), true
          sendJson(res, 200, item)
          return true
        }
        if (method === 'PATCH') {
          const body = await readJsonBody(req)
          const updated = store.timeEntries.update(id, body)
          if (!updated) return sendJson(res, 404, { ok: false, error: 'Time entry not found' }), true
          notify('timeEntry', 'updated', updated.workspaceId, id)
          sendJson(res, 200, updated)
          return true
        }
        if (method === 'DELETE') {
          const before = store.timeEntries.get(id)
          if (!before) return sendJson(res, 404, { ok: false, error: 'Time entry not found' }), true
          store.timeEntries.remove(id)
          notify('timeEntry', 'deleted', before.workspaceId, id)
          sendJson(res, 200, { ok: true, id })
          return true
        }
      }

      if (parts.length === 3 && parts[1] === 'focus-sessions') {
        const id = parts[2]
        if (method === 'GET') {
          const item = store.focusSessions.get(id)
          if (!item) return sendJson(res, 404, { ok: false, error: 'Focus session not found' }), true
          sendJson(res, 200, item)
          return true
        }
        if (method === 'PATCH') {
          const body = await readJsonBody(req)
          const updated = store.focusSessions.update(id, body)
          if (!updated) return sendJson(res, 404, { ok: false, error: 'Focus session not found' }), true
          notify('focusSession', 'updated', updated.workspaceId, id)
          sendJson(res, 200, updated)
          return true
        }
        if (method === 'DELETE') {
          const before = store.focusSessions.get(id)
          if (!before) return sendJson(res, 404, { ok: false, error: 'Focus session not found' }), true
          store.focusSessions.remove(id)
          notify('focusSession', 'deleted', before.workspaceId, id)
          sendJson(res, 200, { ok: true, id })
          return true
        }
      }

      if (parts.length === 3 && parts[1] === 'goals') {
        const id = parts[2]
        if (method === 'GET') {
          const item = store.goals.get(id)
          if (!item) return sendJson(res, 404, { ok: false, error: 'Goal not found' }), true
          sendJson(res, 200, item)
          return true
        }
        if (method === 'PATCH') {
          const body = await readJsonBody(req)
          const updated = store.goals.update(id, body)
          if (!updated) return sendJson(res, 404, { ok: false, error: 'Goal not found' }), true
          notify('goal', 'updated', updated.workspaceId, id)
          sendJson(res, 200, updated)
          return true
        }
        if (method === 'DELETE') {
          const before = store.goals.get(id)
          if (!before) return sendJson(res, 404, { ok: false, error: 'Goal not found' }), true
          store.goals.remove(id)
          notify('goal', 'deleted', before.workspaceId, id)
          sendJson(res, 200, { ok: true, id })
          return true
        }
      }

      if (parts.length === 3 && parts[1] === 'habits') {
        const id = parts[2]
        if (method === 'GET') {
          const item = store.habits.get(id)
          if (!item) return sendJson(res, 404, { ok: false, error: 'Habit not found' }), true
          sendJson(res, 200, item)
          return true
        }
        if (method === 'PATCH') {
          const body = await readJsonBody(req)
          const updated = store.habits.update(id, body)
          if (!updated) return sendJson(res, 404, { ok: false, error: 'Habit not found' }), true
          notify('habit', 'updated', updated.workspaceId, id)
          sendJson(res, 200, updated)
          return true
        }
        if (method === 'DELETE') {
          const before = store.habits.get(id)
          if (!before) return sendJson(res, 404, { ok: false, error: 'Habit not found' }), true
          store.habits.remove(id)
          notify('habit', 'deleted', before.workspaceId, id)
          sendJson(res, 200, { ok: true, id })
          return true
        }
      }

      if (parts.length === 3 && parts[1] === 'habit-entries') {
        const id = parts[2]
        if (method === 'PATCH') {
          const body = await readJsonBody(req)
          const updated = store.habitEntries.update(id, body)
          if (!updated) return sendJson(res, 404, { ok: false, error: 'Habit entry not found' }), true
          notify('habitEntry', 'updated', updated.workspaceId, id)
          sendJson(res, 200, updated)
          return true
        }
        if (method === 'DELETE') {
          const removed = store.habitEntries.remove(id)
          if (!removed) return sendJson(res, 404, { ok: false, error: 'Habit entry not found' }), true
          notify('habitEntry', 'deleted', null, id)
          sendJson(res, 200, { ok: true, id })
          return true
        }
      }

      if (parts.length === 3 && parts[1] === 'daily-reviews' && method === 'DELETE') {
        const removed = store.dailyReviews.remove(parts[2])
        if (!removed) return sendJson(res, 404, { ok: false, error: 'Daily review not found' }), true
        notify('dailyReview', 'deleted', null, parts[2])
        sendJson(res, 200, { ok: true, id: parts[2] })
        return true
      }

      if (parts.length === 3 && parts[1] === 'weekly-reviews' && method === 'DELETE') {
        const removed = store.weeklyReviews.remove(parts[2])
        if (!removed) return sendJson(res, 404, { ok: false, error: 'Weekly review not found' }), true
        notify('weeklyReview', 'deleted', null, parts[2])
        sendJson(res, 200, { ok: true, id: parts[2] })
        return true
      }

      if (parts.length === 3 && parts[1] === 'achievements' && method === 'DELETE') {
        const removed = store.achievements.remove(parts[2])
        if (!removed) return sendJson(res, 404, { ok: false, error: 'Achievement not found' }), true
        notify('achievement', 'deleted', null, parts[2])
        sendJson(res, 200, { ok: true, id: parts[2] })
        return true
      }

      if (parts.length === 3 && parts[1] === 'activity' && method === 'DELETE') {
        const removed = store.activity.remove(parts[2])
        if (!removed) return sendJson(res, 404, { ok: false, error: 'Activity not found' }), true
        notify('activity', 'deleted', null, parts[2])
        sendJson(res, 200, { ok: true, id: parts[2] })
        return true
      }

      // --- Meta & Folders ---
      if (parts[1] === 'meta') {
        if (parts.length === 2 && method === 'GET') {
          sendJson(res, 200, store.meta.list())
          return true
        }
        if (parts.length === 3) {
          const key = parts[2]
          if (method === 'GET') {
            const row = store.meta.get(key)
            if (!row) return sendJson(res, 404, { ok: false, error: 'Meta key not found' }), true
            sendJson(res, 200, row)
            return true
          }
          if (method === 'PUT') {
            const body = await readJsonBody(req)
            const saved = store.meta.set(key, body.value)
            notify('meta', 'upserted', null, key)
            sendJson(res, 200, saved)
            return true
          }
          if (method === 'DELETE') {
            const removed = store.meta.remove(key)
            if (!removed) return sendJson(res, 404, { ok: false, error: 'Meta key not found' }), true
            notify('meta', 'deleted', null, key)
            sendJson(res, 200, { ok: true, key })
            return true
          }
        }
      }

      if (parts[1] === 'folders') {
        if (parts.length === 2 && method === 'GET') {
          sendJson(res, 200, store.folders.list())
          return true
        }
        if (parts.length === 3) {
          const wsId = parts[2]
          if (method === 'PUT') {
            if (!ensureWorkspaceExists(wsId, res)) return true
            const body = await readJsonBody(req)
            const saved = store.folders.set(wsId, body)
            notify('folder', 'upserted', wsId, wsId)
            sendJson(res, 200, saved)
            return true
          }
          if (method === 'DELETE') {
            const removed = store.folders.remove(wsId)
            if (!removed) return sendJson(res, 404, { ok: false, error: 'Folder record not found' }), true
            notify('folder', 'deleted', wsId, wsId)
            sendJson(res, 200, { ok: true, workspaceId: wsId })
            return true
          }
        }
      }

      return false
    } catch (err) {
      const mapped = mapSqliteErrorStatus(err)
      sendJson(res, mapped.status, { ok: false, error: mapped.message })
      return true
    }
  }
}
