/**
 * Fichier .zip minimal (sans compression : le contenu du coffre est déjà compressé ET chiffré).
 * Lisible par n'importe quel outil zip, mais chaque fichier dedans reste chiffré.
 */
import { utf8, fromUtf8 } from '../crypto/bytes'

const TABLE = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0 }
  return t
})()
export function crc32(b: Uint8Array): number {
  let c = 0xffffffff
  for (let i = 0; i < b.length; i++) c = TABLE[(c ^ b[i]) & 255] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

export interface ZipEntry { name: string; data: Uint8Array }

export function writeZip(files: ZipEntry[], when = new Date()): Blob {
  const dosTime = (when.getHours() << 11) | (when.getMinutes() << 5) | (when.getSeconds() >> 1)
  const dosDate = ((when.getFullYear() - 1980) << 9) | ((when.getMonth() + 1) << 5) | when.getDate()
  const parts: BlobPart[] = []
  const central: Uint8Array[] = []
  let offset = 0
  for (const f of files) {
    const name = utf8.encode(f.name)
    const crc = crc32(f.data)
    const h = new Uint8Array(30 + name.length)
    const v = new DataView(h.buffer)
    v.setUint32(0, 0x04034b50, true); v.setUint16(4, 20, true); v.setUint16(6, 0x0800, true); v.setUint16(8, 0, true)
    v.setUint16(10, dosTime, true); v.setUint16(12, dosDate, true); v.setUint32(14, crc, true)
    v.setUint32(18, f.data.length, true); v.setUint32(22, f.data.length, true); v.setUint16(26, name.length, true)
    h.set(name, 30)
    parts.push(h, f.data as Uint8Array<ArrayBuffer>)
    const c = new Uint8Array(46 + name.length)
    const w = new DataView(c.buffer)
    w.setUint32(0, 0x02014b50, true); w.setUint16(4, 20, true); w.setUint16(6, 20, true); w.setUint16(8, 0x0800, true)
    w.setUint16(12, dosTime, true); w.setUint16(14, dosDate, true); w.setUint32(16, crc, true)
    w.setUint32(20, f.data.length, true); w.setUint32(24, f.data.length, true); w.setUint16(28, name.length, true)
    w.setUint32(42, offset, true)
    c.set(name, 46)
    central.push(c)
    offset += h.length + f.data.length
  }
  const size = central.reduce((n, c) => n + c.length, 0)
  const end = new Uint8Array(22)
  const e = new DataView(end.buffer)
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true)
  e.setUint32(12, size, true); e.setUint32(16, offset, true)
  return new Blob([...parts, ...(central as Uint8Array<ArrayBuffer>[]), end], { type: 'application/zip' })
}

/** Lit un zip SANS compression (celui que Trame écrit). Vérifie l'empreinte CRC de chaque fichier. */
export function readZip(buf: ArrayBuffer): ZipEntry[] {
  const b = new Uint8Array(buf)
  const v = new DataView(buf)
  let eocd = -1
  for (let i = b.length - 22; i >= Math.max(0, b.length - 65557); i--) if (v.getUint32(i, true) === 0x06054b50) { eocd = i; break }
  if (eocd < 0) throw new Error('Ce fichier n’est pas un .zip valide')
  const count = v.getUint16(eocd + 10, true)
  let p = v.getUint32(eocd + 16, true)
  const out: ZipEntry[] = []
  for (let i = 0; i < count; i++) {
    if (v.getUint32(p, true) !== 0x02014b50) throw new Error('Zip abîmé (répertoire central)')
    const method = v.getUint16(p + 10, true)
    const crc = v.getUint32(p + 16, true)
    const csize = v.getUint32(p + 20, true)
    const nlen = v.getUint16(p + 28, true), xlen = v.getUint16(p + 30, true), clen = v.getUint16(p + 32, true)
    const local = v.getUint32(p + 42, true)
    const name = fromUtf8(b.subarray(p + 46, p + 46 + nlen))
    p += 46 + nlen + xlen + clen
    if (name.endsWith('/')) continue
    if (method !== 0) throw new Error(`« ${name} » est compressé : ce zip n'a pas été fait par Trame (ou a été refait par un autre outil)`)
    const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true)
    const data = b.slice(start, start + csize)
    if (crc32(data) !== crc) throw new Error(`« ${name} » est abîmé dans le zip`)
    out.push({ name, data })
  }
  return out
}
