import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { db } from '@/database/db'
import { useI18n } from '@/i18n'
import { exportWorkspace, serializeBundle, type ExportBundle } from '@/services/importExport'
import { isServerStorage } from '@/storage/driver'
import {
  deleteFileFromFolderIfGranted,
  ensureFolderPermission,
  getLinkedFolder,
  listFolderFilesIfGranted,
  queryFolderPermission,
  writeFileToFolderIfGranted,
} from '@/storage/fileSystem'
import { useAppearance } from '@/stores/appearance'
import { useWorkspaceStore } from '@/stores/workspace'
import type { ID } from '@/types'
import { nowISO, todayKey } from '@/utils/date'

export const AUTO_BACKUP_DIR = ['backups']
export const LATEST_BACKUP_FILENAME = 'flowos-latest.json'
export const MAX_DAILY_BACKUPS = 5

const DAILY_FILE_RE = /^flowos-(\d{4}-\d{2}-\d{2})\.json$/
const DEBOUNCE_MS = 10_000

export type FolderPermissionStatus = 'unknown' | 'none' | 'granted' | 'prompt' | 'denied'

export type AutoBackupRunResult =
  | { status: 'written'; latestPath: string; dailyPath: string; pruned: number }
  | { status: 'unchanged' }
  | { status: 'disabled' }
  | { status: 'no_folder' }
  | { status: 'permission_needed'; permission: FolderPermissionStatus }
  | { status: 'error'; error: string }

export function dailyBackupFilename(dayKey: string = todayKey()): string {
  return `flowos-${dayKey}.json`
}

/**
 * Pure helper: return daily backup filenames beyond the `keep` most recent days.
 */
export function selectDailyBackupsToPrune(filenames: string[], keep = MAX_DAILY_BACKUPS): string[] {
  const daily = filenames
    .filter((name) => DAILY_FILE_RE.test(name))
    .sort((a, b) => b.localeCompare(a))
  return daily.slice(Math.max(0, keep))
}

/**
 * Deterministic hash of workspace data + non-AI preferences, excluding volatile
 * timestamps (`exportedAt`) and derived `statistics`, so unchanged data never
 * triggers redundant writes.
 */
export function computeAutoBackupHash(bundle: ExportBundle): string {
  const canonical: Omit<ExportBundle, 'exportedAt' | 'statistics'> & {
    exportedAt: ''
    statistics: undefined
  } = {
    ...bundle,
    exportedAt: '',
    statistics: undefined,
  }
  const str = JSON.stringify(canonical)
  let h1 = 0x811c9dc5
  let h2 = 0x811c9dc5
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i)
    h1 ^= ch
    h1 = Math.imul(h1, 0x01000193)
    h2 ^= ch ^ (i & 0xff)
    h2 = Math.imul(h2, 0x01000193)
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`
}

interface AutoBackupStoreState {
  enabledByWorkspace: Record<ID, boolean>
  lastBackupAtByWorkspace: Record<ID, string>
  lastHashByWorkspace: Record<ID, string>

  // Runtime-only state (not persisted)
  folderName: string | null
  permissionStatus: FolderPermissionStatus
  isBackingUp: boolean
  lastError: string | null

  isEnabled: (workspaceId: ID) => boolean
  setEnabled: (workspaceId: ID, enabled: boolean) => void
  refreshFolderState: (workspaceId: ID) => Promise<FolderPermissionStatus>
  renewPermission: (workspaceId: ID) => Promise<boolean>
  recordSuccess: (workspaceId: ID, hash: string, timestamp: string) => void
  setRuntimeState: (
    patch: Partial<Pick<AutoBackupStoreState, 'folderName' | 'permissionStatus' | 'isBackingUp' | 'lastError'>>,
  ) => void
}

export const useAutoBackupStore = create<AutoBackupStoreState>()(
  persist(
    (set, get) => ({
      enabledByWorkspace: {},
      lastBackupAtByWorkspace: {},
      lastHashByWorkspace: {},

      folderName: null,
      permissionStatus: 'unknown',
      isBackingUp: false,
      lastError: null,

      isEnabled: (workspaceId) => Boolean(get().enabledByWorkspace[workspaceId]),

      setEnabled: (workspaceId, enabled) => {
        set((state) => ({
          enabledByWorkspace: { ...state.enabledByWorkspace, [workspaceId]: enabled },
          lastError: null,
        }))
        if (enabled) {
          void runAutoBackup(workspaceId)
        } else {
          clearPendingTimer(workspaceId)
        }
      },

      async refreshFolderState(workspaceId) {
        if (isServerStorage()) {
          set({ folderName: null, permissionStatus: 'none' })
          return 'none'
        }
        const folder = await getLinkedFolder(workspaceId)
        if (!folder) {
          set({ folderName: null, permissionStatus: 'none' })
          return 'none'
        }
        const perm = await queryFolderPermission(folder, 'readwrite')
        const status: FolderPermissionStatus =
          perm === 'granted' ? 'granted' : perm === 'denied' ? 'denied' : perm === 'unsupported' ? 'none' : 'prompt'
        set({ folderName: folder.name, permissionStatus: status })
        return status
      },

      async renewPermission(workspaceId) {
        if (isServerStorage()) {
          set({ folderName: null, permissionStatus: 'none' })
          return false
        }
        const folder = await getLinkedFolder(workspaceId)
        if (!folder) {
          set({ folderName: null, permissionStatus: 'none' })
          return false
        }
        const res = await ensureFolderPermission(folder, 'readwrite')
        if (!res.ok) {
          const perm = await queryFolderPermission(folder, 'readwrite')
          set({
            folderName: folder.name,
            permissionStatus: perm === 'denied' ? 'denied' : 'prompt',
            lastError: res.error,
          })
          return false
        }
        set({ folderName: folder.name, permissionStatus: 'granted', lastError: null })
        if (get().isEnabled(workspaceId)) {
          void runAutoBackup(workspaceId)
        }
        return true
      },

      recordSuccess: (workspaceId, hash, timestamp) =>
        set((state) => ({
          lastHashByWorkspace: { ...state.lastHashByWorkspace, [workspaceId]: hash },
          lastBackupAtByWorkspace: { ...state.lastBackupAtByWorkspace, [workspaceId]: timestamp },
          lastError: null,
        })),

      setRuntimeState: (patch) => set(patch),
    }),
    {
      name: 'flowos.autoBackup',
      partialize: (state) => ({
        enabledByWorkspace: state.enabledByWorkspace,
        lastBackupAtByWorkspace: state.lastBackupAtByWorkspace,
        lastHashByWorkspace: state.lastHashByWorkspace,
      }),
    },
  ),
)

const pendingTimers = new Map<ID, ReturnType<typeof setTimeout>>()
const inFlightRuns = new Map<ID, Promise<AutoBackupRunResult>>()

function clearPendingTimer(workspaceId: ID) {
  const timer = pendingTimers.get(workspaceId)
  if (timer) {
    clearTimeout(timer)
    pendingTimers.delete(workspaceId)
  }
}

export async function runAutoBackup(
  workspaceId: ID,
  options: { force?: boolean } = {},
): Promise<AutoBackupRunResult> {
  clearPendingTimer(workspaceId)

  const existing = inFlightRuns.get(workspaceId)
  if (existing) return existing

  const promise = executeAutoBackup(workspaceId, options).finally(() => {
    inFlightRuns.delete(workspaceId)
  })
  inFlightRuns.set(workspaceId, promise)
  return promise
}

async function executeAutoBackup(
  workspaceId: ID,
  options: { force?: boolean },
): Promise<AutoBackupRunResult> {
  if (isServerStorage()) {
    return { status: 'disabled' }
  }
  const store = useAutoBackupStore.getState()
  if (!options.force && !store.isEnabled(workspaceId)) {
    return { status: 'disabled' }
  }

  const folder = await getLinkedFolder(workspaceId)
  if (!folder) {
    store.setRuntimeState({ folderName: null, permissionStatus: 'none' })
    return { status: 'no_folder' }
  }

  const perm = await queryFolderPermission(folder, 'readwrite')
  if (perm !== 'granted') {
    const status: FolderPermissionStatus = perm === 'denied' ? 'denied' : 'prompt'
    store.setRuntimeState({ folderName: folder.name, permissionStatus: status })
    return { status: 'permission_needed', permission: status }
  }

  store.setRuntimeState({ folderName: folder.name, permissionStatus: 'granted', isBackingUp: true })

  try {
    const bundle = await exportWorkspace(workspaceId, {
      includeAttachments: false,
      includeActivity: true,
    })
    const hash = computeAutoBackupHash(bundle)
    const prevHash = useAutoBackupStore.getState().lastHashByWorkspace[workspaceId]

    if (!options.force && prevHash === hash) {
      store.setRuntimeState({ isBackingUp: false, lastError: null })
      return { status: 'unchanged' }
    }

    const json = serializeBundle(bundle)
    const latestRes = await writeFileToFolderIfGranted(folder, AUTO_BACKUP_DIR, LATEST_BACKUP_FILENAME, json)
    if (!latestRes.ok) {
      const nextPerm = await queryFolderPermission(folder, 'readwrite')
      store.setRuntimeState({
        isBackingUp: false,
        permissionStatus: nextPerm === 'granted' ? 'granted' : nextPerm === 'denied' ? 'denied' : 'prompt',
        lastError: latestRes.error,
      })
      return { status: 'error', error: latestRes.error }
    }

    const dailyName = dailyBackupFilename(todayKey())
    const dailyRes = await writeFileToFolderIfGranted(folder, AUTO_BACKUP_DIR, dailyName, json)
    if (!dailyRes.ok) {
      store.setRuntimeState({ isBackingUp: false, lastError: dailyRes.error })
      return { status: 'error', error: dailyRes.error }
    }

    let pruned = 0
    const listed = await listFolderFilesIfGranted(folder, AUTO_BACKUP_DIR)
    if (listed.ok) {
      const toPrune = selectDailyBackupsToPrune(listed.value, MAX_DAILY_BACKUPS)
      for (const oldName of toPrune) {
        const del = await deleteFileFromFolderIfGranted(folder, [...AUTO_BACKUP_DIR, oldName].join('/'))
        if (del.ok) pruned++
      }
    }

    useAutoBackupStore.getState().recordSuccess(workspaceId, hash, nowISO())
    store.setRuntimeState({ isBackingUp: false })
    return {
      status: 'written',
      latestPath: latestRes.value,
      dailyPath: dailyRes.value,
      pruned,
    }
  } catch (error) {
    const msg = (error as Error).message || 'Auto-backup failed.'
    store.setRuntimeState({ isBackingUp: false, lastError: msg })
    return { status: 'error', error: msg }
  }
}

export function scheduleAutoBackup(workspaceId: ID, delayMs = DEBOUNCE_MS): void {
  if (!workspaceId || isServerStorage()) return
  if (!useAutoBackupStore.getState().isEnabled(workspaceId)) return
  clearPendingTimer(workspaceId)
  const timer = setTimeout(() => {
    pendingTimers.delete(workspaceId)
    void runAutoBackup(workspaceId)
  }, delayMs)
  pendingTimers.set(workspaceId, timer)
}

let hooksAttached = false
let autoBackupActive = false

function handleMutation(workspaceId: ID | undefined): void {
  if (!autoBackupActive) return
  const targetId = workspaceId ?? useWorkspaceStore.getState().activeId ?? undefined
  if (!targetId) return
  scheduleAutoBackup(targetId)
}

function attachDexieChangeHooks(): void {
  if (hooksAttached) return
  hooksAttached = true

  const dataTables = [
    db.projects,
    db.tasks,
    db.goals,
    db.habits,
    db.habitEntries,
    db.timeEntries,
    db.focusSessions,
    db.dailyReviews,
    db.weeklyReviews,
    db.achievements,
    db.activity,
    db.attachments,
  ] as const

  for (const table of dataTables) {
    table.hook('creating', (_primKey, obj) => {
      const wsId = (obj as { workspaceId?: ID } | undefined)?.workspaceId
      handleMutation(wsId)
    })
    table.hook('updating', (_mods, _primKey, obj) => {
      const wsId = (obj as { workspaceId?: ID } | undefined)?.workspaceId
      handleMutation(wsId)
    })
    table.hook('deleting', (_primKey, obj) => {
      const wsId = (obj as { workspaceId?: ID } | undefined)?.workspaceId
      handleMutation(wsId)
    })
  }

  db.workspaces.hook('updating', (_mods, primKey, obj) => {
    const wsId = (obj as { id?: ID } | undefined)?.id ?? (typeof primKey === 'string' ? primKey : undefined)
    handleMutation(wsId)
  })
}

/**
 * Start automatic change-driven backup listeners. Safe to call once in App/main.
 * Never triggers a permission popup automatically.
 */
export function initAutoBackup(): () => void {
  if (isServerStorage()) {
    return () => {}
  }
  autoBackupActive = true
  attachDexieChangeHooks()

  const checkActiveWorkspace = async (wsId: ID | null) => {
    if (!wsId) return
    const perm = await useAutoBackupStore.getState().refreshFolderState(wsId)
    if (perm === 'granted' && useAutoBackupStore.getState().isEnabled(wsId)) {
      void runAutoBackup(wsId)
    }
  }

  void checkActiveWorkspace(useWorkspaceStore.getState().activeId)

  let prevActiveId = useWorkspaceStore.getState().activeId
  const unsubWorkspace = useWorkspaceStore.subscribe((state) => {
    if (state.activeId !== prevActiveId) {
      prevActiveId = state.activeId
      void checkActiveWorkspace(state.activeId)
    }
  })

  const unsubAppearance = useAppearance.subscribe(() => {
    handleMutation(useWorkspaceStore.getState().activeId ?? undefined)
  })

  const unsubI18n = useI18n.subscribe(() => {
    handleMutation(useWorkspaceStore.getState().activeId ?? undefined)
  })

  const onVisibilityChange = () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
      for (const [wsId] of Array.from(pendingTimers.entries())) {
        void runAutoBackup(wsId)
      }
    }
  }

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibilityChange)
  }

  return () => {
    autoBackupActive = false
    unsubWorkspace()
    unsubAppearance()
    unsubI18n()
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
    for (const wsId of Array.from(pendingTimers.keys())) {
      clearPendingTimer(wsId)
    }
  }
}
