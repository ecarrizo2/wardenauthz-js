// R3: 0.2.x typed fixtures must type-check against the built declarations.
const test = require('node:test')
const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const path = require('node:path')

test('0.2.x response-type fixtures still compile', () => {
  const root = path.join(__dirname, '..')
  const tsc = path.join(root, 'node_modules', 'typescript', 'bin', 'tsc')
  const r = spawnSync(
    process.execPath,
    [tsc, '--noEmit', '--strict', '--skipLibCheck', '--module', 'node16', '--moduleResolution', 'node16', '--types', 'node',
      path.join(__dirname, 'types', 'v0-2-fixtures.ts')],
    { cwd: root, encoding: 'utf8' }
  )
  assert.equal(r.status, 0, r.stdout + r.stderr)
})
