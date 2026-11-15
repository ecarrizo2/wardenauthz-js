import { HttpClient, RequestOptions, RetryPolicy } from '../http-client'
import { WardenAuthApiError, WardenAuthValidationError, isRateLimited } from '../errors'
import { IDEMPOTENCY_KEY_PATTERN, validateAuditEvents } from '../audit-event-validation'
import { generateIdempotencyKey } from '../idempotency'
import {
  AuditEventRequestOptions,
  AuditIngestAccepted,
  AuditIngestBulkAccepted,
  CreateAuditEventResult,
  CreateAuditEventsBulkResult,
  CustomAuditEventInput,
} from '../types'

type WireEvent = Omit<CustomAuditEventInput, 'occurredAt'> & { occurredAt?: string }

function toWire(event: CustomAuditEventInput): WireEvent {
  if (event && event.occurredAt instanceof Date) {
    return { ...event, occurredAt: event.occurredAt.toISOString() }
  }
  return event as WireEvent
}

/**
 * Application audit events: record your own `app.*` events in the tamper-evident WardenAuth audit log.
 *
 * Server-side only: needs a management key with the `audit-writer` (or `platform-admin`) role, and the
 * API's CORS policy does not allow the `Idempotency-Key` header.
 *
 * Retry policy: only 429 rate limits and 503 `AUDIT_INGEST_UNAVAILABLE` are retried, with the same
 * `Idempotency-Key` and body (503 only when a key is sent). Quota / overage-pause 429s, 4xx, other 5xx,
 * network errors and timeouts are never retried; the thrown error carries `idempotencyKey`.
 */
export class AuditEventsResource {
  constructor(private readonly client: HttpClient) {}

  /** Record one event. Returns `202` data: the event is queued, not yet queryable. Costs 1 operation. */
  async create(
    scopeId: string,
    event: CustomAuditEventInput,
    opts?: AuditEventRequestOptions
  ): Promise<CreateAuditEventResult> {
    const body = toWire(event)
    if (opts?.validate !== false) {
      this.throwIfInvalid(validateAuditEvents([body], { bulk: false }))
    }
    const key = this.resolveKey(opts)
    return this.send<AuditIngestAccepted>(`/v1/scope/${scopeId}/audit-events`, body, key, opts)
  }

  /** Record 1–100 events atomically. Costs 1 operation per event. */
  async createBulk(
    scopeId: string,
    events: CustomAuditEventInput[],
    opts?: AuditEventRequestOptions
  ): Promise<CreateAuditEventsBulkResult> {
    const wireEvents = Array.isArray(events) ? events.map(toWire) : events
    if (opts?.validate !== false) {
      this.throwIfInvalid(validateAuditEvents(wireEvents, { bulk: true }))
    }
    const key = this.resolveKey(opts)
    return this.send<AuditIngestBulkAccepted>(
      `/v1/scope/${scopeId}/audit-events/bulk`,
      { events: wireEvents },
      key,
      opts
    )
  }

  private throwIfInvalid(result: ReturnType<typeof validateAuditEvents>): void {
    if (!result.ok) {
      throw new WardenAuthValidationError(
        result.code!,
        result.violations.map(({ field, message }) => ({ field, message }))
      )
    }
  }

  /** Resolved once per call, before the retry loop, so every attempt sends the same key. */
  private resolveKey(opts?: AuditEventRequestOptions): string | null {
    const option = opts?.idempotencyKey ?? 'auto'
    if (option === false) return null
    if (option === 'auto') return generateIdempotencyKey()
    if (opts?.validate !== false && !IDEMPOTENCY_KEY_PATTERN.test(option)) {
      throw new WardenAuthValidationError('INVALID_IDEMPOTENCY_KEY', [
        {
          field: 'idempotencyKey',
          message: 'Idempotency-Key must be 1–255 characters of A–Z, a–z, 0–9, "_", "-", ":" or "."',
        },
      ])
    }
    return option
  }

  private async send<T extends object>(
    path: string,
    body: unknown,
    key: string | null,
    opts?: AuditEventRequestOptions
  ): Promise<T & { replayed: boolean; idempotencyKey: string | null }> {
    const requestOptions: RequestOptions = {
      signal: opts?.signal,
      timeoutMs: opts?.timeoutMs,
      retries: opts?.retries,
      retry: opts?.retry,
      headers: key !== null ? { 'Idempotency-Key': key } : undefined,
    }
    const policy: Partial<RetryPolicy> = {
      // Without a key, a 503 may have queued some events: retrying could duplicate them.
      shouldRetry: (err: WardenAuthApiError) => isRateLimited(err) || (err.status === 503 && key !== null),
    }

    try {
      const res = await this.client.postWithMeta<T>(path, body, requestOptions, policy)
      return {
        ...res.body,
        replayed: (res.headers['idempotent-replayed'] ?? '').toLowerCase() === 'true',
        idempotencyKey: key,
      }
    } catch (error) {
      if (key !== null && typeof error === 'object' && error !== null) {
        try {
          ;(error as { idempotencyKey?: string }).idempotencyKey = key
        } catch {
          // non-extensible error object: nothing to attach
        }
      }
      throw error
    }
  }
}
