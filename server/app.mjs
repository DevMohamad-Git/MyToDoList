import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import {
  checkSqliteAvailable,
  DEFAULT_PORT,
  PROJECT_ROOT,
  readAppVersion,
  resolveDataDir,
  resolveDistDir,
} from './config.mjs'
import { handleProxyRequest } from './proxy.mjs'
import { handleStaticRequest } from './static.mjs'

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  })
  res.end(JSON.stringify(payload))
}

/**
 * Create the main HTTP request handler for FlowOS local server (Stage 1).
 */
export function createFlowOSHandler(options = {}) {
  const distDir = options.distDir ? path.resolve(options.distDir) : resolveDistDir(PROJECT_ROOT)
  const dataDir = options.dataDir ? path.resolve(options.dataDir) : resolveDataDir()
  const version = options.version || readAppVersion(PROJECT_ROOT)
  const stage = options.stage ?? 1
  const sqliteCheckPromise = checkSqliteAvailable()

  return async function flowOSHandler(req, res) {
    let url
    try {
      url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`)
    } catch {
      sendJson(res, 400, { ok: false, error: 'Malformed URL' })
      return
    }

    if (url.pathname === '/api/health') {
      if ((req.method || 'GET').toUpperCase() !== 'GET') {
        sendJson(res, 405, { ok: false, error: 'Method not allowed' })
        return
      }
      const sqliteAvailable = await sqliteCheckPromise
      const distExists = fs.existsSync(path.join(distDir, 'index.html'))
      sendJson(res, 200, {
        ok: true,
        service: 'flowos-server',
        version,
        stage,
        pid: process.pid,
        uptimeSec: Number(process.uptime().toFixed(2)),
        nodeVersion: process.version,
        sqliteAvailable,
        dataDir,
        distExists,
        timestamp: new Date().toISOString(),
      })
      return
    }

    if (url.pathname.startsWith('/api-proxy/')) {
      await handleProxyRequest(req, res, url, {
        fetchFn: options.fetchFn,
        targets: options.proxyTargets,
      })
      return
    }

    if (url.pathname.startsWith('/api/') || url.pathname === '/api') {
      sendJson(res, 404, { ok: false, error: 'API route not found' })
      return
    }

    handleStaticRequest(req, res, url.pathname, distDir)
  }
}

function listenOnHost(handler, port, host) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      Promise.resolve(handler(req, res)).catch((err) => {
        if (!res.headersSent) {
          sendJson(res, 500, {
            ok: false,
            error: err instanceof Error ? err.message : 'Internal server error',
          })
        } else if (!res.writableEnded) {
          res.end()
        }
      })
    })

    const onError = (err) => {
      server.removeListener('listening', onListening)
      reject(err)
    }

    const onListening = () => {
      server.removeListener('error', onError)
      resolve(server)
    }

    server.once('error', onError)
    server.once('listening', onListening)
    server.listen(port, host)
  })
}

/**
 * Start FlowOS server strictly on localhost loopback interfaces (`127.0.0.1` and optionally `::1`).
 */
export async function startFlowOSServer(options = {}) {
  const port = options.port ?? DEFAULT_PORT
  const handler = createFlowOSHandler(options)

  // If caller explicitly sets a host (e.g. in tests), bind only that loopback host.
  if (options.host) {
    const server = await listenOnHost(handler, port, options.host)
    const addr = server.address()
    const boundPort = typeof addr === 'object' && addr ? addr.port : port
    return {
      servers: [server],
      hosts: [options.host],
      port: boundPort,
      close: () =>
        Promise.all(
          [server].map(
            (s) =>
              new Promise((resolve) => {
                s.close(() => resolve())
              }),
          ),
        ),
    }
  }

  // Bind IPv4 loopback first (required), then IPv6 loopback (best-effort) so Chrome on Windows
  // always connects via `http://localhost:<port>` without exposing anything on LAN.
  const ipv4Server = await listenOnHost(handler, port, '127.0.0.1')
  const addr = ipv4Server.address()
  const boundPort = typeof addr === 'object' && addr ? addr.port : port
  const servers = [ipv4Server]
  const hosts = ['127.0.0.1']

  if (boundPort > 0) {
    try {
      const ipv6Server = await listenOnHost(handler, boundPort, '::1')
      servers.push(ipv6Server)
      hosts.push('::1')
    } catch {
      // IPv6 loopback may be disabled or already occupied; 127.0.0.1 is sufficient.
    }
  }

  return {
    servers,
    hosts,
    port: boundPort,
    close: async () => {
      await Promise.all(
        servers.map(
          (s) =>
            new Promise((resolve) => {
              s.close(() => resolve())
            }),
        ),
      )
    },
  }
}
