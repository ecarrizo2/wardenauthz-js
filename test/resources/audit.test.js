const test = require('node:test')
const assert = require('node:assert/strict')

const { HttpClient } = require('../../dist/http-client.js')
const { AuditResource } = require('../../dist/resources/audit.js')

const BASE_URL = 'https://api.wardenauthz.test'
const API_KEY = 'sk_test_abc123'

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

test('list sends eventType, eventTypePrefix, origin and the existing params', async () => {
  let capturedUrl
  globalThis.fetch = async (url) => {
    capturedUrl = url
    return mockResponse(200, { items: [] })
  }
  const audit = new AuditResource(new HttpClient(BASE_URL, API_KEY))
  await audit.list('ws-1', {
    limit: 50,
    nextToken: 'tok',
    actorId: 'u1',
    resourceType: 'document',
    resourceId: 'doc_1',
    startDate: '2026-11-01T00:00:00Z',
    endDate: '2026-11-15T00:00:00Z',
    eventType: 'app.document.published',
    eventTypePrefix: 'app.document.',
    origin: 'customer',
  })
  const url = new URL(capturedUrl)
  assert.equal(url.pathname, '/v1/audit')
  const q = Object.fromEntries(url.searchParams)
  assert.deepEqual(q, {
    scopeId: 'ws-1',
    limit: '50',
    nextToken: 'tok',
    actorId: 'u1',
    resourceType: 'document',
    resourceId: 'doc_1',
    startDate: '2026-11-01T00:00:00Z',
    endDate: '2026-11-15T00:00:00Z',
    eventType: 'app.document.published',
    eventTypePrefix: 'app.document.',
    origin: 'customer',
  })
})

test('list without options sends no query string', async () => {
  let capturedUrl
  globalThis.fetch = async (url) => {
    capturedUrl = url
    return mockResponse(200, { items: [] })
  }
  const audit = new AuditResource(new HttpClient(BASE_URL, API_KEY))
  await audit.list()
  assert.equal(capturedUrl, `${BASE_URL}/v1/audit`)
})

test('list returns the new provenance fields untouched', async () => {
  const item = {
    id: 'a1',
    eventType: 'app.document.published',
    timestamp: '2026-11-15T10:00:00Z',
    actor: 'editor_17',
    scopeId: 'ws-1',
    result: 'success',
    origin: 'customer',
    actorAsserted: true,
    reportedBy: 'key_123',
    reportedByType: 'api-key',
    occurredAt: '2026-11-15T09:59:58Z',
  }
  globalThis.fetch = async () => mockResponse(200, { items: [item], nextToken: 'n' })
  const audit = new AuditResource(new HttpClient(BASE_URL, API_KEY))
  const res = await audit.list('ws-1', { origin: 'customer' })
  assert.deepEqual(res.items[0], item)
  assert.equal(res.nextToken, 'n')
})
