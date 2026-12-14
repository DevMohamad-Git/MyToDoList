/**
 * Legacy PWA / Service Worker cleanup helper.
 *
 * FlowOS runs locally via the Node server on localhost:5173, so Service Worker
 * caching is intentionally disabled. On startup this removes any previously
 * registered Service Workers and clears browser CacheStorage entries without
 * touching IndexedDB, localStorage, or sessionStorage.
 */

export interface ServiceWorkerCleanupLike {
  getRegistrations: () => Promise<ReadonlyArray<{ unregister: () => Promise<boolean> }>>
}

export interface CacheStorageCleanupLike {
  keys: () => Promise<string[]>
  delete: (cacheName: string) => Promise<boolean>
}

export interface CleanupLegacyPwaOptions {
  enabled?: boolean
  serviceWorker?: ServiceWorkerCleanupLike
  cacheStorage?: CacheStorageCleanupLike
}

export async function cleanupLegacyPwa(
  options: CleanupLegacyPwaOptions = {},
): Promise<{ unregistered: number; deletedCaches: number }> {
  const enabled = options.enabled ?? true
  if (!enabled) {
    return { unregistered: 0, deletedCaches: 0 }
  }

  const sw =
    options.serviceWorker ??
    (typeof navigator !== 'undefined' && 'serviceWorker' in navigator
      ? (navigator.serviceWorker as unknown as ServiceWorkerCleanupLike)
      : undefined)

  const cacheStorage =
    options.cacheStorage ??
    (typeof caches !== 'undefined' ? (caches as unknown as CacheStorageCleanupLike) : undefined)

  let unregistered = 0
  let deletedCaches = 0

  if (sw && typeof sw.getRegistrations === 'function') {
    try {
      const registrations = await sw.getRegistrations()
      const results = await Promise.all(
        registrations.map(async (reg) => {
          try {
            return await reg.unregister()
          } catch {
            return false
          }
        }),
      )
      unregistered = results.filter(Boolean).length
    } catch {
      // Ignore Service Worker cleanup errors in restricted contexts
    }
  }

  if (
    cacheStorage &&
    typeof cacheStorage.keys === 'function' &&
    typeof cacheStorage.delete === 'function'
  ) {
    try {
      const cacheNames = await cacheStorage.keys()
      const results = await Promise.all(
        cacheNames.map(async (name) => {
          try {
            return await cacheStorage.delete(name)
          } catch {
            return false
          }
        }),
      )
      deletedCaches = results.filter(Boolean).length
    } catch {
      // Ignore CacheStorage cleanup errors in restricted contexts
    }
  }

  return { unregistered, deletedCaches }
}
