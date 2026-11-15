import { parseRetryAfter } from './retry-after'

/** A field-level error, as returned by the API in `errors[]` or produced by local pre-validation. */
export interface ApiFieldError {
  field: string
  message: string
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseFieldErrors(value: unknown): ApiFieldError[] | undefined {
  if (!Array.isArray(value)) return undefined
  const out: ApiFieldError[] = []
  for (const item of value) {
    if (isRecord(item) && typeof item.field === 'string' && typeof item.message === 'string') {
      out.push({ field: item.field, message: item.message })
    }
  }
  return out
}

export class WardenAuthApiError extends Error {
  /** Machine-readable error code from the body, e.g. `INVALID_AUDIT_EVENT`, `RATE_LIMIT_EXCEEDED_ERROR`. */
  readonly code?: string
  /** Server request id from the body (`requestId`), or the `x-request-id` / `x-amzn-requestid` header. */
  readonly requestId?: string
  /** Field-level errors from the body (`errors[]`). Bulk endpoints index them, e.g. `events[3].metadata`. */
  readonly errors?: ApiFieldError[]
  /** Parsed `Retry-After` (delta seconds, epoch second or HTTP-date), in ms, capped at 30 s. */
  readonly retryAfterMs?: number
  /** Response headers, lower-cased. */
  readonly headers?: Record<string, string>
  /** For calls that sent an `Idempotency-Key`: the key, so the caller can retry safely by hand. */
  idempotencyKey?: string

  constructor(
    message: string,
    public readonly status: number,
    public readonly body: unknown,
    headers?: Record<string, string>
  ) {
    super(message)
    this.name = 'WardenAuthApiError'
    if (headers) this.headers = headers
    if (isRecord(body)) {
      if (typeof body.code === 'string') this.code = body.code
      if (typeof body.requestId === 'string') this.requestId = body.requestId
      const errors = parseFieldErrors(body.errors)
      if (errors) this.errors = errors
    }
    if (this.requestId === undefined && headers) {
      const headerId = headers['x-request-id'] ?? headers['x-amzn-requestid']
      if (headerId) this.requestId = headerId
    }
    const retryAfterMs = parseRetryAfter(headers?.['retry-after'])
    if (retryAfterMs !== undefined) this.retryAfterMs = retryAfterMs
  }
}

export class WardenAuthRetryError extends WardenAuthApiError {
  constructor(
    message: string,
    status: number,
    body: unknown,
    public readonly attempts: number,
    headers?: Record<string, string>
  ) {
    super(message, status, body, headers)
    this.name = 'WardenAuthRetryError'
  }
}

/**
 * The per-attempt timeout expired before a response (headers and body) arrived.
 * Not a `WardenAuthApiError`: there is no HTTP status. Timeouts are never retried automatically,
 * because metered calls may have been counted by the server.
 */
export class WardenAuthTimeoutError extends Error {
  /** For calls that sent an `Idempotency-Key`: the key, so the caller can retry safely by hand. */
  idempotencyKey?: string

  constructor(
    public readonly timeoutMs: number,
    public readonly attempts: number,
    message?: string
  ) {
    super(message ?? `WardenAuth request timed out after ${timeoutMs} ms`)
    this.name = 'WardenAuthTimeoutError'
  }
}

/** Local pre-validation failed; no request was sent. */
export class WardenAuthValidationError extends Error {
  constructor(
    public readonly code: string,
    public readonly violations: ApiFieldError[],
    message?: string
  ) {
    super(
      message ??
        `WardenAuth validation failed (${code}): ${violations.map((v) => `${v.field}: ${v.message}`).join('; ')}`
    )
    this.name = 'WardenAuthValidationError'
  }
}

function errorCode(err: unknown): string | undefined {
  return err instanceof WardenAuthApiError ? err.code : undefined
}

/**
 * Free-tier monthly quota used up (429 `QUOTA_EXCEEDED_ERROR`, or the documented `QUOTA_EXCEEDED`,
 * or a 429 body with a numeric `monthlyLimit`). Never retried: it cannot succeed until a human acts.
 */
export function isQuotaExceeded(err: unknown): boolean {
  if (!(err instanceof WardenAuthApiError) || err.status !== 429) return false
  if (/^QUOTA_EXCEEDED/.test(errorCode(err) ?? '')) return true
  return isRecord(err.body) && typeof err.body.monthlyLimit === 'number'
}

/**
 * Overage paused by the consent ladder (429 `OVERAGE_PAUSED_ERROR` or `OVERAGE_PAUSED`, or a 429 body
 * with `metadata.consentStep`). Never retried. Older servers return a plain 500 for this, which is
 * **not** detectable here.
 */
export function isOveragePaused(err: unknown): boolean {
  if (!(err instanceof WardenAuthApiError) || err.status !== 429) return false
  if (/^OVERAGE_PAUSED/.test(errorCode(err) ?? '')) return true
  const body = err.body
  return isRecord(body) && isRecord(body.metadata) && body.metadata.consentStep !== undefined
}

/**
 * A per-minute rate limit (429 `RATE_LIMIT_EXCEEDED_ERROR` / `RATE_LIMIT_EXCEEDED`, or any 429 that is
 * neither a quota nor an overage-pause error). Safe to retry after `retryAfterMs`.
 */
export function isRateLimited(err: unknown): boolean {
  if (!(err instanceof WardenAuthApiError) || err.status !== 429) return false
  if (/^RATE_LIMIT_EXCEEDED/.test(errorCode(err) ?? '')) return true
  return !isQuotaExceeded(err) && !isOveragePaused(err)
}
