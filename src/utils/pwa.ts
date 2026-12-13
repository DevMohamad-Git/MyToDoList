/**
 * Service Worker registration and seamless auto-update helper.
 *
 * Ensures that whenever a new build is deployed on localhost:5173:
 * 1. `/sw.js` is checked with `updateViaCache: 'none'` so the browser never
 *    serves a cached worker script.
 * 2. When a replacement Service Worker activates while an older worker was
 *    controlling the page, the tab reloads once automatically so the new
 *    bundle applies without requiring multiple manual F5 presses.
 */

export interface ServiceWorkerLike {
  controller: unknown
  register: (
    scriptURL: string,
    options?: RegistrationOptions,
  ) => Promise<{ update?: () => Promise<void> }>
  addEventListener: (type: 'controllerchange', listener: () => void) => void
  removeEventListener: (type: 'controllerchange', listener: () => void) => void
}

const LEGACY_HTML_CACHE_NAME = 'flowos-html-navigation'

export interface CacheStorageLike {
  delete: (cacheName: string) => Promise<boolean>
}

export interface RegisterServiceWorkerOptions {
  enabled?: boolean
  serviceWorker?: ServiceWorkerLike
  cacheStorage?: CacheStorageLike
  reload?: () => void
}

export function registerServiceWorkerUpdates(
  options: RegisterServiceWorkerOptions = {},
): () => void {
  const enabled = options.enabled ?? import.meta.env.PROD
  const sw =
    options.serviceWorker ??
    (typeof navigator !== 'undefined' && 'serviceWorker' in navigator
      ? (navigator.serviceWorker as unknown as ServiceWorkerLike)
      : undefined)
  const cacheStorage =
    options.cacheStorage ??
    (typeof caches !== 'undefined' ? (caches as CacheStorageLike) : undefined)
  const reload =
    options.reload ??
    (() => {
      if (typeof window !== 'undefined') {
        window.location.reload()
      }
    })

  if (!enabled || !sw) {
    return () => {}
  }

  // Remove any legacy HTML navigation cache left by earlier SW versions.
  if (cacheStorage) {
    void cacheStorage.delete(LEGACY_HTML_CACHE_NAME).catch(() => {})
  }

  let disposed = false
  let reloading = false
  const hadController = Boolean(sw.controller)
  let registration: { update?: () => Promise<void> } | null = null

  const onControllerChange = () => {
    if (disposed || reloading || !hadController) return
    reloading = true
    reload()
  }

  sw.addEventListener('controllerchange', onControllerChange)

  void sw
    .register('/sw.js', { scope: '/', updateViaCache: 'none' })
    .then((reg) => {
      if (disposed) return
      registration = reg
      void reg.update?.().catch(() => {})
    })
    .catch(() => {
      // Ignore registration failure in restricted contexts
    })

  const checkForUpdate = () => {
    if (disposed) return
    if (typeof document !== 'undefined' && document.hidden) return
    void registration?.update?.().catch(() => {})
  }

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', checkForUpdate)
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('focus', checkForUpdate)
  }

  return () => {
    disposed = true
    sw.removeEventListener('controllerchange', onControllerChange)
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', checkForUpdate)
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('focus', checkForUpdate)
    }
  }
}
