// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanupLegacyPwa } from './pwa'

describe('cleanupLegacyPwa', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('unregisters all legacy Service Workers and deletes all CacheStorage caches', async () => {
    const unregister1 = vi.fn().mockResolvedValue(true)
    const unregister2 = vi.fn().mockResolvedValue(true)
    const getRegistrations = vi
      .fn()
      .mockResolvedValue([{ unregister: unregister1 }, { unregister: unregister2 }])

    const cacheKeys = vi
      .fn()
      .mockResolvedValue(['workbox-precache-v2-http://localhost:5173/', 'flowos-html-navigation'])
    const deleteCache = vi.fn().mockResolvedValue(true)

    const result = await cleanupLegacyPwa({
      serviceWorker: { getRegistrations },
      cacheStorage: { keys: cacheKeys, delete: deleteCache },
    })

    expect(getRegistrations).toHaveBeenCalledTimes(1)
    expect(unregister1).toHaveBeenCalledTimes(1)
    expect(unregister2).toHaveBeenCalledTimes(1)
    expect(cacheKeys).toHaveBeenCalledTimes(1)
    expect(deleteCache).toHaveBeenCalledWith('workbox-precache-v2-http://localhost:5173/')
    expect(deleteCache).toHaveBeenCalledWith('flowos-html-navigation')
    expect(result).toEqual({ unregistered: 2, deletedCaches: 2 })
  })

  it('handles errors gracefully and does not touch localStorage or indexedDB', async () => {
    const getItemSpy = vi.spyOn(Storage.prototype, 'getItem')
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem')
    const removeItemSpy = vi.spyOn(Storage.prototype, 'removeItem')
    const clearSpy = vi.spyOn(Storage.prototype, 'clear')

    const unregisterFail = vi.fn().mockRejectedValue(new Error('unregister failed'))
    const unregisterOk = vi.fn().mockResolvedValue(true)
    const getRegistrations = vi
      .fn()
      .mockResolvedValue([{ unregister: unregisterFail }, { unregister: unregisterOk }])

    const cacheKeys = vi.fn().mockRejectedValue(new Error('caches unavailable'))
    const deleteCache = vi.fn()

    const result = await cleanupLegacyPwa({
      serviceWorker: { getRegistrations },
      cacheStorage: { keys: cacheKeys, delete: deleteCache },
    })

    expect(result).toEqual({ unregistered: 1, deletedCaches: 0 })
    expect(deleteCache).not.toHaveBeenCalled()
    expect(getItemSpy).not.toHaveBeenCalled()
    expect(setItemSpy).not.toHaveBeenCalled()
    expect(removeItemSpy).not.toHaveBeenCalled()
    expect(clearSpy).not.toHaveBeenCalled()
  })

  it('does nothing when disabled', async () => {
    const getRegistrations = vi.fn()
    const cacheKeys = vi.fn()

    const result = await cleanupLegacyPwa({
      enabled: false,
      serviceWorker: { getRegistrations },
      cacheStorage: { keys: cacheKeys, delete: vi.fn() },
    })

    expect(getRegistrations).not.toHaveBeenCalled()
    expect(cacheKeys).not.toHaveBeenCalled()
    expect(result).toEqual({ unregistered: 0, deletedCaches: 0 })
  })
})
