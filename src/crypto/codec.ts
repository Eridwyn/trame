/**
 * Mise en octets d'un enregistrement avant chiffrement.
 * Le contenu chiffré dit lui-même OÙ il doit être rangé (magasin + clé) : à la lecture on vérifie
 * que c'est bien là qu'on l'a trouvé, ce qui empêche d'échanger deux fichiers chiffrés entre eux.
 *
 *   [longueur du JSON : 4 octets][JSON { s, k, v }][octets bruts de v.data, s'il y en a]
 */
import { buf, concat, fromUtf8, utf8 } from './bytes'

export interface Rec { s: string; k: string; v: unknown }

export function encode(r: Rec): Uint8Array {
  let v = r.v
  let bin = new Uint8Array(0)
  if (v && typeof v === 'object' && (v as { data?: unknown }).data instanceof ArrayBuffer) {
    bin = new Uint8Array((v as { data: ArrayBuffer }).data)
    v = { ...(v as object), data: { $bin: bin.length } }
  }
  const json = utf8.encode(JSON.stringify({ s: r.s, k: r.k, v }))
  const len = new Uint8Array(4)
  new DataView(len.buffer).setUint32(0, json.length)
  return concat(len, json, bin)
}

export function decode(b: Uint8Array): Rec {
  const n = new DataView(b.buffer, b.byteOffset, b.byteLength).getUint32(0)
  const r = JSON.parse(fromUtf8(b.subarray(4, 4 + n))) as Rec
  const v = r.v as { data?: { $bin?: number } } | null
  if (v && typeof v === 'object' && v.data && typeof v.data.$bin === 'number') {
    (v as { data: unknown }).data = buf(b.subarray(4 + n, 4 + n + v.data.$bin))
  }
  return r
}
