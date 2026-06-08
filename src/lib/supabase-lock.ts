const LOCK_WAIT_WARN_MS = 1_000
const LOCK_HOLD_WARN_MS = 5_000

function isAcquireTimeoutError(error: unknown): error is Error & { isAcquireTimeout: true } {
  return !!error && typeof error === 'object' && 'isAcquireTimeout' in error && (error as { isAcquireTimeout?: unknown }).isAcquireTimeout === true
}

export class SupabaseMutexAcquireTimeoutError extends Error {
  readonly isAcquireTimeout = true

  constructor(name: string, acquireTimeout: number) {
    super(`Acquiring process lock with name "${name}" timed out after ${acquireTimeout}ms`)
    this.name = 'SupabaseMutexAcquireTimeoutError'
  }
}

const lockChains = new Map<string, Promise<unknown>>()

export function resetSupabaseMutexState() {
  lockChains.clear()
}

export async function asyncMutexLock<R>(
  name: string,
  acquireTimeout: number,
  fn: () => Promise<R>,
): Promise<R> {
  const previousOperation = lockChains.get(name) ?? Promise.resolve()
  const waitStart = Date.now()

  let waitWarnTimer: ReturnType<typeof setTimeout> | undefined
  let acquireTimeoutTimer: ReturnType<typeof setTimeout> | undefined

  waitWarnTimer = setTimeout(() => {
    console.warn(
      `[supabase:mutex] lock "${name}" waiting for previous op - ${Date.now() - waitStart}ms elapsed`,
    )
  }, LOCK_WAIT_WARN_MS)

  const currentOperation = Promise.race(
    [
      previousOperation.catch(() => null),
      acquireTimeout >= 0
        ? new Promise<never>((_, reject) => {
            acquireTimeoutTimer = setTimeout(() => {
              console.warn(
                `[supabase:mutex] lock "${name}" acquisition timed out after ${acquireTimeout}ms`,
              )
              reject(new SupabaseMutexAcquireTimeoutError(name, acquireTimeout))
            }, acquireTimeout)
          })
        : null,
    ].filter((value): value is Promise<unknown> => value !== null),
  )
    .catch((error: unknown) => {
      clearTimeout(waitWarnTimer)
      clearTimeout(acquireTimeoutTimer)

      if (isAcquireTimeoutError(error)) {
        throw error
      }

      return null
    })
    .then(async () => {
      clearTimeout(waitWarnTimer)
      clearTimeout(acquireTimeoutTimer)

      const waitedMs = Date.now() - waitStart
      if (waitedMs >= LOCK_WAIT_WARN_MS) {
        console.warn(`[supabase:mutex] lock "${name}" acquired after ${waitedMs}ms`)
      }

      const fnStart = Date.now()
      const holdWarnTimer = setTimeout(() => {
        console.warn(
          `[supabase:mutex] lock "${name}" fn() still running after ${Date.now() - fnStart}ms`,
        )
      }, LOCK_HOLD_WARN_MS)

      try {
        return await fn()
      } finally {
        clearTimeout(holdWarnTimer)
      }
    })

  lockChains.set(
    name,
    currentOperation.catch(async (error: unknown) => {
      if (isAcquireTimeoutError(error)) {
        await previousOperation.catch(() => undefined)
        return null
      }

      throw error
    }),
  )

  return await currentOperation
}