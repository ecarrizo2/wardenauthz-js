// R1: the SDK must bundle for browsers/edge (no statically resolvable Node built-ins).
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const DIST = path.join(__dirname, '..', 'dist')

test('esbuild --platform=browser bundles dist/index.js without errors', async () => {
  const esbuild = require('esbuild')
  const result = await esbuild.build({
    entryPoints: [path.join(DIST, 'index.js')],
    bundle: true,
    platform: 'browser',
    write: false,
    logLevel: 'silent',
  })
  assert.equal(result.errors.length, 0)
})

test('no literal require("node:…") / require("crypto") in dist', () => {
  const offenders = []
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, entry.name)
      if (entry.isDirectory()) walk(p)
      else if (p.endsWith('.js') && !p.includes(`${path.sep}cli`) && !p.includes(`${path.sep}codegen${path.sep}`)) {
        const src = fs.readFileSync(p, 'utf8')
        if (/require\(\s*['"](node:[a-z_]+|crypto)['"]\s*\)/.test(src)) offenders.push(path.relative(DIST, p))
      }
    }
  }
  walk(DIST)
  assert.deepEqual(offenders, [])
})

test('generateIdempotencyKey works without globalThis.crypto (Node 18 path)', () => {
  const desc = Object.getOwnPropertyDescriptor(globalThis, 'crypto')
  Object.defineProperty(globalThis, 'crypto', { value: undefined, configurable: true, writable: true })
  try {
    const { generateIdempotencyKey } = require('../dist/idempotency.js')
    assert.match(generateIdempotencyKey(), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  } finally {
    Object.defineProperty(globalThis, 'crypto', desc)
  }
})
