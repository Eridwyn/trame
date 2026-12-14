/** Petits outils sur les octets (sans dépendance). */
export const utf8 = new TextEncoder()
export const fromUtf8 = (b: Uint8Array): string => new TextDecoder().decode(b)

export function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let o = 0
  for (const p of parts) { out.set(p, o); o += p.length }
  return out
}

export function toB64(b: Uint8Array): string {
  let s = ''
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000))
  return btoa(s)
}
export function fromB64(s: string): Uint8Array {
  const bin = atob(s)
  const b = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i)
  return b
}

export const hex = (b: Uint8Array): string => [...b].map((x) => x.toString(16).padStart(2, '0')).join('')

export const random = (n: number): Uint8Array => crypto.getRandomValues(new Uint8Array(n))

/** Copie dans un ArrayBuffer neuf et exact (WebCrypto et les flux veulent des tampons « propres »). */
export const buf = (b: Uint8Array): ArrayBuffer => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer

// Base32 de Crockford : lisible à la main (pas de I, L, O, U), tolère les confusions à la saisie.
const B32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
export function toBase32(b: Uint8Array): string {
  let bits = 0, val = 0, out = ''
  for (const x of b) {
    val = (val << 8) | x; bits += 8
    while (bits >= 5) { out += B32[(val >>> (bits - 5)) & 31]; bits -= 5 }
  }
  if (bits > 0) out += B32[(val << (5 - bits)) & 31]
  return out
}
export function fromBase32(s: string, len: number): Uint8Array | null {
  const clean = s.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1')
  let bits = 0, val = 0
  const out: number[] = []
  for (const c of clean) {
    const i = B32.indexOf(c)
    if (i < 0) return null
    val = ((val << 5) | i) & 0xffff; bits += 5
    if (bits >= 8) { out.push((val >>> (bits - 8)) & 255); bits -= 8 }
  }
  return out.length === len ? new Uint8Array(out) : null
}
