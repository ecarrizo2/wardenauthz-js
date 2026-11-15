/** Upper bound for any single retry delay, whatever the server asks for. */
export const MAX_RETRY_DELAY_MS = 30_000

/**
 * Integers at or below this are delta seconds; larger integers are treated as an epoch second.
 * The WardenAuth rate limiter sent the epoch second of the window reset in `Retry-After` until the
 * backend fix (billing-followups §1.6); both forms must keep working.
 */
const RETRY_AFTER_DELTA_MAX_SECONDS = 86_400

/**
 * Parse a `Retry-After` header value into milliseconds to wait.
 *
 * - integer ≤ 86,400 → delta seconds
 * - integer > 86,400 → epoch second; wait `value − now` (floor 0)
 * - HTTP-date → `Date.parse(value) − now` (floor 0)
 * - anything else → `undefined` (ignored)
 *
 * The result is capped at 30 s.
 */
export function parseRetryAfter(value: string | null | undefined, now: number = Date.now()): number | undefined {
  if (value === null || value === undefined) return undefined
  const trimmed = String(value).trim()
  if (trimmed === '') return undefined

  let ms: number
  if (/^\d+$/.test(trimmed)) {
    const n = Number(trimmed)
    if (!Number.isSafeInteger(n)) return undefined
    ms = n <= RETRY_AFTER_DELTA_MAX_SECONDS ? n * 1000 : n * 1000 - now
  } else {
    // Only accept something that looks like an HTTP-date (contains letters and a time), not "1.5" or "-3".
    if (!/[A-Za-z]/.test(trimmed)) return undefined
    const t = Date.parse(trimmed)
    if (Number.isNaN(t)) return undefined
    ms = t - now
  }

  return Math.min(Math.max(0, ms), MAX_RETRY_DELAY_MS)
}
