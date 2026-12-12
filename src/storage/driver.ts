import { create } from 'zustand'

export type StorageDriver = 'browser' | 'server'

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
let activeDriver: StorageDriver = 'server'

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

/**
 * Return the active storage driver.
 * Local SQLite server is the only storage mode in the application.
 */
export function getStorageDriver(): StorageDriver {
  return activeDriver
}

export function isServerStorage(): boolean {
  return getStorageDriver() === 'server'
}

/**
 * @internal Test-only hook for legacy unit suites that seed fake-indexeddb
 * without running a local HTTP server. Never exposed in user-facing code.
 */
export function setStorageDriverForTests(driver: StorageDriver): void {
  activeDriver = driver
  if (driver === 'browser') {
    closeServerEventStream()
    useStorageRuntimeStore.getState().setServerConnectionError(null)
  } else if (listeners.size > 0) {
    ensureServerEventStream()
  }
  useStorageRuntimeStore.getState().bumpDriverVersion()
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

/** Test helper to reset storage driver state back to server-only default. */
export function resetDriverForTests(): void {
  activeDriver = 'server'
  closeServerEventStream()
  useStorageRuntimeStore.getState().setServerConnectionError(null)
  useStorageRuntimeStore.getState().bumpDriverVersion()
}
