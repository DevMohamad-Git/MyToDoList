import { useSyncExternalStore } from 'react'
import { createWorkerTicker } from '@/services/notifications'
import type { DayKey } from '@/types'
import { todayKey } from '@/utils/date'

const HEARTBEAT_INTERVAL_MS = 15_000

const listeners = new Set<() => void>()
let cachedDay: DayKey = todayKey()
let midnightTimer: ReturnType<typeof setTimeout> | null = null
let stopHeartbeatTicker: (() => void) | null = null
let domListenersAttached = false
let pendingEmitScheduled = false

/**
 * Milliseconds until the next local midnight plus a 50ms cushion so
 * `new Date()` is guaranteed to read the new calendar day when the timer fires.
 */
export function msUntilNextMidnight(now: Date = new Date()): number {
  const nextMidnight = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + 1,
    0,
    0,
    0,
    50,
  )
  return Math.max(100, nextMidnight.getTime() - now.getTime())
}

function emit(): void {
  for (const listener of Array.from(listeners)) {
    try {
      listener()
    } catch {
      // Keep other subscribers updating even if one listener throws
    }
  }
}

function clearMidnightTimer(): void {
  if (midnightTimer !== null) {
    clearTimeout(midnightTimer)
    midnightTimer = null
  }
}

function scheduleMidnightTimer(): void {
  clearMidnightTimer()
  if (listeners.size === 0) return

  midnightTimer = setTimeout(() => {
    midnightTimer = null
    refreshCurrentDay(true)
  }, msUntilNextMidnight())
}

function startHeartbeat(): void {
  if (stopHeartbeatTicker !== null || listeners.size === 0) return
  stopHeartbeatTicker = createWorkerTicker(() => {
    refreshCurrentDay(false)
  }, HEARTBEAT_INTERVAL_MS)
}

function stopHeartbeat(): void {
  if (stopHeartbeatTicker !== null) {
    stopHeartbeatTicker()
    stopHeartbeatTicker = null
  }
}

function handleVisibilityChange(): void {
  if (typeof document !== 'undefined' && document.hidden) return
  refreshCurrentDay(true)
}

function handleWindowActive(): void {
  refreshCurrentDay(true)
}

function handleUserInteraction(): void {
  refreshCurrentDay(false)
}

function attachDomListeners(): void {
  if (domListenersAttached) return
  domListenersAttached = true

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleVisibilityChange)
    document.addEventListener('resume', handleWindowActive)
    document.addEventListener('pointerdown', handleUserInteraction, { passive: true })
    document.addEventListener('keydown', handleUserInteraction)
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('focus', handleWindowActive)
    window.addEventListener('pageshow', handleWindowActive)
    window.addEventListener('online', handleWindowActive)
  }
}

function detachDomListeners(): void {
  if (!domListenersAttached) return
  domListenersAttached = false

  if (typeof document !== 'undefined') {
    document.removeEventListener('visibilitychange', handleVisibilityChange)
    document.removeEventListener('resume', handleWindowActive)
    document.removeEventListener('pointerdown', handleUserInteraction)
    document.removeEventListener('keydown', handleUserInteraction)
  }
  if (typeof window !== 'undefined') {
    window.removeEventListener('focus', handleWindowActive)
    window.removeEventListener('pageshow', handleWindowActive)
    window.removeEventListener('online', handleWindowActive)
  }
}

/**
 * Re-reads the local calendar day, updates subscribers if midnight passed,
 * and reschedules the next midnight timer (useful after OS sleep/wake).
 */
export function refreshCurrentDay(rescheduleTimer = true): DayKey {
  const next = todayKey()
  const changed = next !== cachedDay
  cachedDay = next
  if (listeners.size > 0 && (changed || rescheduleTimer)) {
    scheduleMidnightTimer()
  }
  if (changed) {
    emit()
  }
  return cachedDay
}

export function getCurrentDayKey(): DayKey {
  const live = todayKey()
  if (live !== cachedDay) {
    cachedDay = live
    if (listeners.size > 0 && !pendingEmitScheduled) {
      pendingEmitScheduled = true
      queueMicrotask(() => {
        pendingEmitScheduled = false
        if (listeners.size > 0) {
          scheduleMidnightTimer()
          emit()
        }
      })
    }
  }
  return cachedDay
}

function subscribeCurrentDay(listener: () => void): () => void {
  listeners.add(listener)
  const next = todayKey()
  const changed = next !== cachedDay
  cachedDay = next
  attachDomListeners()
  scheduleMidnightTimer()
  startHeartbeat()
  if (changed) {
    listener()
  }

  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) {
      clearMidnightTimer()
      stopHeartbeat()
      detachDomListeners()
    }
  }
}

function getServerSnapshot(): DayKey {
  return todayKey()
}

/**
 * Reactive local `DayKey` (`yyyy-MM-dd`) that automatically updates at local
 * midnight and whenever the tab/window becomes visible or focused again.
 */
export function useCurrentDay(): DayKey {
  return useSyncExternalStore(
    subscribeCurrentDay,
    getCurrentDayKey,
    getServerSnapshot,
  )
}
