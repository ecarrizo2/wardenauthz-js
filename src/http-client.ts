import {
  WardenAuthApiError,
  WardenAuthRetryError,
  WardenAuthTimeoutError,
  isOveragePaused,
  isQuotaExceeded,
} from './errors'
import { MAX_RETRY_DELAY_MS } from './retry-after'

export {
  WardenAuthApiError,
  WardenAuthRetryError,
  WardenAuthTimeoutError,
  WardenAuthValidationError,
  isQuotaExceeded,
  isOveragePaused,
  isRateLimited,
} from './errors'
export type { ApiFieldError } from './errors'
export { parseRetryAfter, MAX_RETRY_DELAY_MS } from './retry-after'

export interface RetryConfig {
  maxRetries: number
  baseDelayMs: number
  /** Cap for the sum of all retry waits of one call; retrying stops once the next wait would exceed it. */
  maxTotalDelayMs?: number
}

/** Default cap for the summed retry waits of one call (non-access calls). */
export const MAX_TOTAL_RETRY_DELAY_MS = 30_000

export const DEFAULT_RETRY_CONFIG: RetryConfig = {
  maxRetries: 3,
  baseDelayMs: 1000,
  maxTotalDelayMs: MAX_TOTAL_RETRY_DELAY_MS,
}

/** Default per-attempt timeout for every call (API Gateway caps integrations at 30 s). `0` disables it. */
export const DEFAULT_TIMEOUT_MS = 30_000

export interface RequestOptions {
  signal?: AbortSignal
  /** `false` disables retries; an object overrides the retry config (highest precedence). */
  retry?: Partial<RetryConfig> | false
  /** Per-attempt timeout in ms (covers fetch and body read). `0` = no timeout. */
  timeoutMs?: number
  /** Max retries for this call (`0` = no retry). Overridden by `retry`. */
  retries?: number
  /** @internal Extra request headers, merged over the defaults. */
  headers?: Record<string, string>
}

export interface TokenProviderConfig {
  getToken: () => Promise<string>
  tokenCacheMs?: number
}

export interface HttpClientOptions {
  /** Per-attempt timeout for every call. Default 30 000. `0` = no timeout. */
  timeoutMs?: number
  retry?: Partial<RetryConfig>
}

/** @internal Retry policy: how many times, how long, and which API errors qualify. */
export interface RetryPolicy extends RetryConfig {
  shouldRetry: (error: WardenAuthApiError) => boolean
  /** Cap for one retry delay. If `Retry-After` asks for more, the call gives up instead of retrying. Default 30 s. */
  maxDelayMs?: number
}

/** Largest delay `setTimeout` honors (2^31 − 1 ms); larger values fire immediately. */
export const MAX_TIMER_MS = 2_147_483_647

/**
 * Normalize a timeout: `0`, `Infinity` or anything above 2^31 − 1 ms means "no timeout" (returns 0).
 * Negative or NaN values throw `RangeError`.
 */
export function normalizeTimeoutMs(value: number | undefined, fallback: number): number {
  const t = value === undefined ? fallback : value
  if (typeof t !== 'number' || Number.isNaN(t) || t < 0) {
    throw new RangeError(`timeoutMs must be a non-negative number (got ${String(value)})`)
  }
  if (t === 0 || !Number.isFinite(t) || t > MAX_TIMER_MS) return 0
  return t
}

/**
 * Delay before retry number `attempt + 1`: exponential backoff with equal jitter
 * (`base × 2^attempt × [0.5, 1)`), floored by `Retry-After`, capped by `maxDelayMs` (default 30 s).
 */
export function computeRetryDelay(input: {
  attempt: number
  baseDelayMs: number
  retryAfterMs?: number
  maxDelayMs?: number
  random?: () => number
}): number {
  const random = input.random ?? Math.random
  const step = input.baseDelayMs * Math.pow(2, input.attempt)
  const jittered = step * (0.5 + Math.min(Math.max(random(), 0), 1) / 2)
  const cap = Math.min(input.maxDelayMs ?? MAX_RETRY_DELAY_MS, MAX_RETRY_DELAY_MS)
  return Math.round(Math.min(Math.max(input.retryAfterMs ?? 0, jittered), cap))
}

/** @internal A response with its status and (lower-cased) headers. */
export interface HttpResponseMeta<T> {
  status: number
  headers: Record<string, string>
  body: T
}

const RETRYABLE_STATUSES = new Set([429, 500, 502, 503, 504])

/**
 * Generic retry predicate: 429/500/502/503/504, except quota and overage-pause 429s, which cannot
 * succeed until a human acts.
 */
export function defaultShouldRetry(error: WardenAuthApiError): boolean {
  if (!RETRYABLE_STATUSES.has(error.status)) return false
  if (isQuotaExceeded(error) || isOveragePaused(error)) return false
  return true
}

/** Headers read one by one when the response's `Headers` cannot be enumerated (e.g. test mocks). */
const KNOWN_RESPONSE_HEADERS = [
  'retry-after',
  'idempotent-replayed',
  'x-request-id',
  'x-amzn-requestid',
  'x-ratelimit-limit',
  'x-ratelimit-remaining',
  'x-ratelimit-reset',
  'content-type',
]

interface HeadersLike {
  get?: (name: string) => string | null
  forEach?: (cb: (value: string, key: string) => void) => void
}

function captureHeaders(response: Response): Record<string, string> {
  const out: Record<string, string> = {}
  const headers = (response as unknown as { headers?: HeadersLike }).headers
  if (!headers) return out
  if (typeof headers.forEach === 'function') {
    headers.forEach((value, key) => {
      out[key.toLowerCase()] = value
    })
    return out
  }
  if (typeof headers.get === 'function') {
    for (const name of KNOWN_RESPONSE_HEADERS) {
      const value = headers.get(name)
      if (value !== null && value !== undefined) out[name] = value
    }
  }
  return out
}

function parseBody(text: string): unknown {
  if (!text) return undefined
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

function abortReason(signal: AbortSignal): unknown {
  const reason = (signal as AbortSignal & { reason?: unknown }).reason
  if (reason !== undefined) return reason
  const err = new Error('This operation was aborted')
  err.name = 'AbortError'
  return err
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(abortReason(signal))
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer)
      reject(abortReason(signal!))
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

type ParseMode = 'json' | 'text'

let dispatcherTuned = false
async function tuneNodeKeepAlive(): Promise<void> {
  if (dispatcherTuned) return
  dispatcherTuned = true

  const isNode = typeof process !== 'undefined' && process.versions != null && process.versions.node != null
  if (!isNode) return

  try {
    const moduleName = 'undici'
    const undici = (await import(moduleName)) as {
      Agent: new (opts: Record<string, unknown>) => unknown
      setGlobalDispatcher: (dispatcher: unknown) => void
    }
    undici.setGlobalDispatcher(
      new undici.Agent({
        keepAliveTimeout: 60_000,
        keepAliveMaxTimeout: 600_000,
        connections: 128,
      })
    )
  } catch {
    return
  }
}

void tuneNodeKeepAlive()

export class HttpClient {
  private readonly retryConfig: RetryConfig
  private readonly timeoutMs: number
  private readonly apiKey?: string
  private readonly getToken?: () => Promise<string>
  private readonly tokenCacheMs: number
  private tokenCache: { token: string; expiresAt: number } | null = null

  constructor(baseUrl: string, apiKey: string, options?: HttpClientOptions)
  constructor(
    baseUrl: string,
    apiKey: undefined,
    getToken: () => Promise<string>,
    tokenCacheMs?: number,
    options?: HttpClientOptions
  )
  constructor(
    private readonly baseUrl: string,
    apiKey?: string,
    getTokenOrOptions?: (() => Promise<string>) | HttpClientOptions,
    tokenCacheMs?: number,
    options?: HttpClientOptions
  ) {
    const getToken = typeof getTokenOrOptions === 'function' ? getTokenOrOptions : undefined
    const resolvedOptions = typeof getTokenOrOptions === 'function' ? options : (getTokenOrOptions ?? options)
    if (!apiKey && !getToken) {
      throw new Error('HttpClient requires either apiKey or getToken')
    }
    if (apiKey && getToken) {
      throw new Error('HttpClient accepts apiKey or getToken, not both')
    }
    this.apiKey = apiKey
    this.getToken = getToken
    this.tokenCacheMs = tokenCacheMs ?? 60_000
    this.retryConfig = { ...DEFAULT_RETRY_CONFIG, ...resolvedOptions?.retry }
    this.timeoutMs = normalizeTimeoutMs(resolvedOptions?.timeoutMs, DEFAULT_TIMEOUT_MS)
  }

  private async resolveAuthValue(): Promise<string> {
    if (this.apiKey) {
      return this.apiKey
    }

    const now = Date.now()
    if (this.tokenCache && now < this.tokenCache.expiresAt) {
      return this.tokenCache.token
    }

    const token = await this.getToken!()
    this.tokenCache = { token, expiresAt: now + this.tokenCacheMs }

    return token
  }

  private async headers(extra?: Record<string, string>): Promise<Record<string, string>> {
    const authValue = await this.resolveAuthValue()

    return {
      'Content-Type': 'application/json',
      'x-api-key': authValue,
      Authorization: `Bearer ${authValue}`,
      ...extra,
    }
  }

  /** Precedence: `retry: false` / `retry: {…}` > `retries` > policy (resource) > client config. */
  private resolveRetryPolicy(opts?: RequestOptions, policy?: Partial<RetryPolicy>): RetryPolicy | false {
    if (opts?.retry === false) {
      return false
    }

    const resolved: RetryPolicy = {
      ...this.retryConfig,
      shouldRetry: defaultShouldRetry,
      ...policy,
    }
    if (opts?.retries !== undefined) resolved.maxRetries = opts.retries
    if (opts?.retry) Object.assign(resolved, opts.retry)
    return resolved
  }

  /** One attempt: fetch + body read under a per-attempt timeout linked to the caller's signal. */
  private async attempt<T>(
    method: string,
    path: string,
    body: unknown,
    opts: RequestOptions | undefined,
    timeoutMs: number,
    attemptNumber: number,
    mode: ParseMode
  ): Promise<HttpResponseMeta<T>> {
    const headers = await this.headers(opts?.headers)
    const init: RequestInit = {
      method,
      headers,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    }

    const run = async (signal?: AbortSignal): Promise<HttpResponseMeta<T>> => {
      const response = await fetch(`${this.baseUrl}${path}`, { ...init, signal })
      const text = await response.text()
      const responseHeaders = captureHeaders(response)
      const parsed = mode === 'json' ? parseBody(text) : text

      if (!response.ok) {
        throw new WardenAuthApiError(
          `WardenAuth API error ${response.status}: ${response.statusText}`,
          response.status,
          parsed,
          responseHeaders
        )
      }

      return { status: response.status, headers: responseHeaders, body: parsed as T }
    }

    const callerSignal = opts?.signal
    if (!timeoutMs || timeoutMs <= 0) {
      return run(callerSignal)
    }

    // Own controller per attempt, linked to the caller's signal by hand (no AbortSignal.any on Node 18).
    const controller = new AbortController()
    let timedOut = false
    let timer: ReturnType<typeof setTimeout> | undefined
    let rejectAbort: ((reason: unknown) => void) | undefined
    const aborted = new Promise<never>((_, reject) => {
      rejectAbort = reject
    })
    const onCallerAbort = () => {
      controller.abort(abortReason(callerSignal!))
      rejectAbort!(abortReason(callerSignal!))
    }

    if (callerSignal?.aborted) {
      throw abortReason(callerSignal)
    }
    callerSignal?.addEventListener('abort', onCallerAbort, { once: true })
    timer = setTimeout(() => {
      timedOut = true
      const err = new WardenAuthTimeoutError(timeoutMs, attemptNumber)
      controller.abort(err)
      rejectAbort!(err)
    }, timeoutMs)

    try {
      // Race so a fetch implementation that ignores the signal still cannot hang past the timeout.
      return await Promise.race([run(controller.signal), aborted])
    } catch (error) {
      if (timedOut) throw new WardenAuthTimeoutError(timeoutMs, attemptNumber)
      throw error
    } finally {
      clearTimeout(timer)
      callerSignal?.removeEventListener('abort', onCallerAbort)
      // Swallow the losing side of the race.
      aborted.catch(() => undefined)
    }
  }

  private async send<T>(
    method: string,
    path: string,
    body: unknown,
    opts?: RequestOptions,
    policy?: Partial<RetryPolicy>,
    mode: ParseMode = 'json'
  ): Promise<HttpResponseMeta<T>> {
    const retry = this.resolveRetryPolicy(opts, policy)
    const timeoutMs = normalizeTimeoutMs(opts?.timeoutMs, this.timeoutMs)
    const maxRetries = retry ? retry.maxRetries : 0
    let totalDelay = 0

    for (let attempt = 0; ; attempt++) {
      try {
        return await this.attempt<T>(method, path, body, opts, timeoutMs, attempt + 1, mode)
      } catch (error) {
        if (retry && error instanceof WardenAuthApiError && retry.shouldRetry(error)) {
          const maxDelay = Math.min(retry.maxDelayMs ?? MAX_RETRY_DELAY_MS, MAX_RETRY_DELAY_MS)
          const delay = computeRetryDelay({
            attempt,
            baseDelayMs: retry.baseDelayMs,
            retryAfterMs: error.retryAfterMs,
            maxDelayMs: maxDelay,
          })
          const withinBudget =
            (error.retryAfterMs ?? 0) <= maxDelay &&
            (retry.maxTotalDelayMs === undefined || totalDelay + delay <= retry.maxTotalDelayMs)
          if (attempt < maxRetries && withinBudget) {
            totalDelay += delay
            await sleep(delay, opts?.signal)
            continue
          }

          throw new WardenAuthRetryError(error.message, error.status, error.body, attempt + 1, error.headers)
        }

        throw error
      }
    }
  }

  async get<T = unknown>(path: string, opts?: RequestOptions): Promise<T> {
    return (await this.send<T>('GET', path, undefined, opts)).body
  }

  async post<T = unknown>(path: string, body: unknown, opts?: RequestOptions): Promise<T> {
    return (await this.send<T>('POST', path, body, opts)).body
  }

  /**
   * @internal POST that returns status and headers too, with an optional retry policy. Used by
   * resources that need response headers (e.g. `Idempotent-Replayed`). Not part of the public API.
   */
  async postWithMeta<T = unknown>(
    path: string,
    body: unknown,
    opts?: RequestOptions,
    policy?: Partial<RetryPolicy>
  ): Promise<HttpResponseMeta<T>> {
    return this.send<T>('POST', path, body, opts, policy)
  }

  async patch<T = unknown>(path: string, body: unknown, opts?: RequestOptions): Promise<T> {
    return (await this.send<T>('PATCH', path, body, opts)).body
  }

  async put<T = unknown>(path: string, body: unknown, opts?: RequestOptions): Promise<T> {
    return (await this.send<T>('PUT', path, body, opts)).body
  }

  async delete<T = void>(path: string, body?: unknown, opts?: RequestOptions): Promise<T> {
    return (await this.send<T>('DELETE', path, body, opts)).body
  }

  async getRawText(path: string, opts?: RequestOptions): Promise<string> {
    return (await this.send<string>('GET', path, undefined, opts, undefined, 'text')).body
  }
}
