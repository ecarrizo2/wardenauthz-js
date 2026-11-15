const test = require('node:test')
const assert = require('node:assert/strict')

const {
  HttpClient,
  WardenAuthApiError,
  WardenAuthRetryError,
  DEFAULT_RETRY_CONFIG,
} = require('../dist/http-client.js')

const BASE_URL = 'https://api.wardenauthz.test'
const API_KEY = 'sk_test_abc123'

function createClient(retryConfig) {
  const client = new HttpClient(BASE_URL, API_KEY)
  if (retryConfig) {
    client.retryConfig = retryConfig
  }
  return client
}

function mockResponse(status, body, statusText) {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: statusText || (status >= 200 && status < 300 ? 'OK' : 'Error'),
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  }
}

function captureFetch() {
  const calls = []
  const fn = async function (url, init) {
    calls.push({ url, init })
    return mockResponse(200, { ok: true })
  }
  fn.calls = calls
  return fn
}

let originalFetch

test.beforeEach(() => {
  originalFetch = globalThis.fetch
})

test.afterEach(() => {
  globalThis.fetch = originalFetch
})

// ── GET ──

test('GET request success — verifies URL, headers, response body', async () => {
  const mock = captureFetch()
  globalThis.fetch = mock

  const client = createClient()
  const result = await client.get('/v1/access/check?subjectId=u1')

  assert.equal(mock.calls.length, 1)
  assert.equal(mock.calls[0].url, `${BASE_URL}/v1/access/check?subjectId=u1`)
  assert.equal(mock.calls[0].init.method, 'GET')
  assert.deepEqual(result, { ok: true })
})

test('GET request sets Content-Type and x-api-key headers', async () => {
  const mock = captureFetch()
  globalThis.fetch = mock

  const client = createClient()
  await client.get('/v1/scope/test')

  assert.equal(mock.calls[0].init.headers['Content-Type'], 'application/json')
  assert.equal(mock.calls[0].init.headers['x-api-key'], API_KEY)
})

// ── POST ──

test('POST request — body is JSON-stringified, Content-Type header set', async () => {
  const mock = captureFetch()
  globalThis.fetch = mock

  const client = createClient()
  await client.post('/v1/permissions/create', { resource: 'documents', action: 'read' })

  assert.equal(mock.calls.length, 1)
  assert.equal(mock.calls[0].init.method, 'POST')
  assert.equal(mock.calls[0].init.headers['Content-Type'], 'application/json')
  assert.equal(JSON.parse(mock.calls[0].init.body).resource, 'documents')
  assert.equal(JSON.parse(mock.calls[0].init.body).action, 'read')
})

test('POST returns parsed JSON response', async () => {
  globalThis.fetch = async () => mockResponse(201, { id: 'perm-1', status: 'created' })

  const client = createClient()
  const result = await client.post('/v1/permissions/create', { id: 'perm-1' })

  assert.equal(result.id, 'perm-1')
  assert.equal(result.status, 'created')
})

// ── PATCH ──

test('PATCH request uses correct HTTP method', async () => {
  const mock = captureFetch()
  globalThis.fetch = mock

  const client = createClient()
  await client.patch('/v1/permissions/perm-1', { name: 'Updated' })

  assert.equal(mock.calls[0].init.method, 'PATCH')
})

// ── PUT ──

test('PUT request uses correct HTTP method', async () => {
  const mock = captureFetch()
  globalThis.fetch = mock

  const client = createClient()
  await client.put('/v1/scope/ws-1', { name: 'New Name' })

  assert.equal(mock.calls[0].init.method, 'PUT')
})

// ── DELETE ──

test('DELETE request uses correct HTTP method', async () => {
  const mock = captureFetch()
  globalThis.fetch = mock

  const client = createClient()
  await client.delete('/v1/permissions/perm-1')

  assert.equal(mock.calls[0].init.method, 'DELETE')
})

test('DELETE request with body', async () => {
  const mock = captureFetch()
  globalThis.fetch = mock

  const client = createClient()
  await client.delete('/v1/policies/pol-1', { reason: 'revoked' })

  assert.equal(mock.calls[0].init.method, 'DELETE')
  assert.equal(JSON.parse(mock.calls[0].init.body).reason, 'revoked')
})

// ── Error handling ──

test('400 error throws WardenAuthApiError with correct properties', async () => {
  globalThis.fetch = async () => mockResponse(400, { error: 'invalid_scope_id', message: 'Scope ID is invalid' }, 'Bad Request')

  const client = createClient({ maxRetries: 0, baseDelayMs: 1 })

  await assert.rejects(
    () => client.get('/v1/scope/bad-id'),
    (err) => {
      assert.ok(err instanceof WardenAuthApiError)
      assert.equal(err.name, 'WardenAuthApiError')
      assert.equal(err.status, 400)
      assert.deepEqual(err.body, { error: 'invalid_scope_id', message: 'Scope ID is invalid' })
      assert.ok(err.message.includes('400'))
      return true
    }
  )
})

test('401 error throws WardenAuthApiError', async () => {
  globalThis.fetch = async () => mockResponse(401, { error: 'unauthorized' }, 'Unauthorized')

  const client = createClient({ maxRetries: 0, baseDelayMs: 1 })

  await assert.rejects(
    () => client.get('/v1/scope/ws-1'),
    (err) => {
      assert.ok(err instanceof WardenAuthApiError)
      assert.equal(err.status, 401)
      return true
    }
  )
})

test('403 error throws WardenAuthApiError (non-retryable)', async () => {
  globalThis.fetch = async () => mockResponse(403, { error: 'forbidden' }, 'Forbidden')

  const client = createClient({ maxRetries: 0, baseDelayMs: 1 })

  await assert.rejects(
    () => client.get('/v1/scope/ws-1'),
    (err) => {
      assert.ok(err instanceof WardenAuthApiError)
      assert.equal(err.status, 403)
      return true
    }
  )
})

test('404 error throws WardenAuthApiError', async () => {
  globalThis.fetch = async () => mockResponse(404, { error: 'not_found' }, 'Not Found')

  const client = createClient({ maxRetries: 0, baseDelayMs: 1 })

  await assert.rejects(
    () => client.get('/v1/scope/ws-1/nonexistent'),
    (err) => {
      assert.ok(err instanceof WardenAuthApiError)
      assert.equal(err.status, 404)
      return true
    }
  )
})

// ── Retry behavior ──

test('retries on 429 and succeeds on second attempt', async () => {
  let callCount = 0
  globalThis.fetch = async () => {
    callCount++
    if (callCount === 1) {
      return mockResponse(429, { error: 'rate_limited' }, 'Too Many Requests')
    }
    return mockResponse(200, { allowed: true })
  }

  const client = createClient({ maxRetries: 3, baseDelayMs: 1 })
  const result = await client.get('/v1/access/check')

  assert.equal(callCount, 2)
  assert.equal(result.allowed, true)
})

test('retries on 500 then succeeds on next attempt', async () => {
  let callCount = 0
  globalThis.fetch = async () => {
    callCount++
    if (callCount <= 2) {
      return mockResponse(500, { error: 'internal' }, 'Internal Server Error')
    }
    return mockResponse(200, { ok: true })
  }

  const client = createClient({ maxRetries: 3, baseDelayMs: 1 })
  const result = await client.get('/v1/test')

  assert.equal(callCount, 3)
  assert.equal(result.ok, true)
})

test('retries on 502 then succeeds on next attempt', async () => {
  let callCount = 0
  globalThis.fetch = async () => {
    callCount++
    if (callCount === 1) {
      return mockResponse(502, { error: 'bad_gateway' }, 'Bad Gateway')
    }
    return mockResponse(200, { ok: true })
  }

  const client = createClient({ maxRetries: 3, baseDelayMs: 1 })
  const result = await client.get('/v1/test')

  assert.equal(callCount, 2)
  assert.equal(result.ok, true)
})

test('retries on 503 then succeeds on next attempt', async () => {
  let callCount = 0
  globalThis.fetch = async () => {
    callCount++
    if (callCount === 1) {
      return mockResponse(503, { error: 'service_unavailable' }, 'Service Unavailable')
    }
    return mockResponse(200, { ok: true })
  }

  const client = createClient({ maxRetries: 3, baseDelayMs: 1 })
  const result = await client.get('/v1/test')

  assert.equal(callCount, 2)
  assert.equal(result.ok, true)
})

test('retries on 504 then succeeds on next attempt', async () => {
  let callCount = 0
  globalThis.fetch = async () => {
    callCount++
    if (callCount === 1) {
      return mockResponse(504, { error: 'gateway_timeout' }, 'Gateway Timeout')
    }
    return mockResponse(200, { ok: true })
  }

  const client = createClient({ maxRetries: 3, baseDelayMs: 1 })
  const result = await client.get('/v1/test')

  assert.equal(callCount, 2)
  assert.equal(result.ok, true)
})

test('exhausts retries on 500 and throws WardenAuthRetryError with attempts', async () => {
  let callCount = 0
  globalThis.fetch = async () => {
    callCount++
    return mockResponse(500, { error: 'internal' }, 'Internal Server Error')
  }

  const client = createClient({ maxRetries: 2, baseDelayMs: 1 })

  await assert.rejects(
    () => client.get('/v1/test'),
    (err) => {
      assert.ok(err instanceof WardenAuthRetryError)
      assert.equal(err.name, 'WardenAuthRetryError')
      assert.equal(err.status, 500)
      assert.equal(err.attempts, 3)
      assert.ok(err.message.includes('500'))
      return true
    }
  )

  assert.equal(callCount, 3)
})

test('WardenAuthRetryError includes attempts count', async () => {
  globalThis.fetch = async () => mockResponse(502, { error: 'bad_gateway' }, 'Bad Gateway')

  const client = createClient({ maxRetries: 1, baseDelayMs: 1 })

  await assert.rejects(
    () => client.get('/v1/test'),
    (err) => {
      assert.ok(err instanceof WardenAuthRetryError)
      assert.equal(err.attempts, 2)
      return true
    }
  )
})

test('non-retryable errors (400, 401, 403) do NOT retry', async () => {
  for (const status of [400, 401, 403]) {
    let callCount = 0
    globalThis.fetch = async () => {
      callCount++
      return mockResponse(status, { error: 'client_error' }, 'Client Error')
    }

    const client = createClient({ maxRetries: 3, baseDelayMs: 1 })

    await assert.rejects(
      () => client.get('/v1/test'),
      (err) => {
        assert.ok(err instanceof WardenAuthApiError)
        assert.equal(err.status, status)
        return true
      }
    )

    assert.equal(callCount, 1, `Status ${status} should not have retried`)
  }
})

test('retry can be disabled per-request with retry: false', async () => {
  let callCount = 0
  globalThis.fetch = async () => {
    callCount++
    return mockResponse(500, { error: 'internal' }, 'Internal Server Error')
  }

  const client = createClient({ maxRetries: 3, baseDelayMs: 1 })

  await assert.rejects(
    () => client.get('/v1/test', { retry: false }),
    (err) => {
      assert.ok(err instanceof WardenAuthApiError)
      assert.equal(err.status, 500)
      return true
    }
  )

  assert.equal(callCount, 1)
})

// ── getRawText ──

test('getRawText returns raw text response', async () => {
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    statusText: 'OK',
    text: async () => 'raw text content',
  })

  const client = createClient()
  const result = await client.getRawText('/v1/export')

  assert.equal(result, 'raw text content')
})

test('getRawText throws WardenAuthApiError on non-ok response', async () => {
  globalThis.fetch = async () => ({
    ok: false,
    status: 400,
    statusText: 'Bad Request',
    text: async () => 'Invalid export format',
  })

  const client = createClient({ maxRetries: 0, baseDelayMs: 1 })

  await assert.rejects(
    () => client.getRawText('/v1/export'),
    (err) => {
      assert.ok(err instanceof WardenAuthApiError)
      assert.equal(err.status, 400)
      assert.equal(err.body, 'Invalid export format')
      return true
    }
  )
})

// ── AbortSignal ──

test('passes AbortSignal to fetch when provided', async () => {
  const mock = captureFetch()
  globalThis.fetch = mock

  const controller = new AbortController()
  const client = createClient()
  await client.get('/v1/test', { signal: controller.signal })

  // The caller's signal is passed through directly when there is no timeout...
  await client.get('/v1/test', { signal: controller.signal, timeoutMs: 0 })
  assert.equal(mock.calls[1].init.signal, controller.signal)

  // ...and linked to a per-attempt signal otherwise (the default 30 s timeout).
  const linked = mock.calls[0].init.signal
  assert.ok(linked instanceof AbortSignal)
  assert.equal(linked.aborted, false)
})

// ── DEFAULT_RETRY_CONFIG ──

test('DEFAULT_RETRY_CONFIG has expected values', () => {
  assert.equal(DEFAULT_RETRY_CONFIG.maxRetries, 3)
  assert.equal(DEFAULT_RETRY_CONFIG.baseDelayMs, 1000)
})

// ── Empty response body ──

test('handles empty response body (204 No Content)', async () => {
  globalThis.fetch = async () => ({
    ok: true,
    status: 204,
    statusText: 'No Content',
    text: async () => '',
  })

  const client = createClient()
  const result = await client.delete('/v1/permissions/perm-1')

  assert.equal(result, undefined)
})

// ── 0.3.0: tolerant parsing, error fields, Retry-After, timeouts, headers ──

const {
  WardenAuthTimeoutError,
  parseRetryAfter,
  isQuotaExceeded,
  isOveragePaused,
  isRateLimited,
} = require('../dist/http-client.js')

function mockResponseWithHeaders(status, body, headers = {}, statusText) {
  const map = {}
  for (const [k, v] of Object.entries(headers)) map[k.toLowerCase()] = v
  return {
    ...mockResponse(status, body, statusText),
    headers: { get: (n) => map[n.toLowerCase()] ?? null },
  }
}

test('tolerant JSON: an HTML 503 body is retried and the error body is the raw text', async () => {
  let calls = 0
  const html = '<html><body>503 Service Unavailable</body></html>'
  globalThis.fetch = async () => {
    calls++
    return mockResponse(503, html, 'Service Unavailable')
  }
  const client = createClient({ maxRetries: 2, baseDelayMs: 0 })
  await assert.rejects(
    () => client.get('/v1/test'),
    (err) => {
      assert.ok(err instanceof WardenAuthRetryError)
      assert.equal(err.attempts, 3)
      assert.equal(err.body, html)
      return true
    }
  )
  assert.equal(calls, 3)
})

test('tolerant JSON: a non-JSON 200 body is returned as text', async () => {
  globalThis.fetch = async () => mockResponse(200, 'plain')
  const client = createClient()
  assert.equal(await client.get('/v1/test'), 'plain')
})

test('error fields code, requestId, errors, retryAfterMs and headers are parsed', async () => {
  globalThis.fetch = async () =>
    mockResponseWithHeaders(
      400,
      {
        message: 'Invalid',
        code: 'INVALID_AUDIT_EVENT',
        requestId: 'req-1',
        errors: [{ field: 'events[3].metadata', message: 'too big' }, { bogus: true }],
      },
      { 'Retry-After': '2', 'X-Request-Id': 'hdr-req' }
    )
  const client = createClient({ maxRetries: 0, baseDelayMs: 0 })
  await assert.rejects(
    () => client.post('/v1/x', {}),
    (err) => {
      assert.ok(err instanceof WardenAuthApiError)
      assert.equal(err.code, 'INVALID_AUDIT_EVENT')
      assert.equal(err.requestId, 'req-1')
      assert.deepEqual(err.errors, [{ field: 'events[3].metadata', message: 'too big' }])
      assert.equal(err.retryAfterMs, 2000)
      assert.equal(err.headers['retry-after'], '2')
      return true
    }
  )
})

test('requestId falls back to the x-request-id header', async () => {
  globalThis.fetch = async () => mockResponseWithHeaders(403, { message: 'no' }, { 'x-request-id': 'hdr-req' })
  const client = createClient()
  await assert.rejects(
    () => client.get('/v1/x'),
    (err) => err.requestId === 'hdr-req' && err.code === undefined
  )
})

test('error headers are enumerated from a real Headers object', async () => {
  globalThis.fetch = async () => ({
    ...mockResponse(409, { code: 'IDEMPOTENCY_KEY_IN_USE' }),
    headers: new Headers({ 'X-Custom': 'v', 'Retry-After': '1' }),
  })
  const client = createClient()
  await assert.rejects(
    () => client.get('/v1/x'),
    (err) => err.headers['x-custom'] === 'v' && err.retryAfterMs === 1000
  )
})

test('parseRetryAfter: delta seconds, epoch, HTTP-date, past, garbage, cap', () => {
  const now = 1_800_000_000_000
  assert.equal(parseRetryAfter('2', now), 2000)
  assert.equal(parseRetryAfter('0', now), 0)
  assert.equal(parseRetryAfter(' 5 ', now), 5000)
  // Epoch second (backend sends the window reset epoch until its fix ships)
  assert.equal(parseRetryAfter(String(now / 1000 + 3), now), 3000)
  assert.equal(parseRetryAfter(String(now / 1000 - 10), now), 0)
  // HTTP-date
  assert.equal(parseRetryAfter(new Date(now + 4000).toUTCString(), now), 4000)
  assert.equal(parseRetryAfter(new Date(now - 4000).toUTCString(), now), 0)
  // Garbage
  assert.equal(parseRetryAfter('soon', now), undefined)
  assert.equal(parseRetryAfter('-3', now), undefined)
  assert.equal(parseRetryAfter('1.5', now), undefined)
  assert.equal(parseRetryAfter('', now), undefined)
  assert.equal(parseRetryAfter(null, now), undefined)
  // Capped at 30 s
  assert.equal(parseRetryAfter('3600', now), 30_000)
  assert.equal(parseRetryAfter('86400', now), 30_000)
  assert.equal(parseRetryAfter(String(now / 1000 + 600), now), 30_000)
  assert.equal(parseRetryAfter(new Date(now + 600_000).toUTCString(), now), 30_000)
})

test('Retry-After is honored by the generic loop (max of header and backoff)', async () => {
  let calls = 0
  const times = []
  globalThis.fetch = async () => {
    calls++
    times.push(Date.now())
    if (calls === 1) {
      return mockResponseWithHeaders(429, { code: 'RATE_LIMIT_EXCEEDED_ERROR' }, { 'retry-after': '1' })
    }
    return mockResponse(200, { ok: true })
  }
  const client = createClient({ maxRetries: 1, baseDelayMs: 0 })
  await client.get('/v1/x')
  assert.equal(calls, 2)
  assert.ok(times[1] - times[0] >= 950, `waited ${times[1] - times[0]} ms`)
})

for (const [label, body] of [
  ['QUOTA_EXCEEDED_ERROR', { code: 'QUOTA_EXCEEDED_ERROR', tier: 'free', monthlyLimit: 1000, currentCount: 1000 }],
  ['QUOTA_EXCEEDED (unsuffixed)', { code: 'QUOTA_EXCEEDED' }],
  ['body with monthlyLimit only', { message: 'quota', monthlyLimit: 1000 }],
  ['OVERAGE_PAUSED_ERROR', { code: 'OVERAGE_PAUSED_ERROR', metadata: { consentStep: 1, includedChecks: 10 } }],
  ['OVERAGE_PAUSED (unsuffixed)', { code: 'OVERAGE_PAUSED' }],
  ['metadata.consentStep only', { message: 'paused', metadata: { consentStep: 2 } }],
]) {
  test(`generic loop does not retry a 429 ${label}`, async () => {
    let calls = 0
    globalThis.fetch = async () => {
      calls++
      return mockResponse(429, body)
    }
    const client = createClient({ maxRetries: 3, baseDelayMs: 0 })
    await assert.rejects(
      () => client.get('/v1/scope/ws-1/permission'),
      (err) => err instanceof WardenAuthApiError && !(err instanceof WardenAuthRetryError) && err.status === 429
    )
    assert.equal(calls, 1)
  })
}

test('generic loop retries a 429 RATE_LIMIT_EXCEEDED_ERROR', async () => {
  let calls = 0
  globalThis.fetch = async () => {
    calls++
    return calls === 1 ? mockResponse(429, { code: 'RATE_LIMIT_EXCEEDED_ERROR' }) : mockResponse(200, { ok: 1 })
  }
  const client = createClient({ maxRetries: 3, baseDelayMs: 0 })
  await client.get('/v1/x')
  assert.equal(calls, 2)
})

test('isQuotaExceeded / isOveragePaused / isRateLimited classify 429s', () => {
  const e = (status, body) => new WardenAuthApiError('x', status, body)
  assert.equal(isQuotaExceeded(e(429, { code: 'QUOTA_EXCEEDED_ERROR' })), true)
  assert.equal(isQuotaExceeded(e(429, { monthlyLimit: 5 })), true)
  assert.equal(isQuotaExceeded(e(500, { code: 'QUOTA_EXCEEDED_ERROR' })), false)
  assert.equal(isOveragePaused(e(429, { code: 'OVERAGE_PAUSED_ERROR' })), true)
  assert.equal(isOveragePaused(e(500, { message: 'paused' })), false)
  assert.equal(isRateLimited(e(429, { code: 'RATE_LIMIT_EXCEEDED_ERROR' })), true)
  assert.equal(isRateLimited(e(429, { code: 'RATE_LIMIT_EXCEEDED' })), true)
  assert.equal(isRateLimited(e(429, undefined)), true)
  assert.equal(isRateLimited(e(429, { code: 'QUOTA_EXCEEDED_ERROR' })), false)
  assert.equal(isRateLimited(e(429, { code: 'OVERAGE_PAUSED_ERROR' })), false)
  assert.equal(isRateLimited(new Error('x')), false)
})

test('timeout: a hanging fetch throws WardenAuthTimeoutError and is not retried', async () => {
  let calls = 0
  let fetchSignal
  globalThis.fetch = (url, init) => {
    calls++
    fetchSignal = init.signal
    return new Promise(() => {}) // never resolves, ignores the signal
  }
  const client = createClient({ maxRetries: 3, baseDelayMs: 0 })
  await assert.rejects(
    () => client.get('/v1/x', { timeoutMs: 20 }),
    (err) => {
      assert.ok(err instanceof WardenAuthTimeoutError)
      assert.ok(!(err instanceof WardenAuthApiError))
      assert.equal(err.timeoutMs, 20)
      assert.equal(err.attempts, 1)
      return true
    }
  )
  assert.equal(calls, 1)
  assert.equal(fetchSignal.aborted, true)
})

test('timeout covers the body read', async () => {
  globalThis.fetch = async () => ({ ok: true, status: 200, statusText: 'OK', text: () => new Promise(() => {}) })
  const client = createClient()
  await assert.rejects(() => client.get('/v1/x', { timeoutMs: 20 }), WardenAuthTimeoutError)
})

test('HttpClient constructor options.timeoutMs applies to every call', async () => {
  globalThis.fetch = () => new Promise(() => {})
  const client = new HttpClient(BASE_URL, API_KEY, { timeoutMs: 15 })
  await assert.rejects(() => client.get('/v1/x'), (err) => err instanceof WardenAuthTimeoutError && err.timeoutMs === 15)
})

test('HttpClient constructor options.retry and getToken overload', async () => {
  let calls = 0
  globalThis.fetch = async () => {
    calls++
    return mockResponse(503, {})
  }
  const client = new HttpClient(BASE_URL, undefined, async () => 'tok', 1000, { retry: { maxRetries: 1, baseDelayMs: 0 } })
  await assert.rejects(() => client.get('/v1/x'), (err) => err instanceof WardenAuthRetryError && err.attempts === 2)
  assert.equal(calls, 2)
})

test('caller abort still surfaces as AbortError (with a timeout configured)', async () => {
  globalThis.fetch = (url, init) =>
    new Promise((_, reject) => {
      init.signal.addEventListener('abort', () => reject(init.signal.reason))
    })
  const controller = new AbortController()
  const client = createClient()
  const p = client.get('/v1/x', { signal: controller.signal, timeoutMs: 5000 })
  setTimeout(() => controller.abort(), 5)
  await assert.rejects(p, (err) => err.name === 'AbortError')
})

test('caller abort cuts a backoff sleep short', async () => {
  globalThis.fetch = async () => mockResponse(503, {})
  const controller = new AbortController()
  const client = createClient({ maxRetries: 3, baseDelayMs: 10_000 })
  const started = Date.now()
  const p = client.get('/v1/x', { signal: controller.signal })
  setTimeout(() => controller.abort(), 20)
  await assert.rejects(p, (err) => err.name === 'AbortError')
  assert.ok(Date.now() - started < 2000)
})

test('per-request headers are merged over the defaults', async () => {
  const mock = captureFetch()
  globalThis.fetch = mock
  const client = createClient()
  await client.post('/v1/x', {}, { headers: { 'Idempotency-Key': 'k1' } })
  assert.equal(mock.calls[0].init.headers['Idempotency-Key'], 'k1')
  assert.equal(mock.calls[0].init.headers['x-api-key'], API_KEY)
})

test('retries option sets maxRetries; retry object wins over retries', async () => {
  let calls = 0
  globalThis.fetch = async () => {
    calls++
    return mockResponse(503, {})
  }
  const client = createClient({ maxRetries: 3, baseDelayMs: 0 })
  await assert.rejects(() => client.get('/v1/x', { retries: 0 }), (err) => err instanceof WardenAuthRetryError)
  assert.equal(calls, 1)
  calls = 0
  await assert.rejects(() => client.get('/v1/x', { retries: 0, retry: { maxRetries: 2 } }))
  assert.equal(calls, 3)
})

test('postWithMeta returns status, headers and body', async () => {
  globalThis.fetch = async () => mockResponseWithHeaders(202, { id: 'e1' }, { 'Idempotent-Replayed': 'true' })
  const client = createClient()
  const res = await client.postWithMeta('/v1/x', {})
  assert.equal(res.status, 202)
  assert.equal(res.headers['idempotent-replayed'], 'true')
  assert.deepEqual(res.body, { id: 'e1' })
})

// ── Review fixes (R4, R5, R7) ──

const { computeRetryDelay } = require('../dist/http-client.js')

function delayedOk(ms) {
  return () => new Promise((r) => setTimeout(() => r(mockResponse(200, { ok: true })), ms))
}

test('R4: timeoutMs Infinity / > 2^31-1 means no early timeout', async () => {
  globalThis.fetch = delayedOk(30)
  const client = createClient()
  assert.deepEqual(await client.get('/v1/x', { timeoutMs: Infinity }), { ok: true })
  assert.deepEqual(await client.get('/v1/x', { timeoutMs: 3e9 }), { ok: true })
  assert.deepEqual(await new HttpClient(BASE_URL, API_KEY, { timeoutMs: Infinity }).get('/v1/x'), { ok: true })
})

test('R4: negative or NaN timeoutMs is rejected before any request', async () => {
  let calls = 0
  globalThis.fetch = async () => {
    calls++
    return mockResponse(200, {})
  }
  await assert.rejects(() => createClient().get('/v1/x', { timeoutMs: -1 }), RangeError)
  await assert.rejects(() => createClient().get('/v1/x', { timeoutMs: NaN }), RangeError)
  assert.throws(() => new HttpClient(BASE_URL, API_KEY, { timeoutMs: -5 }), RangeError)
  assert.equal(calls, 0)
})

test('R5: backoff has jitter in [50%, 100%] of the exponential step', () => {
  assert.equal(computeRetryDelay({ attempt: 2, baseDelayMs: 1000, random: () => 0 }), 2000)
  assert.equal(computeRetryDelay({ attempt: 2, baseDelayMs: 1000, random: () => 0.999999 }), 4000)
  // Retry-After is a floor; cap applies last
  assert.equal(computeRetryDelay({ attempt: 0, baseDelayMs: 1000, retryAfterMs: 5000, random: () => 0 }), 5000)
  assert.equal(computeRetryDelay({ attempt: 9, baseDelayMs: 1000, random: () => 1 }), 30_000)
  assert.equal(computeRetryDelay({ attempt: 0, baseDelayMs: 1000, maxDelayMs: 300, random: () => 1 }), 300)
})

test('R7: every attempt timer is cleared and caller-signal listeners balance (success, retry, error, timeout)', async () => {
  const realSet = globalThis.setTimeout
  const realClear = globalThis.clearTimeout
  const live = new Set()
  globalThis.setTimeout = (fn, ms, ...args) => {
    const h = realSet(fn, ms, ...args)
    if (ms >= 50) live.add(h) // attempt timers (timeoutMs ≥ 60 below); retry sleeps here are 0 ms
    return h
  }
  globalThis.clearTimeout = (h) => {
    live.delete(h)
    return realClear(h)
  }
  const controller = new AbortController()
  let added = 0
  let removed = 0
  const sig = controller.signal
  const origAdd = sig.addEventListener.bind(sig)
  const origRemove = sig.removeEventListener.bind(sig)
  sig.addEventListener = (...a) => {
    added++
    return origAdd(...a)
  }
  sig.removeEventListener = (...a) => {
    removed++
    return origRemove(...a)
  }
  try {
    const client = createClient({ maxRetries: 2, baseDelayMs: 0 })
    // success
    globalThis.fetch = async () => mockResponse(200, {})
    await client.get('/v1/x', { signal: sig, timeoutMs: 60_000 })
    // retry then success
    let n = 0
    globalThis.fetch = async () => (++n < 3 ? mockResponse(503, {}) : mockResponse(200, {}))
    await client.get('/v1/x', { signal: sig, timeoutMs: 60_000 })
    // error (non-retryable)
    globalThis.fetch = async () => mockResponse(400, {})
    await assert.rejects(() => client.get('/v1/x', { signal: sig, timeoutMs: 60_000 }))
    // timeout (the attempt timer fires; listener must still be removed)
    globalThis.fetch = () => new Promise(() => {})
    await assert.rejects(() => client.get('/v1/x', { signal: sig, timeoutMs: 60 }), WardenAuthTimeoutError)
    assert.equal(live.size, 0, `${live.size} attempt timer(s) not cleared`)
    assert.ok(added > 0)
    assert.equal(added, removed, `listeners added ${added}, removed ${removed}`)
  } finally {
    globalThis.setTimeout = realSet
    globalThis.clearTimeout = realClear
    for (const h of live) realClear(h)
  }
})

// ── Final review F1/F2: total retry-wait cap for non-access calls ──

test('F2: DEFAULT_RETRY_CONFIG caps the summed retry waits at 30 s', () => {
  const { MAX_TOTAL_RETRY_DELAY_MS } = require('../dist/http-client.js')
  assert.equal(MAX_TOTAL_RETRY_DELAY_MS, 30_000)
  assert.equal(DEFAULT_RETRY_CONFIG.maxTotalDelayMs, 30_000)
})

test('F2: retrying stops once the next wait would exceed maxTotalDelayMs', async () => {
  let calls = 0
  globalThis.fetch = async () => {
    calls++
    return mockResponse(503, {})
  }
  const realRandom = Math.random
  Math.random = () => 0.5 // 75 % of each step: waits 30, 60, 120 ms
  try {
    const client = createClient({ maxRetries: 5, baseDelayMs: 40, maxTotalDelayMs: 100 })
    await assert.rejects(() => client.get('/v1/x'), (e) => e instanceof WardenAuthRetryError && e.attempts === 3)
  } finally {
    Math.random = realRandom
  }
  assert.equal(calls, 3) // 30 + 60 = 90 ≤ 100; + 120 would exceed
})

test('F2: constructor retry options keep the default 30 s total cap', () => {
  const client = new HttpClient(BASE_URL, API_KEY, { retry: { maxRetries: 1 } })
  assert.equal(client.retryConfig.maxTotalDelayMs, 30_000)
  assert.equal(client.retryConfig.maxRetries, 1)
})
