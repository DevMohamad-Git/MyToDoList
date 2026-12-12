import { create } from 'zustand'

export type StorageDriver = 'browser' | 'server'

export const STORAGE_DRIVER_STORAGE_KEY = 'flowos.storageDriver'

export interface DataChangeEvent {
  entity: string
  action?: string
  workspaceId?: string | null
  id?: string | null
  source: 'local' | 'sse'
}

type ChangeListener = (event: DataChangeEvent) => void

interface StorageRuntimeState {
  driverVersion: number
  serverConnectionError: string | null
  sseConnected: boolean
  bumpDriverVersion: () => void
  setServerConnectionError: (message: string | null) => void
  setSseConnected: (connected: boolean) => void
}

export const useStorageRuntimeStore = create<StorageRuntimeState>()((set) => ({
  driverVersion: 0,
  serverConnectionError: null,
  sseConnected: false,
  bumpDriverVersion: () => set((s) => ({ driverVersion: s.driverVersion + 1 })),
  setServerConnectionError: (serverConnectionError) => set({ serverConnectionError }),
  setSseConnected: (sseConnected) => set({ sseConnected }),
}))

let apiBaseUrl = ''
let memoryDriverFallback: StorageDriver = 'browser'
let lastSyncedSearch = ''

export function setApiBaseUrl(url: string): void {
  const normalized = url.replace(/\/+$/, '')
  if (normalized !== apiBaseUrl) {
    apiBaseUrl = normalized
    closeServerEventStream()
    if (listeners.size > 0 && isServerStorage()) {
      ensureServerEventStream()
    }
  }
}

export function getApiBaseUrl(): string {
  return apiBaseUrl
}

function safeReadStorage(key: string): string | null {
  try {
    if (typeof localStorage !== 'undefined') {
      return localStorage.getItem(key)
    }
  } catch {
    // Ignore storage access errors
  }
  return null
}

function safeWriteStorage(key: string, value: string): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(key, value)
    }
  } catch {
    // Ignore storage access errors
  }
}

function syncDriverFromUrlIfNeeded(): void {
  if (typeof window === 'undefined') return
  const search = window.location?.search ?? ''
  if (search === lastSyncedSearch) return
  lastSyncedSearch = search
  if (!search) return

  try {
    const params = new URLSearchParams(search)
    const param = params.get('storage')
    if (param === 'server') {
      memoryDriverFallback = 'server'
      safeWriteStorage(STORAGE_DRIVER_STORAGE_KEY, 'server')
    } else if (param === 'browser' || param === 'indexeddb') {
      memoryDriverFallback = 'browser'
      safeWriteStorage(STORAGE_DRIVER_STORAGE_KEY, 'browser')
    }
  } catch {
    // Ignore malformed query string
  }
}

/**
 * Determine the active storage driver.
 * Safety rule: default is ALWAYS `'browser'` (IndexedDB).
 * `'server'` is only activated via `?storage=server` (persisted in localStorage)
 * or explicit `setStorageDriver('server')`.
 */
export function getStorageDriver(): StorageDriver {
  syncDriverFromUrlIfNeeded()
  const stored = safeReadStorage(STORAGE_DRIVER_STORAGE_KEY)
  if (stored === 'server') return 'server'
  if (stored === 'browser') return 'browser'
  return typeof localStorage !== 'undefined' ? 'browser' : memoryDriverFallback
}

export function hasExplicitStorageDriverChoice(): boolean {
  syncDriverFromUrlIfNeeded()
  const stored = safeReadStorage(STORAGE_DRIVER_STORAGE_KEY)
  return stored === 'server' || stored === 'browser'
}

export function isServerStorage(): boolean {
  return getStorageDriver() === 'server'
}

export function setStorageDriver(driver: StorageDriver): void {
  memoryDriverFallback = driver
  safeWriteStorage(STORAGE_DRIVER_STORAGE_KEY, driver)
  if (driver === 'browser') {
    closeServerEventStream()
    useStorageRuntimeStore.getState().setServerConnectionError(null)
  } else if (listeners.size > 0) {
    ensureServerEventStream()
  }
  useStorageRuntimeStore.getState().bumpDriverVersion()
}

/**
 * Switch back to IndexedDB browser mode and clear any `?storage=server` query param
 * so reloading stays in browser mode without touching IndexedDB data.
 */
export function switchToBrowserMode(): void {
  if (typeof window !== 'undefined' && window.history?.replaceState) {
    try {
      const url = new URL(window.location.href)
      if (url.searchParams.has('storage')) {
        url.searchParams.delete('storage')
        const nextUrl = `${url.pathname}${url.search}${url.hash}`
        window.history.replaceState(null, '', nextUrl)
        lastSyncedSearch = url.search
      }
    } catch {
      // Ignore history API errors in constrained environments
    }
  }
  setStorageDriver('browser')
}

export function useStorageDriver(): StorageDriver {
  useStorageRuntimeStore((s) => s.driverVersion)
  return getStorageDriver()
}

export function setServerConnectionError(message: string | null): void {
  useStorageRuntimeStore.getState().setServerConnectionError(message)
}

export function clearServerConnectionError(): void {
  if (useStorageRuntimeStore.getState().serverConnectionError !== null) {
    useStorageRuntimeStore.getState().setServerConnectionError(null)
  }
}

/* ------------------------------------------------ SSE & local change bus -- */

const listeners = new Set<ChangeListener>()
let activeEventSource: EventSource | null = null
let activeEventSourceUrl = ''

function emitDataChange(event: DataChangeEvent): void {
  for (const listener of Array.from(listeners)) {
    try {
      listener(event)
    } catch {
      // Never let one subscriber break others
    }
  }
}

export function notifyDataChanged(event: Omit<DataChangeEvent, 'source'>): void {
  emitDataChange({ ...event, source: 'local' })
}

export function ensureServerEventStream(): void {
  if (!isServerStorage()) return
  if (typeof EventSource === 'undefined') return

  const targetUrl = `${apiBaseUrl}/api/events`
  if (activeEventSource && activeEventSourceUrl === targetUrl && activeEventSource.readyState !== 2) {
    return
  }

  closeServerEventStream()

  try {
    const es = new EventSource(targetUrl)
    activeEventSource = es
    activeEventSourceUrl = targetUrl

    es.addEventListener('ready', () => {
      useStorageRuntimeStore.getState().setSseConnected(true)
    })

    es.addEventListener('change', (ev) => {
      try {
        const parsed = JSON.parse((ev as MessageEvent<string>).data) as {
          entity?: string
          action?: string
          workspaceId?: string | null
          id?: string | null
        }
        emitDataChange({
          entity: parsed.entity || '*',
          action: parsed.action,
          workspaceId: parsed.workspaceId ?? null,
          id: parsed.id ?? null,
          source: 'sse',
        })
      } catch {
        emitDataChange({ entity: '*', source: 'sse' })
      }
    })

    es.onerror = () => {
      useStorageRuntimeStore.getState().setSseConnected(false)
    }
  } catch {
    useStorageRuntimeStore.getState().setSseConnected(false)
  }
}

export function closeServerEventStream(): void {
  if (activeEventSource) {
    try {
      activeEventSource.close()
    } catch {
      // Ignore close error
    }
    activeEventSource = null
    activeEventSourceUrl = ''
  }
  useStorageRuntimeStore.getState().setSseConnected(false)
}

export function subscribeDataChanges(listener: ChangeListener): () => void {
  listeners.add(listener)
  if (isServerStorage()) {
    ensureServerEventStream()
  }
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) {
      closeServerEventStream()
    }
  }
}

/** Test helper to reset internal URL cache when simulating navigation in tests. */
export function resetDriverUrlSyncForTests(): void {
  lastSyncedSearch = ''
  memoryDriverFallback = 'browser'
  closeServerEventStream()
  useStorageRuntimeStore.getState().setServerConnectionError(null)
}
