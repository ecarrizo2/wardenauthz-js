const test = require('node:test')
const assert = require('node:assert/strict')

const { HttpClient } = require('../../dist/http-client.js')
const { DashboardResource } = require('../../dist/resources/dashboard.js')

const BASE_URL = 'https://api.wardenauthz.test'

let originalFetch
test.beforeEach(() => {
  originalFetch = globalThis.fetch
})
test.afterEach(() => {
  globalThis.fetch = originalFetch
})

const STATS = {
  scopeName: 'Acme',
  counts: { permissions: 1, roles: 1, accessPolicies: 1, apiKeys: 1, resourceTypes: 1 },
  usage: {
    checksToday: 10,
    grantedToday: 8,
    deniedToday: 2,
    denyRateToday: 0.2,
    checksThisWeek: 50,
    deniedThisWeek: 5,
    checksThisMonth: 200,
  },
  organization: {
    tier: 'growth',
    tierName: 'Growth',
    monthlyLimit: 1_000_000,
    currentMonthCount: 300,
    percentUsed: 0.03,
    includedChecks: 1_000_000,
  },
  anomalies: [],
  recentActivity: [],
}

function dashboard(response, capture = {}) {
  globalThis.fetch = async (url) => {
    capture.url = url
    return { ok: true, status: 200, statusText: 'OK', text: async () => JSON.stringify(response) }
  }
  return new DashboardResource(new HttpClient(BASE_URL, 'sk_test'))
}

test('getStats fills organization.includedOperations from includedChecks and keeps the old field', async () => {
  const cap = {}
  const res = await dashboard(STATS, cap).getStats('ws-1')
  assert.equal(cap.url, `${BASE_URL}/v1/admin/scope/ws-1/stats`)
  assert.equal(res.organization.includedOperations, 1_000_000)
  assert.equal(res.organization.includedChecks, 1_000_000)
})

test('getStats prefers a server-sent includedOperations', async () => {
  const res = await dashboard({ ...STATS, organization: { ...STATS.organization, includedOperations: 5 } }).getStats('ws-1')
  assert.equal(res.organization.includedOperations, 5)
  assert.equal(res.organization.includedChecks, 1_000_000)
})

test('getStats does not alias usage.checks* (access decisions, not the meter)', async () => {
  const res = await dashboard(STATS).getStats('ws-1')
  assert.deepEqual(res.usage, STATS.usage)
  assert.equal(Object.keys(res.usage).some((k) => k.includes('Operations')), false)
})

test('getStats without organization passes through', async () => {
  const { organization, ...rest } = STATS
  const res = await dashboard(rest).getStats('ws-1')
  assert.equal(res.organization, undefined)
})

test('workspace usage and anomaly acknowledge use /v1/admin/scope', async () => {
  const cap = {}
  const d = dashboard({ items: [] }, cap)
  await d.getWorkspaceUsage('ws-1')
  assert.equal(cap.url, `${BASE_URL}/v1/admin/scope/ws-1/workspace-usage`)
  await d.acknowledgeAnomaly('ws-1', 'an-1')
  assert.equal(cap.url, `${BASE_URL}/v1/admin/scope/ws-1/anomaly/an-1/acknowledge`)
})
