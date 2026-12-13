import { apiDelete, apiGet, apiPost } from '@/api/client'
import { isServerStorage } from '@/storage/driver'
import type { ID } from '@/types'

export type ServerBackupKind = 'latest' | 'daily-json' | 'daily-db' | 'pre-migration' | 'other'

export interface ServerBackupItem {
  filename: string
  sizeBytes: number
  modifiedAt: string
  createdAt: string
  kind: ServerBackupKind
  isLatest: boolean
}

export interface ServerAutoBackupStatus {
  enabled: boolean
  debounceMs: number
  maxDailyBackups: number
  backupsDir: string
  isBackingUp: boolean
  hasPending: boolean
  lastBackupAt: string | null
  lastHash: string | null
  lastDailyFilename: string | null
  lastDbFilename: string | null
  lastWorkspaceId: string | null
  lastError: string | null
}

export interface ServerAttachmentItem {
  id: ID
  workspaceId: ID
  workspaceName: string
  taskId: ID | null
  taskTitle: string | null
  projectId: ID | null
  projectName: string | null
  filename: string
  mimeType: string
  size: number
  storage: string
  blobKey: string | null
  filePath: string | null
  blobExists: boolean
  createdAt: string
}

export interface ServerStorageOverview {
  ok: boolean
  dataDir: string
  exists: boolean
  hidden: boolean
  system: boolean
  database: {
    ok: boolean
    path: string
    sizeBytes: number
    walSizeBytes: number
    shmSizeBytes: number
    totalBytes: number
    journalMode: string
    foreignKeys: boolean
    tablesCount: number
  }
  attachments: {
    dir: string
    fileCount: number
    totalBytes: number
  }
  backups: {
    dir: string
    fileCount: number
    totalBytes: number
  }
  totalBytes: number
  autoBackup: ServerAutoBackupStatus | null
  backupsList: ServerBackupItem[]
  attachmentsList: ServerAttachmentItem[]
}

export interface DataDirVisibilityResult {
  ok: boolean
  dataDir: string
  exists: boolean
  hidden: boolean
  system: boolean
}

export interface ServerBackupRunResponse {
  ok: boolean
  result: {
    status: string
    dailyFilename?: string
    dbFilename?: string
    bytes?: number
    pruned?: number
    timestamp?: string
    error?: string
  }
  backups: ServerBackupItem[]
  autoBackup: ServerAutoBackupStatus | null
}

/**
 * Repository for server-side disk storage, auto-backup management,
 * large attachment cleanup, and Windows data directory controls.
 */
export const serverStorageRepo = {
  async getOverview(workspaceId?: ID): Promise<ServerStorageOverview | null> {
    if (!isServerStorage()) return null
    const query = workspaceId ? `?workspaceId=${encodeURIComponent(workspaceId)}` : ''
    return apiGet<ServerStorageOverview>(`/api/storage/overview${query}`, {
      suppressConnectionError: true,
    })
  },

  async runBackupNow(workspaceId?: ID): Promise<ServerBackupRunResponse> {
    return apiPost<ServerBackupRunResponse>('/api/backups/run', { workspaceId })
  },

  async deleteBackup(filename: string): Promise<boolean> {
    return apiDelete(`/api/backups/${encodeURIComponent(filename)}`)
  },

  async deleteAttachment(attachmentId: ID): Promise<boolean> {
    return apiDelete(`/api/storage/attachments/${encodeURIComponent(attachmentId)}`)
  },

  async showDataDir(): Promise<DataDirVisibilityResult> {
    return apiPost<DataDirVisibilityResult>('/api/storage/show')
  },

  async hideDataDir(): Promise<DataDirVisibilityResult> {
    return apiPost<DataDirVisibilityResult>('/api/storage/hide')
  },

  async openDataDir(): Promise<{ ok: boolean; dataDir?: string; error?: string }> {
    return apiPost<{ ok: boolean; dataDir?: string; error?: string }>('/api/storage/open')
  },
}
