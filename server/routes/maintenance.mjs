import {
  clearAllSnapshotsServer,
  createSnapshotServer,
  diagnoseWorkspaceServer,
  listSnapshotsServer,
  optimizeWorkspaceServer,
  restoreSnapshotServer,
  deleteSnapshotServer,
} from '../db/maintenance.mjs'
import { readJsonBody, sendJson } from './httpUtils.mjs'

function decodeSeg(seg) {
  try {
    return decodeURIComponent(seg)
  } catch {
    return seg
  }
}

/**
 * REST routes for workspace database diagnostics, optimization (VACUUM / WAL checkpoint),
 * and server-side restore points (snapshots).
 */
export function createMaintenanceRouter({ db, dbPath, dataDir, store, getDbDiagnostics, eventBus }) {
  return async function handleMaintenanceRoute(req, res, url) {
    const method = (req.method || 'GET').toUpperCase()
    const parts = url.pathname.split('/').filter(Boolean).map(decodeSeg)

    // /api/workspaces/:wsId/maintenance/* or /api/workspaces/:wsId/snapshots(/*)
    if (parts[0] !== 'api' || parts[1] !== 'workspaces' || parts.length < 4) {
      return false
    }

    const wsId = parts[2]
    const resource = parts[3]
    if (resource !== 'maintenance' && resource !== 'snapshots') {
      return false
    }

    try {
      const ws = store.workspaces.get(wsId)
      if (!ws) {
        sendJson(res, 404, { ok: false, error: `Workspace "${wsId}" not found` })
        return true
      }

      if (resource === 'maintenance') {
        if (parts.length === 5 && parts[4] === 'diagnose') {
          if (method !== 'GET') {
            sendJson(res, 405, { ok: false, error: 'Method not allowed' })
            return true
          }
          const dbDiag = getDbDiagnostics ? getDbDiagnostics() : {}
          const diagnostics = diagnoseWorkspaceServer(db, dataDir, dbDiag, wsId)
          sendJson(res, 200, { ok: true, ...diagnostics })
          return true
        }

        if (parts.length === 5 && parts[4] === 'optimize') {
          if (method !== 'POST') {
            sendJson(res, 405, { ok: false, error: 'Method not allowed' })
            return true
          }
          const body = await readJsonBody(req)
          const result = optimizeWorkspaceServer(db, dataDir, dbPath, wsId, body)
          eventBus?.emit({ type: 'entity_changed', entity: '*', action: 'optimized', workspaceId: wsId })
          sendJson(res, 200, { ok: true, ...result })
          return true
        }
      }

      if (resource === 'snapshots') {
        if (parts.length === 4) {
          if (method === 'GET') {
            sendJson(res, 200, listSnapshotsServer(db, wsId))
            return true
          }
          if (method === 'POST') {
            const meta = createSnapshotServer(db, wsId)
            eventBus?.emit({ type: 'entity_changed', entity: 'meta', action: 'snapshot_created', workspaceId: wsId, id: meta.id })
            sendJson(res, 201, meta)
            return true
          }
          if (method === 'DELETE') {
            const count = clearAllSnapshotsServer(db, wsId)
            sendJson(res, 200, { ok: true, count })
            return true
          }
          sendJson(res, 405, { ok: false, error: 'Method not allowed' })
          return true
        }

        if (parts.length === 5) {
          const snapshotId = parts[4]
          if (method === 'DELETE') {
            const deleted = deleteSnapshotServer(db, wsId, snapshotId)
            if (!deleted) {
              sendJson(res, 404, { ok: false, error: 'Snapshot not found' })
              return true
            }
            sendJson(res, 200, { ok: true, id: snapshotId })
            return true
          }
        }

        if (parts.length === 6 && parts[5] === 'restore') {
          if (method !== 'POST') {
            sendJson(res, 405, { ok: false, error: 'Method not allowed' })
            return true
          }
          const snapshotId = parts[4]
          const ok = restoreSnapshotServer(db, dataDir, wsId, snapshotId)
          if (!ok) {
            sendJson(res, 404, { ok: false, error: 'Snapshot not found' })
            return true
          }
          eventBus?.emit({ type: 'entity_changed', entity: '*', action: 'restored', workspaceId: wsId })
          sendJson(res, 200, { ok: true, id: snapshotId })
          return true
        }
      }

      return false
    } catch (err) {
      sendJson(res, 500, {
        ok: false,
        error: err instanceof Error ? err.message : 'Maintenance operation failed',
      })
      return true
    }
  }
}
