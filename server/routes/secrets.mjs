import { deleteSecret, getSecretsStatus, saveSecrets } from '../storage/secrets.mjs'
import { isLocalhostRequest, readJsonBody, sendJson } from './httpUtils.mjs'

/**
 * Localhost-only REST router for the server-side API key vault (`<DATA_DIR>/secrets.json`).
 * Never returns raw API keys to the browser.
 */
export function createSecretsRouter(dataDir) {
  return async function handleSecretsRoute(req, res, url) {
    if (url.pathname !== '/api/secrets' && !url.pathname.startsWith('/api/secrets/')) {
      return false
    }

    if (!isLocalhostRequest(req)) {
      sendJson(res, 403, { ok: false, error: 'Forbidden: localhost access only' })
      return true
    }

    const method = (req.method || 'GET').toUpperCase()

    try {
      if (url.pathname === '/api/secrets/status') {
        if (method !== 'GET') {
          sendJson(res, 405, { ok: false, error: 'Method not allowed' })
          return true
        }
        sendJson(res, 200, { ok: true, ...getSecretsStatus(dataDir) })
        return true
      }

      if (url.pathname === '/api/secrets') {
        if (method !== 'PUT') {
          sendJson(res, 405, { ok: false, error: 'Method not allowed' })
          return true
        }
        const body = await readJsonBody(req)
        const status = saveSecrets(dataDir, body)
        sendJson(res, 200, { ok: true, ...status })
        return true
      }

      if (url.pathname.startsWith('/api/secrets/')) {
        if (method !== 'DELETE') {
          sendJson(res, 405, { ok: false, error: 'Method not allowed' })
          return true
        }
        const rawProvider = url.pathname.slice('/api/secrets/'.length)
        let providerId = rawProvider
        try {
          providerId = decodeURIComponent(rawProvider)
        } catch {
          sendJson(res, 400, { ok: false, error: 'Malformed provider id' })
          return true
        }
        if (!providerId || providerId.includes('/') || providerId.includes('\\')) {
          sendJson(res, 400, { ok: false, error: 'Invalid provider id' })
          return true
        }
        const result = deleteSecret(dataDir, providerId)
        sendJson(res, 200, { ok: true, ...result })
        return true
      }

      return false
    } catch (err) {
      const status = err?.statusCode || 500
      sendJson(res, status, {
        ok: false,
        error: err instanceof Error ? err.message : 'Secrets operation failed',
      })
      return true
    }
  }
}
