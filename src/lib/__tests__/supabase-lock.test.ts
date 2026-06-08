import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  asyncMutexLock,
  resetSupabaseMutexState,
  SupabaseMutexAcquireTimeoutError,
} from '../supabase-lock'

function createDeferred() {
  let resolve!: () => void
  const promise = new Promise<void>((resolver) => {
    resolve = resolver
  })

  return { promise, resolve }
}

async function flushMicrotasks() {
  await Promise.resolve()
  await Promise.resolve()
}

describe('asyncMutexLock', () => {
  beforeEach(() => {
    resetSupabaseMutexState()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    resetSupabaseMutexState()
  })

  it('allows long-running operations to finish without timing out the callback', async () => {
    vi.useFakeTimers()
    vi.spyOn(console, 'warn').mockImplementation(() => {})

    const resultPromise = asyncMutexLock('lock:test-auth', 10_000, async () => {
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 15_001)
      })

      return 'ok'
    })

    await vi.advanceTimersByTimeAsync(15_001)

    await expect(resultPromise).resolves.toBe('ok')
  })

  it('serializes queued operations on the same lock name', async () => {
    vi.useFakeTimers()
    vi.spyOn(console, 'warn').mockImplementation(() => {})

    const order: string[] = []
    const first = createDeferred()

    const firstPromise = asyncMutexLock('lock:test-auth', -1, async () => {
      order.push('first:start')
      await first.promise
      order.push('first:end')
      return 'first'
    })

    await flushMicrotasks()

    const secondPromise = asyncMutexLock('lock:test-auth', -1, async () => {
      order.push('second:start')
      return 'second'
    })

    await flushMicrotasks()
    expect(order).toEqual(['first:start'])

    first.resolve()
    await flushMicrotasks()

    await expect(firstPromise).resolves.toBe('first')
    await expect(secondPromise).resolves.toBe('second')
    expect(order).toEqual(['first:start', 'first:end', 'second:start'])
  })

  it('fails with an acquire-timeout error while waiting on a held lock', async () => {
    vi.useFakeTimers()
    vi.spyOn(console, 'warn').mockImplementation(() => {})

    const first = createDeferred()

    const firstPromise = asyncMutexLock('lock:test-auth', 1_000, async () => {
      await first.promise
      return 'first'
    })

    await Promise.resolve()

    const secondPromise = asyncMutexLock('lock:test-auth', 50, async () => 'second')
    const secondExpectation = expect(secondPromise).rejects.toMatchObject({
      name: 'SupabaseMutexAcquireTimeoutError',
      isAcquireTimeout: true,
    })

    await vi.advanceTimersByTimeAsync(50)

    await secondExpectation

    first.resolve()
    await vi.runAllTimersAsync()

    await expect(firstPromise).resolves.toBe('first')
  })
})