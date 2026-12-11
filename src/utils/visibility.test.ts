// @vitest-environment jsdom
import { render, act } from '@testing-library/react'
import { describe, it, expect, afterEach } from 'vitest'
import { createElement } from 'react'
import { initPageVisibility, usePageVisible } from './visibility'
import { fireConfetti } from './confetti'

function setDocumentHidden(hidden: boolean) {
  Object.defineProperty(document, 'hidden', {
    configurable: true,
    get: () => hidden,
  })
  document.dispatchEvent(new Event('visibilitychange'))
}

describe('page visibility utilities', () => {
  afterEach(() => {
    Object.defineProperty(document, 'hidden', {
      configurable: true,
      get: () => false,
    })
    document.documentElement.classList.remove('page-hidden')
    document.body.innerHTML = ''
  })

  it('toggles html.page-hidden on visibilitychange and removes it on cleanup', () => {
    setDocumentHidden(false)
    const cleanup = initPageVisibility()
    expect(document.documentElement.classList.contains('page-hidden')).toBe(false)

    setDocumentHidden(true)
    expect(document.documentElement.classList.contains('page-hidden')).toBe(true)

    setDocumentHidden(false)
    expect(document.documentElement.classList.contains('page-hidden')).toBe(false)

    setDocumentHidden(true)
    expect(document.documentElement.classList.contains('page-hidden')).toBe(true)
    cleanup()
    expect(document.documentElement.classList.contains('page-hidden')).toBe(false)
  })

  it('usePageVisible reflects document.hidden changes reactively', () => {
    let latest = true
    function Probe() {
      latest = usePageVisible()
      return createElement('span', null, String(latest))
    }

    setDocumentHidden(false)
    render(createElement(Probe))
    expect(latest).toBe(true)

    act(() => {
      setDocumentHidden(true)
    })
    expect(latest).toBe(false)

    act(() => {
      setDocumentHidden(false)
    })
    expect(latest).toBe(true)
  })

  it('skips confetti canvas creation when document is hidden', () => {
    setDocumentHidden(true)
    fireConfetti(20)
    expect(document.querySelector('canvas')).toBeNull()
  })
})
