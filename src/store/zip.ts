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

const MAX16 = 0xffff
const MAX32 = 0xffffffff
/**
 * Écrit un .zip morceau par morceau : `add` rend les octets d'un fichier, `end` ceux de la fin. Seul le
 * répertoire (une centaine d'octets par fichier) reste en mémoire : un gros coffre n'y est jamais en entier.
 * audit 0.3.8 v4 (M1) : au-delà de 65 535 fichiers ou de 4 Go, le format zip d'origine ne suffit plus
 * (compteurs sur 16 bits, positions sur 32 bits) : on passe alors en ZIP64, lu par tous les outils actuels.
 * `force64` : seulement pour les essais (ZIP64 même pour un petit fichier).
 */
export class ZipWriter {
  private central: Uint8Array[] = []
  private offset = 0
  private dosTime: number
  private dosDate: number
  constructor(when = new Date(), private force64 = false) {
    this.dosTime = (when.getHours() << 11) | (when.getMinutes() << 5) | (when.getSeconds() >> 1)
    this.dosDate = ((when.getFullYear() - 1980) << 9) | ((when.getMonth() + 1) << 5) | when.getDate()
  }

  add(f: ZipEntry): Uint8Array[] {
    if (f.data.length >= MAX32) throw new Error(`« ${f.name} » dépasse 4 Go : impossible de le mettre dans une sauvegarde`)
    const { dosTime, dosDate, offset } = this
    const name = utf8.encode(f.name)
    const crc = crc32(f.data)
    const big = this.force64 || offset >= MAX32 // position du fichier au-delà de 4 Go : notée en ZIP64
    const h = new Uint8Array(30 + name.length)
    const v = new DataView(h.buffer)
    v.setUint32(0, 0x04034b50, true); v.setUint16(4, big ? 45 : 20, true); v.setUint16(6, 0x0800, true); v.setUint16(8, 0, true)
    v.setUint16(10, dosTime, true); v.setUint16(12, dosDate, true); v.setUint32(14, crc, true)
    v.setUint32(18, f.data.length, true); v.setUint32(22, f.data.length, true); v.setUint16(26, name.length, true)
    h.set(name, 30)
    const extra = big ? 12 : 0
    const c = new Uint8Array(46 + name.length + extra)
    const w = new DataView(c.buffer)
    w.setUint32(0, 0x02014b50, true); w.setUint16(4, big ? 45 : 20, true); w.setUint16(6, big ? 45 : 20, true); w.setUint16(8, 0x0800, true)
    w.setUint16(12, dosTime, true); w.setUint16(14, dosDate, true); w.setUint32(16, crc, true)
    w.setUint32(20, f.data.length, true); w.setUint32(24, f.data.length, true); w.setUint16(28, name.length, true)
    w.setUint16(30, extra, true)
    w.setUint32(42, big ? MAX32 : offset, true)
    c.set(name, 46)
    if (big) {
      // champ ZIP64 : seule la position est trop grande (les tailles tiennent sur 32 bits)
      w.setUint16(46 + name.length, 0x0001, true); w.setUint16(48 + name.length, 8, true)
      w.setBigUint64(50 + name.length, BigInt(offset), true)
    }
    this.central.push(c)
    this.offset += h.length + f.data.length
    return [h, f.data]
  }

  end(): Uint8Array[] {
    const { central, offset } = this, count = central.length
    const size = central.reduce((n, c) => n + c.length, 0)
    const tail: Uint8Array[] = []
    const z64 = this.force64 || count > MAX16 || offset >= MAX32 || size >= MAX32
    if (z64) {
      // fin de répertoire ZIP64 (56 octets) + son repère (20 octets), avant la fin classique
      const r = new Uint8Array(56)
      const x = new DataView(r.buffer)
      x.setUint32(0, 0x06064b50, true); x.setBigUint64(4, 44n, true); x.setUint16(12, 45, true); x.setUint16(14, 45, true)
      x.setBigUint64(24, BigInt(count), true); x.setBigUint64(32, BigInt(count), true)
      x.setBigUint64(40, BigInt(size), true); x.setBigUint64(48, BigInt(offset), true)
      const loc = new Uint8Array(20)
      const y = new DataView(loc.buffer)
      y.setUint32(0, 0x07064b50, true); y.setBigUint64(8, BigInt(offset + size), true); y.setUint32(16, 1, true)
      tail.push(r, loc)
    }
    const end = new Uint8Array(22)
    const e = new DataView(end.buffer)
    e.setUint32(0, 0x06054b50, true)
    e.setUint16(8, z64 ? MAX16 : count, true); e.setUint16(10, z64 ? MAX16 : count, true)
    e.setUint32(12, z64 ? MAX32 : size, true); e.setUint32(16, z64 ? MAX32 : offset, true)
    return [...central, ...tail, end]
  }
}

/** Un petit .zip en une fois (partage, essais). */
export function writeZip(files: ZipEntry[], when = new Date(), force64 = false): Blob {
  const w = new ZipWriter(when, force64)
  const parts = files.flatMap((f) => w.add(f))
  return new Blob([...parts, ...w.end()] as Uint8Array<ArrayBuffer>[], { type: 'application/zip' })
}

/** Un fichier du répertoire d'un zip : où il est, sans son contenu. */
export interface ZipItem {
  name: string
  size: number
  crc: number
  /** place de son en-tête dans le zip */
  at: number
}

/** La fin d'un zip : 22 octets, un commentaire (64 Ko au plus), et avant elle la fin ZIP64 (76 octets). */
const TAIL = 22 + 65535 + 76
const DAMAGED = 'Zip abîmé'

/** Le répertoire : lu dans `tail` (les derniers octets du zip, à partir de la position `from`). */
function findDirectory(tail: Uint8Array, from: number): { count: number; start: number; end: number; z64: boolean } {
  const v = new DataView(tail.buffer, tail.byteOffset, tail.byteLength)
  let end = -1
  for (let i = tail.length - 22; i >= Math.max(0, tail.length - 65557); i--) if (v.getUint32(i, true) === 0x06054b50) { end = i; break }
  if (end < 0) throw new Error('Ce fichier n’est pas un .zip valide (ou il est incomplet : copie ou téléchargement coupé)')
  let count = v.getUint16(end + 10, true), start = v.getUint32(end + 16, true)
  const z64 = end >= 20 && v.getUint32(end - 20, true) === 0x07064b50
  if (count === MAX16 || start === MAX32) {
    // ZIP64 : le repère est juste avant la fin classique, il donne la place de la vraie fin de répertoire
    if (z64) {
      const r = big(v, end - 20 + 8) - from
      if (r < 0 || r + 56 > tail.length || v.getUint32(r, true) !== 0x06064b50) throw new Error(`${DAMAGED} (fin ZIP64)`)
      count = big(v, r + 32); start = big(v, r + 48)
    } else if (start === MAX32) throw new Error(`${DAMAGED} (fin ZIP64 introuvable)`)
    // sinon : vrai zip de 65 535 fichiers sans ZIP64, lu tel quel
  }
  if (start > from + end) throw new Error(`${DAMAGED} (répertoire central)`)
  return { count, start, end: from + end, z64 }
}

function big(v: DataView, at: number): number {
  const n = v.getBigUint64(at, true)
  if (n > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error(`${DAMAGED} (taille impossible)`)
  return Number(n)
}

/** Les fichiers décrits par le répertoire `b`, rangés par place dans le zip. `bytes` : taille du zip. */
function readDirectory(b: Uint8Array, count: number, z64: boolean, bytes: number): ZipItem[] {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength)
  const out: ZipItem[] = []
  let p = 0, total = 0
  // zip d'une Trame ≤ 0.3.7 à plus de 65 535 fichiers : compteur tronqué, on lit le répertoire jusqu'à la fin classique
  for (let i = 0; i < count || (!z64 && p + 46 <= b.length && v.getUint32(p, true) === 0x02014b50); i++) {
    if (p + 46 > b.length || v.getUint32(p, true) !== 0x02014b50) throw new Error(`${DAMAGED} (répertoire central)`)
    const method = v.getUint16(p + 10, true), crc = v.getUint32(p + 16, true), usize = v.getUint32(p + 24, true)
    let size = v.getUint32(p + 20, true), at = v.getUint32(p + 42, true)
    const nlen = v.getUint16(p + 28, true), xlen = v.getUint16(p + 30, true), clen = v.getUint16(p + 32, true)
    const name = fromUtf8(b.subarray(p + 46, p + 46 + nlen))
    if (size === MAX32 || usize === MAX32 || at === MAX32) {
      // champ ZIP64 : dans l'ordre, taille d'origine, taille rangée, position (seulement ceux qui débordent)
      for (let q = p + 46 + nlen, endX = Math.min(q + xlen, b.length); q + 4 <= endX; ) {
        const id = v.getUint16(q, true), len = v.getUint16(q + 2, true)
        if (id === 0x0001) {
          let r = q + 4
          if (usize === MAX32) r += 8
          if (size === MAX32) { size = big(v, r); r += 8 }
          if (at === MAX32) at = big(v, r)
          break
        }
        q += 4 + len
      }
    }
    p += 46 + nlen + xlen + clen
    if (name.endsWith('/')) continue
    if (method !== 0) throw new Error(`« ${name} » est compressé : ce zip n'a pas été fait par Trame (ou a été refait par un autre outil)`)
    if (at + 30 > bytes) throw new Error(`${DAMAGED} (fichier hors du zip)`)
    if (at + 30 + size > bytes) throw new Error(`« ${name} » est coupé dans le zip`)
    if ((total += size) > bytes) throw new Error(`${DAMAGED} (fichiers superposés)`)
    out.push({ name, size, crc, at })
  }
  return out.sort((x, y) => x.at - y.at)
}

/** Le contenu de `f`, dans `b` (octets du zip à partir de la position `from`). Rien n'est copié. Lève s'il est abîmé. */
function contentOf(f: ZipItem, b: Uint8Array, from: number): Uint8Array {
  const o = f.at - from
  if (o + 30 > b.length) throw new Error(`« ${f.name} » est coupé dans le zip`)
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength)
  const start = o + 30 + v.getUint16(o + 26, true) + v.getUint16(o + 28, true)
  if (start + f.size > b.length) throw new Error(`« ${f.name} » est coupé dans le zip`)
  const data = b.subarray(start, start + f.size)
  if (crc32(data) !== f.crc) throw new Error(`« ${f.name} » est abîmé dans le zip`)
  return data
}

/** Lit un petit zip en une fois, SANS compression (celui que Trame écrit), ZIP64 compris. Vérifie l'empreinte CRC de chaque fichier. */
export function readZip(buf: ArrayBuffer): ZipEntry[] {
  const b = new Uint8Array(buf)
  const d = findDirectory(b, 0)
  return readDirectory(b.subarray(d.start, d.end), d.count, d.z64, b.length).map((f) => ({ name: f.name, data: contentOf(f, b, 0).slice() }))
}

/**
 * 0.3.13 : un gros .zip ouvert SANS le charger. Seul son répertoire (une centaine d'octets par fichier) est lu ;
 * le contenu vient ensuite morceau par morceau (`read`), au fil de ce qu'on en demande.
 */
export class ZipReader {
  private constructor(private file: Blob, readonly items: ZipItem[], private end: number) {}

  static async open(file: Blob): Promise<ZipReader> {
    const from = Math.max(0, file.size - TAIL)
    const d = findDirectory(await bytesOf(file, from, file.size), from)
    return new ZipReader(file, readDirectory(await bytesOf(file, d.start, d.end), d.count, d.z64, file.size), d.start)
  }

  /**
   * Le contenu de ces fichiers, lus par fenêtres de `step` octets (un fichier plus gros est lu seul). `data` null :
   * abîmé (`why` dit pourquoi), les autres sont lus quand même. `data` n'est bon que jusqu'au fichier suivant.
   */
  async *read(items: ZipItem[], step = 4 * 1048576): AsyncGenerator<{ item: ZipItem; data: Uint8Array | null; why?: string }> {
    const next = new Map<ZipItem, number>()
    this.items.forEach((f, i) => next.set(f, this.items[i + 1]?.at ?? this.end))
    const list = [...items].sort((a, b) => a.at - b.at)
    const stop = (f: ZipItem) => Math.max(f.at, next.get(f) ?? this.end)
    for (let i = 0; i < list.length;) {
      const from = list[i].at
      let n = 1
      while (i + n < list.length && stop(list[i + n]) - from <= step) n++
      const b = await bytesOf(this.file, from, stop(list[i + n - 1]))
      for (const item of list.slice(i, i + n)) {
        let data: Uint8Array | null = null, why: string | undefined
        try { data = contentOf(item, b, from) } catch (e) { why = e instanceof Error ? e.message : String(e) }
        yield { item, data, why }
      }
      i += n
    }
  }

  /** Un petit fichier du zip (en-tête…), ou null s'il n'y est pas. Lève s'il est abîmé. */
  async get(name: string): Promise<Uint8Array | null> {
    const f = this.items.find((x) => x.name === name)
    if (!f) return null
    for await (const r of this.read([f])) { if (!r.data) throw new Error(r.why); return r.data }
    return null
  }
}

const bytesOf = async (f: Blob, from: number, to: number) => new Uint8Array(await f.slice(from, to).arrayBuffer())
