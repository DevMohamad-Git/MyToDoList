import fs from 'node:fs'
import path from 'node:path'
import {
  countStorageAttachments,
  DEFAULT_STORAGE_ATTACHMENTS_LIMIT,
  deleteStorageAttachment,
  listStorageAttachments,
  MAX_STORAGE_ATTACHMENTS_LIMIT,
} from '../db/maintenance.mjs'
import { deleteBackupFile, listBackupFilesAsync } from '../storage/backups.mjs'
import { getStorageStatsAsync, hideDataDir, openDataDirInExplorer, showDataDir } from '../storage/dataDir.mjs'
import { writeFileAtomic } from '../storage/safeFs.mjs'
import { isLocalhostRequest, readAttachmentUpload, readJsonBody, sendJson } from './httpUtils.mjs'

const MIGRATION_MAX_JSON_BYTES = 64 * 1024 * 1024

function parseAttachmentPagination(searchParams) {
  const rawLimit = searchParams.get('limit')
  const rawOffset = searchParams.get('offset')
  let limit = DEFAULT_STORAGE_ATTACHMENTS_LIMIT
  if (rawLimit !== null && rawLimit !== '') {
    const parsed = Number(rawLimit)
    if (!Number.isFinite(parsed) || parsed < 1) {
      const err = new Error('Invalid limit parameter')
      err.statusCode = 400
      throw err
    }
    limit = Math.min(MAX_STORAGE_ATTACHMENTS_LIMIT, Math.floor(parsed))
  }
  let offset = 0
  if (rawOffset !== null && rawOffset !== '') {
    const parsed = Number(rawOffset)
    if (!Number.isFinite(parsed) || parsed < 0) {
      const err = new Error('Invalid offset parameter')
      err.statusCode = 400
      throw err
    }
    offset = Math.floor(parsed)
  }
  return { limit, offset }
}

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
 * managing backups and large attachments, and handling browser -> server migration.
 */
export function createStorageRouter(dataDir, getDbDiagnostics, openExplorerFn, store, eventBus, extra = {}) {
  const { db = null, autoBackup = null, onStorageMutated = null } = extra

  return async function handleStorageRoute(req, res, url) {
    const method = (req.method || 'GET').toUpperCase()
    const isStorage = url.pathname.startsWith('/api/storage')
    const isMigrate = url.pathname.startsWith('/api/migrate')
    const isBackups = url.pathname.startsWith('/api/backups')
    if (!isStorage && !isMigrate && !isBackups) return false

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
        await writeFileAtomic(targetPath, Buffer.from(text, 'utf8'))
        onStorageMutated?.()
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

      /* -------------------------------------------------------- backups API -- */

      if (url.pathname === '/api/backups') {
        if (method !== 'GET') {
          sendJson(res, 405, { ok: false, error: 'Method not allowed' })
          return true
        }
        sendJson(res, 200, {
          ok: true,
          backupsDir: path.resolve(dataDir, 'backups'),
          autoBackup: autoBackup ? autoBackup.getStatus() : null,
          backups: await listBackupFilesAsync(dataDir),
        })
        return true
      }

      if (url.pathname === '/api/backups/run') {
        if (method !== 'POST') {
          sendJson(res, 405, { ok: false, error: 'Method not allowed' })
          return true
        }
        if (!autoBackup) {
          sendJson(res, 501, { ok: false, error: 'Auto-backup manager unavailable' })
          return true
        }
        const body = await readJsonBody(req)
        const result = await autoBackup.runNow({
          force: true,
          workspaceId: typeof body.workspaceId === 'string' && body.workspaceId ? body.workspaceId : null,
        })
        if (result.status === 'error') {
          sendJson(res, 500, { ok: false, error: result.error || 'Backup failed', result })
          return true
        }
        onStorageMutated?.()
        sendJson(res, 200, {
          ok: true,
          result,
          backups: await listBackupFilesAsync(dataDir),
          autoBackup: autoBackup.getStatus(),
        })
        return true
      }

      if (url.pathname.startsWith('/api/backups/')) {
        if (method !== 'DELETE') {
          sendJson(res, 405, { ok: false, error: 'Method not allowed' })
          return true
        }
        const rawRest = url.pathname.slice('/api/backups/'.length)
        let decodedFilename = rawRest
        try {
          decodedFilename = decodeURIComponent(rawRest)
        } catch {
          sendJson(res, 400, { ok: false, error: 'Malformed backup filename' })
          return true
        }
        const outcome = deleteBackupFile(dataDir, decodedFilename)
        if (!outcome.deleted) {
          sendJson(res, 404, { ok: false, error: 'Backup file not found' })
          return true
        }
        onStorageMutated?.()
        sendJson(res, 200, { ok: true, ...outcome })
        return true
      }

      /* -------------------------------------------------------- storage API -- */

      if (url.pathname === '/api/storage/status') {
        if (method !== 'GET') {
          sendJson(res, 405, { ok: false, error: 'Method not allowed' })
          return true
        }
        const dbDiag = getDbDiagnostics ? getDbDiagnostics() : {}
        const stats = await getStorageStatsAsync(dataDir, dbDiag)
        sendJson(res, 200, {
          ok: true,
          ...stats,
          autoBackup: autoBackup ? autoBackup.getStatus() : null,
        })
        return true
      }

      if (url.pathname === '/api/storage/overview') {
        if (method !== 'GET') {
          sendJson(res, 405, { ok: false, error: 'Method not allowed' })
          return true
        }
        const workspaceId = url.searchParams.get('workspaceId') || null
        const { limit, offset } = parseAttachmentPagination(url.searchParams)
        const dbDiag = getDbDiagnostics ? getDbDiagnostics() : {}
        const [stats, backupsList, attachmentsList] = await Promise.all([
          getStorageStatsAsync(dataDir, dbDiag),
          listBackupFilesAsync(dataDir),
          db ? listStorageAttachments(db, dataDir, workspaceId, { limit, offset }) : Promise.resolve([]),
        ])
        const attachmentsTotal = db ? countStorageAttachments(db, workspaceId) : 0
        sendJson(res, 200, {
          ok: true,
          ...stats,
          autoBackup: autoBackup ? autoBackup.getStatus() : null,
          backupsList,
          attachmentsList,
          attachmentsPagination: {
            limit,
            offset,
            total: attachmentsTotal,
            hasMore: offset + attachmentsList.length < attachmentsTotal,
          },
        })
        return true
      }

      if (url.pathname === '/api/storage/attachments') {
        if (method !== 'GET') {
          sendJson(res, 405, { ok: false, error: 'Method not allowed' })
          return true
        }
        if (!db) {
          sendJson(res, 501, { ok: false, error: 'Database unavailable' })
          return true
        }
        const workspaceId = url.searchParams.get('workspaceId') || null
        const { limit, offset } = parseAttachmentPagination(url.searchParams)
        const attachments = await listStorageAttachments(db, dataDir, workspaceId, { limit, offset })
        const total = countStorageAttachments(db, workspaceId)
        sendJson(res, 200, {
          ok: true,
          attachments,
          pagination: {
            limit,
            offset,
            total,
            hasMore: offset + attachments.length < total,
          },
        })
        return true
      }

      if (url.pathname.startsWith('/api/storage/attachments/')) {
        if (method !== 'DELETE') {
          sendJson(res, 405, { ok: false, error: 'Method not allowed' })
          return true
        }
        const rawId = url.pathname.slice('/api/storage/attachments/'.length)
        let attachmentId = rawId
        try {
          attachmentId = decodeURIComponent(rawId)
        } catch {
          sendJson(res, 400, { ok: false, error: 'Malformed attachment id' })
          return true
        }
        if (!attachmentId || attachmentId.includes('/') || attachmentId.includes('\\')) {
          sendJson(res, 400, { ok: false, error: 'Invalid attachment id' })
          return true
        }
        const outcome = deleteStorageAttachment(dataDir, store, attachmentId)
        if (outcome.notFound) {
          sendJson(res, 404, { ok: false, error: 'Attachment not found' })
          return true
        }
        eventBus?.emit({
          type: 'entity_changed',
          entity: 'attachment',
          action: 'deleted',
          workspaceId: outcome.workspaceId,
          id: attachmentId,
        })
        sendJson(res, 200, outcome)
        return true
      }

      if (url.pathname === '/api/storage/show') {
        if (method !== 'POST') {
          sendJson(res, 405, { ok: false, error: 'Method not allowed' })
          return true
        }
        if (!isLocalhostRequest(req)) {
          sendJson(res, 403, { ok: false, error: 'Forbidden: localhost access only' })
          return true
        }
        const attrs = showDataDir(dataDir)
        onStorageMutated?.()
        sendJson(res, 200, { ok: true, dataDir, ...attrs })
        return true
      }

      if (url.pathname === '/api/storage/hide') {
        if (method !== 'POST') {
          sendJson(res, 405, { ok: false, error: 'Method not allowed' })
          return true
        }
        if (!isLocalhostRequest(req)) {
          sendJson(res, 403, { ok: false, error: 'Forbidden: localhost access only' })
          return true
        }
        const attrs = hideDataDir(dataDir)
        onStorageMutated?.()
        sendJson(res, 200, { ok: true, dataDir, ...attrs })
        return true
      }

      if (url.pathname === '/api/storage/open') {
        if (method !== 'POST') {
          sendJson(res, 405, { ok: false, error: 'Method not allowed' })
          return true
        }
        if (!isLocalhostRequest(req)) {
          sendJson(res, 403, { ok: false, error: 'Forbidden: localhost access only' })
          return true
        }
        const result = openDataDirInExplorer(dataDir, openExplorerFn)
        sendJson(res, result.ok ? 200 : 500, result)
        return true
      }

      return false
    } catch (err) {
      const status = err?.statusCode || 500
      sendJson(res, status, { ok: false, error: err instanceof Error ? err.message : 'Storage operation failed' })
      return true
    }
  }
}
