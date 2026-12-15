import {
  apiDelete,
  apiGet,
  apiGetOptional,
  apiPatch,
  downloadAttachmentBlob,
  runBatched,
  uploadAttachment,
} from '@/api/client'
import { db } from '@/database/db'
import { MAX_INLINE_ATTACHMENT_BYTES } from '@/config/constants'
import { logActivity } from '@/storage/activityRepo'
import { isServerStorage, notifyDataChanged } from '@/storage/driver'
import {
  deleteFileFromFolder,
  getLinkedFolder,
  readFileFromFolder,
  writeFileToFolder,
} from '@/storage/fileSystem'
import { workspaceRepo } from '@/storage/workspaceRepo'
import type { Attachment, ID, Project, Task } from '@/types'
import { nowISO } from '@/utils/date'
import { newId } from '@/utils/id'

/**
 * Attachment storage with two real backends:
 *
 *  - `indexeddb` (always available): the `Blob` is stored in the `blobs` table.
 *    Browsers store blobs out-of-line, so this handles video and PDFs fine —
 *    unlike localStorage, which we never use for binary data.
 *  - `filesystem` (when the user linked a folder): the bytes are written into
 *    `<folder>/attachments/<taskId>/<filename>` and only metadata lives in
 *    IndexedDB. This is what makes the files usable outside the browser.
 *
 * In `'server'` mode, attachment metadata lives in SQLite and binary bytes are
 * persisted on disk under `<DATA_DIR>/blobs/<workspaceId>/<attachmentId>`.
 */

export interface DeletedAttachmentBackup {
  attachment: Attachment
  blob?: Blob
}

export type AttachResult =
  | { ok: true; attachment: Attachment }
  | { ok: false; error: string }

async function findServerAttachments(
  queryKey: 'taskId' | 'projectId',
  targetId: ID,
  hintWorkspaceId?: ID | null,
): Promise<Attachment[]> {
  if (hintWorkspaceId) {
    return apiGet<Attachment[]>(
      `/api/workspaces/${encodeURIComponent(hintWorkspaceId)}/attachments?${queryKey}=${encodeURIComponent(targetId)}`,
    )
  }
  const activeId = await workspaceRepo.getActiveId()
  if (activeId) {
    const rows = await apiGet<Attachment[]>(
      `/api/workspaces/${encodeURIComponent(activeId)}/attachments?${queryKey}=${encodeURIComponent(targetId)}`,
    )
    if (rows.length > 0) return rows
  }
  const workspaces = await workspaceRepo.list()
  for (const ws of workspaces) {
    if (ws.id === activeId) continue
    const rows = await apiGet<Attachment[]>(
      `/api/workspaces/${encodeURIComponent(ws.id)}/attachments?${queryKey}=${encodeURIComponent(targetId)}`,
    )
    if (rows.length > 0) return rows
  }
  return []
}

export const attachmentRepo = {
  async forTask(taskId: ID): Promise<Attachment[]> {
    if (isServerStorage()) {
      const task = await apiGetOptional<Task>(`/api/tasks/${encodeURIComponent(taskId)}`)
      return findServerAttachments('taskId', taskId, task?.workspaceId)
    }
    return db.attachments.where('taskId').equals(taskId).toArray()
  },

  async forProject(projectId: ID): Promise<Attachment[]> {
    if (isServerStorage()) {
      const project = await apiGetOptional<Project>(`/api/projects/${encodeURIComponent(projectId)}`)
      return findServerAttachments('projectId', projectId, project?.workspaceId)
    }
    return db.attachments.where('projectId').equals(projectId).toArray()
  },

  async forWorkspace(workspaceId: ID): Promise<Attachment[]> {
    if (isServerStorage()) {
      return apiGet<Attachment[]>(`/api/workspaces/${encodeURIComponent(workspaceId)}/attachments`)
    }
    return db.attachments.where('workspaceId').equals(workspaceId).toArray()
  },

  async forTasks(workspaceId: ID, taskIds: readonly ID[]): Promise<Attachment[]> {
    if (taskIds.length === 0) return []
    const idSet = new Set(taskIds)
    const all = await attachmentRepo.forWorkspace(workspaceId)
    return all.filter((a) => a.taskId != null && idSet.has(a.taskId))
  },

  async get(id: ID): Promise<Attachment | undefined> {
    if (isServerStorage()) {
      return apiGetOptional<Attachment>(`/api/attachments/${encodeURIComponent(id)}`)
    }
    return db.attachments.get(id)
  },

  /** Store a file against a task (or project). Prefers the linked folder in browser mode. */
  async add(
    workspaceId: ID,
    target: { taskId?: ID | null; projectId?: ID | null; clientVisible?: boolean },
    file: File,
  ): Promise<AttachResult> {
    if (file.size > MAX_INLINE_ATTACHMENT_BYTES) {
      return {
        ok: false,
        error: `“${file.name}” is ${Math.round(file.size / 1024 / 1024)} MB. The limit is ${
          MAX_INLINE_ATTACHMENT_BYTES / 1024 / 1024
        } MB per file.`,
      }
    }

    const clientVisible = Boolean(target.clientVisible)

    if (isServerStorage()) {
      try {
        const attachment = await uploadAttachment(workspaceId, {
          id: newId(),
          taskId: target.taskId ?? null,
          projectId: target.projectId ?? null,
          clientVisible,
          filename: file.name,
          mimeType: file.type || 'application/octet-stream',
          data: file,
        })
        return { ok: true, attachment }
      } catch (error) {
        return { ok: false, error: (error as Error).message || 'Could not upload the file.' }
      }
    }

    const id = newId()
    const base: Omit<Attachment, 'storage' | 'blobKey' | 'filePath'> = {
      id,
      workspaceId,
      taskId: target.taskId ?? null,
      projectId: target.projectId ?? null,
      filename: file.name,
      mimeType: file.type || 'application/octet-stream',
      size: file.size,
      clientVisible,
      createdAt: nowISO(),
    }

    const folder = await getLinkedFolder(workspaceId)
    if (folder) {
      const scope = target.taskId ?? target.projectId ?? 'workspace'
      const written = await writeFileToFolder(folder, ['attachments', scope], file.name, file)
      if (written.ok) {
        const attachment: Attachment = {
          ...base,
          storage: 'filesystem',
          blobKey: null,
          filePath: written.value,
        }
        await db.attachments.add(attachment)
        await attachmentRepo.logAdded(attachment)
        return { ok: true, attachment }
      }
      // Folder write failed (permission revoked, disk error). Fall back to
      // IndexedDB rather than losing the user's file.
    }

    try {
      const blobKey = `blob-${id}`
      await db.blobs.add({ key: blobKey, workspaceId, blob: file })
      const attachment: Attachment = {
        ...base,
        storage: 'indexeddb',
        blobKey,
        filePath: null,
      }
      await db.attachments.add(attachment)
      await attachmentRepo.logAdded(attachment)
      return { ok: true, attachment }
    } catch (error) {
      const e = error as { name?: string; message?: string }
      if (e?.name === 'QuotaExceededError') {
        return {
          ok: false,
          error: 'Local storage quota exceeded. Remove some attachments or link a workspace folder.',
        }
      }
      return { ok: false, error: e?.message || 'Could not store the file.' }
    }
  },

  async addMany(
    workspaceId: ID,
    target: { taskId?: ID | null; projectId?: ID | null; clientVisible?: boolean },
    files: File[],
  ): Promise<{ added: Attachment[]; errors: string[] }> {
    const added: Attachment[] = []
    const errors: string[] = []
    for (const file of files) {
      const result = await attachmentRepo.add(workspaceId, target, file)
      if (result.ok) added.push(result.attachment)
      else errors.push(result.error)
    }
    return { added, errors }
  },

  async logAdded(attachment: Attachment) {
    await logActivity(
      attachment.workspaceId,
      'attachment_added',
      attachment.taskId ? 'task' : 'project',
      attachment.taskId ?? attachment.projectId ?? attachment.id,
      `Attached “${attachment.filename}”`,
      { size: attachment.size, storage: attachment.storage },
    )
  },

  /** Resolve the actual bytes, whichever backend holds them. */
  async resolveBlob(attachment: Attachment): Promise<{ ok: true; blob: Blob } | { ok: false; error: string }> {
    if (isServerStorage()) {
      try {
        const blob = await downloadAttachmentBlob(attachment.id, attachment.mimeType)
        return { ok: true, blob }
      } catch (error) {
        return { ok: false, error: (error as Error).message || 'Could not load the file from server.' }
      }
    }

    if (attachment.storage === 'indexeddb') {
      if (!attachment.blobKey) return { ok: false, error: 'Attachment record has no blob reference.' }
      const record = await db.blobs.get(attachment.blobKey)
      if (!record) return { ok: false, error: 'The stored file is missing from local storage.' }
      return { ok: true, blob: record.blob }
    }
    const folder = await getLinkedFolder(attachment.workspaceId)
    if (!folder) {
      return {
        ok: false,
        error: 'This file lives in a linked folder that is not currently connected. Re-link it in Workspace.',
      }
    }
    if (!attachment.filePath) return { ok: false, error: 'Attachment record has no file path.' }
    const read = await readFileFromFolder(folder, attachment.filePath)
    if (!read.ok) return { ok: false, error: read.error }
    return { ok: true, blob: read.value }
  },

  /** Object URL for previews. Callers must revoke it on unmount. */
  async previewUrl(attachment: Attachment): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
    const resolved = await attachmentRepo.resolveBlob(attachment)
    if (!resolved.ok) return resolved
    // Re-tag the blob with the recorded mime type: files read back from disk can
    // arrive as application/octet-stream, which breaks <img>/<video> previews.
    const typed =
      resolved.blob.type === attachment.mimeType
        ? resolved.blob
        : new Blob([resolved.blob], { type: attachment.mimeType })
    return { ok: true, url: URL.createObjectURL(typed) }
  },

  async update(
    id: ID,
    patch: { clientVisible?: boolean; filename?: string },
  ): Promise<Attachment | undefined> {
    const cleanPatch: { clientVisible?: boolean; filename?: string } = {}
    if (typeof patch.clientVisible === 'boolean') {
      cleanPatch.clientVisible = patch.clientVisible
    }
    if (typeof patch.filename === 'string' && patch.filename.trim().length > 0) {
      cleanPatch.filename = patch.filename.trim()
    }

    if (isServerStorage()) {
      return apiPatch<Attachment>(`/api/attachments/${encodeURIComponent(id)}`, cleanPatch)
    }

    const existing = await db.attachments.get(id)
    if (!existing) return undefined
    await db.attachments.update(id, cleanPatch)
    const updated = await db.attachments.get(id)
    notifyDataChanged({
      entity: 'attachment',
      action: 'updated',
      workspaceId: existing.workspaceId,
      id,
    })
    return updated
  },

  async remove(id: ID): Promise<{ ok: true } | { ok: false; error: string }> {
    if (isServerStorage()) {
      await apiDelete(`/api/attachments/${encodeURIComponent(id)}`)
      return { ok: true }
    }

    const attachment = await db.attachments.get(id)
    if (!attachment) return { ok: true }

    if (attachment.storage === 'indexeddb' && attachment.blobKey) {
      await db.blobs.delete(attachment.blobKey)
    } else if (attachment.storage === 'filesystem' && attachment.filePath) {
      const folder = await getLinkedFolder(attachment.workspaceId)
      if (folder) {
        const deleted = await deleteFileFromFolder(folder, attachment.filePath)
        if (!deleted.ok) {
          // Remove the record anyway so the UI is not stuck, but say what happened.
          await db.attachments.delete(id)
          return {
            ok: false,
            error: `Removed the reference, but the file on disk could not be deleted: ${deleted.error}`,
          }
        }
      }
    }
    await db.attachments.delete(id)
    await logActivity(
      attachment.workspaceId,
      'attachment_removed',
      attachment.taskId ? 'task' : 'project',
      attachment.taskId ?? attachment.projectId ?? attachment.id,
      `Removed “${attachment.filename}”`,
    )
    return { ok: true }
  },

  /** Capture attachment metadata and bytes for a task before deletion (for Undo). */
  async captureForTask(taskId: ID): Promise<DeletedAttachmentBackup[]> {
    const rows = await attachmentRepo.forTask(taskId)
    const backups: DeletedAttachmentBackup[] = []
    for (const row of rows) {
      const resolved = await attachmentRepo.resolveBlob(row)
      backups.push({
        attachment: row,
        blob: resolved.ok ? resolved.blob : undefined,
      })
    }
    return backups
  },

  /** Restore previously captured attachments (blobs + rows) for Undo. */
  async restoreBackups(backups: DeletedAttachmentBackup[]): Promise<void> {
    if (isServerStorage()) {
      for (const { attachment, blob } of backups) {
        if (!blob) continue
        await uploadAttachment(attachment.workspaceId, {
          id: attachment.id,
          taskId: attachment.taskId,
          projectId: attachment.projectId,
          clientVisible: attachment.clientVisible,
          filename: attachment.filename,
          mimeType: attachment.mimeType,
          data: blob,
        })
      }
      return
    }

    for (const { attachment, blob } of backups) {
      let restored = attachment
      if (attachment.storage === 'filesystem' && attachment.filePath && blob) {
        const folder = await getLinkedFolder(attachment.workspaceId)
        const scope = attachment.taskId ?? attachment.projectId ?? 'workspace'
        const written = folder
          ? await writeFileToFolder(folder, ['attachments', scope], attachment.filename, blob)
          : null
        if (written && written.ok) {
          restored = { ...attachment, filePath: written.value }
        } else {
          // Folder unavailable or write failed: preserve the file in IndexedDB blobs.
          const blobKey = `blob-${attachment.id}`
          await db.blobs.put({ key: blobKey, workspaceId: attachment.workspaceId, blob })
          restored = { ...attachment, storage: 'indexeddb', blobKey, filePath: null }
        }
      } else if (attachment.storage === 'indexeddb' && attachment.blobKey && blob) {
        await db.blobs.put({ key: attachment.blobKey, workspaceId: attachment.workspaceId, blob })
      }
      await db.attachments.put(restored)
    }
  },

  /** Cascade helper used by task deletion. Returns how many were removed. */
  async removeForTask(taskId: ID): Promise<number> {
    if (isServerStorage()) {
      const rows = await attachmentRepo.forTask(taskId)
      await runBatched(rows, (r) => apiDelete(`/api/attachments/${encodeURIComponent(r.id)}`))
      return rows.length
    }

    const rows = await db.attachments.where('taskId').equals(taskId).toArray()
    for (const row of rows) {
      if (row.storage === 'indexeddb' && row.blobKey) await db.blobs.delete(row.blobKey)
      else if (row.storage === 'filesystem' && row.filePath) {
        const folder = await getLinkedFolder(row.workspaceId)
        if (folder) await deleteFileFromFolder(folder, row.filePath)
      }
    }
    await db.attachments.bulkDelete(rows.map((r) => r.id))
    return rows.length
  },

  async removeForProject(projectId: ID): Promise<number> {
    if (isServerStorage()) {
      const rows = await attachmentRepo.forProject(projectId)
      await runBatched(rows, (r) => apiDelete(`/api/attachments/${encodeURIComponent(r.id)}`))
      return rows.length
    }

    const rows = await db.attachments.where('projectId').equals(projectId).toArray()
    for (const row of rows) {
      if (row.storage === 'indexeddb' && row.blobKey) await db.blobs.delete(row.blobKey)
    }
    await db.attachments.bulkDelete(rows.map((r) => r.id))
    return rows.length
  },

  async totalSize(workspaceId: ID): Promise<number> {
    const rows = await attachmentRepo.forWorkspace(workspaceId)
    return rows.reduce((acc, r) => acc + r.size, 0)
  },
}

/** Coarse category used to pick a preview renderer and an icon. */
export type AttachmentKind = 'image' | 'video' | 'audio' | 'pdf' | 'text' | 'archive' | 'document' | 'other'

export function attachmentKind(attachment: Pick<Attachment, 'mimeType' | 'filename'>): AttachmentKind {
  const mime = attachment.mimeType.toLowerCase()
  const ext = attachment.filename.split('.').pop()?.toLowerCase() ?? ''
  if (mime.startsWith('image/')) return 'image'
  if (mime.startsWith('video/')) return 'video'
  if (mime.startsWith('audio/')) return 'audio'
  if (mime === 'application/pdf' || ext === 'pdf') return 'pdf'
  if (mime.startsWith('text/') || ['txt', 'md', 'csv', 'json', 'log', 'ts', 'tsx', 'js'].includes(ext))
    return 'text'
  if (['zip', 'rar', '7z', 'tar', 'gz'].includes(ext) || mime.includes('zip')) return 'archive'
  if (['doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'pages'].includes(ext)) return 'document'
  return 'other'
}
