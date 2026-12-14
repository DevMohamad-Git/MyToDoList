import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

/**
 * Write a file safely using Write-Temp-Fsync-Rename so a crash or power loss
 * never leaves a half-written file at `targetPath`.
 */
export function writeFileAtomicSync(targetPath, data) {
  const resolved = path.resolve(targetPath)
  const dir = path.dirname(resolved)
  fs.mkdirSync(dir, { recursive: true })

  const suffix = `${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString('hex')}`
  const tmpPath = `${resolved}.tmp.${suffix}`
  const buffer = Buffer.isBuffer(data) ? data : Buffer.from(String(data), 'utf8')

  let fd = null
  try {
    fd = fs.openSync(tmpPath, 'w')
    let offset = 0
    while (offset < buffer.length) {
      const written = fs.writeSync(fd, buffer, offset, buffer.length - offset)
      if (written <= 0) {
        throw new Error(`Failed to write full buffer to ${tmpPath}`)
      }
      offset += written
    }
    fs.fsyncSync(fd)
    fs.closeSync(fd)
    fd = null
    fs.renameSync(tmpPath, resolved)
  } catch (err) {
    if (fd !== null) {
      try {
        fs.closeSync(fd)
      } catch {
        // Ignore close error during rollback
      }
    }
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath)
    } catch {
      // Ignore cleanup error
    }
    throw err
  }
}

/**
 * Write a file safely and asynchronously using Write-Temp-Fsync-Rename so a crash
 * or power loss never leaves a half-written file and the event loop is never blocked.
 */
export async function writeFileAtomic(targetPath, data) {
  const resolved = path.resolve(targetPath)
  const dir = path.dirname(resolved)
  await fs.promises.mkdir(dir, { recursive: true })

  const suffix = `${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString('hex')}`
  const tmpPath = `${resolved}.tmp.${suffix}`
  const buffer = Buffer.isBuffer(data) ? data : Buffer.from(String(data), 'utf8')

  let handle = null
  try {
    handle = await fs.promises.open(tmpPath, 'w')
    let offset = 0
    while (offset < buffer.length) {
      const { bytesWritten } = await handle.write(buffer, offset, buffer.length - offset)
      if (bytesWritten <= 0) {
        throw new Error(`Failed to write full buffer to ${tmpPath}`)
      }
      offset += bytesWritten
    }
    await handle.sync()
    await handle.close()
    handle = null
    await fs.promises.rename(tmpPath, resolved)
  } catch (err) {
    if (handle !== null) {
      try {
        await handle.close()
      } catch {
        // Ignore close error during rollback
      }
    }
    try {
      await fs.promises.unlink(tmpPath)
    } catch {
      // Ignore cleanup error
    }
    throw err
  }
}

/**
 * Remove a file if it exists without throwing when already absent.
 */
export function removeFileIfExists(targetPath) {
  try {
    fs.unlinkSync(path.resolve(targetPath))
    return true
  } catch (err) {
    if (err && err.code === 'ENOENT') return false
    throw err
  }
}

/**
 * Asynchronously remove a file if it exists without throwing when already absent.
 */
export async function removeFileIfExistsAsync(targetPath) {
  try {
    await fs.promises.unlink(path.resolve(targetPath))
    return true
  } catch (err) {
    if (err && err.code === 'ENOENT') return false
    throw err
  }
}
