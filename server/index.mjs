import fs from 'node:fs'
import path from 'node:path'
import { startFlowOSServer } from './app.mjs'
import { resolveDataDir, resolveDistDir, resolvePidFile, resolvePort, PROJECT_ROOT } from './config.mjs'

function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return err && err.code === 'EPERM'
  }
}

function acquirePidLock(pidFile) {
  if (fs.existsSync(pidFile)) {
    const raw = fs.readFileSync(pidFile, 'utf8').trim()
    const existingPid = Number(raw)
    if (existingPid && existingPid !== process.pid && isProcessAlive(existingPid)) {
      throw new Error(`FlowOS server is already running (PID ${existingPid})`)
    }
  }

  fs.mkdirSync(path.dirname(pidFile), { recursive: true })
  fs.writeFileSync(pidFile, `${process.pid}\n`, 'utf8')
}

function releasePidLock(pidFile) {
  try {
    if (!fs.existsSync(pidFile)) return
    const raw = fs.readFileSync(pidFile, 'utf8').trim()
    if (Number(raw) === process.pid) {
      fs.unlinkSync(pidFile)
    }
  } catch {
    // Best-effort cleanup
  }
}

async function main() {
  const port = resolvePort()
  const dataDir = resolveDataDir()
  const distDir = resolveDistDir(PROJECT_ROOT)
  const usePidLock = process.env.FLOWOS_DISABLE_PID_LOCK !== '1'
  const pidFile = usePidLock ? resolvePidFile() : null

  if (pidFile) {
    acquirePidLock(pidFile)
  }

  let instance
  try {
    instance = await startFlowOSServer({ port, dataDir, distDir })
  } catch (err) {
    if (pidFile) releasePidLock(pidFile)
    throw err
  }

  const hostLabel = instance.hosts.join(', ')
  console.log(
    `[FlowOS] Local server (Stage 2) listening on http://localhost:${instance.port} (${hostLabel}) | dataDir=${instance.dataDir}`,
  )

  let shuttingDown = false
  const shutdown = async () => {
    if (shuttingDown) return
    shuttingDown = true
    try {
      await instance.close()
    } finally {
      if (pidFile) releasePidLock(pidFile)
      process.exit(0)
    }
  }

  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
}

main().catch((err) => {
  console.error('[FlowOS] Server startup failed:', err instanceof Error ? err.message : err)
  process.exit(1)
})
