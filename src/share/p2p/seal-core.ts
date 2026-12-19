/**
 * audit 0.3.8 : dernière étape du scellé d'une version complète (« toujours à jour »), SANS DOM : assemblage de la
 * page (jetons remplacés par les data: des fichiers), JSON, UTF-8, deflate et chiffrement. Tourne dans un Web Worker
 * (seal.worker.ts) pour que l'écran ne gèle plus pendant qu'on écrit ; à défaut (essais, navigateur sans Worker),
 * dans la page, avec exactement le même code. Le format du lien ne change pas : FullDoc v2, comme avant.
 */
import * as envelope from '../../crypto/envelope'
import { utf8 } from '../../crypto/bytes'

export interface FullDoc { v: 2; title: string; html: string; expires: number | null; pdf: boolean; updated: number }
export type FullMeta = Omit<FullDoc, 'v' | 'html'>

/** Ce que remplace un jeton : un fichier du coffre (converti en data: ici, gardé d'une fois sur l'autre) ou un texte déjà prêt. */
export interface Slot { ref?: string; text?: string }
/** gone : fichier disparu du coffre entre-temps ; la référence reste telle quelle (comme avant) */
export interface SealFile { ref: string; type: string; data: ArrayBuffer; gone?: boolean }
export interface SealRequest {
  meta: FullMeta
  /** page complète, chaque fichier remplacé par `asset:jeton-<nonce>-<n>-fin` */
  page: string
  nonce: string
  slots: [number, Slot][]
  /** fichiers que ce côté n'a peut-être pas encore (octets en clair) */
  files: SealFile[]
}
export type SealReply = { sealed: Uint8Array } | { missing: string[] }

/** Même conversion que assets.bytesToDataUrl (octet pour octet). */
export function dataUrl(type: string, data: ArrayBuffer): string {
  const b = new Uint8Array(data)
  let s = ''
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000))
  return `data:${type};base64,${btoa(s)}`
}

export const tokenText = (nonce: string, k: number) => `asset:jeton-${nonce}-${k}-fin`

/** Au plus INLINE_MAX caractères de data: gardés (les plus anciens partent). */
export const INLINE_MAX = 48 * 1024 * 1024

export class SealCore {
  private cache = new Map<string, string>()
  private size = 0

  forget() { this.cache.clear(); this.size = 0 }

  private keep(ref: string, url: string) {
    if (url.length > INLINE_MAX / 4 || this.cache.has(ref)) return
    this.cache.set(ref, url); this.size += url.length
    for (const [k, v] of this.cache) { if (this.size <= INLINE_MAX) break; this.cache.delete(k); this.size -= v.length }
  }

  async run(key: CryptoKey, r: SealRequest): Promise<SealReply> {
    // fichiers reçus avec cette demande : servent même s'ils ne tiennent pas dans le cache
    const here = new Map<string, string>()
    for (const f of r.files) {
      if (f.gone) { here.set(f.ref, f.ref); continue }
      const u = dataUrl(f.type, f.data); here.set(f.ref, u); this.keep(f.ref, u)
    }
    const values = new Map<number, string>()
    const missing: string[] = []
    for (const [k, s] of r.slots) {
      if (s.ref === undefined) { values.set(k, s.text ?? ''); continue }
      const u = here.get(s.ref) ?? this.cache.get(s.ref)
      if (u === undefined) { missing.push(s.ref); continue }
      this.cache.delete(s.ref); this.cache.set(s.ref, u) // le plus récemment utilisé
      values.set(k, u)
    }
    if (missing.length) return { missing }
    const re = new RegExp(`asset:jeton-${r.nonce}-(\\d+)-fin`, 'g')
    const html = r.page.replace(re, (m, k: string) => values.get(+k) ?? m)
    const doc: FullDoc = { v: 2, title: r.meta.title, html, expires: r.meta.expires, pdf: r.meta.pdf, updated: r.meta.updated }
    return { sealed: await envelope.seal(key, utf8.encode(JSON.stringify(doc))) }
  }
}
