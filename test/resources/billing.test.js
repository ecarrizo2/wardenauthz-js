const test = require('node:test')
const assert = require('node:assert/strict')

const { HttpClient } = require('../../dist/http-client.js')
const { BillingResource } = require('../../dist/resources/billing.js')

const BASE_URL = 'https://api.wardenauthz.test'

function mockResponse(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: 'OK',
    text: async () => JSON.stringify(body),
  }
}

let originalFetch
test.beforeEach(() => {
  originalFetch = globalThis.fetch
})
test.afterEach(() => {
  globalThis.fetch = originalFetch
})

const OLD_OVERAGE = {
  tier: 'growth',
  tierName: 'Growth',
  includedChecks: 1_000_000,
  currentMonthChecks: 1_200_000,
  overageChecks: 200_000,
  overageRatePerMillion: 5,
  estimatedOverageCharge: 1,
  isPaused: false,
  consentCount: 1,
  nextPauseAtPercent: 150,
  nextPauseAtChecks: 1_500_000,
  isHardPause: false,
}

function billing(capture) {
  globalThis.fetch = async (url, init) => {
    capture.url = url
    capture.method = init.method
    return mockResponse(200, capture.response)
  }
  return new BillingResource(new HttpClient(BASE_URL, 'sk_test'))
}

test('getOverageStatus fills *Operations from *Checks (older server) and keeps the old fields', async () => {
  const cap = { response: OLD_OVERAGE }
  const res = await billing(cap).getOverageStatus()
  assert.equal(cap.url, `${BASE_URL}/v1/admin/billing/overage-status`)
  assert.equal(res.includedOperations, 1_000_000)
  assert.equal(res.currentMonthOperations, 1_200_000)
  assert.equal(res.overageOperations, 200_000)
  assert.equal(res.nextPauseAtOperations, 1_500_000)
  assert.equal(res.includedChecks, 1_000_000)
  assert.equal(res.currentMonthChecks, 1_200_000)
  assert.equal(res.overageChecks, 200_000)
  assert.equal(res.nextPauseAtChecks, 1_500_000)
})

test('getOverageStatus prefers server-sent *Operations fields', async () => {
  const cap = { response: { ...OLD_OVERAGE, includedOperations: 42, currentMonthOperations: 43 } }
  const res = await billing(cap).getOverageStatus()
  assert.equal(res.includedOperations, 42)
  assert.equal(res.currentMonthOperations, 43)
  assert.equal(res.overageOperations, 200_000)
  assert.equal(res.includedChecks, 1_000_000)
})

test('grantOverageConsent fills nextPauseAtOperations; a server-sent value wins', async () => {
  const base = { resumed: true, tier: 'growth', consentCount: 2, nextPauseAtPercent: 200, nextPauseAtChecks: 2_000_000 }
  let cap = { response: base }
  let res = await billing(cap).grantOverageConsent()
  assert.equal(cap.url, `${BASE_URL}/v1/admin/billing/grant-overage-consent`)
  assert.equal(cap.method, 'POST')
  assert.equal(res.nextPauseAtOperations, 2_000_000)
  assert.equal(res.nextPauseAtChecks, 2_000_000)

  cap = { response: { ...base, nextPauseAtOperations: 7 } }
  res = await billing(cap).grantOverageConsent({ ipAddress: '1.2.3.4' })
  assert.equal(res.nextPauseAtOperations, 7)
  assert.equal(res.nextPauseAtChecks, 2_000_000)
  assert.equal(Object.keys(res).filter((k) => k.endsWith('Operations')).length, 1)
})

test('billing routes use the /v1/admin/billing prefix', async () => {
  const cap = { response: {} }
  const b = billing(cap)
  await b.getSubscription()
  assert.equal(cap.url, `${BASE_URL}/v1/admin/billing/subscription`)
  await b.updateSubscription({ alertThresholdPercent: 80 })
  assert.equal(cap.method, 'PATCH')
  await b.createCheckoutSession({ tier: 'starter', interval: 'monthly', successUrl: 's', cancelUrl: 'c' })
  assert.equal(cap.url, `${BASE_URL}/v1/admin/billing/checkout`)
  await b.createCustomerPortalSession()
  assert.equal(cap.url, `${BASE_URL}/v1/admin/billing/portal`)
})
