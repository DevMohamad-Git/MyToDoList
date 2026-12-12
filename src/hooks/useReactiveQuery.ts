import { useEffect, useRef, useState } from 'react'
import { useLiveQuery as useDexieLiveQuery } from 'dexie-react-hooks'
import { subscribeDataChanges, useStorageDriver } from '@/storage/driver'

/**
 * Dual-mode reactive query hook replacing direct `dexie-react-hooks` `useLiveQuery`.
 *
 * - In `'browser'` mode: delegates directly to Dexie's `useLiveQuery` with zero
 *   behaviour change.
 * - In `'server'` mode: executes `querier` over the local HTTP API, and
 *   automatically re-runs on SSE `/api/events` change notifications and local
 *   API mutations without flashing back to `undefined` between refreshes.
 */
export function useReactiveQuery<T>(
  querier: () => Promise<T> | T,
  deps?: unknown[],
): T | undefined
export function useReactiveQuery<T, TDefault>(
  querier: () => Promise<T> | T,
  deps: unknown[],
  defaultResult: TDefault,
): T | TDefault
export function useReactiveQuery<T, TDefault = undefined>(
  querier: () => Promise<T> | T,
  deps: unknown[] = [],
  defaultResult?: TDefault,
): T | TDefault | undefined {
  const driver = useStorageDriver()
  const isServer = driver === 'server'

  const querierRef = useRef(querier)
  querierRef.current = querier

  // Always invoke Dexie's hook unconditionally to uphold React Rules of Hooks.
  // In server mode, a synchronous no-op avoids opening or subscribing to IndexedDB.
  const dexieValue = useDexieLiveQuery(
    () => (isServer ? (undefined as T) : querierRef.current()),
    [isServer, ...deps],
    defaultResult,
  )

  const [serverState, setServerState] = useState<{ hasResult: boolean; value: T | undefined }>({
    hasResult: false,
    value: undefined,
  })
  const requestIdRef = useRef(0)

  useEffect(() => {
    if (!isServer) {
      setServerState((prev) => (prev.hasResult ? { hasResult: false, value: undefined } : prev))
      return
    }

    let cancelled = false
    let refreshTimer: ReturnType<typeof setTimeout> | null = null

    const runQuery = () => {
      const reqId = ++requestIdRef.current
      Promise.resolve()
        .then(() => querierRef.current())
        .then((nextValue) => {
          if (cancelled || reqId !== requestIdRef.current) return
          setServerState({ hasResult: true, value: nextValue })
        })
        .catch(() => {
          // Network/API errors are surfaced by the API client connection error state.
        })
    }

    runQuery()

    const unsubscribe = subscribeDataChanges(() => {
      if (cancelled) return
      if (refreshTimer) return
      refreshTimer = setTimeout(() => {
        refreshTimer = null
        if (!cancelled) runQuery()
      }, 12)
    })

    return () => {
      cancelled = true
      if (refreshTimer) clearTimeout(refreshTimer)
      unsubscribe()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isServer, ...deps])

  if (!isServer) {
    return dexieValue
  }
  return serverState.hasResult ? serverState.value : (defaultResult as TDefault)
}
