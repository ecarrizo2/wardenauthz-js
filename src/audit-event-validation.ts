/**
 * Client-side pre-validation for custom audit events.
 *
 * Rule: it must never be stricter than the server. Each check mirrors a backend rule exactly (the
 * source file is named next to each constant, relative to `apps/backend/src` in the WardenAuth
 * monorepo). Rules the client cannot evaluate exactly — the `occurredAt` window (clock skew), the
 * 12 KiB event cap (it includes server-side UA/IP/principal), depth/node/string limits and the
 * actor/resource grammars — are left to the server. Pass `validate: false` to skip everything.
 */

/** `audit/domain/types/audit-event-type.enum.ts` `CUSTOM_AUDIT_EVENT_TYPE_PREFIX` */
export const AUDIT_EVENT_TYPE_PREFIX = 'app.'
/** `audit/domain/types/audit-event-type.enum.ts` `CUSTOM_AUDIT_EVENT_TYPE_MAX_LENGTH` */
export const AUDIT_EVENT_TYPE_MAX_LENGTH = 128
/** `audit/domain/types/audit-event-type.enum.ts` `CUSTOM_AUDIT_EVENT_TYPE_SEGMENT` */
export const AUDIT_EVENT_TYPE_SEGMENT_PATTERN = /^[a-z][a-z0-9_-]{0,47}$/
/** `audit/domain/types/audit-event-type.enum.ts` `CUSTOM_AUDIT_EVENT_TYPE_MIN_SEGMENTS` (including `app`) */
export const AUDIT_EVENT_TYPE_MIN_SEGMENTS = 3
/** `audit/domain/types/audit-event-type.enum.ts` `CUSTOM_AUDIT_EVENT_TYPE_MAX_SEGMENTS` (including `app`) */
export const AUDIT_EVENT_TYPE_MAX_SEGMENTS = 6
/** `audit/domain/value-objects/custom-audit-metadata.ts` `CUSTOM_AUDIT_METADATA_MAX_BYTES` (canonical JSON, after redaction) */
export const AUDIT_EVENT_METADATA_MAX_BYTES = 8192
/** `entrypoints/http/dto/management/audit/audit-ingest-bulk-request.dto.ts` `@ArrayMaxSize(100)` */
export const AUDIT_EVENTS_BULK_MAX = 100
/** `entrypoints/http/helpers/audit-ingest.helper.ts` `MAX_BODY_BYTES` */
export const AUDIT_EVENTS_BODY_MAX_BYTES = 1_048_576
/** `access-control/domain/abac/access-context.ts` `SENSITIVE_CONTEXT_KEY_PATTERN` */
export const SENSITIVE_METADATA_KEY_PATTERN =
  /(password|passwd|secret|token|authorization|cookie|credential|api[-_]?key|private[-_]?key|session)/i
/** `audit/application/services/audit-ingestion.service.ts` `IDEMPOTENCY_KEY_PATTERN` */
export const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9_\-:.]{1,255}$/

export type AuditEventValidationCode = 'INVALID_AUDIT_EVENT' | 'RESERVED_AUDIT_EVENT_TYPE' | 'PAYLOAD_TOO_LARGE'

export interface AuditEventViolation {
  /** Field path, indexed for bulk calls like the server: `events[2].eventType`. */
  field: string
  message: string
  code: AuditEventValidationCode
}

export interface AuditEventValidationResult {
  ok: boolean
  /** The error code a failed validation maps to (the most significant violation). */
  code?: AuditEventValidationCode
  violations: AuditEventViolation[]
}

const REDACTED = '[REDACTED]'

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

/** Mirrors the server's `redactNode`: a sensitive key replaces the whole value; array items carry no key. */
function redact(value: unknown, keyHint?: string): unknown {
  if (keyHint !== undefined && SENSITIVE_METADATA_KEY_PATTERN.test(keyHint)) return REDACTED
  if (Array.isArray(value)) return value.map((item) => redact(item))
  if (!isPlainObject(value)) return value
  const out: Record<string, unknown> = {}
  for (const [key, nested] of Object.entries(value)) out[key] = redact(nested, key)
  return out
}

function utf8Bytes(text: string): number {
  return new TextEncoder().encode(text).length
}

/** Byte size of the metadata as the server measures it: canonical UTF-8 JSON after redaction. */
export function auditMetadataBytes(metadata: Record<string, unknown>): number {
  return utf8Bytes(JSON.stringify(redact(metadata)))
}

function checkEventType(value: unknown, field: string, out: AuditEventViolation[]): void {
  // Same order as the server's parseCustomAuditEventType: anything outside exactly `app.` is reserved.
  if (typeof value !== 'string' || !value.startsWith(AUDIT_EVENT_TYPE_PREFIX)) {
    out.push({
      field,
      code: 'RESERVED_AUDIT_EVENT_TYPE',
      message: `eventType must start with "${AUDIT_EVENT_TYPE_PREFIX}" (lowercase); system event types are reserved`,
    })
    return
  }
  const segments = value.split('.')
  const valid =
    value.length <= AUDIT_EVENT_TYPE_MAX_LENGTH &&
    segments[0] === 'app' &&
    segments.length >= AUDIT_EVENT_TYPE_MIN_SEGMENTS &&
    segments.length <= AUDIT_EVENT_TYPE_MAX_SEGMENTS &&
    segments.slice(1).every((s) => AUDIT_EVENT_TYPE_SEGMENT_PATTERN.test(s))
  if (!valid) {
    out.push({
      field,
      code: 'INVALID_AUDIT_EVENT',
      message:
        'eventType must be app.<entity>.<verb>[.…]: 3–6 segments of lowercase a–z, 0–9, "_" or "-", each starting with a letter, at most 128 characters',
    })
  }
}

function checkMetadata(value: unknown, field: string, out: AuditEventViolation[]): void {
  if (value === undefined || value === null) return
  // Measure what the server receives: the JSON round-trip of what the SDK sends.
  const wire = JSON.parse(JSON.stringify(value)) as unknown
  if (!isPlainObject(wire)) {
    out.push({ field, code: 'INVALID_AUDIT_EVENT', message: 'metadata must be a JSON object' })
    return
  }
  const bytes = auditMetadataBytes(wire)
  if (bytes > AUDIT_EVENT_METADATA_MAX_BYTES) {
    out.push({
      field,
      code: 'INVALID_AUDIT_EVENT',
      message: `metadata is ${bytes} bytes of canonical JSON after redaction; the limit is ${AUDIT_EVENT_METADATA_MAX_BYTES}`,
    })
  }
}

function eventField(events: unknown[], index: number): Record<string, unknown> {
  const event = events[index]
  return typeof event === 'object' && event !== null ? (event as Record<string, unknown>) : {}
}

/**
 * Validate events before sending them. `bulk: true` validates the bulk body `{ events }` (1–100
 * events, indexed field names); `bulk: false` validates `events[0]` as a single-event body.
 *
 * Expects `occurredAt` already serialized (the resource converts `Date` to ISO before validating).
 */
export function validateAuditEvents(events: unknown[], options: { bulk: boolean }): AuditEventValidationResult {
  const violations: AuditEventViolation[] = []
  const prefix = (i: number) => (options.bulk ? `events[${i}].` : '')

  if (options.bulk) {
    if (!Array.isArray(events) || events.length < 1 || events.length > AUDIT_EVENTS_BULK_MAX) {
      violations.push({
        field: 'events',
        code: 'INVALID_AUDIT_EVENT',
        message: `events must contain between 1 and ${AUDIT_EVENTS_BULK_MAX} events`,
      })
    }
  }

  const list = Array.isArray(events) ? (options.bulk ? events : events.slice(0, 1)) : []
  for (let i = 0; i < list.length; i++) {
    const event = eventField(list, i)
    checkEventType(event.eventType, `${prefix(i)}eventType`, violations)
    checkMetadata(event.metadata, `${prefix(i)}metadata`, violations)
  }

  const body = options.bulk ? { events } : list[0]
  const bodyBytes = utf8Bytes(JSON.stringify(body ?? null))
  if (bodyBytes > AUDIT_EVENTS_BODY_MAX_BYTES) {
    violations.push({
      field: options.bulk ? 'events' : 'body',
      code: 'PAYLOAD_TOO_LARGE',
      message: `Request body is ${bodyBytes} bytes; the limit is ${AUDIT_EVENTS_BODY_MAX_BYTES}`,
    })
  }

  if (violations.length === 0) return { ok: true, violations }

  // The server checks body size first, then the namespace, then the grammar and the rest.
  const code: AuditEventValidationCode = violations.some((v) => v.code === 'PAYLOAD_TOO_LARGE')
    ? 'PAYLOAD_TOO_LARGE'
    : violations.some((v) => v.code === 'RESERVED_AUDIT_EVENT_TYPE')
      ? 'RESERVED_AUDIT_EVENT_TYPE'
      : 'INVALID_AUDIT_EVENT'
  return { ok: false, code, violations }
}
