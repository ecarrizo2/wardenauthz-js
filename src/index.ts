export { WardenAuthClient } from './client'
export {
  WardenAuthApiError,
  WardenAuthRetryError,
  WardenAuthTimeoutError,
  WardenAuthValidationError,
  HttpClient,
  DEFAULT_RETRY_CONFIG,
  DEFAULT_TIMEOUT_MS,
  isQuotaExceeded,
  isOveragePaused,
  isRateLimited,
  parseRetryAfter,
} from './http-client'
export type { RetryConfig, RequestOptions, TokenProviderConfig, HttpClientOptions, ApiFieldError } from './http-client'
export type { AuditEventsResource } from './resources/audit-events'
export type { AccessRequestOptions } from './resources/access'
export { DEFAULT_ACCESS_TIMEOUT_MS, DEFAULT_ACCESS_RETRIES } from './resources/access'
export {
  validateAuditEvents,
  auditMetadataBytes,
  AUDIT_EVENT_TYPE_PREFIX,
  AUDIT_EVENT_TYPE_MAX_LENGTH,
  AUDIT_EVENT_TYPE_SEGMENT_PATTERN,
  AUDIT_EVENT_TYPE_MIN_SEGMENTS,
  AUDIT_EVENT_TYPE_MAX_SEGMENTS,
  AUDIT_EVENT_METADATA_MAX_BYTES,
  AUDIT_EVENTS_BULK_MAX,
  AUDIT_EVENTS_BODY_MAX_BYTES,
  SENSITIVE_METADATA_KEY_PATTERN,
  IDEMPOTENCY_KEY_PATTERN,
} from './audit-event-validation'
export type {
  AuditEventViolation,
  AuditEventValidationCode,
  AuditEventValidationResult,
} from './audit-event-validation'
export { generateIdempotencyKey } from './idempotency'
export * from './types'
