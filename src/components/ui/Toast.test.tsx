// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Toaster, toast, useToastStore } from './Toast'

describe('Toastification-style Toaster & Toast animations', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    useToastStore.setState({ toasts: [] })
  })

  afterEach(() => {
    cleanup()
    useToastStore.setState({ toasts: [] })
    vi.useRealTimers()
  })

  it('renders enter animation, tone-matched countdown bar, stacks multiple toasts, and plays exit animation before removal', () => {
    render(<Toaster />)

    act(() => {
      toast.success('اولین پیام موفق', { label: 'بازگردانی', onClick: () => {} })
      toast.error('خطای نمونه')
    })

    const statuses = screen.getAllByRole('status')
    expect(statuses).toHaveLength(2)
    expect(statuses[0]).toHaveAttribute('data-toast-state', 'open')
    expect(statuses[0].className).toContain('toastEnter')
    expect(statuses[1]).toHaveTextContent('خطای نمونه')

    const bars = screen.getAllByTestId('toast-progress')
    expect(bars[0]).toHaveClass('bg-emerald-500')
    expect(bars[0].style.animationDuration).toBe('5000ms')
    expect(bars[1]).toHaveClass('bg-rose-500')
    expect(bars[1].style.animationDuration).toBe('6000ms')

    // After 5000ms, the first toast enters exiting state (exit animation) and is removed after 240ms
    act(() => {
      vi.advanceTimersByTime(5000)
    })
    expect(screen.getAllByRole('status')[0]).toHaveAttribute('data-toast-state', 'exiting')
    expect(screen.getAllByRole('status')[0].className).toContain('toastExit')

    act(() => {
      vi.advanceTimersByTime(240)
    })
    expect(screen.getAllByRole('status')).toHaveLength(1)
    expect(screen.getByRole('status')).toHaveTextContent('خطای نمونه')

    // Clicking close triggers exit animation and removes after 240ms
    fireEvent.click(screen.getByRole('button', { name: 'بستن' }))
    expect(screen.getByRole('status')).toHaveAttribute('data-toast-state', 'exiting')

    act(() => {
      vi.advanceTimersByTime(240)
    })
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })
})
