import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

const activeDataDirLocks = new Map()

/**
 * Check whether an OS process with the given PID is currently alive.
 */
export function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return Boolean(err && err.code === 'EPERM')
  }
}

function readPidFromFile(pidFile) {
  try {
    const raw = fs.readFileSync(pidFile, 'utf8').trim()
    const firstLine = raw.split(/\r?\n/)[0]?.trim() || ''
    const parsed = Number(firstLine)
    return Number.isInteger(parsed) && parsed > 0 ? parsed : null
  } catch {
    return null
  }
}

function readJsonLock(lockFile) {
  try {
    const raw = fs.readFileSync(lockFile, 'utf8')
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? parsed : null
  } catch {
    return null
  }
}

/**
 * Acquire an exclusive runtime PID lock file (`%LOCALAPPDATA%\FlowOS\server.pid`).
 */
export function acquirePidLock(pidFile) {
  const resolved = path.resolve(pidFile)
  fs.mkdirSync(path.dirname(resolved), { recursive: true })

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      fs.writeFileSync(resolved, `${process.pid}\n`, { encoding: 'utf8', flag: 'wx' })
      return () => releasePidLock(resolved)
    } catch (err) {
      if (!err || err.code !== 'EEXIST') throw err
      const existingPid = readPidFromFile(resolved)
      if (existingPid && existingPid !== process.pid && isProcessAlive(existingPid)) {
        const lockErr = new Error(`FlowOS server is already running (PID ${existingPid})`)
        lockErr.code = 'EFLOWOS_ALREADY_RUNNING'
        lockErr.pid = existingPid
        throw lockErr
      }
      if (attempt === 0) {
        try {
          fs.unlinkSync(resolved)
        } catch {
          // Ignore unlink race
        }
      } else {
        const racePid = readPidFromFile(resolved)
        const lockErr = new Error(
          `FlowOS server is already running${racePid ? ` (PID ${racePid})` : ''}`,
        )
        lockErr.code = 'EFLOWOS_ALREADY_RUNNING'
        lockErr.pid = racePid
        throw lockErr
      }
    }
  }
  return () => releasePidLock(resolved)
}

/**
 * Release the runtime PID lock if it still belongs to this process.
 */
export function releasePidLock(pidFile) {
  try {
    const resolved = path.resolve(pidFile)
    if (!fs.existsSync(resolved)) return
    const existingPid = readPidFromFile(resolved)
    if (existingPid === process.pid) {
      fs.unlinkSync(resolved)
    }
  } catch {
    // Best-effort cleanup
  }
}

/**
 * Acquire an exclusive single-writer lock inside `dataDir` (`.flowos.lock`)
 * so two FlowOS server instances can never open the same `flowos.db` concurrently.
 */
export function acquireDataDirLock(dataDir, meta = {}) {
  const resolved = path.resolve(dataDir)
  const lockKey = process.platform === 'win32' ? resolved.toLowerCase() : resolved
  const lockFile = path.join(resolved, '.flowos.lock')

  if (activeDataDirLocks.has(lockKey)) {
    const existing = activeDataDirLocks.get(lockKey)
    const lockErr = new Error(
      `FlowOS server is already running for data directory "${resolved}" (PID ${existing.pid}). Refusing concurrent access to flowos.db.`,
    )
    lockErr.code = 'EFLOWOS_DATA_DIR_LOCKED'
    lockErr.pid = existing.pid
    throw lockErr
  }

  const instanceId = crypto.randomUUID()
  const payload = {
    pid: process.pid,
    instanceId,
    port: meta.port ?? null,
    startedAt: new Date().toISOString(),
  }

  fs.mkdirSync(resolved, { recursive: true })

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      fs.writeFileSync(lockFile, `${JSON.stringify(payload, null, 2)}\n`, {
        encoding: 'utf8',
        flag: 'wx',
      })
      activeDataDirLocks.set(lockKey, { pid: process.pid, instanceId })
      return () => releaseDataDirLock(resolved, instanceId)
    } catch (err) {
      if (!err || err.code !== 'EEXIST') throw err
      const existing = readJsonLock(lockFile)
      const existingPid = Number(existing?.pid)
      if (existingPid > 0 && existingPid !== process.pid && isProcessAlive(existingPid)) {
        const lockErr = new Error(
          `FlowOS server is already running for data directory "${resolved}" (PID ${existingPid}). Refusing concurrent access to flowos.db.`,
        )
        lockErr.code = 'EFLOWOS_DATA_DIR_LOCKED'
        lockErr.pid = existingPid
        throw lockErr
      }
      if (attempt === 0) {
        try {
          fs.unlinkSync(lockFile)
        } catch {
          // Ignore unlink race
        }
      } else {
        const raceLock = readJsonLock(lockFile)
        const lockErr = new Error(
          `FlowOS server is already running for data directory "${resolved}"${raceLock?.pid ? ` (PID ${raceLock.pid})` : ''}. Refusing concurrent access to flowos.db.`,
        )
        lockErr.code = 'EFLOWOS_DATA_DIR_LOCKED'
        lockErr.pid = raceLock?.pid ?? null
        throw lockErr
      }
    }
  }

  activeDataDirLocks.set(lockKey, { pid: process.pid, instanceId })
  return () => releaseDataDirLock(resolved, instanceId)
}

/**
 * Release `<dataDir>/.flowos.lock` if owned by `instanceId` (or current PID).
 */
export function releaseDataDirLock(dataDir, instanceId = null) {
  const resolved = path.resolve(dataDir)
  const lockKey = process.platform === 'win32' ? resolved.toLowerCase() : resolved
  const lockFile = path.join(resolved, '.flowos.lock')

  const active = activeDataDirLocks.get(lockKey)
  if (active && (!instanceId || active.instanceId === instanceId)) {
    activeDataDirLocks.delete(lockKey)
  }

  try {
    if (!fs.existsSync(lockFile)) return
    const existing = readJsonLock(lockFile)
    if (!existing) {
      fs.unlinkSync(lockFile)
      return
    }
    const matchesInstance = instanceId ? existing.instanceId === instanceId : existing.pid === process.pid
    if (matchesInstance) {
      fs.unlinkSync(lockFile)
    }
  } catch {
    // Best-effort cleanup
  }
}
