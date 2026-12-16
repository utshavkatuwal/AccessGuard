// src/lib/demoToken.ts — DEMO-ONLY signed session token for the "Remember me"
// feature. Phase 1 has no backend, no database, and no secret management, so
// this file provides *tamper-evidence* for the browser-storage session only:
//
//   - The payload (user + issue/expiry times) is base64url encoded.
//   - An HMAC-SHA256 signature over the payload is appended.
//   - On load the signature and expiry are re-verified; any tampering,
//     truncation, or expiry invalidates the token and the session is dropped.
//
// This is intentionally implemented with a pure-TypeScript SHA-256 so it runs
// identically in the browser, in jsdom unit tests, and without relying on
// crypto.subtle (which is unavailable outside secure contexts / jsdom).
//
// SECURITY HONESTY: a key that ships in the frontend bundle can be read by
// anyone with access to the bundle. This protects against casual localStorage
// tampering in a demo — it is NOT a substitute for server-side sessions,
// httpOnly cookies, or real credential verification. Do not reuse in production.

/* ---------------------------------------------------------------------------
   SHA-256 (FIPS 180-4) — compact pure-TS implementation
   --------------------------------------------------------------------------- */

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
  0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
  0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
  0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
  0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
  0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
])

const rotr = (x: number, n: number): number => (x >>> n) | (x << (32 - n))

const sha256 = (message: Uint8Array): Uint8Array => {
  const bitLen = message.length * 8
  // Padding: 0x80, zeros, 64-bit big-endian length.
  const paddedLen = (((message.length + 8) >> 6) + 1) * 64
  const padded = new Uint8Array(paddedLen)
  padded.set(message)
  padded[message.length] = 0x80
  const view = new DataView(padded.buffer)
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false)
  view.setUint32(paddedLen - 4, bitLen >>> 0, false)

  let h0 = 0x6a09e667
  let h1 = 0xbb67ae85
  let h2 = 0x3c6ef372
  let h3 = 0xa54ff53a
  let h4 = 0x510e527f
  let h5 = 0x9b05688c
  let h6 = 0x1f83d9ab
  let h7 = 0x5be0cd19

  const w = new Uint32Array(64)

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4, false)
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3)
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10)
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0
    }

    let a = h0
    let b = h1
    let c = h2
    let d = h3
    let e = h4
    let f = h5
    let g = h6
    let h = h7

    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)
      const ch = (e & f) ^ (~e & g)
      const temp1 = (h + S1 + ch + K[i] + w[i]) >>> 0
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)
      const maj = (a & b) ^ (a & c) ^ (b & c)
      const temp2 = (S0 + maj) >>> 0

      h = g
      g = f
      f = e
      e = (d + temp1) >>> 0
      d = c
      c = b
      b = a
      a = (temp1 + temp2) >>> 0
    }

    h0 = (h0 + a) >>> 0
    h1 = (h1 + b) >>> 0
    h2 = (h2 + c) >>> 0
    h3 = (h3 + d) >>> 0
    h4 = (h4 + e) >>> 0
    h5 = (h5 + f) >>> 0
    h6 = (h6 + g) >>> 0
    h7 = (h7 + h) >>> 0
  }

  const out = new Uint8Array(32)
  const outView = new DataView(out.buffer)
  ;[h0, h1, h2, h3, h4, h5, h6, h7].forEach((word, i) => outView.setUint32(i * 4, word, false))
  return out
}

/* ---------------------------------------------------------------------------
   HMAC-SHA256 (RFC 2104)
   --------------------------------------------------------------------------- */

const hmacSha256 = (key: Uint8Array, message: Uint8Array): Uint8Array => {
  let normalizedKey = key
  if (normalizedKey.length > 64) normalizedKey = sha256(normalizedKey)

  const ipad = new Uint8Array(64)
  const opad = new Uint8Array(64)
  for (let i = 0; i < 64; i++) {
    const byte = i < normalizedKey.length ? normalizedKey[i] : 0
    ipad[i] = byte ^ 0x36
    opad[i] = byte ^ 0x5c
  }

  const inner = new Uint8Array(ipad.length + message.length)
  inner.set(ipad)
  inner.set(message, ipad.length)

  const innerHash = sha256(inner)
  const outer = new Uint8Array(opad.length + innerHash.length)
  outer.set(opad)
  outer.set(innerHash, opad.length)
  return sha256(outer)
}

/* ---------------------------------------------------------------------------
   Demo signing key (obfuscated, frontend-only — see honesty note above)
   --------------------------------------------------------------------------- */

const KEY_OBFUSCATION_XOR = 0x5a
const KEY_PARTS = [
  [101, 108, 113, 114, 118, 105, 115, 122], // "access" family, offset-encoded
  [115, 110, 110, 115, 121, 107, 108, 114], // "guard" family, offset-encoded
  [75, 68, 45, 80, 49, 72, 65, 83], // "KD-P1HAS"-ish, offset-encoded
]

const demoKey = (): Uint8Array => {
  const bytes: number[] = []
  for (const part of KEY_PARTS) {
    for (const value of part) bytes.push(value ^ KEY_OBFUSCATION_XOR)
  }
  return new Uint8Array(bytes)
}

/* ---------------------------------------------------------------------------
   base64url helpers
   --------------------------------------------------------------------------- */

const bytesToBase64Url = (bytes: Uint8Array): string => {
  let binary = ''
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i])
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

const textToBase64Url = (text: string): string =>
  bytesToBase64Url(new TextEncoder().encode(text))

const base64UrlToText = (value: string): string => {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/')
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return new TextDecoder().decode(bytes)
}

const constantTimeEqual = (a: Uint8Array, b: Uint8Array): boolean => {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i]
  return diff === 0
}

const base64UrlToBytes = (value: string): Uint8Array => {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/')
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

/* ---------------------------------------------------------------------------
   Public API: sign + verify a demo session payload
   --------------------------------------------------------------------------- */

export interface DemoSessionPayload {
  user: { id: number; username: string; email: string }
  iat: number
  exp: number
}

export const DEMO_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000 // 30 days

const signPayload = (payloadText: string): string =>
  bytesToBase64Url(hmacSha256(demoKey(), new TextEncoder().encode(payloadText)))

/**
 * Create a signed, expiring demo session token.
 * Format: v1.<base64url(json payload)>.<base64url(hmac-sha256)>
 */
export const createDemoToken = (user: DemoSessionPayload['user'], now = Date.now()): string => {
  const payload: DemoSessionPayload = {
    user,
    iat: now,
    exp: now + DEMO_TOKEN_TTL_MS,
  }
  const payloadText = JSON.stringify(payload)
  return `v1.${textToBase64Url(payloadText)}.${signPayload(payloadText)}`
}

/**
 * Verify a demo session token. Returns the user when the signature matches and
 * the token has not expired; returns null for anything else (tampered, truncated,
 * wrong version, malformed, expired) so callers can silently drop the session.
 */
export const verifyDemoToken = (token: string, now = Date.now()): DemoSessionPayload['user'] | null => {
  try {
    const parts = token.split('.')
    if (parts.length !== 3 || parts[0] !== 'v1') return null

    const [, payloadB64, signatureB64] = parts
    const payloadText = base64UrlToText(payloadB64)

    const expected = signPayload(payloadText)
    if (!constantTimeEqual(base64UrlToBytes(signatureB64), base64UrlToBytes(expected))) {
      return null
    }

    const payload = JSON.parse(payloadText) as DemoSessionPayload
    if (
      !payload ||
      typeof payload.iat !== 'number' ||
      typeof payload.exp !== 'number' ||
      payload.exp <= now ||
      payload.iat > now + 60_000
    ) {
      return null
    }

    const { user } = payload
    if (
      typeof user?.id !== 'number' ||
      typeof user.username !== 'string' ||
      typeof user.email !== 'string'
    ) {
      return null
    }

    return { id: user.id, username: user.username, email: user.email }
  } catch {
    return null
  }
}
