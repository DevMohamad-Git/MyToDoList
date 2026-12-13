import { Readable } from 'node:stream'
import { getSecretForProvider } from './storage/secrets.mjs'

export const PROXY_TARGETS = Object.freeze({
  openrouter: 'https://openrouter.ai/api/v1',
  groq: 'https://api.groq.com/openai/v1',
  gemini: 'https://generativelanguage.googleapis.com',
  mistral: 'https://api.mistral.ai',
  cerebras: 'https://api.cerebras.ai',
  tavily: 'https://api.tavily.com',
  serper: 'https://google.serper.dev',
  exa: 'https://api.exa.ai',
  jina: 'https://s.jina.ai',
})

const HOP_BY_HOP_REQUEST_HEADERS = new Set([
  'host',
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailers',
  'transfer-encoding',
  'upgrade',
  'content-length',
  'accept-encoding',
  'origin',
  'referer',
  'x-flowos-target-url',
])

const HOP_BY_HOP_RESPONSE_HEADERS = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailers',
  'transfer-encoding',
  'upgrade',
  'content-length',
  'content-encoding',
])

const BEARER_PROVIDERS = new Set(['openrouter', 'groq', 'mistral', 'cerebras', 'custom', 'jina'])
const MAX_PROXY_BODY_BYTES = 16 * 1024 * 1024

function validateCustomTargetBase(rawBase) {
  if (typeof rawBase !== 'string' || !rawBase.trim()) return null
  try {
    const parsed = new URL(rawBase.trim())
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
    return parsed.toString().replace(/\/+$/, '')
  } catch {
    return null
  }
}

/**
 * Map a `/api-proxy/<provider>/...` path + query string to an upstream URL.
 */
export function resolveProxyTarget(pathname, search = '', targets = PROXY_TARGETS, customTargetBase = '') {
  if (!pathname.startsWith('/api-proxy/')) return null
  const afterPrefix = pathname.slice('/api-proxy/'.length)
  if (!afterPrefix) return null

  const slashIdx = afterPrefix.indexOf('/')
  const provider = slashIdx === -1 ? afterPrefix : afterPrefix.slice(0, slashIdx)
  const restPath = slashIdx === -1 ? '' : afterPrefix.slice(slashIdx)

  let base = targets[provider]
  if (!base && provider === 'custom') {
    base = validateCustomTargetBase(customTargetBase)
  }
  if (!base) return null

  const cleanBase = base.replace(/\/+$/, '')
  const upstreamUrl = `${cleanBase}${restPath}${search}`
  return { provider, upstreamUrl }
}

function sendJson(res, statusCode, payload) {
  if (res.headersSent) return
  const body = JSON.stringify(payload)
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  })
  res.end(body)
}

function readRequestBody(req, maxBytes = MAX_PROXY_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let total = 0

    req.on('data', (chunk) => {
      total += chunk.length
      if (total > maxBytes) {
        reject(new Error('Request body too large'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
}

function buildForwardHeaders(rawHeaders) {
  const headers = new Headers()
  for (const [key, value] of Object.entries(rawHeaders)) {
    if (value === undefined) continue
    const lower = key.toLowerCase()
    if (HOP_BY_HOP_REQUEST_HEADERS.has(lower)) continue
    if (Array.isArray(value)) {
      for (const item of value) headers.append(key, item)
    } else {
      headers.set(key, value)
    }
  }
  return headers
}

/**
 * Inject stored server-side API secret for the target provider when the client
 * did not supply an explicit raw key in the request.
 */
function injectProviderSecret({ provider, upstreamUrl, headers, bodyBuffer, secretKey }) {
  if (!secretKey) {
    return { upstreamUrl, bodyBuffer }
  }

  if (BEARER_PROVIDERS.has(provider)) {
    if (!headers.get('authorization')?.trim()) {
      headers.set('Authorization', `Bearer ${secretKey}`)
    }
    return { upstreamUrl, bodyBuffer }
  }

  if (provider === 'serper') {
    if (!headers.get('x-api-key')?.trim()) {
      headers.set('X-API-KEY', secretKey)
    }
    return { upstreamUrl, bodyBuffer }
  }

  if (provider === 'exa') {
    if (!headers.get('x-api-key')?.trim()) {
      headers.set('x-api-key', secretKey)
    }
    return { upstreamUrl, bodyBuffer }
  }

  if (provider === 'gemini') {
    if (!headers.get('x-goog-api-key')?.trim()) {
      const parsed = new URL(upstreamUrl)
      if (!parsed.searchParams.get('key')?.trim()) {
        parsed.searchParams.set('key', secretKey)
      }
      return { upstreamUrl: parsed.toString(), bodyBuffer }
    }
    return { upstreamUrl, bodyBuffer }
  }

  if (provider === 'tavily') {
    if (!headers.get('authorization')?.trim() && bodyBuffer && bodyBuffer.length > 0) {
      try {
        const parsed = JSON.parse(bodyBuffer.toString('utf8'))
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          if (typeof parsed.api_key !== 'string' || !parsed.api_key.trim()) {
            parsed.api_key = secretKey
            return {
              upstreamUrl,
              bodyBuffer: Buffer.from(JSON.stringify(parsed), 'utf8'),
            }
          }
        }
      } catch {
        // Leave non-JSON bodies untouched
      }
    }
    return { upstreamUrl, bodyBuffer }
  }

  return { upstreamUrl, bodyBuffer }
}

/**
 * Forward `/api-proxy/*` requests to upstream AI / web-search APIs via Node fetch.
 */
export async function handleProxyRequest(req, res, url, options = {}) {
  const fetchFn = options.fetchFn || globalThis.fetch
  const targets = options.targets || PROXY_TARGETS
  const rawTargetHeader = req.headers?.['x-flowos-target-url']
  const customTargetBase = Array.isArray(rawTargetHeader) ? rawTargetHeader[0] : rawTargetHeader || ''

  const resolved = resolveProxyTarget(url.pathname, url.search, targets, customTargetBase)
  if (!resolved) {
    sendJson(res, 404, { ok: false, error: 'Unknown proxy provider' })
    return
  }

  const method = (req.method || 'GET').toUpperCase()
  const hasBody = method !== 'GET' && method !== 'HEAD'

  let bodyBuffer
  if (hasBody) {
    try {
      bodyBuffer = await readRequestBody(req)
    } catch (err) {
      const status = err instanceof Error && err.message === 'Request body too large' ? 413 : 400
      sendJson(res, status, { ok: false, error: err instanceof Error ? err.message : 'Invalid request body' })
      return
    }
  }

  const controller = new AbortController()
  const onClientClose = () => {
    if (!res.writableFinished) {
      controller.abort()
    }
  }
  res.on('close', onClientClose)

  try {
    const headers = buildForwardHeaders(req.headers)
    const secretKey =
      typeof options.getSecretFn === 'function'
        ? options.getSecretFn(resolved.provider)
        : options.dataDir
          ? getSecretForProvider(options.dataDir, resolved.provider)
          : null

    const injected = injectProviderSecret({
      provider: resolved.provider,
      upstreamUrl: resolved.upstreamUrl,
      headers,
      bodyBuffer,
      secretKey,
    })

    const upstreamRes = await fetchFn(injected.upstreamUrl, {
      method,
      headers,
      body: hasBody ? injected.bodyBuffer : undefined,
      signal: controller.signal,
    })

    const outHeaders = {}
    upstreamRes.headers.forEach((value, key) => {
      if (HOP_BY_HOP_RESPONSE_HEADERS.has(key.toLowerCase())) return
      outHeaders[key] = value
    })
    outHeaders['Cache-Control'] = outHeaders['cache-control'] || 'no-store'

    res.writeHead(upstreamRes.status, outHeaders)

    if (method === 'HEAD' || !upstreamRes.body) {
      res.end()
      return
    }

    const nodeStream = Readable.fromWeb(upstreamRes.body)
    nodeStream.on('error', () => {
      if (!res.writableEnded) res.end()
    })
    nodeStream.pipe(res)
  } catch (err) {
    if (controller.signal.aborted) {
      if (!res.writableEnded) res.end()
      return
    }
    const message = err instanceof Error ? err.message : 'Upstream request failed'
    sendJson(res, 502, {
      ok: false,
      error: 'Proxy upstream error',
      provider: resolved.provider,
      message,
    })
  } finally {
    res.off('close', onClientClose)
  }
}
