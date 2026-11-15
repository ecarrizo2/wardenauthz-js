const test = require('node:test')
const assert = require('node:assert/strict')

const {
  HttpClient,
  WardenAuthApiError,
  WardenAuthRetryError,
  WardenAuthTimeoutError,
  WardenAuthValidationError,
} = require('../../dist/http-client.js')
const { AuditEventsResource } = require('../../dist/resources/audit-events.js')
const { validateAuditEvents } = require('../../dist/audit-event-validation.js')
const { WardenAuthClient } = require('../../dist/client.js')

const BASE_URL = 'https://api.wardenauthz.test'
const API_KEY = 'sk_test_abc123'
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const FAST = { retry: { baseDelayMs: 0 } }

const ACCEPTED = {
  id: 'evt_1',
  eventType: 'app.document.published',
  scopeId: 'ws-1',
  receivedAt: '2026-11-15T10:00:00.000Z',
  actor: 'editor_17',
  actorAsserted: true,
  reportedBy: 'key_1',
  redactedKeys: ['password'],
}

const BULK_ACCEPTED = {
  accepted: 2,
  receivedAt: '2026-11-15T10:00:00.000Z',
  events: [
    { index: 0, id: 'evt_1', eventType: 'app.document.published', actorAsserted: true, redactedKeys: [] },
    { index: 1, id: 'evt_2', eventType: 'app.document.archived', actorAsserted: false, redactedKeys: ['token'] },
  ],
}

function mockResponse(status, body, headers = {}) {
  const map = {}
  for (const [k, v] of Object.entries(headers)) map[k.toLowerCase()] = v
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: status >= 200 && status < 300 ? 'Accepted' : 'Error',
    text: async () => (body === undefined ? '' : typeof body === 'string' ? body : JSON.stringify(body)),
    headers: { get: (n) => map[n.toLowerCase()] ?? null },
  }
}

/** Fetch mock that returns the given responses in order (the last one repeats) and records calls. */
function sequence(...responses) {
  const calls = []
  const fn = async (url, init) => {
    calls.push({ url, init, body: init.body === undefined ? undefined : JSON.parse(init.body) })
    const r = responses[Math.min(calls.length - 1, responses.length - 1)]
    return typeof r === 'function' ? r() : r
  }
  fn.calls = calls
  return fn
}

function resource() {
  return new AuditEventsResource(new HttpClient(BASE_URL, API_KEY))
}

const EVENT = {
  eventType: 'app.document.published',
  resourceType: 'document',
  resourceId: 'doc_8f2c1',
  actor: { id: 'editor_17', type: 'user' },
  metadata: { fromStatus: 'draft', toStatus: 'published', revision: 12 },
}

let originalFetch
test.beforeEach(() => {
  originalFetch = globalThis.fetch
})
test.afterEach(() => {
  globalThis.fetch = originalFetch
})

// ── Requests ──

test('create POSTs the exact event to /v1/scope/{scopeId}/audit-events', async () => {
  const mock = sequence(mockResponse(202, ACCEPTED))
  globalThis.fetch = mock
  const res = await resource().create('ws-1', EVENT)
  assert.equal(mock.calls.length, 1)
  assert.equal(mock.calls[0].url, `${BASE_URL}/v1/scope/ws-1/audit-events`)
  assert.equal(mock.calls[0].init.method, 'POST')
  assert.deepEqual(mock.calls[0].body, EVENT)
  assert.equal(res.id, 'evt_1')
  assert.equal(res.actorAsserted, true)
  assert.deepEqual(res.redactedKeys, ['password'])
})

test('createBulk POSTs { events } to /audit-events/bulk and passes the body through', async () => {
  const mock = sequence(mockResponse(202, BULK_ACCEPTED))
  globalThis.fetch = mock
  const events = [EVENT, { eventType: 'app.document.archived' }]
  const res = await resource().createBulk('ws-1', events)
  assert.equal(mock.calls[0].url, `${BASE_URL}/v1/scope/ws-1/audit-events/bulk`)
  assert.deepEqual(mock.calls[0].body, { events })
  assert.equal(res.accepted, 2)
  assert.equal(res.events[1].index, 1)
  assert.deepEqual(res.events[1].redactedKeys, ['token'])
  assert.equal(res.events[1].actorAsserted, false)
})

test('occurredAt: Date is serialized as ISO', async () => {
  const mock = sequence(mockResponse(202, ACCEPTED))
  globalThis.fetch = mock
  const when = new Date('2026-11-15T09:59:58.123Z')
  await resource().create('ws-1', { eventType: 'app.doc.viewed', occurredAt: when })
  assert.equal(mock.calls[0].body.occurredAt, '2026-11-15T09:59:58.123Z')
})

test('createBulk serializes Date occurredAt per event', async () => {
  const mock = sequence(mockResponse(202, BULK_ACCEPTED))
  globalThis.fetch = mock
  await resource().createBulk('ws-1', [
    { eventType: 'app.doc.viewed', occurredAt: new Date('2026-11-15T00:00:00Z') },
    { eventType: 'app.doc.viewed', occurredAt: '2026-11-14T00:00:00Z' },
  ])
  assert.equal(mock.calls[0].body.events[0].occurredAt, '2026-11-15T00:00:00.000Z')
  assert.equal(mock.calls[0].body.events[1].occurredAt, '2026-11-14T00:00:00Z')
})

// ── Idempotency keys ──

test('auto key: a UUID Idempotency-Key header is sent and returned', async () => {
  const mock = sequence(mockResponse(202, ACCEPTED))
  globalThis.fetch = mock
  const res = await resource().create('ws-1', EVENT)
  const key = mock.calls[0].init.headers['Idempotency-Key']
  assert.match(key, UUID_RE)
  assert.equal(res.idempotencyKey, key)
})

test('auto key differs between calls', async () => {
  const mock = sequence(mockResponse(202, ACCEPTED))
  globalThis.fetch = mock
  await resource().create('ws-1', EVENT)
  await resource().create('ws-1', EVENT)
  assert.notEqual(mock.calls[0].init.headers['Idempotency-Key'], mock.calls[1].init.headers['Idempotency-Key'])
})

test('a given key is sent verbatim', async () => {
  const mock = sequence(mockResponse(202, BULK_ACCEPTED))
  globalThis.fetch = mock
  const res = await resource().createBulk('ws-1', [EVENT], { idempotencyKey: 'publish-batch-42:v1.0' })
  assert.equal(mock.calls[0].init.headers['Idempotency-Key'], 'publish-batch-42:v1.0')
  assert.equal(res.idempotencyKey, 'publish-batch-42:v1.0')
})

test('idempotencyKey: false sends no header and returns idempotencyKey null', async () => {
  const mock = sequence(mockResponse(202, ACCEPTED))
  globalThis.fetch = mock
  const res = await resource().create('ws-1', EVENT, { idempotencyKey: false })
  assert.equal(mock.calls[0].init.headers['Idempotency-Key'], undefined)
  assert.equal(res.idempotencyKey, null)
})

test('Idempotent-Replayed: true gives replayed: true; missing header gives false', async () => {
  globalThis.fetch = sequence(mockResponse(202, ACCEPTED, { 'Idempotent-Replayed': 'true' }))
  assert.equal((await resource().create('ws-1', EVENT)).replayed, true)
  globalThis.fetch = sequence(mockResponse(202, ACCEPTED))
  assert.equal((await resource().create('ws-1', EVENT)).replayed, false)
  globalThis.fetch = sequence(mockResponse(202, BULK_ACCEPTED, { 'idempotent-replayed': 'TRUE' }))
  assert.equal((await resource().createBulk('ws-1', [EVENT])).replayed, true)
})

// ── Retries ──

test('503 then 202: retried with the same key and the same body', async () => {
  const mock = sequence(
    mockResponse(503, { message: 'unavailable', code: 'AUDIT_INGEST_UNAVAILABLE' }, { 'Retry-After': '0' }),
    mockResponse(202, BULK_ACCEPTED)
  )
  globalThis.fetch = mock
  const res = await resource().createBulk('ws-1', [EVENT, EVENT], FAST)
  assert.equal(mock.calls.length, 2)
  const k1 = mock.calls[0].init.headers['Idempotency-Key']
  assert.match(k1, UUID_RE)
  assert.equal(mock.calls[1].init.headers['Idempotency-Key'], k1)
  assert.equal(mock.calls[1].init.body, mock.calls[0].init.body)
  assert.equal(res.idempotencyKey, k1)
})

test('429 rate limit (Retry-After: 0) then 202: retried with the same key', async () => {
  const mock = sequence(
    mockResponse(429, { message: 'slow down', code: 'RATE_LIMIT_EXCEEDED_ERROR' }, { 'Retry-After': '0' }),
    mockResponse(202, ACCEPTED)
  )
  globalThis.fetch = mock
  await resource().create('ws-1', EVENT, { ...FAST, idempotencyKey: 'k-1' })
  assert.equal(mock.calls.length, 2)
  assert.equal(mock.calls[1].init.headers['Idempotency-Key'], 'k-1')
})

test('429 rate limit without a key is still retried (admission rejects before queueing)', async () => {
  const mock = sequence(mockResponse(429, { code: 'RATE_LIMIT_EXCEEDED' }), mockResponse(202, ACCEPTED))
  globalThis.fetch = mock
  await resource().create('ws-1', EVENT, { ...FAST, idempotencyKey: false })
  assert.equal(mock.calls.length, 2)
})

const NOT_RETRIED = [
  [429, { code: 'QUOTA_EXCEEDED_ERROR', tier: 'free', monthlyLimit: 1000, currentCount: 1000 }],
  [429, { code: 'QUOTA_EXCEEDED' }],
  [429, { message: 'Monthly quota exceeded', monthlyLimit: 1000, currentCount: 1000 }],
  [429, { code: 'OVERAGE_PAUSED_ERROR', metadata: { consentStep: 1, includedChecks: 10, includedOperations: 10 } }],
  [429, { code: 'OVERAGE_PAUSED' }],
  [400, { message: 'bad', code: 'INVALID_AUDIT_EVENT', errors: [{ field: 'events[3].metadata', message: 'x' }] }],
  [400, { message: 'bad', code: 'RESERVED_AUDIT_EVENT_TYPE' }],
  [403, { message: 'forbidden' }],
  [409, { message: 'in use', code: 'IDEMPOTENCY_KEY_IN_USE' }],
  [413, { message: 'too large', code: 'PAYLOAD_TOO_LARGE' }],
  [422, { message: 'reused', code: 'IDEMPOTENCY_KEY_REUSED' }],
  [500, { message: 'Internal error' }],
  [502, '<html>Bad Gateway</html>'],
  [504, { message: 'Gateway timeout' }],
]

for (const [status, body] of NOT_RETRIED) {
  const label = typeof body === 'string' ? 'html' : body.code || Object.keys(body).join(',')
  test(`not retried: ${status} ${label}`, async () => {
    const mock = sequence(mockResponse(status, body))
    globalThis.fetch = mock
    await assert.rejects(
      () => resource().createBulk('ws-1', [EVENT], { ...FAST, idempotencyKey: 'key-1' }),
      (err) => {
        assert.ok(err instanceof WardenAuthApiError)
        assert.ok(!(err instanceof WardenAuthRetryError))
        assert.equal(err.status, status)
        if (typeof body === 'object' && body.code) assert.equal(err.code, body.code)
        assert.equal(err.idempotencyKey, 'key-1')
        return true
      }
    )
    assert.equal(mock.calls.length, 1)
  })
}

test('400 INVALID_AUDIT_EVENT exposes indexed errors[]', async () => {
  globalThis.fetch = sequence(
    mockResponse(400, {
      message: 'Invalid audit event',
      code: 'INVALID_AUDIT_EVENT',
      errors: [{ field: 'events[3].metadata', message: 'too deep' }],
      requestId: 'req-9',
    })
  )
  await assert.rejects(
    () => resource().createBulk('ws-1', [EVENT]),
    (err) =>
      err.code === 'INVALID_AUDIT_EVENT' && err.errors[0].field === 'events[3].metadata' && err.requestId === 'req-9'
  )
})

test('503 with idempotencyKey: false is not retried', async () => {
  const mock = sequence(mockResponse(503, { code: 'AUDIT_INGEST_UNAVAILABLE' }, { 'Retry-After': '0' }))
  globalThis.fetch = mock
  await assert.rejects(
    () => resource().createBulk('ws-1', [EVENT], { ...FAST, idempotencyKey: false }),
    (err) => err instanceof WardenAuthApiError && !(err instanceof WardenAuthRetryError) && err.status === 503
  )
  assert.equal(mock.calls.length, 1)
})

test('retries exhausted on 503: WardenAuthRetryError with attempts = retries + 1, same key every time', async () => {
  const mock = sequence(mockResponse(503, { code: 'AUDIT_INGEST_UNAVAILABLE' }, { 'Retry-After': '0' }))
  globalThis.fetch = mock
  await assert.rejects(
    () => resource().create('ws-1', EVENT, { ...FAST, retries: 2 }),
    (err) => {
      assert.ok(err instanceof WardenAuthRetryError)
      assert.equal(err.attempts, 3)
      assert.equal(err.code, 'AUDIT_INGEST_UNAVAILABLE')
      assert.match(err.idempotencyKey, UUID_RE)
      return true
    }
  )
  assert.equal(mock.calls.length, 3)
  const keys = new Set(mock.calls.map((c) => c.init.headers['Idempotency-Key']))
  assert.equal(keys.size, 1)
})

test('default audit retries are 3 (4 attempts)', async () => {
  const mock = sequence(mockResponse(503, { code: 'AUDIT_INGEST_UNAVAILABLE' }))
  globalThis.fetch = mock
  await assert.rejects(() => resource().create('ws-1', EVENT, FAST), (err) => err.attempts === 4)
  assert.equal(mock.calls.length, 4)
})

test('timeout: WardenAuthTimeoutError, 1 call (not retried), carries the key', async () => {
  let calls = 0
  globalThis.fetch = () => {
    calls++
    return new Promise(() => {})
  }
  await assert.rejects(
    () => resource().create('ws-1', EVENT, { ...FAST, timeoutMs: 20, idempotencyKey: 'k-timeout' }),
    (err) => {
      assert.ok(err instanceof WardenAuthTimeoutError)
      assert.equal(err.idempotencyKey, 'k-timeout')
      return true
    }
  )
  assert.equal(calls, 1)
})

test('network error: not retried, carries the key', async () => {
  let calls = 0
  globalThis.fetch = async () => {
    calls++
    throw new TypeError('fetch failed')
  }
  await assert.rejects(
    () => resource().create('ws-1', EVENT, { ...FAST, idempotencyKey: 'k-net' }),
    (err) => err instanceof TypeError && err.idempotencyKey === 'k-net'
  )
  assert.equal(calls, 1)
})

// ── Pre-validation (0 fetch calls) ──

async function expectInvalid(fn, code, fieldPredicate) {
  let calls = 0
  globalThis.fetch = async () => {
    calls++
    return mockResponse(202, ACCEPTED)
  }
  await assert.rejects(fn, (err) => {
    assert.ok(err instanceof WardenAuthValidationError, `got ${err && err.name}: ${err && err.message}`)
    assert.equal(err.code, code)
    assert.ok(err.violations.length >= 1)
    if (fieldPredicate) assert.ok(err.violations.some((v) => fieldPredicate(v.field)), JSON.stringify(err.violations))
    return true
  })
  assert.equal(calls, 0)
}

test('reserved event types: role.created, App.doc.x', async () => {
  await expectInvalid(() => resource().create('ws-1', { eventType: 'role.created' }), 'RESERVED_AUDIT_EVENT_TYPE', (f) => f === 'eventType')
  await expectInvalid(() => resource().create('ws-1', { eventType: 'App.doc.x' }), 'RESERVED_AUDIT_EVENT_TYPE')
  await expectInvalid(() => resource().create('ws-1', { eventType: 'application.doc.x' }), 'RESERVED_AUDIT_EVENT_TYPE')
})

const BAD_TYPES = [
  ['2 segments', 'app.doc'],
  ['7 segments', 'app.a.b.c.d.e.f'],
  ['129 chars', 'app.' + 'a'.repeat(40) + '.' + 'b'.repeat(40) + '.' + 'c'.repeat(43)],
  ['uppercase segment', 'app.Doc.published'],
  ['segment starting with a digit', 'app.1doc.published'],
  ['empty segment', 'app..published'],
  ['49-char segment', 'app.' + 'a'.repeat(49) + '.x'],
]

for (const [label, eventType] of BAD_TYPES) {
  test(`invalid event type: ${label}`, async () => {
    if (label === '129 chars') assert.equal(eventType.length, 129)
    await expectInvalid(() => resource().create('ws-1', { eventType }), 'INVALID_AUDIT_EVENT', (f) => f === 'eventType')
  })
}

function metadataOfBytes(n) {
  // {"k":"…"} = 8 bytes of overhead
  return { k: 'x'.repeat(n - 8) }
}

test('metadata of 8193 bytes is rejected', async () => {
  const metadata = metadataOfBytes(8193)
  assert.equal(Buffer.byteLength(JSON.stringify(metadata)), 8193)
  await expectInvalid(
    () => resource().create('ws-1', { eventType: 'app.doc.viewed', metadata }),
    'INVALID_AUDIT_EVENT',
    (f) => f === 'metadata'
  )
})

test('metadata that is not an object is rejected', async () => {
  await expectInvalid(
    () => resource().create('ws-1', { eventType: 'app.doc.viewed', metadata: ['a'] }),
    'INVALID_AUDIT_EVENT',
    (f) => f === 'metadata'
  )
})

test('0 events and 101 events are rejected', async () => {
  await expectInvalid(() => resource().createBulk('ws-1', []), 'INVALID_AUDIT_EVENT', (f) => f === 'events')
  const many = Array.from({ length: 101 }, () => ({ eventType: 'app.doc.viewed' }))
  await expectInvalid(() => resource().createBulk('ws-1', many), 'INVALID_AUDIT_EVENT', (f) => f === 'events')
})

test('a body over 1 MiB is rejected with PAYLOAD_TOO_LARGE', async () => {
  // 100 events with 8 KiB metadata each, plus long action strings (not checked client-side) → > 1 MiB
  const events = Array.from({ length: 100 }, () => ({
    eventType: 'app.doc.viewed',
    action: 'a'.repeat(4000),
    metadata: metadataOfBytes(8000),
  }))
  assert.ok(Buffer.byteLength(JSON.stringify({ events })) > 1_048_576)
  await expectInvalid(() => resource().createBulk('ws-1', events), 'PAYLOAD_TOO_LARGE')
})

test('a bad user key is rejected locally with INVALID_IDEMPOTENCY_KEY', async () => {
  await expectInvalid(
    () => resource().create('ws-1', EVENT, { idempotencyKey: 'has space' }),
    'INVALID_IDEMPOTENCY_KEY',
    (f) => f === 'idempotencyKey'
  )
  await expectInvalid(() => resource().create('ws-1', EVENT, { idempotencyKey: '' }), 'INVALID_IDEMPOTENCY_KEY')
  await expectInvalid(
    () => resource().create('ws-1', EVENT, { idempotencyKey: 'k'.repeat(256) }),
    'INVALID_IDEMPOTENCY_KEY'
  )
})

test('bulk violations use indexed fields and are all collected', async () => {
  let calls = 0
  globalThis.fetch = async () => {
    calls++
    return mockResponse(202, BULK_ACCEPTED)
  }
  await assert.rejects(
    () =>
      resource().createBulk('ws-1', [
        { eventType: 'app.doc.viewed' },
        { eventType: 'app.doc.viewed', metadata: metadataOfBytes(9000) },
        { eventType: 'app.doc' },
        { eventType: 'role.created' },
      ]),
    (err) => {
      assert.ok(err instanceof WardenAuthValidationError)
      assert.equal(err.code, 'RESERVED_AUDIT_EVENT_TYPE')
      const fields = err.violations.map((v) => v.field)
      assert.deepEqual(fields, ['events[1].metadata', 'events[2].eventType', 'events[3].eventType'])
      return true
    }
  )
  assert.equal(calls, 0)
})

// ── Not stricter than the server ──

async function expectSent(fn) {
  const mock = sequence(mockResponse(202, ACCEPTED), mockResponse(202, BULK_ACCEPTED))
  globalThis.fetch = mock
  await fn()
  assert.equal(mock.calls.length, 1)
  return mock.calls[0]
}

test('exactly 128 chars and 6 segments passes', async () => {
  const eventType = 'app.' + 'a'.repeat(30) + '.' + 'b'.repeat(30) + '.' + 'c'.repeat(30) + '.' + 'd'.repeat(10) + '.' + 'e'.repeat(20)
  assert.equal(eventType.length, 128)
  assert.equal(eventType.split('.').length, 6)
  await expectSent(() => resource().create('ws-1', { eventType }))
})

test('48-char segments and _/- characters pass', async () => {
  await expectSent(() => resource().create('ws-1', { eventType: 'app.' + 'a'.repeat(48) + '.x_y-z9' }))
})

test('metadata of exactly 8192 bytes passes', async () => {
  const metadata = metadataOfBytes(8192)
  assert.equal(Buffer.byteLength(JSON.stringify(metadata)), 8192)
  await expectSent(() => resource().create('ws-1', { eventType: 'app.doc.viewed', metadata }))
})

test('metadata over 8 KiB raw but ≤ 8 KiB after redaction passes (password, nested token, arrays)', async () => {
  const metadata = {
    note: 'ok',
    password: 'p'.repeat(20_000),
    user: { apiKey: 'k'.repeat(5_000), name: 'n' },
    items: [{ sessionId: 's'.repeat(5_000) }],
  }
  assert.ok(Buffer.byteLength(JSON.stringify(metadata)) > 8192)
  const call = await expectSent(() => resource().create('ws-1', { eventType: 'app.doc.viewed', metadata }))
  // The SDK sends the original metadata; the server redacts.
  assert.equal(call.body.metadata.password.length, 20_000)
})

test('multi-byte UTF-8 is counted in bytes, not chars', async () => {
  // 'é' is 2 bytes in UTF-8: 4092 chars → 8184 bytes + 8 overhead = 8192 bytes (passes)
  const ok = { k: 'é'.repeat(4092) }
  assert.equal(Buffer.byteLength(JSON.stringify(ok)), 8192)
  await expectSent(() => resource().create('ws-1', { eventType: 'app.doc.viewed', metadata: ok }))
  // 4093 chars is only 4101 chars long but 8194 bytes (rejected)
  const tooBig = { k: 'é'.repeat(4093) }
  assert.ok(JSON.stringify(tooBig).length < 8192)
  await expectInvalid(
    () => resource().create('ws-1', { eventType: 'app.doc.viewed', metadata: tooBig }),
    'INVALID_AUDIT_EVENT'
  )
})

test('occurredAt 30 days old passes the client (left to the server)', async () => {
  const old = new Date(Date.now() - 30 * 24 * 3600 * 1000)
  const call = await expectSent(() => resource().create('ws-1', { eventType: 'app.doc.viewed', occurredAt: old }))
  assert.equal(call.body.occurredAt, old.toISOString())
})

test('depth / actor / resource rules are not checked client-side', async () => {
  let deep = { v: 1 }
  for (let i = 0; i < 10; i++) deep = { n: deep }
  await expectSent(() =>
    resource().create('ws-1', {
      eventType: 'app.doc.viewed',
      resourceType: 'document',
      actor: { id: '' },
      metadata: deep,
    })
  )
})

test('validate: false skips all checks (including the key)', async () => {
  await expectSent(() => resource().create('ws-1', { eventType: 'role.created' }, { validate: false }))
  await expectSent(() => resource().createBulk('ws-1', [], { validate: false }))
  const call = await expectSent(() =>
    resource().create('ws-1', { eventType: 'app.doc' }, { validate: false, idempotencyKey: 'has space' })
  )
  assert.equal(call.init.headers['Idempotency-Key'], 'has space')
})

test('validateAuditEvents is usable standalone', () => {
  assert.deepEqual(validateAuditEvents([{ eventType: 'app.doc.viewed' }], { bulk: false }), { ok: true, violations: [] })
  const r = validateAuditEvents([{ eventType: 'app.doc' }], { bulk: true })
  assert.equal(r.ok, false)
  assert.equal(r.code, 'INVALID_AUDIT_EVENT')
  assert.equal(r.violations[0].field, 'events[0].eventType')
})

// ── Client wiring ──

test('WardenAuthClient exposes auditEvents', async () => {
  const mock = sequence(mockResponse(202, ACCEPTED))
  globalThis.fetch = mock
  const client = new WardenAuthClient({ apiUrl: BASE_URL, apiKey: API_KEY })
  const res = await client.auditEvents.create('ws-1', EVENT)
  assert.equal(res.id, 'evt_1')
  assert.equal(mock.calls[0].url, `${BASE_URL}/v1/scope/ws-1/audit-events`)
})
