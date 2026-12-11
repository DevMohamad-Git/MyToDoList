import { getStorageStats, hideDataDir, openDataDirInExplorer, showDataDir } from '../storage/dataDir.mjs'
import { sendJson } from './httpUtils.mjs'

/**
 * Management endpoints for inspecting data dir sizes/attributes and toggling visibility.
 */
export function createStorageRouter(dataDir, getDbDiagnostics, openExplorerFn) {
  return async function handleStorageRoute(req, res, url) {
    const method = (req.method || 'GET').toUpperCase()
    if (!url.pathname.startsWith('/api/storage')) return false

    try {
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
