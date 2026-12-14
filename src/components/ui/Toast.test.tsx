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

  it('supports 4 semantic tones (green/gray/orange/red), visible countdown bars, stacking, and enter/exit animations', () => {
    render(<Toaster />)

    act(() => {
      toast.success('کار با موفقیت ثبت شد')
      toast.info('وضعیت خنثی')
      toast.warning('«کار نمونه» حذف شد', { label: 'واگردانی', onClick: () => {} })
      toast.error('خطای ممنوعه رخ داد')
    })

    const statuses = screen.getAllByRole('status')
    expect(statuses).toHaveLength(4)

    expect(statuses[0]).toHaveAttribute('data-toast-tone', 'success')
    expect(statuses[0]).toHaveClass('bg-emerald-50')
    expect(statuses[1]).toHaveAttribute('data-toast-tone', 'info')
    expect(statuses[1]).toHaveClass('bg-slate-100')
    expect(statuses[2]).toHaveAttribute('data-toast-tone', 'warning')
    expect(statuses[2]).toHaveClass('bg-orange-50')
    expect(statuses[3]).toHaveAttribute('data-toast-tone', 'error')
    expect(statuses[3]).toHaveClass('bg-rose-50')

    expect(statuses[0].className).toContain('toastEnter')
    expect(screen.getByRole('button', { name: 'واگردانی' })).toBeInTheDocument()

    const bars = screen.getAllByTestId('toast-progress')
    expect(bars[0]).toHaveClass('bg-emerald-500')
    expect(bars[0].style.animationDuration).toBe('4000ms')
    expect(bars[1]).toHaveClass('bg-slate-600')
    expect(bars[2]).toHaveClass('bg-orange-500')
    expect(bars[2].style.animationDuration).toBe('5500ms')
    expect(bars[3]).toHaveClass('bg-rose-500')
    expect(bars[3].style.animationDuration).toBe('6000ms')

    // After 4000ms, success & info toasts enter exiting state and are removed after 240ms
    act(() => {
      vi.advanceTimersByTime(4000)
    })
    expect(screen.getAllByRole('status')[0]).toHaveAttribute('data-toast-state', 'exiting')
    expect(screen.getAllByRole('status')[0].className).toContain('toastExit')

    act(() => {
      vi.advanceTimersByTime(240)
    })
    expect(screen.getAllByRole('status')).toHaveLength(2)

    // Clicking close on warning toast triggers exit animation and removes after 240ms
    fireEvent.click(screen.getAllByRole('button', { name: 'بستن' })[0])
    expect(screen.getAllByRole('status')[0]).toHaveAttribute('data-toast-state', 'exiting')

    act(() => {
      vi.advanceTimersByTime(240)
    })
    expect(screen.getAllByRole('status')).toHaveLength(1)
    expect(screen.getByRole('status')).toHaveTextContent('خطای ممنوعه رخ داد')
  })
})
