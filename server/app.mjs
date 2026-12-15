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
import { getDatabaseDiagnostics, openFlowDatabase } from './db/database.mjs'
import { createFlowStore } from './db/store.mjs'
import { createEventBus } from './events.mjs'
import { handleProxyRequest } from './proxy.mjs'
import { createEntitiesRouter } from './routes/entities.mjs'
import { sendJson } from './routes/httpUtils.mjs'
import { createMaintenanceRouter } from './routes/maintenance.mjs'
import { createSecretsRouter } from './routes/secrets.mjs'
import { createStorageRouter } from './routes/storage.mjs'
import { handleStaticRequest } from './static.mjs'
import { AUTO_BACKUP_DEBOUNCE_MS, createAutoBackupManager } from './storage/backups.mjs'
import { ensureDataDir, getStorageStatsAsync } from './storage/dataDir.mjs'
import { acquireDataDirLock } from './storage/lock.mjs'

const HEALTH_STORAGE_CACHE_TTL_MS = 5_000

/**
 * Create the main HTTP request handler + initialized SQLite database for FlowOS (Stage 2).
 */
export async function createFlowOSApp(options = {}) {
  const distDir = options.distDir ? path.resolve(options.distDir) : resolveDistDir(PROJECT_ROOT)
  const rawDataDir = options.dataDir ? path.resolve(options.dataDir) : resolveDataDir()
  const version = options.version || readAppVersion(PROJECT_ROOT)
  const stage = options.stage ?? 2

  const dataDir = ensureDataDir(rawDataDir)
  const releaseDataDirLock =
    options.lockDataDir === false
      ? null
      : acquireDataDirLock(dataDir, { port: options.port ?? DEFAULT_PORT })

  let dbHandle
  try {
    dbHandle = await openFlowDatabase(dataDir)
  } catch (err) {
    releaseDataDirLock?.()
    throw err
  }
  const store = createFlowStore(dbHandle.db, dataDir)
  const eventBus = createEventBus()

  const healthStatsTtlMs = options.healthStatsCacheTtlMs ?? HEALTH_STORAGE_CACHE_TTL_MS
  let healthStatsCache = null
  let healthStatsInFlight = null

  function invalidateHealthStatsCache() {
    healthStatsCache = null
  }

  const autoBackup = createAutoBackupManager({
    db: dbHandle.db,
    dataDir,
    debounceMs: options.autoBackupDebounceMs ?? AUTO_BACKUP_DEBOUNCE_MS,
    minIntervalMs: options.autoBackupMinIntervalMs,
    maxDailyBackups: options.maxDailyBackups,
    enabled: options.autoBackupEnabled !== false,
    todayKeyFn: options.todayKeyFn,
    onBackupWritten: invalidateHealthStatsCache,
  })

  async function getCachedHealthStorageStats(dbDiag) {
    const now = Date.now()
    if (healthStatsCache && now < healthStatsCache.expiresAt) {
      return {
        ...healthStatsCache.stats,
        database: {
          ...healthStatsCache.stats.database,
          ok: dbDiag.ok ?? true,
          journalMode: dbDiag.journalMode ?? healthStatsCache.stats.database.journalMode,
          foreignKeys: dbDiag.foreignKeys ?? healthStatsCache.stats.database.foreignKeys,
          tablesCount: dbDiag.tablesCount ?? healthStatsCache.stats.database.tablesCount,
        },
      }
    }
    if (!healthStatsInFlight) {
      healthStatsInFlight = getStorageStatsAsync(dataDir, dbDiag)
        .then((stats) => {
          healthStatsCache = {
            stats,
            expiresAt: Date.now() + healthStatsTtlMs,
          }
          return stats
        })
        .finally(() => {
          healthStatsInFlight = null
        })
    }
    return healthStatsInFlight
  }

  const mutationBus = {
    emit(event) {
      eventBus.emit(event)
      invalidateHealthStatsCache()
      if (!event || event.entity === 'backup') return
      if (event.entity === 'meta' && String(event.id || '').startsWith('snapshot_')) return
      autoBackup.schedule(event.workspaceId || null)
    },
  }

  const getDbDiag = () => getDatabaseDiagnostics(dbHandle.db, dbHandle.dbPath)
  const handleStorageRoute = createStorageRouter(dataDir, getDbDiag, options.openExplorerFn, store, mutationBus, {
    db: dbHandle.db,
    autoBackup,
    onStorageMutated: invalidateHealthStatsCache,
  })
  const handleMaintenanceRoute = createMaintenanceRouter({
    db: dbHandle.db,
    dbPath: dbHandle.dbPath,
    dataDir,
    store,
    getDbDiagnostics: getDbDiag,
    eventBus: mutationBus,
  })
  const handleEntitiesRoute = createEntitiesRouter(store, mutationBus)
  const handleSecretsRoute = createSecretsRouter(dataDir)
  const sqliteCheckPromise = checkSqliteAvailable()

  async function handler(req, res) {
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
      const dbDiag = getDbDiag()
      const storageStats = await getCachedHealthStorageStats(dbDiag)

      sendJson(res, 200, {
        ok: dbDiag.ok,
        service: 'flowos-server',
        version,
        stage,
        pid: process.pid,
        uptimeSec: Number(process.uptime().toFixed(2)),
        nodeVersion: process.version,
        sqliteAvailable,
        dataDir,
        dataDirExists: storageStats.exists,
        dataDirHidden: storageStats.hidden,
        dataDirSystem: storageStats.system,
        database: storageStats.database,
        attachments: storageStats.attachments,
        backups: storageStats.backups,
        autoBackup: autoBackup.getStatus(),
        distExists,
        timestamp: new Date().toISOString(),
      })
      return
    }

    if (url.pathname === '/api/events') {
      if ((req.method || 'GET').toUpperCase() !== 'GET') {
        sendJson(res, 405, { ok: false, error: 'Method not allowed' })
        return
      }
      eventBus.handleSubscribe(req, res)
      return
    }

    if (url.pathname.startsWith('/api-proxy/')) {
      await handleProxyRequest(req, res, url, {
        fetchFn: options.fetchFn,
        targets: options.proxyTargets,
        dataDir,
      })
      return
    }

    if (await handleSecretsRoute(req, res, url)) return
    if (await handleStorageRoute(req, res, url)) return
    if (await handleMaintenanceRoute(req, res, url)) return
    if (await handleEntitiesRoute(req, res, url)) return

    if (url.pathname.startsWith('/api/') || url.pathname === '/api') {
      sendJson(res, 404, { ok: false, error: 'API route not found' })
      return
    }

    handleStaticRequest(req, res, url.pathname, distDir)
  }

  return {
    dataDir,
    dbHandle,
    store,
    eventBus,
    autoBackup,
    handler,
    dispose: async () => {
      eventBus.closeAll()
      await autoBackup.dispose()
      try {
        dbHandle.close()
      } catch {
        // Ignore double-close
      } finally {
        releaseDataDirLock?.()
      }
    },
  }
}

export function createFlowOSHandler(options = {}) {
  let appPromise = null
  return async function handler(req, res) {
    if (!appPromise) appPromise = createFlowOSApp(options)
    const app = await appPromise
    return app.handler(req, res)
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
  const app = await createFlowOSApp(options)
  const servers = []
  const hosts = []

  try {
    if (options.host) {
      const server = await listenOnHost(app.handler, port, options.host)
      servers.push(server)
      hosts.push(options.host)
      const addr = server.address()
      const boundPort = typeof addr === 'object' && addr ? addr.port : port
      return {
        servers,
        hosts,
        port: boundPort,
        dataDir: app.dataDir,
        db: app.dbHandle.db,
        store: app.store,
        autoBackup: app.autoBackup,
        close: async () => {
          app.eventBus.closeAll()
          await Promise.all(
            servers.map(
              (s) =>
                new Promise((resolve) => {
                  s.close(() => resolve())
                  s.closeAllConnections?.()
                }),
            ),
          )
          await app.dispose()
        },
      }
    }

    const ipv4Server = await listenOnHost(app.handler, port, '127.0.0.1')
    servers.push(ipv4Server)
    hosts.push('127.0.0.1')
    const addr = ipv4Server.address()
    const boundPort = typeof addr === 'object' && addr ? addr.port : port

    if (boundPort > 0) {
      try {
        const ipv6Server = await listenOnHost(app.handler, boundPort, '::1')
        servers.push(ipv6Server)
        hosts.push('::1')
      } catch {
        // IPv6 loopback may be disabled or unavailable; 127.0.0.1 is sufficient.
      }
    }

    return {
      servers,
      hosts,
      port: boundPort,
      dataDir: app.dataDir,
      db: app.dbHandle.db,
      store: app.store,
      autoBackup: app.autoBackup,
      close: async () => {
        app.eventBus.closeAll()
        await Promise.all(
          servers.map(
            (s) =>
              new Promise((resolve) => {
                s.close(() => resolve())
                s.closeAllConnections?.()
              }),
          ),
        )
        await app.dispose()
      },
    }
  } catch (err) {
    await Promise.all(
      servers.map(
        (s) =>
          new Promise((resolve) => {
            s.close(() => resolve())
            s.closeAllConnections?.()
          }),
      ),
    )
    await app.dispose()
    throw err
  }
}
