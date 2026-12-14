import { execFile, execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)
const IS_WINDOWS = process.platform === 'win32'
const STAT_BATCH_SIZE = 32

/**
 * Verify that the root/drive of `dataDir` exists without creating any folders.
 * Never falls back to `C:` when the configured or default drive is missing.
 */
export function assertDataDirDriveExists(dataDir) {
  const resolved = path.resolve(dataDir)
  const parsed = path.parse(resolved)

  if (parsed.root && !fs.existsSync(parsed.root)) {
    const driveLabel = parsed.root.replace(/\\+$/, '')
    const err = new Error(
      `Data drive "${driveLabel}" does not exist for "${resolved}". Refusing to fall back to C:. Connect drive ${driveLabel} or set FLOWOS_DATA_DIR to a valid location.`,
    )
    err.code = 'EFLOWOS_MISSING_DRIVE'
    throw err
  }
  return resolved
}

/**
 * Ensure the root/drive of `dataDir` exists, then create `dataDir`, `blobs/`,
 * and `backups/` without touching existing contents, and apply Hidden (`+h`, no `+s`)
 * on initial setup.
 */
export function ensureDataDir(dataDir) {
  const resolved = assertDataDirDriveExists(dataDir)
  const alreadyInitialized = fs.existsSync(path.join(resolved, 'flowos.db'))

  fs.mkdirSync(resolved, { recursive: true })
  fs.mkdirSync(path.join(resolved, 'blobs'), { recursive: true })
  fs.mkdirSync(path.join(resolved, 'backups'), { recursive: true })

  if (!alreadyInitialized) {
    hideDataDir(resolved)
  }
  return resolved
}

/**
 * Apply Windows Hidden attribute (`attrib +h`) without System (`+s`).
 */
export function hideDataDir(dataDir) {
  const resolved = path.resolve(dataDir)
  if (!fs.existsSync(resolved)) {
    throw new Error(`Data directory does not exist: ${resolved}`)
  }
  if (IS_WINDOWS) {
    execFileSync('attrib', ['+h', '-s', resolved], { windowsHide: true, encoding: 'utf8' })
  }
  return getDataDirAttributes(resolved)
}

/**
 * Remove Windows Hidden attribute (`attrib -h`).
 */
export function showDataDir(dataDir) {
  const resolved = path.resolve(dataDir)
  if (!fs.existsSync(resolved)) {
    throw new Error(`Data directory does not exist: ${resolved}`)
  }
  if (IS_WINDOWS) {
    execFileSync('attrib', ['-h', resolved], { windowsHide: true, encoding: 'utf8' })
  }
  return getDataDirAttributes(resolved)
}

/**
 * Inspect whether `dataDir` exists and has Windows Hidden / System attributes.
 */
export function getDataDirAttributes(dataDir) {
  const resolved = path.resolve(dataDir)
  if (!fs.existsSync(resolved)) {
    return { exists: false, hidden: false, system: false }
  }
  if (!IS_WINDOWS) {
    return { exists: true, hidden: false, system: false }
  }
  try {
    const output = execFileSync('attrib', [resolved], { windowsHide: true, encoding: 'utf8' })
    const line = output.split(/\r?\n/).find((l) => l.trim().length > 0) || ''
    // `attrib` reserves the leading columns (0..19) for attribute flags like `H` and `S`.
    const attrCols = line.slice(0, 20)
    return {
      exists: true,
      hidden: attrCols.includes('H'),
      system: attrCols.includes('S'),
    }
  } catch {
    return { exists: true, hidden: false, system: false }
  }
}

/**
 * Asynchronously inspect whether `dataDir` exists and has Windows Hidden / System attributes.
 */
export async function getDataDirAttributesAsync(dataDir) {
  const resolved = path.resolve(dataDir)
  try {
    await fs.promises.access(resolved, fs.constants.F_OK)
  } catch {
    return { exists: false, hidden: false, system: false }
  }
  if (!IS_WINDOWS) {
    return { exists: true, hidden: false, system: false }
  }
  try {
    const { stdout } = await execFileAsync('attrib', [resolved], { windowsHide: true, encoding: 'utf8' })
    const line = stdout.split(/\r?\n/).find((l) => l.trim().length > 0) || ''
    const attrCols = line.slice(0, 20)
    return {
      exists: true,
      hidden: attrCols.includes('H'),
      system: attrCols.includes('S'),
    }
  } catch {
    return { exists: true, hidden: false, system: false }
  }
}

/**
 * Open `dataDir` in Windows Explorer.
 */
export function openDataDirInExplorer(dataDir, spawnFn = spawn) {
  const resolved = path.resolve(dataDir)
  if (!fs.existsSync(resolved)) {
    throw new Error(`Data directory does not exist: ${resolved}`)
  }
  if (!IS_WINDOWS) {
    return { ok: false, error: 'Explorer integration is only supported on Windows.' }
  }
  const child = spawnFn('explorer.exe', [resolved], {
    detached: true,
    stdio: 'ignore',
    windowsHide: false,
  })
  if (typeof child?.unref === 'function') {
    child.unref()
  }
  return { ok: true, dataDir: resolved }
}

function walkDirectoryStats(dirPath) {
  if (!fs.existsSync(dirPath)) {
    return { fileCount: 0, totalBytes: 0 }
  }
  let fileCount = 0
  let totalBytes = 0
  const stack = [dirPath]

  while (stack.length > 0) {
    const current = stack.pop()
    const entries = fs.readdirSync(current, { withFileTypes: true })
    for (const entry of entries) {
      if (entry.name.includes('.tmp.')) continue
      const fullPath = path.join(current, entry.name)
      if (entry.isDirectory()) {
        stack.push(fullPath)
      } else if (entry.isFile()) {
        try {
          fileCount += 1
          totalBytes += fs.statSync(fullPath).size
        } catch {
          fileCount -= 1
        }
      }
    }
  }
  return { fileCount, totalBytes }
}

function getFileSize(filePath) {
  try {
    return fs.statSync(filePath).size
  } catch {
    return 0
  }
}

async function getFileSizeAsync(filePath) {
  try {
    const stat = await fs.promises.stat(filePath)
    return stat.size
  } catch {
    return 0
  }
}

/**
 * Asynchronously walk a directory tree using `fs.promises` without blocking the event loop.
 */
export async function walkDirectoryStatsAsync(dirPath) {
  let fileCount = 0
  let totalBytes = 0
  const stack = [dirPath]

  while (stack.length > 0) {
    const current = stack.pop()
    let entries
    try {
      entries = await fs.promises.readdir(current, { withFileTypes: true })
    } catch (err) {
      if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) {
        continue
      }
      throw err
    }

    const filePaths = []
    for (const entry of entries) {
      if (entry.name.includes('.tmp.')) continue
      const fullPath = path.join(current, entry.name)
      if (entry.isDirectory()) {
        stack.push(fullPath)
      } else if (entry.isFile()) {
        filePaths.push(fullPath)
      }
    }

    for (let i = 0; i < filePaths.length; i += STAT_BATCH_SIZE) {
      const batch = filePaths.slice(i, i + STAT_BATCH_SIZE)
      const sizes = await Promise.all(
        batch.map(async (filePath) => {
          try {
            const stat = await fs.promises.stat(filePath)
            return stat.size
          } catch {
            return null
          }
        }),
      )
      for (const size of sizes) {
        if (size !== null) {
          fileCount += 1
          totalBytes += size
        }
      }
    }
  }

  return { fileCount, totalBytes }
}

/**
 * Asynchronously collect sizes and attribute status for `flowos.db`, `blobs/`, and `backups/`.
 */
export async function getStorageStatsAsync(dataDir, dbInfo = {}) {
  const resolved = path.resolve(dataDir)
  const dbPath = path.join(resolved, 'flowos.db')
  const walPath = `${dbPath}-wal`
  const shmPath = `${dbPath}-shm`
  const blobsDir = path.join(resolved, 'blobs')
  const backupsDir = path.join(resolved, 'backups')

  const [attrs, dbSizeBytes, walSizeBytes, shmSizeBytes, attachments, backups] = await Promise.all([
    getDataDirAttributesAsync(resolved),
    getFileSizeAsync(dbPath),
    getFileSizeAsync(walPath),
    getFileSizeAsync(shmPath),
    walkDirectoryStatsAsync(blobsDir),
    walkDirectoryStatsAsync(backupsDir),
  ])

  const databaseTotalBytes = dbSizeBytes + walSizeBytes + shmSizeBytes

  return {
    dataDir: resolved,
    exists: attrs.exists,
    hidden: attrs.hidden,
    system: attrs.system,
    database: {
      ok: dbInfo.ok ?? true,
      path: dbPath,
      sizeBytes: dbSizeBytes,
      walSizeBytes,
      shmSizeBytes,
      totalBytes: databaseTotalBytes,
      journalMode: dbInfo.journalMode ?? 'wal',
      foreignKeys: dbInfo.foreignKeys ?? true,
      tablesCount: dbInfo.tablesCount ?? 16,
    },
    attachments: {
      dir: blobsDir,
      fileCount: attachments.fileCount,
      totalBytes: attachments.totalBytes,
    },
    backups: {
      dir: backupsDir,
      fileCount: backups.fileCount,
      totalBytes: backups.totalBytes,
    },
    totalBytes: databaseTotalBytes + attachments.totalBytes + backups.totalBytes,
  }
}

/**
 * Collect sizes and attribute status for `flowos.db`, `blobs/`, and `backups/`.
 */
export function getStorageStats(dataDir, dbInfo = {}) {
  const resolved = path.resolve(dataDir)
  const attrs = getDataDirAttributes(resolved)
  const dbPath = path.join(resolved, 'flowos.db')
  const walPath = `${dbPath}-wal`
  const shmPath = `${dbPath}-shm`
  const blobsDir = path.join(resolved, 'blobs')
  const backupsDir = path.join(resolved, 'backups')

  const dbSizeBytes = getFileSize(dbPath)
  const walSizeBytes = getFileSize(walPath)
  const shmSizeBytes = getFileSize(shmPath)
  const databaseTotalBytes = dbSizeBytes + walSizeBytes + shmSizeBytes

  const attachments = walkDirectoryStats(blobsDir)
  const backups = walkDirectoryStats(backupsDir)

  return {
    dataDir: resolved,
    exists: attrs.exists,
    hidden: attrs.hidden,
    system: attrs.system,
    database: {
      ok: dbInfo.ok ?? true,
      path: dbPath,
      sizeBytes: dbSizeBytes,
      walSizeBytes,
      shmSizeBytes,
      totalBytes: databaseTotalBytes,
      journalMode: dbInfo.journalMode ?? 'wal',
      foreignKeys: dbInfo.foreignKeys ?? true,
      tablesCount: dbInfo.tablesCount ?? 16,
    },
    attachments: {
      dir: blobsDir,
      fileCount: attachments.fileCount,
      totalBytes: attachments.totalBytes,
    },
    backups: {
      dir: backupsDir,
      fileCount: backups.fileCount,
      totalBytes: backups.totalBytes,
    },
    totalBytes: databaseTotalBytes + attachments.totalBytes + backups.totalBytes,
  }
}
