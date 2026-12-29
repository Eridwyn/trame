/**
 * Version allégée d'un partage, rangée DANS le lien : le texte des notes (mis en page), les schémas en
 * vectoriel, et des vignettes des images (vidéo AV1 : des captures qui se suivent se ressemblent, la suivante
 * ne coûte que ses différences). Elle se lit même si l'appareil de l'auteur est éteint.
 * Elle doit tenir dans un message Teams ou WhatsApp : ≈ 60 000 caractères de lien au plus.
 */
import { visibleDoc } from '../../editor/table/visible'
import type { JSONContent } from '@tiptap/core'
import type { Note } from '../../model'
import { inlineDoc, noteBody } from '../render'
import { backlinks } from '../collect'
import type { Body } from '../page'
import { concat, utf8 } from '../../crypto/bytes'

/** Caractères de lien visés : passe dans Teams (≈ 80 Ko par message) et WhatsApp (65 536). */
export const LINK_BUDGET = 60_000
/** Un schéma vectoriel plus lourd que ça part en vignette (au pixel près dans la version complète). */
const SVG_MAX = 24_000
export const PLACEHOLDER = 'data:image/gif;base64,R0lGODlhAQABAAAAACw='
const ph = (i: number) => `${PLACEHOLDER}#T${i}`

export type LiteNote = Body
export interface Thumbs { codec: 'av1' | 'webp'; codecString?: string; w: number; h: number; frames: { w: number; h: number }[]; sizes: number[]; keys?: boolean[] }
export interface LiteMeta {
  v: 2; title: string; when: number; expires: number | null; notes: LiteNote[]; thumbs?: Thumbs; dropped: number
  /** impression / PDF autorisés (0.3.8) : chiffré avec la note, donc impossible à changer en retouchant le lien */
  pdf?: boolean
}

/** [longueur du JSON sur 4 octets][JSON][octets des vignettes] */
export function packLite(meta: LiteMeta, data: Uint8Array = new Uint8Array(0)): Uint8Array {
  const j = utf8.encode(JSON.stringify(meta))
  const head = new Uint8Array(4)
  new DataView(head.buffer).setUint32(0, j.length)
  return concat(head, j, data)
}
export function unpackLite(b: Uint8Array): { meta: LiteMeta; data: Uint8Array } {
  const n = new DataView(b.buffer, b.byteOffset, b.byteLength).getUint32(0)
  const meta = JSON.parse(new TextDecoder().decode(b.subarray(4, 4 + n))) as LiteMeta
  if (meta.v !== 2 || !Array.isArray(meta.notes)) throw new Error('version allégée illisible')
  return { meta, data: b.subarray(4 + n) }
}

/** Remplace les images (et les gros schémas) par des repères numérotés ; rend leurs adresses, dans l'ordre. */
export function markImages(doc: JSONContent, srcs: string[]): JSONContent {
  const walk = (n: JSONContent): JSONContent => {
    const src = typeof n.attrs?.src === 'string' ? n.attrs.src : ''
    if ((n.type === 'image' || n.type === 'drawing') && src) {
      if (n.type === 'drawing' && src.startsWith('data:image/svg') && src.length <= SVG_MAX) return n
      srcs.push(src)
      return { ...n, attrs: { ...n.attrs, src: ph(srcs.length - 1) } }
    }
    if (n.type === 'video' || n.type === 'pdfAttachment') {
      return { type: 'paragraph', content: [{ type: 'text', text: n.type === 'video' ? '🎬 Vidéo : dans la version complète' : `📄 PDF « ${String(n.attrs?.name ?? 'document')} » : dans la version complète` }] }
    }
    return n.content ? { ...n, content: n.content.map(walk) } : n
  }
  return walk(doc)
}

/** Attend `p` au plus `ms` : null si trop long (codeur vidéo ou image bloqué dans certains navigateurs intégrés). */
export function within<T>(p: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((res, rej) => {
    const t = setTimeout(() => res(null), ms)
    p.then((v) => { clearTimeout(t); res(v) }, (e) => { clearTimeout(t); rej(e) })
  })
}

/** Image illisible ici : une vignette grise « dans la version complète » à sa place, les autres restent. */
function standIn(): ImageBitmap {
  const c = new OffscreenCanvas(320, 180)
  const g = c.getContext('2d')!
  g.fillStyle = '#e6e7ef'; g.fillRect(0, 0, 320, 180)
  g.fillStyle = '#5d6283'; g.font = '15px sans-serif'; g.textAlign = 'center'
  g.fillText('Image : dans la version complète', 160, 95)
  return c.transferToImageBitmap()
}

/** Taille maximale des vignettes (la plus grande des tailles essayées dans buildLite). */
const THUMB_W = 683, THUMB_H = 512

/**
 * audit 0.3.8 : image décodée puis réduite TOUT DE SUITE à la taille des vignettes, l'originale fermée aussitôt
 * (une photo de 12 Mpx occupe 48 Mo décodée, hors du tas JS : sans close(), Chrome la rend très tard).
 * Trop long (8 s) : null, et l'image décodée plus tard est fermée dès qu'elle arrive.
 */
async function bitmap(src: string): Promise<ImageBitmap | null> {
  let late = false
  const p = decode(src).then((b) => { if (late && b) b.close(); return b })
  const r = await within(p, 8000).catch(() => null)
  if (r === null) late = true
  return r
}
async function decode(src: string): Promise<ImageBitmap | null> {
  const full = await createImageBitmap(await (await fetch(src)).blob()).catch(async () => {
    // SVG : passe par une balise <img>
    const img = new Image(); img.src = src; await img.decode()
    return createImageBitmap(img)
  }).catch(() => null)
  return full && shrink(full)
}
/** Réduit à la taille des vignettes (si besoin) et ferme l'originale. */
async function shrink(full: ImageBitmap): Promise<ImageBitmap> {
  const f = fit(full, THUMB_W, THUMB_H)
  if (f.w >= full.width && f.h >= full.height) return full
  try {
    return await createImageBitmap(full, { resizeWidth: f.w, resizeHeight: f.h, resizeQuality: 'high' })
  } catch {
    // navigateur sans resizeWidth : dessin réduit
    const c = new OffscreenCanvas(f.w, f.h)
    const g = c.getContext('2d')!
    g.imageSmoothingQuality = 'high'
    g.drawImage(full, 0, 0, f.w, f.h)
    return c.transferToImageBitmap()
  } finally { full.close() }
}

function fit(b: { width: number; height: number }, maxW: number, maxH: number) {
  const s = Math.min(1, maxW / b.width, maxH / b.height)
  return { w: Math.max(2, Math.round(b.width * s)), h: Math.max(2, Math.round(b.height * s)) }
}
const even = (x: number) => x + (x & 1)

export const AV1 = 'av01.0.08M.08'

/** Vignettes en vidéo AV1 (WebCodecs). null si le navigateur ne sait pas coder l'AV1. */
export async function av1Thumbs(bms: ImageBitmap[], maxW: number, maxH: number, q: number): Promise<{ thumbs: Thumbs; data: Uint8Array } | null> {
  if (typeof VideoEncoder === 'undefined' || !bms.length) return null
  const frames = bms.map((b) => fit(b, maxW, maxH))
  const w = even(Math.max(...frames.map((f) => f.w))), h = even(Math.max(...frames.map((f) => f.h)))
  const cfg: VideoEncoderConfig = { codec: AV1, width: w, height: h, bitrateMode: 'quantizer', latencyMode: 'quality' }
  try { if (!(await within(VideoEncoder.isConfigSupported(cfg), 3000))?.supported) return null } catch { return null }
  const chunks: Uint8Array[] = [], keys: boolean[] = []
  let err: unknown = null
  const enc = new VideoEncoder({ output: (c) => { const b = new Uint8Array(c.byteLength); c.copyTo(b); chunks.push(b); keys.push(c.type === 'key') }, error: (e) => { err = e } })
  enc.configure(cfg)
  const cv = new OffscreenCanvas(w, h)
  const g = cv.getContext('2d')!
  g.imageSmoothingQuality = 'high'
  for (let i = 0; i < bms.length; i++) {
    g.fillStyle = '#fff'; g.fillRect(0, 0, w, h)
    g.drawImage(bms[i], 0, 0, frames[i].w, frames[i].h)
    const vf = new VideoFrame(cv, { timestamp: i * 1_000_000, duration: 1_000_000 })
    enc.encode(vf, { keyFrame: i === 0, av1: { quantizer: q } } as VideoEncoderEncodeOptions)
    vf.close()
  }
  const flushed = await within(enc.flush().then(() => true), 20_000).catch(() => false)
  try { enc.close() } catch { /* déjà fermé après une erreur */ }
  if (!flushed) console.warn('Trame : codage AV1 des aperçus impossible ou trop long, repli en WebP')
  if (!flushed || err || chunks.length !== bms.length) return null
  return { thumbs: { codec: 'av1', codecString: AV1, w, h, frames, sizes: chunks.map((c) => c.length), keys }, data: concat(...chunks) }
}

/** Repli : vignettes WebP une par une. */
export async function webpThumbs(bms: ImageBitmap[], maxW: number, maxH: number, quality: number): Promise<{ thumbs: Thumbs; data: Uint8Array } | null> {
  const parts: Uint8Array[] = [], frames: { w: number; h: number }[] = []
  for (const b of bms) {
    const f = fit(b, maxW, maxH)
    const cv = new OffscreenCanvas(f.w, f.h)
    cv.getContext('2d')!.drawImage(b, 0, 0, f.w, f.h)
    const blob = await within(cv.convertToBlob({ type: 'image/webp', quality }), 10_000).catch(() => null)
    if (!blob || blob.type !== 'image/webp') return null
    parts.push(new Uint8Array(await blob.arrayBuffer())); frames.push(f)
  }
  return { thumbs: { codec: 'webp', w: 0, h: 0, frames, sizes: parts.map((p) => p.length) }, data: concat(...parts) }
}

/** Longueur du lien (caractères) pour une version allégée de n octets une fois chiffrée. */
export const linkChars = (sealedBytes: number, extra = 180) => extra + Math.ceil((sealedBytes + 66 + 16) * 4 / 3)

export interface LiteResult { bytes: Uint8Array; images: number; thumbs: number; dropped: number; codec: Thumbs['codec'] | null }

/**
 * Fabrique la version allégée la plus riche qui tient dans le budget (en octets chiffrés, `seal` fait le reste).
 * Ordre des sacrifices : qualité des vignettes, taille des vignettes, vignettes, puis les dernières notes
 * (gardées en titre seul : « dans la version complète »).
 */
export async function buildLite(notes: Note[], opts: { title: string; expires: number | null; pdf?: boolean; maxBytes: number; seal: (plain: Uint8Array) => Promise<Uint8Array>; inline?: (src: string) => Promise<string>; /** abandon demandé (audit 0.3.8 ter) : lève une erreur au prochain arrêt */ check?: () => void }): Promise<LiteResult> {
  const check = opts.check ?? (() => undefined)
  const shared = new Set(notes.map((n) => n.id))
  const back = backlinks(notes)
  const srcs: string[] = []
  const bodies: LiteNote[] = []
  for (const n of notes) {
    const doc = markImages(await inlineDoc(visibleDoc(n.doc), opts.inline), srcs)
    bodies.push({ id: n.id, title: n.title || 'Sans titre', folder: n.folder, updated: n.updated, html: noteBody(doc, shared, n.id), back: (back.get(n.id) ?? []).map((b) => ({ id: b.id, title: b.title })) })
  }
  const base = (list: LiteNote[], thumbs?: Thumbs, dropped = 0): LiteMeta => ({ v: 2, title: opts.title, when: Date.now(), expires: opts.expires, notes: list, thumbs, dropped, pdf: opts.pdf })
  const size = async (m: LiteMeta, d?: Uint8Array) => (await opts.seal(packLite(m, d))).length
  const done = (m: LiteMeta, d: Uint8Array | undefined, codec: Thumbs['codec'] | null) => ({ bytes: packLite(m, d), images: srcs.length, thumbs: m.thumbs?.frames.length ?? 0, dropped: m.dropped, codec })

  const textOnly = await size(base(bodies))
  if (srcs.length && textOnly < opts.maxBytes) {
    // audit 0.3.8 : une image à la fois (avant : toutes décodées en pleine taille en même temps)
    const bms: (ImageBitmap | null)[] = []
    for (const src of srcs) { check(); bms.push(await bitmap(src)) }
    const ok = bms.some(Boolean) ? bms.map((b) => b ?? standIn()) : null
    // toutes les vignettes (et les remplaçantes) sont fermées à la fin, quel que soit le résultat
    if (ok) try {
      const room = opts.maxBytes - textOnly
      // AV1 : quantificateur (0 = parfait, 63 = très compressé) puis taille
      const tries: [number, number, number][] = [[683, 512, 40], [683, 512, 50], [683, 512, 58], [512, 384, 58], [683, 512, 63], [400, 300, 63]]
      for (const [mw, mh, q] of tries) {
        check()
        const t = await av1Thumbs(ok, mw, mh, q)
        if (!t) break
        if (t.data.length <= room - 200) return done(base(bodies, t.thumbs), t.data, 'av1')
      }
      for (const [mw, mh, q] of [[683, 512, 0.5], [512, 384, 0.4], [400, 300, 0.3]] as const) {
        check()
        const t = await webpThumbs(ok, mw, mh, q)
        if (t && t.data.length <= room - 200) return done(base(bodies, t.thumbs), t.data, 'webp')
      }
    } finally { for (const b of ok) b.close() }
  }
  if (textOnly <= opts.maxBytes) return done(base(bodies), undefined, null)
  // trop de texte : les premières notes entières, les autres en titre seul
  let lo = 0, hi = bodies.length
  const cut = (k: number) => bodies.map((b, i) => (i < k ? b : { ...b, html: '', cut: true }))
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2)
    if ((await size(base(cut(mid), undefined, bodies.length - mid))) <= opts.maxBytes) lo = mid
    else hi = mid - 1
  }
  return done(base(cut(lo), undefined, bodies.length - lo), undefined, null)
}

