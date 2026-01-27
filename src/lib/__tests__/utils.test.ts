import { describe, it, expect, vi } from 'vitest'
import { cn, formatDate, formatTime, formatCurrency, debounce } from '../utils'

describe('cn', () => {
  it('merges class names correctly', () => {
    expect(cn('foo', 'bar')).toBe('foo bar')
  })

  it('handles conditional classes', () => {
    const condition = false
    expect(cn('foo', condition && 'bar', 'baz')).toBe('foo baz')
  })

  it('merges tailwind classes correctly', () => {
    expect(cn('px-2 py-1', 'px-4')).toBe('py-1 px-4')
  })
})

describe('formatDate', () => {
  it('formats Date object correctly', () => {
    const date = new Date('2024-06-15')
    const result = formatDate(date)
    expect(result).toContain('15')
    expect(result).toContain('2024')
  })

  it('formats date string correctly', () => {
    const result = formatDate('2024-06-15')
    expect(result).toContain('15')
    expect(result).toContain('2024')
  })
})

describe('formatTime', () => {
  it('formats time string correctly', () => {
    expect(formatTime('14:30:00')).toBe('14:30')
  })

  it('handles null', () => {
    expect(formatTime(null)).toBe('')
  })

  it('handles undefined', () => {
    expect(formatTime(undefined)).toBe('')
  })
})

describe('formatCurrency', () => {
  it('formats currency correctly', () => {
    const result = formatCurrency(1234.56)
    expect(result).toContain('1')
    expect(result).toContain('234')
  })

  it('handles zero', () => {
    const result = formatCurrency(0)
    expect(result).toContain('0')
  })
})

describe('debounce', () => {
  it('debounces function calls', async () => {
    vi.useFakeTimers()
    const fn = vi.fn()
    const debouncedFn = debounce(fn, 100)

    debouncedFn()
    debouncedFn()
    debouncedFn()

    expect(fn).not.toHaveBeenCalled()

    vi.advanceTimersByTime(100)

    expect(fn).toHaveBeenCalledTimes(1)
    vi.useRealTimers()
  })
})
