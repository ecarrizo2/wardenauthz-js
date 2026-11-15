# WardenAuth TypeScript SDK

[![CI](https://github.com/ecarrizo2/wardenauthz-js/actions/workflows/ci.yml/badge.svg)](https://github.com/ecarrizo2/wardenauthz-js/actions/workflows/ci.yml) [![npm](https://img.shields.io/npm/v/@ecarrizo2/wardenauthz-js)](https://www.npmjs.com/package/@ecarrizo2/wardenauthz-js) [![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

Official TypeScript/JavaScript client for [WardenAuth](https://wardenauthz.com): authorization for your users and your AI agents. Roles, permissions and tenants through one API, with the reason behind every decision.

## Installation

```bash
npm install @ecarrizo2/wardenauthz-js
```

## Quick Start

```typescript
import { WardenAuthClient } from '@ecarrizo2/wardenauthz-js'

const rbac = new WardenAuthClient({
  apiUrl: 'https://api.wardenauthz.com',
  apiKey: process.env.WARDENAUTHZ_API_KEY!,
})

const { allowed } = await rbac.access.hasAccess({
  subjectId: 'user-123',
  scopeId: 'workspace-abc',
  resource: 'documents',
  action: 'read',
})

if (!allowed) {
  throw new Error('Forbidden')
}
```

## CLI Usage

The package ships with an `ec-warden-auth` CLI for declarative authorization manifests:

```bash
ec-warden-auth apply \
  --scope-id workspace-abc \
  --file ./authorization-manifest.yaml \
  --dry-run \
  --idempotency-key deploy-2026-08-10
```

Alternative command form:

```bash
ec-warden-auth manifest apply --scope-id workspace-abc --file ./manifest.json
```

Supports JSON and YAML manifests. Auto-detects format by file extension (`--format json|yaml` for explicit).

## Resources

### `rbac.access` — Access Evaluation

```typescript
// Single check
const { allowed } = await rbac.access.hasAccess({
  subjectId: 'user-123', scopeId: 'workspace-abc',
  resource: 'documents', action: 'read',
})

// M2M self-check — the authenticated API key is the subject (no subjectId)
const { allowed: selfAllowed } = await rbac.access.hasAccessSelf({
  scopeId: 'workspace-abc', resource: 'orders', action: 'find-by-id',
})

// Bulk check
const results = await rbac.access.hasAccessBulk([
  { subjectId: 'user-123', scopeId: 'workspace-abc', resource: 'documents', action: 'read' },
  { subjectId: 'user-123', scopeId: 'workspace-abc', resource: 'documents', action: 'write' },
])

// List effective permissions for a subject
const { permissions } = await rbac.access.listPermissions({
  subjectId: 'user-123', scopeId: 'workspace-abc',
})

// List effective roles for a subject
const { roles } = await rbac.access.listRoles({
  subjectId: 'user-123', scopeId: 'workspace-abc',
})

// Simulate access (what-if analysis)
const simResult = await rbac.access.simulate({
  subjectId: 'user-123', scopeId: 'ws-1',
  checks: [{ resource: 'documents', action: 'delete' }],
  permissions: [{ id: 'documents:read', resource: 'documents', action: 'read', effect: 'allow' }],
  roles: [], subjectRoleIds: [],
})

// Permission receipts — portable, HMAC-signed proof of a decision (non-repudiation)
const { receipt, decision } = await rbac.access.issueReceipt({
  subjectId: 'user-123', resource: 'documents', action: 'read',
})
const { valid, claims, reason } = await rbac.access.verifyReceipt({ receipt })
```

### `rbac.permissions` — Permission Management

```typescript
// Create
await rbac.permissions.create('workspace-abc', {
  id: 'documents:read', resource: 'documents', action: 'read', effect: 'allow',
  name: 'Read Documents', description: 'Can view documents',
})

// List with cursor pagination
const { items, nextToken } = await rbac.permissions.list('workspace-abc', { limit: 50 })
const page2 = await rbac.permissions.list('workspace-abc', { limit: 50, nextToken })

// Get by ID
const perm = await rbac.permissions.getById('workspace-abc', 'documents:read')

// Bulk create (seeding, 1–100 per call) → { message, count }
const { count } = await rbac.permissions.bulkCreate('workspace-abc', [
  { id: 'documents:read', resource: 'documents', action: 'read', effect: 'allow', name: 'Read Documents' },
  { id: 'documents:write', resource: 'documents', action: 'write', effect: 'allow', name: 'Write Documents' },
])

// Update
await rbac.permissions.update('workspace-abc', 'documents:read', { name: 'View Documents' })

// Delete
await rbac.permissions.delete('workspace-abc', 'documents:read')
```

### `rbac.roles` — Role Management

```typescript
// Create a role
await rbac.roles.create('workspace-abc', {
  id: 'editor', name: 'Editor',
  permissionIds: ['documents:read', 'documents:write'],
})

// List roles
const { items } = await rbac.roles.list('workspace-abc', { limit: 20 })

// Get by ID
const role = await rbac.roles.getById('workspace-abc', 'editor')

// Update (name and the full permission list are required)
await rbac.roles.update('workspace-abc', 'editor', {
  name: 'Editor',
  permissionIds: ['documents:read'],
})

// Delete
await rbac.roles.delete('workspace-abc', 'editor')
```

### `rbac.accessPolicies` — Policy Assignment

```typescript
// Assign roles/permissions to a subject
const policy = await rbac.accessPolicies.create('workspace-abc', {
  subjectId: 'user-123',
  roleIds: ['editor'],
  permissionIds: ['billing:read'], // optional direct permissions
  expiresAt: '2026-12-31T23:59:59Z', // optional expiry
})

// List by scope
const items = await rbac.accessPolicies.listByScope('workspace-abc')

// List by subject
const policies = await rbac.accessPolicies.listBySubject('workspace-abc', 'user-123')

// Update
await rbac.accessPolicies.update('workspace-abc', policyId, { roleIds: ['viewer'] })

// Revoke
await rbac.accessPolicies.delete('workspace-abc', policyId)
```

### `rbac.scopes` — Scope Management

```typescript
// Create a workspace under an org (the server assigns the id)
const created = await rbac.scopes.create({
  name: 'Acme Corp',
  type: 'workspace', parentId: 'org-xyz',
})

// List
const { items } = await rbac.scopes.list({ type: 'workspace', limit: 20 })

// Get by ID
const scope = await rbac.scopes.getById('workspace-abc')

// Update
await rbac.scopes.update('workspace-abc', { id: 'workspace-abc', name: 'Acme Corp v2' })

// Delete
await rbac.scopes.delete('workspace-abc')

// Apply declarative manifest (create and delete modes)
const result = await rbac.scopes.applyManifest('workspace-abc', {
  serialization: 'yaml',
  manifest: {
    apiVersion: 'access-control.barksoft/v1alpha1',
    kind: 'AuthorizationManifest',
    spec: {
      mode: 'authoritative',
      deletionPolicy: 'delete-missing',
      permissions: [
        { id: 'documents:read', name: 'Read Documents', resource: 'documents', action: 'read', effect: 'allow' },
      ],
      roles: [
        { id: 'viewer', name: 'Viewer', permissionIds: ['documents:read'] },
      ],
      accessPolicies: [
        { subjectId: 'user-1', roleIds: ['viewer'] },
      ],
    },
  },
})
// result: { scopeId, dryRun, manifestHash, summary: { totalPlanned, applied, planned, failed }, operations }
```

### `rbac.apiKeys` — API Key Management

```typescript
// Create (the second argument is the key type: 'management' or 'application')
const { rawKey, keyId } = await rbac.apiKeys.create('workspace-abc', 'management', {
  name: 'Production key',
})

// List keys (masked)
const keys = await rbac.apiKeys.list('workspace-abc', 'management')

// Rotate
await rbac.apiKeys.rotate('workspace-abc', 'management', keyId)

// Delete (revoke)
await rbac.apiKeys.delete('workspace-abc', 'management', keyId)
```

### `rbac.webhooks` — Webhook Endpoints

```typescript
// Create
const { secret, id } = await rbac.webhooks.create('workspace-abc', {
  url: 'https://your-app.com/webhooks/rbac',
  events: ['permission.created', 'role.updated', 'access-policy.created'],
  active: true,
})

// List
const { items } = await rbac.webhooks.list('workspace-abc')

// Update
await rbac.webhooks.update('workspace-abc', id, { events: ['access-policy.deleted'] })

// Send a test delivery
await rbac.webhooks.test('workspace-abc', id)

// List delivery history
const deliveries = await rbac.webhooks.listDeliveries('workspace-abc', id)

// Delete
await rbac.webhooks.delete('workspace-abc', id)
```

### `rbac.resourceTypes` — Resource Catalog

```typescript
// Define a resource type
await rbac.resourceTypes.create('workspace-abc', {
  id: 'documents', name: 'Documents', description: 'User-created documents',
})

// List resource types
const { items } = await rbac.resourceTypes.list('workspace-abc')

// Delete
await rbac.resourceTypes.delete('workspace-abc', 'documents')
```

### `rbac.tuples` — Relationship Tuples

```typescript
// Write relationship tuples (creates and deletes)
const { written, deleted } = await rbac.tuples.write('scope-1', {
  writes: [
    { subject: 'alice', relation: 'editor', object: 'document:123' },
    { subject: 'bob', relation: 'viewer', object: 'document:123' },
  ],
  deletes: [{ subject: 'charlie', relation: 'viewer', object: 'document:123' }],
})

// List tuples for a subject
const { tuples } = await rbac.tuples.list('scope-1', 'alice')

// List subjects with access to a resource
const { tuples: subjects } = await rbac.tuples.listByResource('scope-1', 'document', '123')
```

### `rbac.audit` — Audit Logs

```typescript
// Paginate through audit events (limit 1–100, default 100)
const { items, nextToken } = await rbac.audit.list('workspace-abc', { limit: 50 })

// Only your application events for documents (see rbac.auditEvents below)
const { items: docEvents } = await rbac.audit.list('workspace-abc', {
  origin: 'customer',                // 'system' | 'customer'
  eventTypePrefix: 'app.document.',  // or eventType: 'app.document.published' (exact)
})
for (const e of docEvents) {
  // origin, actorAsserted, reportedBy, reportedByType and occurredAt are set on newer servers
  console.log(e.timestamp, e.eventType, e.actor, e.actorAsserted ? `(reported by ${e.reportedBy})` : '')
}

// Export audit events (CSV or JSON). The export endpoint currently answers 503 while it is rebuilt;
// CSV rows end with origin, actorAsserted, reportedBy, occurredAt.
const csv = await rbac.audit.export({
  scopeId: 'workspace-abc', format: 'csv',
  eventTypes: ['permission.created', 'role.updated'],
  startDate: '2026-01-01', endDate: '2026-06-01',
})

// Verify HMAC signatures for tamper detection (SOC2)
const result = await rbac.audit.verify({
  scopeId: 'workspace-abc',
  startDate: '2026-01-01', endDate: '2026-06-01',
})
```

### `rbac.auditEvents` — Application audit events

Write your own application events into the same signed, tamper-evident audit log WardenAuth uses for
its own events. They are queryable with `rbac.audit.list()` (`origin: 'customer'`) and verifiable with
`rbac.audit.verify()`.

```typescript
// One event
const res = await rbac.auditEvents.create('workspace-abc', {
  eventType: 'app.document.published',
  resourceType: 'document', resourceId: 'doc_8f2c1',
  actor: { id: 'editor_17', type: 'user' },
  metadata: { fromStatus: 'draft', toStatus: 'published', revision: 12 },
})
// res.id, res.actorAsserted === true, res.redactedKeys, res.replayed, res.idempotencyKey

// 1–100 events, atomic. A natural key makes re-running after a crash safe: the server replays the original 202.
await rbac.auditEvents.createBulk('workspace-abc', events, { idempotencyKey: `publish-batch-${batchId}` })
```

- **Event types:** `app.<entity>.<verb>[.…]` — 3–6 lowercase segments (`a–z`, `0–9`, `_`, `-`, each starting
  with a letter), at most 128 characters. Anything outside `app.` is reserved (`RESERVED_AUDIT_EVENT_TYPE`).
- **Limits:** 100 events and 1 MiB per request; metadata ≤ 8 KiB of JSON after redaction; the whole event ≤ 12 KiB;
  `occurredAt` (string or `Date`) within 7 days in the past and 5 minutes in the future (server clock).
- **Redaction:** values under sensitive keys (`password`, `secret`, `token`, `authorization`, `cookie`,
  `credential`, `apiKey`, `privateKey`, `session`, …) are replaced with `"[REDACTED]"`; the response lists them in `redactedKeys`.
- **Provenance:** with `actor`, the record stores your asserted actor (`actorAsserted: true`) and who reported it
  (`reportedBy`, the calling key). Without `actor`, the calling principal is the actor.
- **202 = queued:** the event is accepted and signed asynchronously; it shows up in `audit.list()` shortly after.
- **Idempotency:** the SDK sends an `Idempotency-Key` on every call (a UUID per call, reused on every retry).
  Pass your own string for a natural key, or `idempotencyKey: false` to send none. Keys are kept 24 h per
  scope and principal. A replay returns the original response with `replayed: true` and is not billed.
- **Retries:** only 429 rate limits and 503 `AUDIT_INGEST_UNAVAILABLE` are retried (honoring `Retry-After`), with the
  same key and body. Without a key a 503 is not retried (some events may already be queued). Quota and overage-pause
  429s, other 4xx/5xx, network errors and timeouts are never retried; the thrown error carries `idempotencyKey`, so you
  can retry by hand safely.
- **Pre-validation:** the SDK checks the event-type grammar, metadata size, event count and body size before sending
  and throws `WardenAuthValidationError` (no request is made). It is never stricter than the server; pass
  `validate: false` to skip it. `validateAuditEvents(events, { bulk })` is exported for form checks.
- **Keys:** needs `audit:write` — a **management** key with the `audit-writer` (or `platform-admin`) role.
  Application keys cannot write audit events.
- **Metering:** each event counts as **1 operation**; bulk counts 1 per event; replays are free.
- **Server-side only:** the API's CORS policy does not allow the `Idempotency-Key` header, and a management key must
  never ship to a browser anyway.

| Status | `code` | Meaning | Retried by the SDK |
| ------ | ------ | ------- | ------------------ |
| 400 | `INVALID_AUDIT_EVENT` | Event failed validation; `err.errors[]` has indexed fields (`events[3].metadata`) | No |
| 400 | `RESERVED_AUDIT_EVENT_TYPE` | Event type outside `app.` | No |
| 400 | `INVALID_IDEMPOTENCY_KEY` | Key is not 1–255 of `A–Z a–z 0–9 _ - : .` | No |
| 403 | — | Key lacks `audit:write` | No |
| 409 | `IDEMPOTENCY_KEY_IN_USE` | A request with this key is still in flight; retry later with the same key | No |
| 413 | `PAYLOAD_TOO_LARGE` | Body over 1 MiB | No |
| 422 | `IDEMPOTENCY_KEY_REUSED` | Same key, different body | No |
| 429 | `RATE_LIMIT_EXCEEDED_ERROR` | Rate limited | Yes |
| 429 | `QUOTA_EXCEEDED_ERROR` / `OVERAGE_PAUSED_ERROR` | Monthly quota used up / overage paused | No |
| 503 | `AUDIT_INGEST_UNAVAILABLE` | Queue unavailable; some events may be queued | Yes, only with a key |

### `rbac.sessionTokens` — Session Tokens

```typescript
// Mint a short-lived session token for the calling principal (optionally downscoped)
const { token, expiresAt } = await rbac.sessionTokens.mint({
  ttlSeconds: 900, permissionIds: ['documents_read'],
})

// Mint with intent (bound to one MCP server and a set of tools)
const intentResult = await rbac.sessionTokens.mintWithIntent({
  intent: { serverKey: 'docs-mcp', tools: ['documents.read'] },
})

// Verify an intent call
await rbac.sessionTokens.verifyIntentCall({ token: '...', tool: 'documents.read' })

// Revoke
await rbac.sessionTokens.revoke('jti-123')
```

### `rbac.sodConstraints` — Separation of Duties

```typescript
// Create constraint
await rbac.sodConstraints.create('workspace-abc', {
  id: 'approver-submitter',
  roleIdA: 'approver', roleIdB: 'submitter',
  description: 'Approver cannot be Submitter',
})

// List
const constraints = await rbac.sodConstraints.list('workspace-abc')

// Delete
await rbac.sodConstraints.delete('workspace-abc', 'approver-submitter')
```

### `rbac.teamMembers` — Team Management

```typescript
// Add a member
await rbac.teamMembers.add('workspace-abc', {
  subjectId: 'user-456', roleIds: ['admin'],
})

// List members
const members = await rbac.teamMembers.list('workspace-abc')

// Remove
await rbac.teamMembers.remove('workspace-abc', 'user-456')
```

### `rbac.mcpServers` — MCP Integrations

```typescript
// Create an MCP server integration
await rbac.mcpServers.create('workspace-abc', {
  id: 'claude-internal', name: 'Claude Internal Tools', provider: 'custom',
})

// List
const servers = await rbac.mcpServers.list('workspace-abc')

// Get by ID
const server = await rbac.mcpServers.getById('workspace-abc', 'claude-internal')

// Update
await rbac.mcpServers.update('workspace-abc', 'claude-internal', { name: 'Updated Name' })

// Delete
await rbac.mcpServers.delete('workspace-abc', 'claude-internal')
```

### `rbac.consent` — MCP Consent & Approvals

```typescript
// List servers requiring consent
const servers = await rbac.consent.getServers('workspace-abc')

// Get consent context for a server
const ctx = await rbac.consent.getContext('server-key', 'workspace-abc')

// Get full portal context (all servers with access-aware tool views)
const portalContext = await rbac.consent.getPortalContext('workspace-abc')

// Grant consent
await rbac.consent.grant({ authRequestId: 'req-1', servers: [{ serverKey: 'sk', tier: 'medium' }] })

// Deny
await rbac.consent.deny('req-1')

// List active grants
const grants = await rbac.consent.listGrants()

// Revoke a grant
await rbac.consent.revokeGrant('grant-1')

// List pending approvals
const approvals = await rbac.consent.listApprovals()

// Approve/deny an approval with optional reason
await rbac.consent.approveApproval('id-1', 'Approved by admin')
await rbac.consent.denyApproval('id-2', 'Policy violation')

// Approval history
const history = await rbac.consent.listApprovalHistory()

// Push notification support
const { enabled, publicKey } = await rbac.consent.getPushPublicKey()
await rbac.consent.subscribePush({ endpoint: '...', keys: { p256dh: '...', auth: '...' } })
await rbac.consent.unsubscribePush('endpoint-url')

// Velocity config
const config = await rbac.consent.getVelocityConfig()
await rbac.consent.updateVelocityConfig({ enabled: true, perGrantPerMinute: 10 })

// User assignments
const assignments = await rbac.consent.listAssignments('ws-1', 'user-1')
await rbac.consent.setAssignment('ws-1', 'user-1', 'server-key', 'medium', { tool: ['read'] })
await rbac.consent.deleteAssignment('ws-1', 'user-1', 'server-key')
```

### `rbac.agent` — Agent Identity & Access

```typescript
// Identify an agent acting for a user, bound to an intent (server + tools)
const { token: identityToken } = await rbac.agent.identify('ws-1', {
  delegatingUserId: 'user-123',
  intent: { serverKey: 'docs-mcp', tools: ['documents.read'] },
})

// Check a tool call against that identity
const { allowed } = await rbac.agent.check('ws-1', { identityToken, tool: 'documents.read' })
```

## Error Handling

```typescript
import {
  WardenAuthApiError,
  WardenAuthRetryError,
  WardenAuthTimeoutError,
  WardenAuthValidationError,
  isQuotaExceeded,
  isOveragePaused,
} from '@ecarrizo2/wardenauthz-js'

try {
  await rbac.permissions.getById('workspace-abc', 'unknown')
} catch (err) {
  if (err instanceof WardenAuthTimeoutError) {
    console.error(`No response within ${err.timeoutMs} ms`)
  } else if (err instanceof WardenAuthValidationError) {
    console.error(`Rejected before sending (${err.code}):`, err.violations)
  } else if (isQuotaExceeded(err) || isOveragePaused(err)) {
    console.error('Usage limit reached: upgrade or grant overage consent')
  } else if (err instanceof WardenAuthRetryError) {
    console.error(`Request failed after ${err.attempts} attempts`)
  } else if (err instanceof WardenAuthApiError) {
    console.error(`API error ${err.status} ${err.code ?? ''} (request ${err.requestId}):`, err.errors ?? err.body)
  }
}
```

### Error Classes

| Class                       | Name                          | Properties |
| --------------------------- | ----------------------------- | ---------- |
| `WardenAuthApiError`        | `'WardenAuthApiError'`        | `status`, `body`, `message`, `code?`, `requestId?`, `errors?`, `retryAfterMs?`, `headers?` |
| `WardenAuthRetryError`      | `'WardenAuthRetryError'`      | same as above, plus `attempts` |
| `WardenAuthTimeoutError`    | `'WardenAuthTimeoutError'`    | `timeoutMs`, `attempts`, `idempotencyKey?` |
| `WardenAuthValidationError` | `'WardenAuthValidationError'` | `code`, `violations` (`{ field, message }[]`) |

`WardenAuthRetryError` extends `WardenAuthApiError`, so `instanceof WardenAuthApiError` matches both.
`WardenAuthTimeoutError` (no HTTP status) and `WardenAuthValidationError` (local pre-validation, no request
sent) are not API errors. `code` is the API's machine-readable code; `errors` lists field-level problems.

Helpers: `isRateLimited(err)`, `isQuotaExceeded(err)` and `isOveragePaused(err)` classify 429s. They match the wire
codes (`RATE_LIMIT_EXCEEDED_ERROR`, `QUOTA_EXCEEDED_ERROR`, `OVERAGE_PAUSED_ERROR`) and the unsuffixed spellings.
Older servers return a plain 500 for an overage pause, which cannot be told apart.

## Retry Behavior

All HTTP methods automatically retry on transient errors with exponential backoff and jitter (about
0.5–1 s, 1–2 s, 2–4 s by default). A `Retry-After` header is honored: the SDK waits `max(Retry-After, backoff)`,
capped at 30 s (delta seconds, an epoch second or an HTTP date are all understood). All retry waits of one call
add up to at most 30 s (`retry: { maxTotalDelayMs }` changes this per call).

`rbac.access.*` keeps a tighter budget, because access checks sit on hot paths. One retry wait is at most
2 s, and if `Retry-After` asks for more, the call fails at once with the 429. All retry waits of one call add up
to at most 3 s. With the defaults (5 s timeout, 1 retry), the worst case is about 12 s.

`permissions.bulkCreate()` and `roles.bulkCreate()` are not idempotent (the server writes items without a
transaction). They are retried only on 429 rate limits, never on 5xx.

### Retryable Status Codes

| Status | Meaning              |
| ------ | -------------------- |
| 429    | Rate limited (`RATE_LIMIT_EXCEEDED_ERROR`) — **not** quota (`QUOTA_EXCEEDED_ERROR`) or overage pause (`OVERAGE_PAUSED_ERROR`) |
| 500    | Internal server error|
| 502    | Bad gateway          |
| 503    | Service unavailable  |
| 504    | Gateway timeout      |

Non-retryable status codes (400, 401, 403, 404, etc.) throw immediately. Quota and overage-pause 429s are
never retried: they cannot succeed until someone upgrades or grants consent. Timeouts and network errors are
not retried either (access checks and audit events are metered; the server may have counted the attempt).

`rbac.auditEvents` has its own, narrower policy: 429 rate limits and 503 only, with the same `Idempotency-Key`
(see [`rbac.auditEvents`](#rbacauditevents--application-audit-events)).

### Configuration

```typescript
// Client-wide (defaults shown)
const client = new WardenAuthClient({
  apiUrl: 'https://api.wardenauthz.com',
  apiKey: process.env.WARDENAUTHZ_API_KEY!,
  timeoutMs: 30_000,      // per attempt, every call; 0 = no timeout
  retries: 3,             // every call
  retryBaseDelayMs: 1000,
  access: { timeoutMs: 5_000, retries: 1 }, // overrides for rbac.access.* (metered access checks)
})

// Per-request: customize retry
await rbac.permissions.list('workspace-abc', {}, {
  retry: { maxRetries: 5, baseDelayMs: 2000 }, // 5 retries, 2s initial delay
})

// Per-request: disable retry entirely
await rbac.permissions.list('workspace-abc', {}, {
  retry: false,
})

// Per-request: access-check timeout and retries
await rbac.access.hasAccess(
  { subjectId: 'user-123', scopeId: 'workspace-abc', resource: 'documents', action: 'read' },
  { timeoutMs: 2_000, retries: 0 }
)
```

Precedence: per-call `retry` > per-call `retries` / `timeoutMs` > `access` overrides > client-wide `retries` /
`timeoutMs` > defaults (access calls: 5 s / 1 retry). So `retries: 0` on the client also disables access-check
retries, unless `access.retries` says otherwise.

`timeoutMs: 0` or `Infinity` means no timeout (values above 2^31 − 1 ms are treated the same). Negative values throw
`RangeError`.

## Advanced Configuration

### Request Timeouts

Every attempt has a timeout (30 s by default, 5 s for `rbac.access.*`). It covers the whole response,
including the body. When it expires the SDK throws `WardenAuthTimeoutError` and does not retry.

```typescript
import { WardenAuthTimeoutError } from '@ecarrizo2/wardenauthz-js'

try {
  const { allowed } = await rbac.access.hasAccess(
    { subjectId: 'user-123', scopeId: 'workspace-abc', resource: 'documents', action: 'read' },
    { timeoutMs: 2_000 }
  )
} catch (err) {
  if (err instanceof WardenAuthTimeoutError) {
    console.error(`Access check timed out after ${err.timeoutMs} ms`)
  }
}

await rbac.permissions.list('workspace-abc', {}, { timeoutMs: 10_000 })
```

You can still cancel a call with your own `AbortSignal`. A cancelled call rejects with the native `AbortError`:

```typescript
// Built-in helper: aborts after 5 s
const controller = rbac.createAbortController(5000)
await rbac.access.hasAccess(
  { subjectId: 'user-123', scopeId: 'workspace-abc', resource: 'documents', action: 'read' },
  { signal: controller.signal }
)

// Your own AbortController
const custom = new AbortController()
setTimeout(() => custom.abort(), 2000)
try {
  await rbac.permissions.list('workspace-abc', {}, { signal: custom.signal })
} catch (err) {
  if (err instanceof Error && err.name === 'AbortError') console.error('Cancelled')
}
```

### Connection Keep-Alive

On Node.js runtimes the client installs a tuned global keep-alive dispatcher (60s keep-alive timeout, 128 connections) so repeated calls reuse warm TLS connections. This is a silent no-op in browser/edge runtimes. No configuration required.

### Zod Validation

The SDK exports a Zod schema next to each input type (`<TypeName>Schema`):

```typescript
import { HasAccessInputSchema, CustomAuditEventInputSchema } from '@ecarrizo2/wardenauthz-js'

const parsed = HasAccessInputSchema.parse({
  subjectId: 'user-123', scopeId: 'workspace-abc',
  resource: 'documents', action: 'read',
})
```

For example: `CreatePermissionInputSchema`, `UpdatePermissionInputSchema`, `CreateRoleInputSchema`, `UpdateRoleInputSchema`,
`CreateAccessPolicyInputSchema`, `HasAccessInputSchema`, `AccessCheckInputSchema`, `CreateScopeInputSchema`,
`CreateApiKeyInputSchema`, `CreateWebhookEndpointInputSchema`, `CustomAuditEventInputSchema`.

## TypeScript Types

```typescript
import type {
  WardenAuthClientConfig,
  PermissionItem,
  RoleItem,
  AccessPolicyItem,
  ScopeItem,
  ApiKeyItem,
  WebhookEndpointItem,
  AuditLogItem,
  ResourceTypeItem,
  HasAccessResult,
  PaginatedResult,
  Effect,          // 'allow' | 'deny'
  ScopeType,       // 'organization' | 'workspace' | 'application'
  ApiKeyType,      // 'management' | 'application'
  WebhookEventType,
  CustomAuditEventInput,
  CreateAuditEventResult,
  AuditEventOrigin,  // 'system' | 'customer'
  OverageStatus,
} from '@ecarrizo2/wardenauthz-js'
```

### Usage & billing

The billable unit is the **operation** (formerly "check"). Access checks and application audit events
each cost 1 operation.

```typescript
const status = await rbac.billing.getOverageStatus()
console.log(status.currentMonthOperations, '/', status.includedOperations, 'operations')

const stats = await rbac.dashboard.getStats('workspace-abc')
console.log(stats.organization?.includedOperations, stats.usage.checksToday)
```

- `includedOperations`, `currentMonthOperations`, `overageOperations` and `nextPauseAtOperations` are always set
  (the SDK fills them from the older `*Checks` fields when the server does not send them).
- The `*Checks` meter fields (`includedChecks`, `currentMonthChecks`, `overageChecks`, `nextPauseAtChecks`) still work
  but are deprecated.
- **Keys:** billing calls act on the organization of the calling key. Use a key issued at the organization (root)
  scope that has billing permissions (e.g. `overage:read`). A workspace-scoped key gets 403/404. The `dashboard`
  methods need `scope:read` on the target scope.
- The `*Operations` fields are optional in the TypeScript types, so objects typed against 0.2.x still compile.
  The SDK always fills them in responses.
- Dashboard `usage.checksToday` / `checksThisWeek` / `checksThisMonth` and workspace-usage `checks*` count access
  decisions (granted + denied). They are activity metrics, not the billing meter, and keep their names.

## Scope

The SDK calls the WardenAuth API with an API key (or a `getToken` function). It does not verify end-user
tokens (your users' JWTs or session cookies): do that with your identity provider or a JWT library, then pass
the subject id to `rbac.access.*`. `sessionTokens.verifyIntentCall()` and `access.verifyReceipt()` are
server-side verifications of WardenAuth-issued artifacts and are included.

## API Reference

Full API documentation: [https://wardenauthz.com/docs](https://wardenauthz.com/docs)

## License

[MIT](LICENSE) — Copyright (c) 2024 Barksoft
