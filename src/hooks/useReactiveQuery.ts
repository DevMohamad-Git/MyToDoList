import { useEffect, useRef, useState } from 'react'
import { useLiveQuery as useDexieLiveQuery } from 'dexie-react-hooks'
import { subscribeDataChanges, useStorageDriver, type DataChangeEvent } from '@/storage/driver'

export interface ReactiveQueryOptions {
  /** Only re-run when one of these entities changes (or on wildcard/global events). */
  entities?: readonly string[]
  /** Ignore events explicitly tagged with a different workspaceId. */
  workspaceId?: string
}

const LOCAL_SSE_DEDUP_WINDOW_MS = 600

function normalizeActionGroup(action?: string): string | null {
  if (!action) return null
  const lower = action.toLowerCase()
  if (lower === 'delete' || lower === 'deleted') return 'delete'
  if (lower === 'post') return 'post'
  if (lower === 'patch' || lower === 'put') return 'write'
  if (lower === 'created') return 'created'
  if (lower === 'updated' || lower === 'reordered') return 'updated'
  if (lower === 'upserted') return 'upserted'
  return lower
}

function actionsMatch(localAction?: string, sseAction?: string): boolean {
  const localGroup = normalizeActionGroup(localAction)
  const sseGroup = normalizeActionGroup(sseAction)
  if (!localGroup || !sseGroup) return true
  if (localGroup === sseGroup) return true
  if (localGroup === 'post') {
    return sseGroup === 'created' || sseGroup === 'upserted' || sseGroup === 'updated'
  }
  if (localGroup === 'write') {
    return sseGroup === 'updated' || sseGroup === 'upserted'
  }
  if (localGroup === 'upserted') {
    return sseGroup === 'created' || sseGroup === 'updated' || sseGroup === 'post' || sseGroup === 'write'
  }
  if (localGroup === 'created') {
    return sseGroup === 'post' || sseGroup === 'upserted'
  }
  if (localGroup === 'updated') {
    return sseGroup === 'write' || sseGroup === 'upserted' || sseGroup === 'post'
  }
  return false
}

export function shouldRefreshForEvent(
  event: DataChangeEvent,
  options?: ReactiveQueryOptions,
): boolean {
  if (options?.workspaceId && event.workspaceId && event.workspaceId !== options.workspaceId) {
    return false
  }
  if (options?.entities && options.entities.length > 0) {
    if (event.entity && event.entity !== '*' && !options.entities.includes(event.entity)) {
      return false
    }
  }
  return true
}

function isMatchingLocalEcho(local: DataChangeEvent, sse: DataChangeEvent): boolean {
  if (local.entity && local.entity !== '*') {
    if (sse.entity !== local.entity) return false
  } else if (sse.entity && sse.entity !== '*') {
    return false
  }
  if (local.workspaceId && sse.workspaceId && local.workspaceId !== sse.workspaceId) {
    return false
  }
  if (local.id && sse.id && local.id !== sse.id) {
    return false
  }
  return actionsMatch(local.action, sse.action)
}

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
  options?: ReactiveQueryOptions,
): T | TDefault
export function useReactiveQuery<T>(
  querier: () => Promise<T> | T,
  deps: unknown[],
  defaultResult: undefined,
  options?: ReactiveQueryOptions,
): T | undefined
export function useReactiveQuery<T, TDefault = undefined>(
  querier: () => Promise<T> | T,
  deps: unknown[] = [],
  defaultResult?: TDefault,
  options?: ReactiveQueryOptions,
): T | TDefault | undefined {
  const driver = useStorageDriver()
  const isServer = driver === 'server'

  const querierRef = useRef(querier)
  querierRef.current = querier
  const optionsRef = useRef(options)
  optionsRef.current = options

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
    const recentLocalMutations: Array<{ event: DataChangeEvent; expiresAt: number }> = []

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

    const unsubscribe = subscribeDataChanges((event) => {
      if (cancelled) return
      if (!shouldRefreshForEvent(event, optionsRef.current)) return

      const now = Date.now()
      // Prune expired local mutation tokens
      while (recentLocalMutations.length > 0 && recentLocalMutations[0].expiresAt <= now) {
        recentLocalMutations.shift()
      }

      if (event.source === 'local') {
        recentLocalMutations.push({
          event,
          expiresAt: now + LOCAL_SSE_DEDUP_WINDOW_MS,
        })
      } else if (event.source === 'sse') {
        const matchIdx = recentLocalMutations.findIndex((entry) =>
          isMatchingLocalEcho(entry.event, event),
        )
        if (matchIdx !== -1) {
          // Consume this 1-to-1 token so duplicate SSE echo is skipped, while
          // subsequent real changes from another tab or mutation still refresh.
          recentLocalMutations.splice(matchIdx, 1)
          return
        }
      }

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
  }, [isServer, options?.workspaceId, ...deps])

  if (!isServer) {
    return dexieValue
  }
  return serverState.hasResult ? serverState.value : (defaultResult as TDefault)
}
