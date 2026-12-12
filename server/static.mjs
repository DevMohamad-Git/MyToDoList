import fs from 'node:fs'
import path from 'node:path'

const MIME_TYPES = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
})

const NO_CACHE_FILES = new Set(['index.html', 'sw.js', 'registerSW.js', 'manifest.webmanifest'])
const HASHED_ASSET_RE = /-[A-Za-z0-9_-]{6,}\.(js|css|woff2?|ttf|svg|png|jpe?g|webp|ico)$/i

/**
 * Safely map a URL pathname onto `distDir`, rejecting path traversal attempts.
 */
export function resolveSafeDistPath(distDir, pathname) {
  let decoded
  try {
    decoded = decodeURIComponent(pathname)
  } catch {
    return null
  }

  if (decoded.includes('\0')) return null

  const root = path.resolve(distDir)
  const trimmed = decoded.replace(/^\/+/, '')
  const candidate = path.resolve(root, trimmed || 'index.html')

  if (candidate !== root && !candidate.startsWith(root + path.sep)) {
    return null
  }
  return candidate
}

export function getCacheControl(filePath, distDir) {
  const rel = path.relative(path.resolve(distDir), filePath).replace(/\\/g, '/')
  const base = path.basename(filePath)
  if (NO_CACHE_FILES.has(base) || base.startsWith('workbox-')) {
    return 'no-cache'
  }
  if (rel.startsWith('assets/') || HASHED_ASSET_RE.test(base)) {
    return 'public, max-age=31536000, immutable'
  }
  return 'public, max-age=3600'
}

function sendFile(req, res, filePath, distDir) {
  const ext = path.extname(filePath).toLowerCase()
  const contentType = MIME_TYPES[ext] || 'application/octet-stream'
  const stat = fs.statSync(filePath)

  res.writeHead(200, {
    'Content-Type': contentType,
    'Content-Length': stat.size,
    'Cache-Control': getCacheControl(filePath, distDir),
  })

  if ((req.method || 'GET').toUpperCase() === 'HEAD') {
    res.end()
    return
  }

  const stream = fs.createReadStream(filePath)
  stream.on('error', () => {
    if (!res.headersSent) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' })
    }
    res.end('Failed to read static asset')
  })
  stream.pipe(res)
}

function isRegularFile(filePath) {
  try {
    return fs.statSync(filePath).isFile()
  } catch {
    return false
  }
}

/**
 * Serve built static files from `dist/` with SPA fallback to `index.html`.
 */
export function handleStaticRequest(req, res, pathname, distDir) {
  const method = (req.method || 'GET').toUpperCase()
  if (method !== 'GET' && method !== 'HEAD') {
    res.writeHead(405, { 'Content-Type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify({ ok: false, error: 'Method not allowed' }))
    return
  }

  const safePath = resolveSafeDistPath(distDir, pathname)
  if (!safePath) {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end('Bad path')
    return
  }

  if (isRegularFile(safePath)) {
    sendFile(req, res, safePath, distDir)
    return
  }

  // If URL ends with a directory or has no extension, fall back to index.html for SPA routing.
  const hasFileExtension = path.extname(pathname) !== ''
  const indexPath = path.join(path.resolve(distDir), 'index.html')
  if (!hasFileExtension && isRegularFile(indexPath)) {
    sendFile(req, res, indexPath, distDir)
    return
  }

  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
  res.end(isRegularFile(indexPath) ? 'Not found' : 'dist/index.html not found. Run npm run build first.')
}
