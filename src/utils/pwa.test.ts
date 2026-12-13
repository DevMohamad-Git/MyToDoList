// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { registerServiceWorkerUpdates, type ServiceWorkerLike } from './pwa'

function createMockSW(initialController: unknown) {
  const listeners = new Set<() => void>()
  const update = vi.fn().mockResolvedValue(undefined)
  const register = vi.fn().mockResolvedValue({ update })

  const sw: ServiceWorkerLike = {
    controller: initialController,
    register,
    addEventListener: (_type, fn) => {
      listeners.add(fn)
    },
    removeEventListener: (_type, fn) => {
      listeners.delete(fn)
    },
  }

  return {
    sw,
    register,
    update,
    triggerControllerChange: () => {
      for (const fn of Array.from(listeners)) fn()
    },
    listenerCount: () => listeners.size,
  }
}

describe('registerServiceWorkerUpdates', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('registers /sw.js with updateViaCache: none and reloads once when an updated worker takes control', async () => {
    const mock = createMockSW({ state: 'activated' })
    const reload = vi.fn()

    const cleanup = registerServiceWorkerUpdates({
      enabled: true,
      serviceWorker: mock.sw,
      reload,
    })

    await Promise.resolve()
    expect(mock.register).toHaveBeenCalledWith('/sw.js', {
      scope: '/',
      updateViaCache: 'none',
    })
    expect(mock.update).toHaveBeenCalledTimes(1)

    // First controllerchange triggers one reload; subsequent events do not loop
    mock.triggerControllerChange()
    mock.triggerControllerChange()
    expect(reload).toHaveBeenCalledTimes(1)

    // Focus checks for updates
    window.dispatchEvent(new Event('focus'))
    expect(mock.update).toHaveBeenCalledTimes(2)

    cleanup()
    expect(mock.listenerCount()).toBe(0)
  })

  it('deletes the legacy flowos-html-navigation cache on startup', async () => {
    const mock = createMockSW({ state: 'activated' })
    const deleteCache = vi.fn().mockResolvedValue(true)

    const cleanup = registerServiceWorkerUpdates({
      enabled: true,
      serviceWorker: mock.sw,
      cacheStorage: { delete: deleteCache },
      reload: vi.fn(),
    })

    await Promise.resolve()
    expect(deleteCache).toHaveBeenCalledWith('flowos-html-navigation')
    cleanup()
  })

  it('does not reload on first-ever Service Worker installation when no prior controller existed', async () => {
    const mock = createMockSW(null)
    const reload = vi.fn()

    const cleanup = registerServiceWorkerUpdates({
      enabled: true,
      serviceWorker: mock.sw,
      reload,
    })

    await Promise.resolve()
    mock.triggerControllerChange()
    expect(reload).not.toHaveBeenCalled()
    cleanup()
  })
})
