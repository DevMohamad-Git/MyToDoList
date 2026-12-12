// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react'
import { createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { msUntilNextMidnight, refreshCurrentDay, useCurrentDay } from './useCurrentDay'

describe('useCurrentDay', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    Object.defineProperty(document, 'hidden', {
      configurable: true,
      get: () => false,
    })
  })

  it('computes milliseconds until local midnight with a small safety buffer', () => {
    const justBeforeMidnight = new Date(2026, 11, 11, 23, 59, 50, 0)
    expect(msUntilNextMidnight(justBeforeMidnight)).toBe(10_050)

    const rightAtEdge = new Date(2026, 11, 11, 23, 59, 59, 990)
    expect(msUntilNextMidnight(rightAtEdge)).toBe(100)
  })

  it('automatically updates when crossing local midnight via timer', () => {
    vi.setSystemTime(new Date(2026, 11, 11, 23, 59, 50, 0))
    refreshCurrentDay()

    let observed = ''
    function Probe() {
      observed = useCurrentDay()
      return createElement('span', null, observed)
    }

    render(createElement(Probe))
    expect(observed).toBe('2026-12-11')

    act(() => {
      vi.advanceTimersByTime(10_100)
    })

    expect(observed).toBe('2026-12-12')
  })

  it('updates immediately on window focus or visibilitychange after overnight sleep', () => {
    vi.setSystemTime(new Date(2026, 11, 11, 22, 0, 0, 0))
    refreshCurrentDay()

    let observed = ''
    function Probe() {
      observed = useCurrentDay()
      return createElement('span', null, observed)
    }

    render(createElement(Probe))
    expect(observed).toBe('2026-12-11')

    // Simulate laptop sleep across midnight without firing intermediate timers
    vi.setSystemTime(new Date(2026, 11, 12, 11, 0, 0, 0))
    Object.defineProperty(document, 'hidden', {
      configurable: true,
      get: () => false,
    })

    act(() => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    expect(observed).toBe('2026-12-12')

    // Simulate another day rollover woken via window focus
    vi.setSystemTime(new Date(2026, 11, 13, 9, 15, 0, 0))
    act(() => {
      window.dispatchEvent(new Event('focus'))
    })
    expect(observed).toBe('2026-12-13')
  })

  it('cleans up midnight timer and DOM listeners when last subscriber unmounts', () => {
    const addDocSpy = vi.spyOn(document, 'addEventListener')
    const removeDocSpy = vi.spyOn(document, 'removeEventListener')
    const addWinSpy = vi.spyOn(window, 'addEventListener')
    const removeWinSpy = vi.spyOn(window, 'removeEventListener')

    function Probe() {
      const day = useCurrentDay()
      return createElement('span', null, day)
    }

    const { unmount } = render(createElement(Probe))
    expect(addDocSpy).toHaveBeenCalledWith('visibilitychange', expect.any(Function))
    expect(addWinSpy).toHaveBeenCalledWith('focus', expect.any(Function))
    expect(addWinSpy).toHaveBeenCalledWith('pageshow', expect.any(Function))

    unmount()
    expect(removeDocSpy).toHaveBeenCalledWith('visibilitychange', expect.any(Function))
    expect(removeWinSpy).toHaveBeenCalledWith('focus', expect.any(Function))
    expect(removeWinSpy).toHaveBeenCalledWith('pageshow', expect.any(Function))

    addDocSpy.mockRestore()
    removeDocSpy.mockRestore()
    addWinSpy.mockRestore()
    removeWinSpy.mockRestore()
  })

  it('updates via periodic heartbeat after OS sleep even when focus and visibilitychange do not fire', () => {
    vi.setSystemTime(new Date(2026, 11, 11, 22, 0, 0, 0))
    refreshCurrentDay()

    let observed = ''
    function Probe() {
      observed = useCurrentDay()
      return createElement('span', null, observed)
    }

    render(createElement(Probe))
    expect(observed).toBe('2026-12-11')

    // Simulate OS sleep across midnight where monotonic midnight setTimeout stays paused
    // and neither focus nor visibilitychange fires on wake.
    vi.setSystemTime(new Date(2026, 11, 12, 10, 0, 0, 0))
    act(() => {
      vi.advanceTimersByTime(15_000)
    })

    expect(observed).toBe('2026-12-12')
  })

  it('updates immediately on user pointerdown and returns live day for newly mounted subscribers', () => {
    vi.setSystemTime(new Date(2026, 11, 11, 22, 0, 0, 0))
    refreshCurrentDay()

    let firstObserved = ''
    function FirstProbe() {
      firstObserved = useCurrentDay()
      return createElement('span', null, firstObserved)
    }

    render(createElement(FirstProbe))
    expect(firstObserved).toBe('2026-12-11')

    // Jump clock past midnight while FirstProbe is still subscribed (listeners.size > 0)
    vi.setSystemTime(new Date(2026, 11, 12, 9, 30, 0, 0))

    let secondObserved = ''
    function SecondProbe() {
      secondObserved = useCurrentDay()
      return createElement('span', null, secondObserved)
    }

    render(createElement(SecondProbe))
    expect(secondObserved).toBe('2026-12-12')

    // Jump again and trigger pointerdown
    vi.setSystemTime(new Date(2026, 11, 13, 9, 30, 0, 0))
    act(() => {
      document.dispatchEvent(new Event('pointerdown'))
    })
    expect(firstObserved).toBe('2026-12-13')
    expect(secondObserved).toBe('2026-12-13')
  })
})
