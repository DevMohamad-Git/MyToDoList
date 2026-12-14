import fs from 'node:fs'
import path from 'node:path'
import { removeFileIfExists, writeFileAtomicSync } from './safeFs.mjs'

const SAFE_SEGMENT_RE = /^[A-Za-z0-9._-]+$/

function assertSafeSegment(value, label) {
  if (typeof value !== 'string' || !value || value === '.' || value === '..' || !SAFE_SEGMENT_RE.test(value)) {
    throw new Error(`Invalid ${label}: "${String(value)}"`)
  }
}

/**
 * Resolve `<dataDir>/blobs/<workspaceId>/<attachmentId>` safely, preventing traversal.
 */
export function resolveBlobPath(dataDir, workspaceId, attachmentId) {
  assertSafeSegment(workspaceId, 'workspaceId')
  assertSafeSegment(attachmentId, 'attachmentId')

  const blobsRoot = path.resolve(dataDir, 'blobs')
  const target = path.resolve(blobsRoot, workspaceId, attachmentId)
  if (!target.startsWith(blobsRoot + path.sep)) {
    throw new Error('Blob path escapes blobs directory')
  }
  return target
}

/**
 * Write attachment bytes atomically to `blobs/<workspaceId>/<attachmentId>`.
 */
export function writeBlob(dataDir, workspaceId, attachmentId, buffer) {
  const target = resolveBlobPath(dataDir, workspaceId, attachmentId)
  writeFileAtomicSync(target, buffer)
  return {
    absolutePath: target,
    relativePath: path.posix.join('blobs', workspaceId, attachmentId),
    size: buffer.length,
  }
}

/**
 * Read attachment bytes from `blobs/<workspaceId>/<attachmentId>`, or `null` if missing.
 */
export function readBlob(dataDir, workspaceId, attachmentId) {
  const target = resolveBlobPath(dataDir, workspaceId, attachmentId)
  if (!fs.existsSync(target)) return null
  return fs.readFileSync(target)
}

/**
 * Stat an attachment blob and open a readable stream without buffering the whole file in RAM.
 * Returns `null` if the file does not exist.
 */
export async function openBlobReadStream(dataDir, workspaceId, attachmentId) {
  const target = resolveBlobPath(dataDir, workspaceId, attachmentId)
  let stat
  try {
    stat = await fs.promises.stat(target)
  } catch (err) {
    if (err && err.code === 'ENOENT') return null
    throw err
  }
  if (!stat.isFile()) return null
  return {
    stream: fs.createReadStream(target),
    size: stat.size,
    filePath: target,
  }
}

/**
 * Delete an attachment blob file and prune its workspace directory if empty.
 */
export function deleteBlob(dataDir, workspaceId, attachmentId) {
  const target = resolveBlobPath(dataDir, workspaceId, attachmentId)
  const deleted = removeFileIfExists(target)
  const wsDir = path.dirname(target)
  try {
    if (fs.existsSync(wsDir) && fs.readdirSync(wsDir).length === 0) {
      fs.rmdirSync(wsDir)
    }
  } catch {
    // Best-effort cleanup of empty workspace folder
  }
  return deleted
}

/**
 * Delete all attachment blobs for a workspace.
 */
export function deleteWorkspaceBlobs(dataDir, workspaceId) {
  assertSafeSegment(workspaceId, 'workspaceId')
  const blobsRoot = path.resolve(dataDir, 'blobs')
  const wsDir = path.resolve(blobsRoot, workspaceId)
  if (!wsDir.startsWith(blobsRoot + path.sep)) {
    throw new Error('Workspace blobs path escapes blobs directory')
  }
  if (fs.existsSync(wsDir)) {
    fs.rmSync(wsDir, { recursive: true, force: true })
  }
}
