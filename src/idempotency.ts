/**
 * Generate an `Idempotency-Key` (a UUID v4).
 *
 * Uses `globalThis.crypto.randomUUID` (browsers, Node ≥ 19), then `crypto.getRandomValues`, then
 * `node:crypto` (Node 18, where the Web Crypto global is not exposed by default).
 *
 * The Node fallback hides the module name in a variable so bundlers (esbuild, webpack, Vite) do not try to
 * resolve it for browser/edge targets, where `globalThis.crypto` is always present.
 */
export function generateIdempotencyKey(): string {
  const webCrypto = (globalThis as { crypto?: Crypto }).crypto
  if (webCrypto && typeof webCrypto.randomUUID === 'function') {
    return webCrypto.randomUUID()
  }
  if (webCrypto && typeof webCrypto.getRandomValues === 'function') {
    return uuidFromBytes(webCrypto.getRandomValues(new Uint8Array(16)))
  }
  const moduleName = 'crypto'
  const req = typeof require === 'function' ? require : undefined
  if (!req) throw new Error('No crypto source available to generate an Idempotency-Key; pass idempotencyKey explicitly')
  const nodeCrypto = req(moduleName) as { randomUUID: () => string }
  return nodeCrypto.randomUUID()
}

function uuidFromBytes(bytes: Uint8Array): string {
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}
