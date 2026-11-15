# Changelog

All notable changes to the `@ecarrizo2/wardenauthz-js` SDK will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.3.0] - Unreleased (ships after backend deploy B)

Requires a WardenAuth backend with custom audit-event ingestion (deploy B). Everything else works against
older servers too.

### Behavior changes (read before upgrading)
- **Error classes:** quota (`QUOTA_EXCEEDED_ERROR`) and overage-pause (`OVERAGE_PAUSED_ERROR`) 429s, and a 5xx from
  `permissions.bulkCreate()` / `roles.bulkCreate()`, are no longer retried. They now throw a plain
  `WardenAuthApiError` right away, where 0.2.x threw `WardenAuthRetryError` after its retries. Use `isQuotaExceeded()` /
  `isOveragePaused()` or `err.status` instead of `instanceof WardenAuthRetryError`. An access call whose
  `Retry-After` is above 2 s throws `WardenAuthRetryError` with `attempts: 1`. `instanceof WardenAuthApiError` still
  matches all of these.
- **Non-JSON bodies:** a response whose body is not JSON now resolves (2xx) or throws `WardenAuthApiError` (error
  status) with the raw text as the body. 0.2.x threw `SyntaxError` in both cases. For example, a 200 with an HTML
  proxy or captive-portal page now resolves to a string.
- **Worst-case wait in 429 bursts:** `Retry-After` is honored up to 30 s per wait, and the summed retry waits of one
  call are capped at 30 s (`RetryConfig.maxTotalDelayMs`; 0.2.x waited at most 1 + 2 + 4 = 7 s). With the default 30 s
  per-attempt timeout and 3 retries, a non-access call can take about 30 s of waiting plus its attempts. Access calls
  stay within about 12 s by default (2 s per wait, 3 s total, 5 s timeout, 1 retry).
- **Timeouts:** every call has a 30 s per-attempt timeout (none before), and `rbac.access.*` has 5 s. Timeouts throw
  `WardenAuthTimeoutError` and are never retried.

### Added
- `rbac.auditEvents.create()` / `createBulk()` — write application audit events (`app.*`) into the signed audit log.
  Automatic `Idempotency-Key` (UUID per call, reused on retries) or your own natural key, `replayed` from
  `Idempotent-Replayed`, client-side pre-validation that is never stricter than the server, and a narrow retry policy
  (429 rate limit and 503 only; 503 only when a key is sent). Each event costs 1 operation. Server-side only.
- `validateAuditEvents()`, `auditMetadataBytes()`, `generateIdempotencyKey()` and the audit limit constants
  (`AUDIT_EVENT_TYPE_MAX_LENGTH`, `AUDIT_EVENT_METADATA_MAX_BYTES`, `AUDIT_EVENTS_BULK_MAX`, `AUDIT_EVENTS_BODY_MAX_BYTES`,
  `SENSITIVE_METADATA_KEY_PATTERN`, `IDEMPOTENCY_KEY_PATTERN`, …)
- `audit.list()` filters `eventType` (exact), `eventTypePrefix` and `origin` (`system` | `customer`); `AuditLogItem`
  gains optional `origin`, `actorAsserted`, `reportedBy`, `reportedByType`, `occurredAt`; `AuditEventOrigin` type
- Ingest types and Zod schemas: `CustomAuditEventInput`, `CustomAuditEventBulkInput`, `AuditIngestAccepted`,
  `AuditIngestBulkAccepted`, `CreateAuditEventResult`, `CreateAuditEventsBulkResult`, `AuditEventRequestOptions`,
  `AuditEventErrorCode`, `RuntimeApiErrorBody`
- `WardenAuthTimeoutError` (per-attempt timeout) and `WardenAuthValidationError` (local pre-validation)
- `WardenAuthApiError` gains `code`, `requestId`, `errors`, `retryAfterMs` and `headers`
- `isRateLimited()`, `isQuotaExceeded()`, `isOveragePaused()`, `parseRetryAfter()`
- Client config `timeoutMs`, `retries`, `retryBaseDelayMs` and `access: { timeoutMs, retries }`; `RequestOptions`
  gains `timeoutMs` and `retries`; `HttpClient` takes an optional `HttpClientOptions`
- Every `rbac.access.*` method takes an optional trailing `opts` (`signal`, `timeoutMs`, `retries`, `retry`);
  `permissions.list()` takes `RequestOptions`
- `rbac.billing` and `rbac.dashboard` are now available on the client
- Billing "operations" fields: `OverageStatus.includedOperations`, `currentMonthOperations`, `overageOperations`,
  `nextPauseAtOperations`; `GrantOverageConsentResult.nextPauseAtOperations`; `DashboardStats.organization.includedOperations`
  (taken from the server when sent, otherwise filled from the `*Checks` fields)
- `BulkCreateResult` type
- `TeamMembersResource.resendInvite()` — resend a pending invitation's email (at most 5 sends, 10 minutes apart)
- `TeamMemberItem` — `inviteSentAt`, `inviteSendCount`, `inviteEmailFailed` for pending invitations

### Changed
- Every call now has a 30 s per-attempt timeout (before: none). `timeoutMs: 0` restores the old behavior
- `rbac.access.*` defaults to a 5 s timeout and 1 retry (before: no timeout, 3 retries). Client-wide `timeoutMs` /
  `retries` apply to access calls too. Precedence: per-call > `access` config > client-wide > access defaults
- `rbac.access.*` retry waits are capped at 2 s each and 3 s in total. A larger `Retry-After` fails the call at once
- Retry backoff now has equal jitter (50–100 % of each exponential step)
- `timeoutMs` of `0`, `Infinity` or more than 2^31 − 1 ms means no timeout. Negative or NaN values throw `RangeError`
- With a timeout configured (the default), `fetch` receives a per-attempt `AbortSignal` linked to the caller's
  `signal`, not the caller's object itself. Fetch mocks or interceptors that compare `init.signal` will see this
- The new `*Operations` response fields are optional in the TypeScript types (the SDK always fills them), so
  objects typed against the 0.2.x interfaces still compile
- `permissions.bulkCreate()` / `roles.bulkCreate()` are retried only on 429 rate limits, never on 5xx (they are
  not idempotent)
- `Retry-After` is honored (delta seconds, epoch second or HTTP date), capped at 30 s; backoff sleeps stop when the
  caller's `signal` aborts
- Quota (`QUOTA_EXCEEDED_ERROR`) and overage-pause (`OVERAGE_PAUSED_ERROR`) 429s are no longer retried by any method
- Timeouts are never retried (metered calls may already have been counted)
- Non-JSON bodies (error or success, e.g. an HTML gateway page) no longer throw `SyntaxError`. On an error status,
  the raw text is the error `body` and the normal retry rules apply. On a 2xx, the call resolves to the text
- The summed retry waits of one call are capped at 30 s (`RetryConfig.maxTotalDelayMs`, also settable per call
  through `retry: { maxTotalDelayMs }`)
- Invitations are no longer accepted automatically at sign-in; the invitee accepts them in the dashboard
- `AuditResource.export()` — the bulk export endpoint is temporarily disabled and answers `503`

### Fixed
- `permissions.bulkCreate()` and `roles.bulkCreate()` sent `{ permissions: [...] }` / `{ roles: [...] }` and always
  failed with 400; they now send the bare array the API expects and return `{ message, count }` instead of `void`
- `BillingResource` and `DashboardResource` called `/v1/billing/*` and `/v1/scope/{id}/stats|workspace-usage|anomaly`;
  they now call the real `/v1/admin/billing/*` and `/v1/admin/scope/{id}/*` routes
- README examples that did not compile (request timeouts, retry options, API keys, scopes, session tokens, agent,
  consent, team members, SoD, MCP servers, Zod schemas); every TypeScript example now type-checks
- `npm test` now runs every test file (the glob only matched `test/resources/*` before)
- `generateIdempotencyKey()` no longer contains a statically resolvable `require('node:crypto')`, so the SDK still
  bundles for browser and edge targets (checked by an esbuild `--platform=browser` test)

### Deprecated
- `OverageStatus.includedChecks`, `currentMonthChecks`, `overageChecks`, `nextPauseAtChecks`,
  `GrantOverageConsentResult.nextPauseAtChecks` and `DashboardStats.organization.includedChecks` — use the
  `*Operations` fields; the billable unit was renamed to operations. Dashboard `usage.checks*` and workspace-usage
  `checks*` count access decisions and are not deprecated

## [0.2.1] - 2026-09-01

- Version bump; see the git history for details.

## [0.2.0] - 2026-06-26

### Added
- `TierPolicyResource` — `get()`, `update()` for per-scope agent tool trust-tier policy (`allow` / `approve` / `deny`)
- `AccessResource` — `issueReceipt()`, `verifyReceipt()` for HMAC-signed permission receipts (non-repudiation)
- `SessionTokensResource` — `mintWithIntent()`, `verifyIntentCall()`, `revoke()` for intent-bound tokens and runtime HITL
- `OrganizationResource` — `get()`, `update()`, `delete()` for org CRUD
- `ApiKeysResource` — `rotate()`, `revealRotation()`, `updateAutoRotation()` for key lifecycle
- `AuditResource` — `export()` with CSV/JSON format support
- `AccessResource` — `simulate()` for hypothetical permission/role evaluation
- `DashboardResource` — `getStats()` for scope-level metrics and usage
- `SessionTokensResource` — `mint()` for short-lived bearer tokens with permission downscoping
- `TeamMembersResource` — `add()`, `list()`, `remove()` for scope-level team management
- `HttpClient.getRawText()` — for non-JSON responses (CSV exports)

### Changed
- HTTP keep-alive — the client now installs a tuned Node keep-alive dispatcher (longer keep-alive timeout, larger connection pool) so concurrent calls reuse warm TLS connections; a no-op on browser/edge runtimes

## [0.1.0] - Initial Release

### Added
- `AccessControlClient` with resource wrappers for:
  - `ScopesResource` — create, list, get, update, delete, apply manifest
  - `PermissionsResource` — create, bulk create, list, get, update, delete
  - `RolesResource` — create, bulk create, list, get, update, delete, clone
  - `AccessPoliciesResource` — create, list, get, update, delete, list by subject
  - `ApiKeysResource` — create, list, get, delete
  - `WebhooksResource` — create, list, get, update, delete, test, list deliveries
  - `AccessResource` — check access, bulk check, list permissions, list roles
  - `AuditResource` — list audit events
  - `ResourceTypesResource` — create, list, get, delete
  - `OrganizationResource` — IP allowlist, SSO test
- CLI tool (`ec-access-control`) with YAML manifest support
- HTTP client with API key authentication
- Full TypeScript types for all API resources

### Known Gaps
- SSO configuration endpoints not yet wrapped
- Billing/subscription endpoints not yet wrapped
- Import/export endpoints not yet wrapped
- SoD constraint endpoints not yet wrapped
