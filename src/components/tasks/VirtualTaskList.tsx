import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'

export interface VirtualTaskListProps<T> {
  items: T[]
  estimatedItemHeight?: number
  overscan?: number
  renderItem: (item: T, index: number) => ReactNode
  getItemKey?: (item: T, index: number) => string | number
  className?: string
  enabled?: boolean
}

/**
 * Lightweight, zero-dependency virtual list container with dynamic item height measurement.
 * When enabled (and items.length >= 30), it renders only the visible slice
 * to guarantee 60 FPS even with thousands of tasks, and tracks item resizes
 * (e.g. expanding nested subtasks) via ResizeObserver.
 */
export function VirtualTaskList<T>({
  items,
  estimatedItemHeight = 56,
  overscan = 5,
  renderItem,
  getItemKey,
  className,
  enabled = true,
}: VirtualTaskListProps<T>) {
  const containerRef = useRef<HTMLDivElement>(null)
  const itemObserverRef = useRef<ResizeObserver | null>(null)
  const itemElementsRef = useRef<Map<string, HTMLElement>>(new Map())
  const keyByElementRef = useRef<WeakMap<Element, string>>(new WeakMap())

  const [scrollTop, setScrollTop] = useState(0)
  const [viewportHeight, setViewportHeight] = useState(600)
  const [measuredHeights, setMeasuredHeights] = useState<Record<string, number>>({})

  const isVirtualized = enabled && items.length >= 30

  useEffect(() => {
    if (!isVirtualized) {
      setScrollTop(0)
      itemObserverRef.current = null
      return
    }

    const el = containerRef.current
    if (!el) return

    setViewportHeight(el.clientHeight || 600)
    setScrollTop(el.scrollTop)

    const handleScroll = () => {
      setScrollTop(el.scrollTop)
    }

    el.addEventListener('scroll', handleScroll, { passive: true })

    let containerObserver: ResizeObserver | null = null
    let itemObserver: ResizeObserver | null = null
    let rafId: number | null = null
    const pendingUpdates = new Map<string, number>()

    const flushPendingHeights = () => {
      rafId = null
      if (pendingUpdates.size === 0) return
      const snapshot = new Map(pendingUpdates)
      pendingUpdates.clear()
      setMeasuredHeights((prev) => {
        let changed = false
        const next = { ...prev }
        for (const [k, h] of snapshot) {
          if (Math.abs((prev[k] ?? 0) - h) > 0.5) {
            next[k] = h
            changed = true
          }
        }
        return changed ? next : prev
      })
    }

    if (typeof ResizeObserver !== 'undefined') {
      containerObserver = new ResizeObserver((entries) => {
        for (const entry of entries) {
          setViewportHeight(entry.contentRect.height || 600)
        }
      })
      containerObserver.observe(el)

      itemObserver = new ResizeObserver((entries) => {
        for (const entry of entries) {
          const key = keyByElementRef.current.get(entry.target)
          if (!key) continue
          const targetEl = entry.target as HTMLElement
          const h = Math.ceil(targetEl.offsetHeight || entry.contentRect.height)
          if (h > 0) pendingUpdates.set(key, h)
        }
        if (pendingUpdates.size > 0 && rafId === null) {
          rafId = requestAnimationFrame(flushPendingHeights)
        }
      })
      itemObserverRef.current = itemObserver

      // Observe and measure items already mounted on the transition frame
      for (const [key, node] of itemElementsRef.current) {
        itemObserver.observe(node)
        if (node.offsetHeight > 0) {
          pendingUpdates.set(key, Math.ceil(node.offsetHeight))
        }
      }
      if (pendingUpdates.size > 0 && rafId === null) {
        rafId = requestAnimationFrame(flushPendingHeights)
      }
    }

    return () => {
      el.removeEventListener('scroll', handleScroll)
      containerObserver?.disconnect()
      itemObserver?.disconnect()
      itemObserverRef.current = null
      if (rafId !== null) cancelAnimationFrame(rafId)
    }
  }, [isVirtualized])

  const setItemRef = useCallback((key: string, node: HTMLDivElement | null) => {
    const prevNode = itemElementsRef.current.get(key)
    if (prevNode && prevNode !== node) {
      itemObserverRef.current?.unobserve(prevNode)
      itemElementsRef.current.delete(key)
    }
    if (node) {
      keyByElementRef.current.set(node, key)
      itemElementsRef.current.set(key, node)
      itemObserverRef.current?.observe(node)
    }
  }, [])

  const itemKeys = useMemo(
    () => items.map((item, i) => String(getItemKey ? getItemKey(item, i) : i)),
    [items, getItemKey],
  )

  // Prune stale measured heights when items are filtered or deleted so memory stays bounded
  useEffect(() => {
    const activeKeys = new Set(itemKeys)
    setMeasuredHeights((prev) => {
      let hasStale = false
      for (const key of Object.keys(prev)) {
        if (!activeKeys.has(key)) {
          hasStale = true
          break
        }
      }
      if (!hasStale) return prev
      const next: Record<string, number> = {}
      for (const key of itemKeys) {
        if (prev[key] !== undefined) next[key] = prev[key]
      }
      return next
    })
  }, [itemKeys])

  const { offsets, totalHeight } = useMemo(() => {
    const off = new Float64Array(items.length + 1)
    for (let i = 0; i < items.length; i++) {
      const h = measuredHeights[itemKeys[i]] ?? estimatedItemHeight
      off[i + 1] = off[i] + h
    }
    return { offsets: off, totalHeight: off[items.length] ?? 0 }
  }, [items.length, itemKeys, measuredHeights, estimatedItemHeight])

  // If disabled or list is small, render directly for minimum overhead
  if (!isVirtualized) {
    return <div className={className}>{items.map((item, index) => renderItem(item, index))}</div>
  }

  const totalCount = items.length
  const effectiveScrollTop = Math.min(scrollTop, Math.max(0, totalHeight - viewportHeight))

  let lo = 0
  let hi = totalCount - 1
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (offsets[mid + 1] <= effectiveScrollTop) lo = mid + 1
    else hi = mid
  }
  const rawStart = lo

  let rawEnd = rawStart
  const targetBottom = effectiveScrollTop + viewportHeight
  while (rawEnd < totalCount && offsets[rawEnd] < targetBottom) {
    rawEnd++
  }

  const startIndex = Math.max(0, rawStart - overscan)
  const endIndex = Math.min(totalCount, rawEnd + overscan)

  const visibleItems = items.slice(startIndex, endIndex)
  const offsetY = offsets[startIndex] ?? 0

  return (
    <div
      ref={containerRef}
      className={className}
      style={{ maxHeight: '72vh', overflowY: 'auto', position: 'relative' }}
    >
      <div style={{ height: `${totalHeight}px`, position: 'relative', width: '100%' }}>
        <div
          style={{
            transform: `translateY(${offsetY}px)`,
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
          }}
        >
          {visibleItems.map((item, i) => {
            const actualIndex = startIndex + i
            const itemKey = itemKeys[actualIndex]
            return (
              <div key={itemKey} ref={(node) => setItemRef(itemKey, node)}>
                {renderItem(item, actualIndex)}
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
