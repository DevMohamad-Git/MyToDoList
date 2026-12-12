// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const store: Record<string, string> = {}
const mockStorage = {
  getItem: (key: string) => (key in store ? store[key] : null),
  setItem: (key: string, value: string) => {
    store[key] = String(value)
  },
  removeItem: (key: string) => {
    delete store[key]
  },
  clear: () => {
    for (const k of Object.keys(store)) delete store[k]
  },
  get length() {
    return Object.keys(store).length
  },
  key: (index: number) => Object.keys(store)[index] ?? null,
}

Object.defineProperty(window, 'localStorage', { value: mockStorage, configurable: true, writable: true })
Object.defineProperty(globalThis, 'localStorage', { value: mockStorage, configurable: true, writable: true })

function createMockDirHandle(initialFiles: Record<string, string> = {}) {
  const files = new Map<string, string>(Object.entries(initialFiles))
  let permissionState: PermissionState = 'granted'
  const requestPermissionSpy = vi.fn(async () => {
    permissionState = 'granted'
    return permissionState
  })

  const makeFileHandle = (name: string) => ({
    kind: 'file' as const,
    name,
    createWritable: async () => {
      let content = ''
      return {
        write: async (data: Blob | string) => {
          content = typeof data === 'string' ? data : await data.text()
        },
        close: async () => {
          files.set(name, content)
        },
      }
    },
  })

  const subDirs = new Map<string, ReturnType<typeof makeDir>>()

  function makeDir(prefix = ''): FileSystemDirectoryHandle & {
    queryPermission: () => Promise<PermissionState>
    requestPermission: () => Promise<PermissionState>
  } {
    const dir = {
      kind: 'directory' as const,
      name: prefix || 'FlowOS-Backup',
      queryPermission: async () => permissionState,
      requestPermission: requestPermissionSpy,
      getDirectoryHandle: async (name: string) => {
        if (!subDirs.has(name)) subDirs.set(name, makeDir(name))
        return subDirs.get(name)!
      },
      getFileHandle: async (name: string) => makeFileHandle(`${prefix ? `${prefix}/` : ''}${name}`),
      removeEntry: async (name: string) => {
        files.delete(`${prefix ? `${prefix}/` : ''}${name}`)
      },
      entries: async function* () {
        const dirPrefix = prefix ? `${prefix}/` : ''
        for (const key of files.keys()) {
          if (key.startsWith(dirPrefix)) {
            const rel = key.slice(dirPrefix.length)
            if (!rel.includes('/')) {
              yield [rel, { kind: 'file', name: rel }] as [string, FileSystemHandle]
            }
          }
        }
      },
    }
    return dir as unknown as FileSystemDirectoryHandle & {
      queryPermission: () => Promise<PermissionState>
      requestPermission: () => Promise<PermissionState>
    }
  }

  return {
    handle: makeDir(),
    files,
    setPermission: (p: PermissionState) => {
      permissionState = p
    },
    requestPermissionSpy,
  }
}

describe('Auto-backup service', () => {
  let db: typeof import('@/database/db').db
  let driverMod: typeof import('@/storage/driver')
  let createTask: typeof import('@/database/factories').createTask
  let createWorkspace: typeof import('@/database/factories').createWorkspace
  let useAssistantStore: typeof import('@/stores/assistantStore').useAssistantStore
  let fileSystem: typeof import('@/storage/fileSystem')
  let autoBackup: typeof import('@/services/autoBackup')

  beforeAll(async () => {
    ;({ db } = await import('@/database/db'))
    driverMod = await import('@/storage/driver')
    ;({ createTask, createWorkspace } = await import('@/database/factories'))
    ;({ useAssistantStore } = await import('@/stores/assistantStore'))
    fileSystem = await import('@/storage/fileSystem')
    autoBackup = await import('@/services/autoBackup')
  })

  afterEach(() => {
    driverMod.resetDriverForTests()
  })

  beforeEach(async () => {
    mockStorage.clear()
    driverMod.setStorageDriverForTests('browser')
    autoBackup.useAutoBackupStore.setState({
      enabledByWorkspace: {},
      lastBackupAtByWorkspace: {},
      lastHashByWorkspace: {},
      folderName: null,
      permissionStatus: 'unknown',
      isBackingUp: false,
      lastError: null,
    })
    await Promise.all([
      db.workspaces.clear(),
      db.tasks.clear(),
      db.projects.clear(),
      db.goals.clear(),
      db.habits.clear(),
      db.habitEntries.clear(),
      db.timeEntries.clear(),
      db.focusSessions.clear(),
      db.dailyReviews.clear(),
      db.weeklyReviews.clear(),
      db.achievements.clear(),
      db.activity.clear(),
      db.attachments.clear(),
      db.blobs.clear(),
      db.folders.clear(),
    ])
  })

  it('defaults to disabled and prunes daily files beyond 5 recent days', () => {
    expect(autoBackup.useAutoBackupStore.getState().isEnabled('ws_1')).toBe(false)

    const toPrune = autoBackup.selectDailyBackupsToPrune([
      'flowos-latest.json',
      'flowos-2026-12-05.json',
      'flowos-2026-12-06.json',
      'flowos-2026-12-07.json',
      'flowos-2026-12-08.json',
      'flowos-2026-12-09.json',
      'flowos-2026-12-10.json',
      'flowos-2026-12-11.json',
    ])
    expect(toPrune).toEqual(['flowos-2026-12-06.json', 'flowos-2026-12-05.json'])
  })

  it('writes latest + daily backup only when data changes, prunes >5 daily files, and excludes API keys', async () => {
    const ws = createWorkspace({ id: 'ws_ab', name: 'AutoBackup WS' })
    ;(ws.settings as unknown as Record<string, unknown>).ai = { apiKey: 'legacy-secret-key' }
    await db.workspaces.put(ws)
    useAssistantStore.getState().setProviderKey('openrouter', 'sk-or-secret-999')
    useAssistantStore.getState().setSearchSettings({ apiKey: 'tvly-secret-888' })

    const mockDir = createMockDirHandle({
      'backups/flowos-2026-12-01.json': '{}',
      'backups/flowos-2026-12-02.json': '{}',
      'backups/flowos-2026-12-03.json': '{}',
      'backups/flowos-2026-12-04.json': '{}',
      'backups/flowos-2026-12-05.json': '{}',
    })
    const folderSpy = vi.spyOn(fileSystem, 'getLinkedFolder').mockResolvedValue({
      workspaceId: ws.id,
      handle: mockDir.handle,
      name: 'CloudBackup',
      linkedAt: ws.createdAt,
    })

    autoBackup.useAutoBackupStore.setState((s) => ({
      enabledByWorkspace: { ...s.enabledByWorkspace, [ws.id]: true },
    }))

    try {
      const first = await autoBackup.runAutoBackup(ws.id)
      expect(first.status).toBe('written')
      expect(mockDir.files.has('backups/flowos-latest.json')).toBe(true)

      const latestRaw = mockDir.files.get('backups/flowos-latest.json')!
      expect(latestRaw).not.toContain('legacy-secret-key')
      expect(latestRaw).not.toContain('sk-or-secret-999')
      expect(latestRaw).not.toContain('tvly-secret-888')

      // Oldest daily file was pruned so at most 5 daily files remain
      const remainingDaily = Array.from(mockDir.files.keys()).filter((k) =>
        /^backups\/flowos-\d{4}-\d{2}-\d{2}\.json$/.test(k),
      )
      expect(remainingDaily.length).toBe(5)
      expect(mockDir.files.has('backups/flowos-2026-12-01.json')).toBe(false)

      // Second run with no changes must NOT write
      const second = await autoBackup.runAutoBackup(ws.id)
      expect(second.status).toBe('unchanged')

      // After data changes, it writes again
      await db.tasks.put(createTask(ws.id, { title: 'New task triggers backup' }))
      const third = await autoBackup.runAutoBackup(ws.id)
      expect(third.status).toBe('written')
    } finally {
      folderSpy.mockRestore()
    }
  })

  it('never calls requestPermission during background backup when permission is suspended', async () => {
    const ws = createWorkspace({ id: 'ws_perm', name: 'Perm WS' })
    await db.workspaces.put(ws)
    const mockDir = createMockDirHandle()
    mockDir.setPermission('prompt')
    const folderSpy = vi.spyOn(fileSystem, 'getLinkedFolder').mockResolvedValue({
      workspaceId: ws.id,
      handle: mockDir.handle,
      name: 'SuspendedFolder',
      linkedAt: ws.createdAt,
    })

    autoBackup.useAutoBackupStore.setState((s) => ({
      enabledByWorkspace: { ...s.enabledByWorkspace, [ws.id]: true },
    }))

    try {
      const res = await autoBackup.runAutoBackup(ws.id)
      expect(res.status).toBe('permission_needed')
      expect(mockDir.requestPermissionSpy).not.toHaveBeenCalled()
      expect(autoBackup.useAutoBackupStore.getState().permissionStatus).toBe('prompt')

      // Explicit user renewal DOES call requestPermission when queryPermission is still 'prompt'
      const renewed = await autoBackup.useAutoBackupStore.getState().renewPermission(ws.id)
      expect(renewed).toBe(true)
      expect(mockDir.requestPermissionSpy).toHaveBeenCalledTimes(1)
      expect(autoBackup.useAutoBackupStore.getState().permissionStatus).toBe('granted')
    } finally {
      folderSpy.mockRestore()
    }
  })
})
