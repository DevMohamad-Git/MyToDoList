import { useSyncExternalStore } from 'react'
import type { DayKey } from '@/types'
import { todayKey } from '@/utils/date'

const listeners = new Set<() => void>()
let cachedDay: DayKey = todayKey()
let midnightTimer: ReturnType<typeof setTimeout> | null = null
let domListenersAttached = false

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
    refreshCurrentDay()
  }, msUntilNextMidnight())
}

function handleVisibilityChange(): void {
  if (typeof document !== 'undefined' && document.hidden) return
  refreshCurrentDay()
}

function handleWindowActive(): void {
  refreshCurrentDay()
}

function attachDomListeners(): void {
  if (domListenersAttached) return
  domListenersAttached = true

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleVisibilityChange)
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('focus', handleWindowActive)
    window.addEventListener('pageshow', handleWindowActive)
  }
}

function detachDomListeners(): void {
  if (!domListenersAttached) return
  domListenersAttached = false

  if (typeof document !== 'undefined') {
    document.removeEventListener('visibilitychange', handleVisibilityChange)
  }
  if (typeof window !== 'undefined') {
    window.removeEventListener('focus', handleWindowActive)
    window.removeEventListener('pageshow', handleWindowActive)
  }
}

/**
 * Re-reads the local calendar day, updates subscribers if midnight passed,
 * and reschedules the next midnight timer (useful after OS sleep/wake).
 */
export function refreshCurrentDay(): DayKey {
  const next = todayKey()
  const changed = next !== cachedDay
  cachedDay = next
  if (listeners.size > 0) {
    scheduleMidnightTimer()
  }
  if (changed) {
    emit()
  }
  return cachedDay
}

export function getCurrentDayKey(): DayKey {
  const live = todayKey()
  if (listeners.size === 0) {
    cachedDay = live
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
  if (changed) {
    listener()
  }

  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) {
      clearMidnightTimer()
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
