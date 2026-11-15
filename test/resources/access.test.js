const test = require('node:test')
const assert = require('node:assert/strict')

const { HttpClient } = require('../../dist/http-client.js')
const { AccessResource } = require('../../dist/resources/access.js')

const BASE_URL = 'https://api.wardenauthz.test'
const API_KEY = 'sk_test_abc123'

function createClient() {
  return new HttpClient(BASE_URL, API_KEY)
}

function mockResponse(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: status >= 200 && status < 300 ? 'OK' : 'Error',
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  }
}

let originalFetch

test.beforeEach(() => {
  originalFetch = globalThis.fetch
})

test.afterEach(() => {
  globalThis.fetch = originalFetch
})

// ── hasAccess ──

test('hasAccess calls POST /v1/access/check with correct body', async () => {
  let capturedUrl, capturedInit

  globalThis.fetch = async (url, init) => {
    capturedUrl = url
    capturedInit = init
    return mockResponse(200, { allowed: true })
  }

  const httpClient = createClient()
  const access = new AccessResource(httpClient)

  const result = await access.hasAccess({
    subjectId: 'user-123',
    scopeId: 'workspace-abc',
    resource: 'documents',
    action: 'read',
  })

  assert.equal(capturedUrl, `${BASE_URL}/v1/access/check`)
  assert.equal(capturedInit.method, 'POST')
  assert.equal(capturedInit.headers['Content-Type'], 'application/json')
  assert.equal(capturedInit.headers['x-api-key'], API_KEY)

  const parsedBody = JSON.parse(capturedInit.body)
  assert.equal(parsedBody.subjectId, 'user-123')
  assert.equal(parsedBody.scopeId, 'workspace-abc')
  assert.equal(parsedBody.resource, 'documents')
  assert.equal(parsedBody.action, 'read')

  assert.equal(result.allowed, true)
})

test('hasAccess returns denied result correctly', async () => {
  globalThis.fetch = async () =>
    mockResponse(200, {
      allowed: false,
      resource: 'documents',
      action: 'delete',
      reasoning: {
        deniedBy: [{ roleId: 'viewer', roleName: 'Viewer', permissionId: 'documents:read', scopeId: 'ws-1' }],
        matchedBy: [],
        scopeChain: ['ws-1', 'org-1'],
      },
    })

  const httpClient = createClient()
  const access = new AccessResource(httpClient)

  const result = await access.hasAccess({
    subjectId: 'user-123',
    scopeId: 'workspace-abc',
    resource: 'documents',
    action: 'delete',
  })

  assert.equal(result.allowed, false)
  assert.equal(result.resource, 'documents')
  assert.equal(result.action, 'delete')
  assert.equal(result.reasoning.deniedBy.length, 1)
})

// ── hasAccessBulk ──

test('hasAccessBulk calls POST /v1/access/check-bulk with array', async () => {
  let capturedUrl, capturedBody

  globalThis.fetch = async (url, init) => {
    capturedUrl = url
    capturedBody = JSON.parse(init.body)
    return mockResponse(200, [
      { allowed: true, resource: 'documents', action: 'read', subjectId: 'u1', scopeId: 'ws-1' },
      { allowed: false, resource: 'documents', action: 'write', subjectId: 'u1', scopeId: 'ws-1' },
    ])
  }

  const httpClient = createClient()
  const access = new AccessResource(httpClient)

  const results = await access.hasAccessBulk([
    { subjectId: 'u1', scopeId: 'ws-1', resource: 'documents', action: 'read' },
    { subjectId: 'u1', scopeId: 'ws-1', resource: 'documents', action: 'write' },
  ])

  assert.equal(capturedUrl, `${BASE_URL}/v1/access/check-bulk`)
  assert.equal(capturedBody.length, 2)
  assert.equal(capturedBody[0].resource, 'documents')
  assert.equal(capturedBody[0].action, 'read')
  assert.equal(capturedBody[1].resource, 'documents')
  assert.equal(capturedBody[1].action, 'write')
  assert.equal(results.length, 2)
  assert.equal(results[0].allowed, true)
  assert.equal(results[1].allowed, false)
})

// ── listPermissions ──

test('listPermissions calls POST /v1/access/list-permissions', async () => {
  let capturedUrl, capturedBody

  globalThis.fetch = async (url, init) => {
    capturedUrl = url
    capturedBody = JSON.parse(init.body)
    return mockResponse(200, {
      permissions: [
        { resource: 'documents', action: 'read', effect: 'allow' },
        { resource: 'documents', action: 'write', effect: 'deny' },
      ],
    })
  }

  const httpClient = createClient()
  const access = new AccessResource(httpClient)

  const result = await access.listPermissions({
    subjectId: 'user-123',
    scopeId: 'workspace-abc',
  })

  assert.equal(capturedUrl, `${BASE_URL}/v1/access/list-permissions`)
  assert.equal(capturedBody.subjectId, 'user-123')
  assert.equal(capturedBody.scopeId, 'workspace-abc')
  assert.equal(result.permissions.length, 2)
  assert.equal(result.permissions[0].resource, 'documents')
  assert.equal(result.permissions[0].effect, 'allow')
})

// ── listRoles ──

test('listRoles calls POST /v1/access/list-roles', async () => {
  let capturedUrl, capturedBody

  globalThis.fetch = async (url, init) => {
    capturedUrl = url
    capturedBody = JSON.parse(init.body)
    return mockResponse(200, {
      roles: [{ id: 'editor', name: 'Editor', scopeId: 'ws-1' }],
    })
  }

  const httpClient = createClient()
  const access = new AccessResource(httpClient)

  const result = await access.listRoles({
    subjectId: 'user-123',
    scopeId: 'workspace-abc',
  })

  assert.equal(capturedUrl, `${BASE_URL}/v1/access/list-roles`)
  assert.equal(capturedBody.subjectId, 'user-123')
  assert.equal(capturedBody.scopeId, 'workspace-abc')
  assert.equal(result.roles.length, 1)
  assert.equal(result.roles[0].id, 'editor')
})

// ── simulate ──

test('simulate calls POST /v1/access/simulate', async () => {
  let capturedUrl, capturedBody

  globalThis.fetch = async (url, init) => {
    capturedUrl = url
    capturedBody = JSON.parse(init.body)
    return mockResponse(200, {
      subjectId: 'user-123',
      scopeId: 'ws-1',
      results: [{ resource: 'documents', action: 'read', allowed: true }],
    })
  }

  const httpClient = createClient()
  const access = new AccessResource(httpClient)

  const result = await access.simulate({
    subjectId: 'user-123',
    scopeId: 'ws-1',
    checks: [{ resource: 'documents', action: 'read' }],
    permissions: [{ id: 'documents:read', resource: 'documents', action: 'read', effect: 'allow' }],
    roles: [],
    subjectRoleIds: [],
  })

  assert.equal(capturedUrl, `${BASE_URL}/v1/access/simulate`)
  assert.equal(capturedBody.subjectId, 'user-123')
  assert.equal(capturedBody.scopeId, 'ws-1')
  assert.equal(capturedBody.checks.length, 1)
  assert.equal(result.results[0].allowed, true)
})

// ── issueReceipt ──

test('issueReceipt calls POST /v1/access/receipt', async () => {
  let capturedUrl, capturedBody

  globalThis.fetch = async (url, init) => {
    capturedUrl = url
    capturedBody = JSON.parse(init.body)
    return mockResponse(200, {
      receipt: 'eyJhbGciOi...',
      decision: { allowed: true, resource: 'documents', action: 'read' },
    })
  }

  const httpClient = createClient()
  const access = new AccessResource(httpClient)

  const result = await access.issueReceipt({
    subjectId: 'user-123',
    resource: 'documents',
    action: 'read',
  })

  assert.equal(capturedUrl, `${BASE_URL}/v1/access/receipt`)
  assert.equal(capturedBody.subjectId, 'user-123')
  assert.equal(capturedBody.resource, 'documents')
  assert.equal(capturedBody.action, 'read')
  assert.equal(result.receipt, 'eyJhbGciOi...')
  assert.equal(result.decision.allowed, true)
})

// ── verifyReceipt ──

test('verifyReceipt calls POST /v1/access/receipt/verify', async () => {
  let capturedUrl, capturedBody

  globalThis.fetch = async (url, init) => {
    capturedUrl = url
    capturedBody = JSON.parse(init.body)
    return mockResponse(200, {
      valid: true,
      claims: { subjectId: 'user-123', resource: 'documents', action: 'read', allowed: true },
    })
  }

  const httpClient = createClient()
  const access = new AccessResource(httpClient)

  const result = await access.verifyReceipt({ receipt: 'eyJhbGciOi...' })

  assert.equal(capturedUrl, `${BASE_URL}/v1/access/receipt/verify`)
  assert.equal(capturedBody.receipt, 'eyJhbGciOi...')
  assert.equal(result.valid, true)
  assert.equal(result.claims.subjectId, 'user-123')
})

// ── Error propagation ──

test('error propagates from HttpClient through resource methods', async () => {
  globalThis.fetch = async () => ({
    ok: false,
    status: 401,
    statusText: 'Unauthorized',
    text: async () => JSON.stringify({ error: 'unauthorized' }),
  })

  const httpClient = createClient()
  const access = new AccessResource(httpClient)

  await assert.rejects(
    () => access.hasAccess({ subjectId: 'u1', scopeId: 'ws-1', resource: 'r', action: 'a' }),
    (err) => {
      assert.equal(err.status, 401)
      assert.equal(err.name, 'WardenAuthApiError')
      return true
    }
  )
})

// ── 0.3.0: timeouts and retries for access checks ──

const { WardenAuthTimeoutError, WardenAuthRetryError } = require('../../dist/http-client.js')
const { WardenAuthClient } = require('../../dist/client.js')

const CHECK = { subjectId: 'u1', scopeId: 'ws-1', resource: 'documents', action: 'read' }

function fastHttp(baseDelayMs = 0) {
  return new HttpClient(BASE_URL, API_KEY, { retry: { baseDelayMs } })
}

test('hasAccess with timeoutMs against a hanging fetch throws WardenAuthTimeoutError, not retried', async () => {
  let calls = 0
  globalThis.fetch = () => {
    calls++
    return new Promise(() => {})
  }
  const access = new AccessResource(fastHttp())
  await assert.rejects(() => access.hasAccess(CHECK, { timeoutMs: 20 }), WardenAuthTimeoutError)
  assert.equal(calls, 1)
})

test('hasAccess retries: 0 on a 503 makes 1 call', async () => {
  let calls = 0
  globalThis.fetch = async () => {
    calls++
    return mockResponse(503, {})
  }
  const access = new AccessResource(fastHttp())
  await assert.rejects(() => access.hasAccess(CHECK, { retries: 0 }), WardenAuthRetryError)
  assert.equal(calls, 1)
})

test('default access retries (1) make 2 calls on a 503', async () => {
  let calls = 0
  globalThis.fetch = async () => {
    calls++
    return mockResponse(503, {})
  }
  const access = new AccessResource(fastHttp())
  await assert.rejects(
    () => access.hasAccessBulk([CHECK]),
    (err) => err instanceof WardenAuthRetryError && err.attempts === 2
  )
  assert.equal(calls, 2)
})

test('client-level access.retries: 2 makes 3 calls; client timeoutMs/retries config builds', async () => {
  let calls = 0
  globalThis.fetch = async () => {
    calls++
    return mockResponse(503, {})
  }
  const client = new WardenAuthClient({
    apiUrl: BASE_URL,
    apiKey: API_KEY,
    timeoutMs: 10_000,
    retries: 5,
    retryBaseDelayMs: 0,
    access: { retries: 2, timeoutMs: 1000 },
  })
  await assert.rejects(() => client.access.hasAccess(CHECK), WardenAuthRetryError)
  assert.equal(calls, 3)

  // Non-access calls use the client-level retries (5)
  calls = 0
  await assert.rejects(() => client.permissions.list('ws-1'), WardenAuthRetryError)
  assert.equal(calls, 6)
})

test('client-level access.timeoutMs applies to access calls', async () => {
  globalThis.fetch = () => new Promise(() => {})
  const client = new WardenAuthClient({ apiUrl: BASE_URL, apiKey: API_KEY, access: { timeoutMs: 15 } })
  await assert.rejects(
    () => client.access.listRoles({ subjectId: 'u1', scopeId: 'ws-1' }),
    (err) => err instanceof WardenAuthTimeoutError && err.timeoutMs === 15
  )
})

test('access default timeout is 5 s', async () => {
  const { DEFAULT_ACCESS_TIMEOUT_MS, DEFAULT_ACCESS_RETRIES } = require('../../dist/resources/access.js')
  assert.equal(DEFAULT_ACCESS_TIMEOUT_MS, 5000)
  assert.equal(DEFAULT_ACCESS_RETRIES, 1)
})

test('a caller signal abort on hasAccess still gives AbortError', async () => {
  globalThis.fetch = (url, init) =>
    new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason)))
  const access = new AccessResource(fastHttp())
  const controller = new AbortController()
  const p = access.hasAccess(CHECK, { signal: controller.signal })
  setTimeout(() => controller.abort(), 5)
  await assert.rejects(p, (err) => err.name === 'AbortError')
})

test('every access method accepts opts and forwards them', async () => {
  const calls = []
  globalThis.fetch = async (url, init) => {
    calls.push(url)
    return mockResponse(200, {})
  }
  const access = new AccessResource(fastHttp())
  const opts = { timeoutMs: 1000, retries: 0 }
  await access.hasAccess(CHECK, opts)
  await access.hasAccessSelf({ resource: 'r', action: 'a' }, opts)
  await access.hasAccessBulk([CHECK], opts)
  await access.listPermissions({ subjectId: 'u1', scopeId: 'ws-1' }, opts)
  await access.listRoles({ subjectId: 'u1', scopeId: 'ws-1' }, opts)
  await access.simulate({}, opts)
  await access.issueReceipt({}, opts)
  await access.verifyReceipt({}, opts)
  assert.equal(calls.length, 8)
})

// ── Review fixes (R2, R5) ──

test('R2: client-level retries / timeoutMs flow into access.* when no access override is set', async () => {
  let calls = 0
  globalThis.fetch = async () => {
    calls++
    return mockResponse(503, {})
  }
  const c1 = new WardenAuthClient({ apiUrl: BASE_URL, apiKey: API_KEY, retries: 0, retryBaseDelayMs: 0 })
  await assert.rejects(() => c1.access.hasAccess(CHECK), WardenAuthRetryError)
  assert.equal(calls, 1)

  // timeoutMs: 0 (no timeout) applies to access calls too
  globalThis.fetch = () => new Promise((r) => setTimeout(() => r(mockResponse(200, { allowed: true })), 40))
  const c2 = new WardenAuthClient({ apiUrl: BASE_URL, apiKey: API_KEY, timeoutMs: 0 })
  assert.deepEqual(await c2.access.hasAccess(CHECK, { retries: 0 }), { allowed: true })
  // a client-level timeout applies too
  const c3 = new WardenAuthClient({ apiUrl: BASE_URL, apiKey: API_KEY, timeoutMs: 15 })
  await assert.rejects(() => c3.access.hasAccess(CHECK), (e) => e instanceof WardenAuthTimeoutError && e.timeoutMs === 15)
})

test('R2: precedence per-call > access config > client global > access defaults', async () => {
  let calls = 0
  globalThis.fetch = async () => {
    calls++
    return mockResponse(503, {})
  }
  const client = new WardenAuthClient({
    apiUrl: BASE_URL, apiKey: API_KEY, retries: 3, retryBaseDelayMs: 0, access: { retries: 2 },
  })
  await assert.rejects(() => client.access.hasAccess(CHECK))
  assert.equal(calls, 3) // access config (2) beats client global (3)
  calls = 0
  await assert.rejects(() => client.access.hasAccess(CHECK, { retries: 0 }))
  assert.equal(calls, 1) // per-call wins
  calls = 0
  const defaults = new WardenAuthClient({ apiUrl: BASE_URL, apiKey: API_KEY, retryBaseDelayMs: 0 })
  await assert.rejects(() => defaults.access.hasAccess(CHECK))
  assert.equal(calls, 2) // access default (1 retry)
})

test('R5: access calls give up at once when Retry-After exceeds the access delay cap', async () => {
  let calls = 0
  globalThis.fetch = async () => {
    calls++
    return {
      ...mockResponse(429, { code: 'RATE_LIMIT_EXCEEDED_ERROR' }),
      headers: { get: (n) => (n.toLowerCase() === 'retry-after' ? '20' : null) },
    }
  }
  const access = new AccessResource(fastHttp())
  const started = Date.now()
  await assert.rejects(
    () => access.hasAccess(CHECK, { retries: 3 }),
    (e) => e instanceof WardenAuthRetryError && e.status === 429 && e.attempts === 1
  )
  assert.equal(calls, 1)
  assert.ok(Date.now() - started < 1000)
})

test('R5: access retries stop once the total retry wait budget would be exceeded', async () => {
  const { ACCESS_MAX_TOTAL_RETRY_DELAY_MS } = require('../../dist/resources/access.js')
  assert.equal(ACCESS_MAX_TOTAL_RETRY_DELAY_MS, 3000)
  let calls = 0
  globalThis.fetch = async () => {
    calls++
    return mockResponse(503, {})
  }
  // Deterministic jitter (0.5 → 75 % of each step). Base 1400 ms: 1st wait 1050 ms; the 2nd would be
  // min(2100, 2000) = 2000 ms → 3050 ms > 3000 ms budget, so the call stops after 2 attempts (~1 s).
  const realRandom = Math.random
  Math.random = () => 0.5
  try {
    const access = new AccessResource(new HttpClient(BASE_URL, API_KEY, { retry: { baseDelayMs: 1400 } }))
    await assert.rejects(
      () => access.hasAccess(CHECK, { retries: 5 }),
      (e) => e instanceof WardenAuthRetryError && e.attempts === 2
    )
  } finally {
    Math.random = realRandom
  }
  assert.equal(calls, 2)
})
