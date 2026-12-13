import fs from 'node:fs'
import path from 'node:path'
import { startFlowOSServer } from './app.mjs'
import {
  PROJECT_ROOT,
  resolveDataDir,
  resolveDistDir,
  resolveLogFile,
  resolvePidFile,
  resolvePort,
} from './config.mjs'
import { assertDataDirDriveExists } from './storage/dataDir.mjs'
import { acquirePidLock } from './storage/lock.mjs'

const MAX_LOG_BYTES = 1024 * 1024

function appendServerLog(logFile, level, message) {
  try {
    const resolved = path.resolve(logFile)
    fs.mkdirSync(path.dirname(resolved), { recursive: true })
    if (fs.existsSync(resolved) && fs.statSync(resolved).size > MAX_LOG_BYTES) {
      const rotated = `${resolved}.1`
      try {
        fs.rmSync(rotated, { force: true })
      } catch {
        // Ignore rotation cleanup error
      }
      fs.renameSync(resolved, rotated)
    }
    const line = `[${new Date().toISOString()}] [${level}] ${message}\n`
    fs.appendFileSync(resolved, line, 'utf8')
  } catch {
    // Best-effort logging only
  }
}

function formatStartupError(err, port) {
  if (err && typeof err === 'object' && err.code === 'EADDRINUSE') {
    return `Port ${port} on localhost (127.0.0.1) is already in use by another process. Stop the conflicting program or existing FlowOS instance and try again.`
  }
  return err instanceof Error ? err.message : String(err)
}

async function main() {
  const port = resolvePort()
  const dataDir = resolveDataDir()
  const distDir = resolveDistDir(PROJECT_ROOT)
  const usePidLock = process.env.FLOWOS_DISABLE_PID_LOCK !== '1'
  const pidFile = usePidLock ? resolvePidFile() : null
  const logFile = resolveLogFile()

  // Fail fast if the configured/default drive (D:\) is absent, before creating any PID/lock file.
  assertDataDirDriveExists(dataDir)

  const releasePid = pidFile ? acquirePidLock(pidFile) : null

  let instance
  try {
    instance = await startFlowOSServer({ port, dataDir, distDir })
  } catch (err) {
    releasePid?.()
    const msg = formatStartupError(err, port)
    throw new Error(msg, { cause: err })
  }

  const hostLabel = instance.hosts.join(', ')
  const startupMsg = `FlowOS local server listening on http://localhost:${instance.port} (${hostLabel}) | dataDir=${instance.dataDir}`
  console.log(`[FlowOS] ${startupMsg}`)
  appendServerLog(logFile, 'INFO', startupMsg)

  let shuttingDown = false
  const shutdown = async () => {
    if (shuttingDown) return
    shuttingDown = true
    try {
      await instance.close()
      appendServerLog(logFile, 'INFO', 'FlowOS local server stopped cleanly.')
    } finally {
      releasePid?.()
      process.exit(0)
    }
  }

  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
  process.on('SIGHUP', shutdown)
}

main().catch((err) => {
  const msg = err instanceof Error ? err.message : String(err)
  appendServerLog(resolveLogFile(), 'ERROR', `Server startup failed: ${msg}`)
  console.error('[FlowOS] Server startup failed:', msg)
  process.exit(1)
})
