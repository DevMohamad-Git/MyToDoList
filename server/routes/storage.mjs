import fs from 'node:fs'
import path from 'node:path'
import { getStorageStats, hideDataDir, openDataDirInExplorer, showDataDir } from '../storage/dataDir.mjs'
import { writeFileAtomicSync } from '../storage/safeFs.mjs'
import { readAttachmentUpload, readJsonBody, sendJson } from './httpUtils.mjs'

const MIGRATION_MAX_JSON_BYTES = 64 * 1024 * 1024

function stripSecretsFromMigrationBackup(input) {
  if (!input || typeof input !== 'object') return {}
  const clone = structuredClone(input)
  delete clone.apiKey
  delete clone.apiKeys
  delete clone.secrets
  delete clone.ai
  if (Array.isArray(clone.workspaces)) {
    for (const item of clone.workspaces) {
      if (item && typeof item === 'object') {
        const ws = item.workspace && typeof item.workspace === 'object' ? item.workspace : item
        if (ws.settings && typeof ws.settings === 'object') {
          delete ws.settings.ai
          delete ws.settings.apiKey
          delete ws.settings.apiKeys
        }
      }
    }
  }
  return clone
}

function buildPreMigrationBackupPath(dataDir) {
  const backupsDir = path.resolve(dataDir, 'backups')
  fs.mkdirSync(backupsDir, { recursive: true })
  const now = new Date()
  const yyyy = now.getFullYear()
  const mm = String(now.getMonth() + 1).padStart(2, '0')
  const dd = String(now.getDate()).padStart(2, '0')
  const dateStr = `${yyyy}-${mm}-${dd}`
  const primaryName = `pre-migration-${dateStr}.json`
  const primaryPath = path.join(backupsDir, primaryName)
  if (!fs.existsSync(primaryPath)) {
    return { filename: primaryName, targetPath: primaryPath }
  }
  const hh = String(now.getHours()).padStart(2, '0')
  const min = String(now.getMinutes()).padStart(2, '0')
  const ss = String(now.getSeconds()).padStart(2, '0')
  const uniqueName = `pre-migration-${dateStr}-${hh}-${min}-${ss}.json`
  return { filename: uniqueName, targetPath: path.join(backupsDir, uniqueName) }
}

/**
 * Management endpoints for inspecting data dir sizes/attributes, toggling visibility,
 * and handling non-destructive browser -> server migration.
 */
export function createStorageRouter(dataDir, getDbDiagnostics, openExplorerFn, store, eventBus) {
  return async function handleStorageRoute(req, res, url) {
    const method = (req.method || 'GET').toUpperCase()
    const isStorage = url.pathname.startsWith('/api/storage')
    const isMigrate = url.pathname.startsWith('/api/migrate')
    if (!isStorage && !isMigrate) return false

    try {
      if (url.pathname === '/api/migrate/status') {
        if (method !== 'GET') {
          sendJson(res, 405, { ok: false, error: 'Method not allowed' })
          return true
        }
        if (!store?.migration) {
          sendJson(res, 501, { ok: false, error: 'Migration store unavailable' })
          return true
        }
        sendJson(res, 200, { ok: true, dataDir, ...store.migration.status() })
        return true
      }

      if (url.pathname === '/api/migrate/backup') {
        if (method !== 'POST') {
          sendJson(res, 405, { ok: false, error: 'Method not allowed' })
          return true
        }
        const body = await readJsonBody(req, MIGRATION_MAX_JSON_BYTES)
        const sanitized = stripSecretsFromMigrationBackup(body)
        const { filename, targetPath } = buildPreMigrationBackupPath(dataDir)
        const text = JSON.stringify(sanitized, null, 2)
        writeFileAtomicSync(targetPath, Buffer.from(text, 'utf8'))
        sendJson(res, 200, {
          ok: true,
          filename,
          path: targetPath,
          bytes: Buffer.byteLength(text, 'utf8'),
        })
        return true
      }

      if (url.pathname === '/api/migrate/import') {
        if (method !== 'POST') {
          sendJson(res, 405, { ok: false, error: 'Method not allowed' })
          return true
        }
        if (!store?.migration) {
          sendJson(res, 501, { ok: false, error: 'Migration store unavailable' })
          return true
        }
        const body = await readJsonBody(req, MIGRATION_MAX_JSON_BYTES)
        const result = store.migration.importWorkspace(body)
        eventBus?.emit({ type: 'entity_changed', entity: '*', action: 'migrated', workspaceId: result.workspaceId })
        sendJson(res, 200, { ok: true, ...result })
        return true
      }

      if (url.pathname === '/api/migrate/attachment') {
        if (method !== 'POST') {
          sendJson(res, 405, { ok: false, error: 'Method not allowed' })
          return true
        }
        if (!store?.migration) {
          sendJson(res, 501, { ok: false, error: 'Migration store unavailable' })
          return true
        }
        const contentType = String(req.headers['content-type'] || '')
        let result
        if (contentType.toLowerCase().includes('application/json')) {
          const body = await readJsonBody(req, MIGRATION_MAX_JSON_BYTES)
          result = store.migration.importAttachment({
            id: body.id,
            workspaceId: body.workspaceId,
            taskId: body.taskId ?? null,
            projectId: body.projectId ?? null,
            filename: body.filename,
            mimeType: body.mimeType,
            size: body.size ?? 0,
            storage: body.storage,
            blobKey: body.blobKey ?? null,
            filePath: body.filePath ?? null,
            createdAt: body.createdAt,
            buffer: null,
          })
        } else {
          const upload = await readAttachmentUpload(req, url)
          result = store.migration.importAttachment({
            id: upload.id,
            workspaceId: url.searchParams.get('workspaceId') || '',
            taskId: upload.taskId,
            projectId: upload.projectId,
            filename: upload.filename,
            mimeType: upload.mimeType,
            createdAt: url.searchParams.get('createdAt') || undefined,
            buffer: upload.buffer,
          })
        }
        sendJson(res, 200, result)
        return true
      }
      if (url.pathname === '/api/storage/status') {
        if (method !== 'GET') {
          sendJson(res, 405, { ok: false, error: 'Method not allowed' })
          return true
        }
        const dbDiag = getDbDiagnostics ? getDbDiagnostics() : {}
        const stats = getStorageStats(dataDir, dbDiag)
        sendJson(res, 200, { ok: true, ...stats })
        return true
      }

      if (url.pathname === '/api/storage/show') {
        if (method !== 'POST') {
          sendJson(res, 405, { ok: false, error: 'Method not allowed' })
          return true
        }
        const attrs = showDataDir(dataDir)
        sendJson(res, 200, { ok: true, dataDir, ...attrs })
        return true
      }

      if (url.pathname === '/api/storage/hide') {
        if (method !== 'POST') {
          sendJson(res, 405, { ok: false, error: 'Method not allowed' })
          return true
        }
        const attrs = hideDataDir(dataDir)
        sendJson(res, 200, { ok: true, dataDir, ...attrs })
        return true
      }

      if (url.pathname === '/api/storage/open') {
        if (method !== 'POST') {
          sendJson(res, 405, { ok: false, error: 'Method not allowed' })
          return true
        }
        const result = openDataDirInExplorer(dataDir, openExplorerFn)
        sendJson(res, result.ok ? 200 : 500, result)
        return true
      }

      return false
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : 'Storage operation failed' })
      return true
    }
  }
}
