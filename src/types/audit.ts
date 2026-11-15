import { z } from 'zod'

/** `system`: written by WardenAuth itself. `customer`: an application event sent through `auditEvents`. */
export type AuditEventOrigin = 'system' | 'customer'

export const AuditEventOriginSchema = z.enum(['system', 'customer'])

export type AuditReporterType = 'user' | 'api-key' | 'session-token'

export const AuditReporterTypeSchema = z.enum(['user', 'api-key', 'session-token'])

export interface AuditLogItem {
  id: string
  eventType: string
  /** Server receive time. Authoritative for ordering and for the `startDate`/`endDate` filters. */
  timestamp: string
  /**
   * Who performed the action. For customer events with `actorAsserted: true`, this is the actor the
   * application asserted; `reportedBy` is the principal that reported it.
   */
  actor: string
  scopeId: string
  resourceType?: string
  resourceId?: string
  targetSubjectId?: string
  action?: string
  result: string
  metadata?: Record<string, unknown>
  ipAddress?: string
  traceId?: string
  userAgent?: string
  sessionId?: string
  /** `system` or `customer`. Optional so older deployments and hand-built fixtures still type-check. */
  origin?: AuditEventOrigin
  /** `true` when `actor` was asserted by the application (customer events); `false` for system events. */
  actorAsserted?: boolean
  /** The authenticated principal that reported a customer event. */
  reportedBy?: string
  reportedByType?: AuditReporterType
  /** Client-reported time of a customer event. Informational; `timestamp` (server time) is authoritative. */
  occurredAt?: string
}

export const AuditLogItemSchema = z.object({
  id: z.string(),
  eventType: z.string(),
  timestamp: z.string(),
  actor: z.string(),
  scopeId: z.string(),
  resourceType: z.string().optional(),
  resourceId: z.string().optional(),
  targetSubjectId: z.string().optional(),
  action: z.string().optional(),
  result: z.string(),
  metadata: z.record(z.string(), z.unknown()).optional(),
  ipAddress: z.string().optional(),
  traceId: z.string().optional(),
  userAgent: z.string().optional(),
  sessionId: z.string().optional(),
  origin: AuditEventOriginSchema.optional(),
  actorAsserted: z.boolean().optional(),
  reportedBy: z.string().optional(),
  reportedByType: AuditReporterTypeSchema.optional(),
  occurredAt: z.string().optional(),
})

/** Filters for `audit.list()`. */
export interface AuditListOptions {
  /** 1–100, default 100. */
  limit?: number
  nextToken?: string
  actorId?: string
  resourceType?: string
  resourceId?: string
  startDate?: string
  endDate?: string
  /** Exact event type, e.g. `app.document.published` or `role.created`. */
  eventType?: string
  /** Event type prefix, e.g. `app.` or `app.document.`. */
  eventTypePrefix?: string
  origin?: AuditEventOrigin
}

export const AuditListOptionsSchema = z.object({
  limit: z.number().int().min(1).max(100).optional(),
  nextToken: z.string().optional(),
  actorId: z.string().optional(),
  resourceType: z.string().optional(),
  resourceId: z.string().optional(),
  startDate: z.string().optional(),
  endDate: z.string().optional(),
  eventType: z.string().optional(),
  eventTypePrefix: z.string().optional(),
  origin: AuditEventOriginSchema.optional(),
})

export type AuditExportFormat = 'csv' | 'json'

export const AuditExportFormatSchema = z.enum(['csv', 'json'])

export interface AuditExportInput {
  scopeId?: string
  actorId?: string
  resourceType?: string
  resourceId?: string
  startDate?: string
  endDate?: string
  eventTypes?: string[]
  maxRows?: number
  format?: AuditExportFormat
}

export const AuditExportInputSchema = z.object({
  scopeId: z.string().optional(),
  actorId: z.string().optional(),
  resourceType: z.string().optional(),
  resourceId: z.string().optional(),
  startDate: z.string().optional(),
  endDate: z.string().optional(),
  eventTypes: z.array(z.string()).optional(),
  maxRows: z.number().optional(),
  format: AuditExportFormatSchema.optional(),
})

export interface AuditVerifyInput {
  scopeId: string
  startDate?: string
  endDate?: string
  maxRecords?: number
}

export const AuditVerifyInputSchema = z.object({
  scopeId: z.string(),
  startDate: z.string().optional(),
  endDate: z.string().optional(),
  maxRecords: z.number().optional(),
})

export interface AuditVerifyResult {
  total: number
  matched: number
  mismatchCount: number
  mismatches: {
    id: string
    timestamp: string
    expectedSignature: string
    storedSignature: string
  }[]
}

export const AuditVerifyResultSchema = z.object({
  total: z.number(),
  matched: z.number(),
  mismatchCount: z.number(),
  mismatches: z.array(
    z.object({
      id: z.string(),
      timestamp: z.string(),
      expectedSignature: z.string(),
      storedSignature: z.string(),
    })
  ),
})

// ── Custom audit events (ingest) ──

/** A JSON value allowed in custom audit event metadata. */
export type AuditMetadataValue =
  | string
  | number
  | boolean
  | null
  | AuditMetadataValue[]
  | { [key: string]: AuditMetadataValue | undefined }

export type AuditActorType = 'user' | 'service' | 'system'

export const AuditActorTypeSchema = z.enum(['user', 'service', 'system'])

/** One application audit event. See the README section "Application audit events". */
export interface CustomAuditEventInput {
  /** `app.<entity>.<verb>[.…]`: 3–6 lowercase segments, ≤ 128 characters. Anything else outside `app.` is reserved. */
  eventType: `app.${string}`
  result?: 'success' | 'failure'
  action?: string
  /** Send together with `resourceId` (both or neither). */
  resourceType?: string
  resourceId?: string
  targetSubjectId?: string
  /** The actor the application asserts. Omit to record the calling principal as the actor. */
  actor?: { id: string; type?: AuditActorType }
  /** When it happened (client clock): within [server time − 7 days, server time + 5 minutes]. `Date` is sent as ISO. */
  occurredAt?: string | Date
  /** ≤ 8 KiB of JSON after redaction. Values under sensitive keys (password, token, secret, …) are replaced with `[REDACTED]`. */
  metadata?: Record<string, AuditMetadataValue | undefined>
}

/** Wire shape of one event (occurredAt is an ISO string). */
export const CustomAuditEventInputSchema = z.object({
  eventType: z
    .string()
    .max(128)
    .regex(/^app\.[a-z][a-z0-9_-]{0,47}(\.[a-z][a-z0-9_-]{0,47}){1,4}$/),
  result: z.enum(['success', 'failure']).optional(),
  action: z.string().optional(),
  resourceType: z.string().optional(),
  resourceId: z.string().optional(),
  targetSubjectId: z.string().optional(),
  actor: z.object({ id: z.string(), type: AuditActorTypeSchema.optional() }).optional(),
  occurredAt: z.string().optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
})

export interface CustomAuditEventBulkInput {
  events: CustomAuditEventInput[]
}

export const CustomAuditEventBulkInputSchema = z.object({
  events: z.array(CustomAuditEventInputSchema).min(1).max(100),
})

/** `202` body of `POST /v1/scope/{scopeId}/audit-events`. The event is queued, not yet queryable. */
export interface AuditIngestAccepted {
  id: string
  eventType: string
  scopeId: string
  receivedAt: string
  actor: string
  actorAsserted: boolean
  reportedBy: string
  /** Metadata paths whose values were replaced with `[REDACTED]`, e.g. `password`, `user.token`. */
  redactedKeys: string[]
}

export const AuditIngestAcceptedSchema = z.object({
  id: z.string(),
  eventType: z.string(),
  scopeId: z.string(),
  receivedAt: z.string(),
  actor: z.string(),
  actorAsserted: z.boolean(),
  reportedBy: z.string(),
  redactedKeys: z.array(z.string()),
})

/** `202` body of `POST /v1/scope/{scopeId}/audit-events/bulk`. */
export interface AuditIngestBulkAccepted {
  accepted: number
  receivedAt: string
  events: Array<{
    index: number
    id: string
    eventType: string
    actorAsserted: boolean
    redactedKeys: string[]
  }>
}

export const AuditIngestBulkAcceptedSchema = z.object({
  accepted: z.number(),
  receivedAt: z.string(),
  events: z.array(
    z.object({
      index: z.number(),
      id: z.string(),
      eventType: z.string(),
      actorAsserted: z.boolean(),
      redactedKeys: z.array(z.string()),
    })
  ),
})

interface AuditIngestCallMeta {
  /** `true` when the server replayed an earlier response for the same `Idempotency-Key` (no new event, not metered). */
  replayed: boolean
  /** The `Idempotency-Key` actually sent, or `null` when `idempotencyKey: false`. */
  idempotencyKey: string | null
}

export interface CreateAuditEventResult extends AuditIngestAccepted, AuditIngestCallMeta {}

export interface CreateAuditEventsBulkResult extends AuditIngestBulkAccepted, AuditIngestCallMeta {}

export interface AuditEventRequestOptions {
  signal?: AbortSignal
  /**
   * `'auto'` (default): a UUID v4 generated once per call and reused on every retry.
   * A string: sent as-is (use a natural key, e.g. `publish-batch-42`, to make re-runs safe).
   * `false`: no key; a 503 is then not retried, because some events may already be queued.
   */
  idempotencyKey?: string | 'auto' | false
  /** Client-side pre-validation (never stricter than the server). Default `true`. */
  validate?: boolean
  /** Per-attempt timeout in ms. Default: the client's `timeoutMs`. Timeouts are never retried. */
  timeoutMs?: number
  /** Max retries (429 rate limit and 503 only). Default: the client's `retries` (3). */
  retries?: number
  /** Low-level retry override (`false` disables retries). Wins over `retries`. */
  retry?: { maxRetries?: number; baseDelayMs?: number } | false
}

/** Error codes the audit-event endpoints can return, plus documented-but-never-sent spellings accepted defensively. */
export type AuditEventErrorCode =
  | 'INVALID_AUDIT_EVENT'
  | 'RESERVED_AUDIT_EVENT_TYPE'
  | 'INVALID_IDEMPOTENCY_KEY'
  | 'IDEMPOTENCY_KEY_IN_USE'
  | 'IDEMPOTENCY_KEY_REUSED'
  | 'PAYLOAD_TOO_LARGE'
  | 'AUDIT_INGEST_UNAVAILABLE'
  | 'RATE_LIMIT_EXCEEDED_ERROR'
  | 'QUOTA_EXCEEDED_ERROR'
  | 'OVERAGE_PAUSED_ERROR'
  | 'RATE_LIMIT_EXCEEDED'
  | 'QUOTA_EXCEEDED'
  | 'OVERAGE_PAUSED'

/** Error body returned by the API (`RuntimeApiError`). */
export interface RuntimeApiErrorBody {
  message: string
  code?: string
  errors?: Array<{ field: string; message: string }>
  requestId?: string
}

export const RuntimeApiErrorBodySchema = z.object({
  message: z.string(),
  code: z.string().optional(),
  errors: z.array(z.object({ field: z.string(), message: z.string() })).optional(),
  requestId: z.string().optional(),
})
