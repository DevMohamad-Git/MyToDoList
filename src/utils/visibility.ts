import { useSyncExternalStore } from 'react'

function subscribeVisibility(onStoreChange: () => void): () => void {
  if (typeof document === 'undefined') return () => {}
  document.addEventListener('visibilitychange', onStoreChange)
  return () => {
    document.removeEventListener('visibilitychange', onStoreChange)
  }
}

function getVisibilitySnapshot(): boolean {
  if (typeof document === 'undefined') return true
  return !document.hidden
}

function getVisibilityServerSnapshot(): boolean {
  return true
}

/**
 * Reactive hook returning `true` when the browser tab/window is visible and
 * `false` when it is hidden (`document.hidden`).
 */
export function usePageVisible(): boolean {
  return useSyncExternalStore(
    subscribeVisibility,
    getVisibilitySnapshot,
    getVisibilityServerSnapshot,
  )
}

/**
 * Syncs the `page-hidden` class on `<html>` with `document.hidden` so CSS
 * animations pause automatically while the window is hidden.
 * Called once from `main.tsx`; returns a teardown function.
 */
export function initPageVisibility(): () => void {
  if (typeof document === 'undefined') return () => {}

  const sync = () => {
    document.documentElement.classList.toggle('page-hidden', document.hidden)
  }

  sync()
  document.addEventListener('visibilitychange', sync)
  return () => {
    document.removeEventListener('visibilitychange', sync)
    document.documentElement.classList.remove('page-hidden')
  }
}
