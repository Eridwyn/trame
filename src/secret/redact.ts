/**
 * Image dont des zones sont floutées. À l'écran, un vrai flou ; dans tout ce qui sort, un aplat : un flou se
 * devine, un aplat ne contient plus rien. L'original reste dans le coffre. Au moindre doute (image illisible,
 * navigateur qui refuse), c'est l'image entière qui est remplacée.
 */
import type { JSONContent } from '@tiptap/core'
import type { Note } from '../model'
import * as media from '../store/media'
import { blurredInk } from '../drawing/bridge'
import { bareSvg, inkBlurred } from './ink'
import { withZones, zonesOf, type Zone } from './zones'

/** image grise à la place de celle qu'on n'a pas pu nettoyer */
export const HIDDEN_IMAGE = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 120" width="640" height="120"><rect width="640" height="120" fill="#2a2f3a"/><text x="320" y="66" fill="#c9d1e0" font-family="sans-serif" font-size="20" text-anchor="middle">Image floutée</text></svg>')
const DARK = '#1c1f26'

async function draw(src: string, zones: Zone[], solid: boolean): Promise<HTMLCanvasElement> {
  const img = new Image()
  img.decoding = 'async'
  img.src = await media.inlineUrl(src)
  await img.decode()
  const W = img.naturalWidth, H = img.naturalHeight
  if (!W || !H) throw new Error('image sans taille')
  const c = document.createElement('canvas')
  c.width = W; c.height = H
  const g = c.getContext('2d')
  if (!g) throw new Error('dessin indisponible')
  g.drawImage(img, 0, 0)
  for (const z of zones) {
    // arrondi vers l'extérieur : jamais un bord de lettre qui dépasse
    const x = Math.max(0, Math.floor(z.x * W / 1000)), y = Math.max(0, Math.floor(z.y * H / 1000)), w = Math.min(W, Math.ceil((z.x + z.w) * W / 1000)) - x, h = Math.min(H, Math.ceil((z.y + z.h) * H / 1000)) - y
    if (w <= 0 || h <= 0) continue
    g.fillStyle = DARK
    if (solid) { g.fillRect(x, y, w, h); continue }
    // quelques taches de couleur, étirées : le texte n'y est plus
    const s = document.createElement('canvas')
    s.width = Math.max(1, Math.min(10, Math.round(w / 24))); s.height = Math.max(1, Math.min(6, Math.round(h / 24)))
    const q = s.getContext('2d')
    g.fillRect(x, y, w, h)
    if (!q) continue
    q.imageSmoothingQuality = 'high'
    q.drawImage(img, x, y, w, h, 0, 0, s.width, s.height)
    g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high'
    g.drawImage(s, x, y, w, h)
  }
  return c
}
const toBlob = (c: HTMLCanvasElement) => new Promise<Blob>((ok, ko) => c.toBlob((b) => (b ? ok(b) : ko(new Error('image non fabriquée'))), 'image/webp', 0.92))

const screens = new Map<string, Promise<string>>()
const MAX = 40
/** adresse à afficher dans la note, les vignettes, les aperçus */
export function blurredUrl(src: string, cls: unknown): Promise<string> {
  const zones = zonesOf(cls), key = `${src}\n${withZones('', zones)}`
  let p = screens.get(key)
  if (!p) {
    p = draw(src, zones, false).then(toBlob).then((b) => URL.createObjectURL(b)).catch((e) => { screens.delete(key); console.warn('Trame : image non floutée, cachée', e); return HIDDEN_IMAGE })
    screens.set(key, p)
    if (screens.size > MAX) { const [k, old] = screens.entries().next().value!; screens.delete(k); void old.then((u) => { if (u.startsWith('blob:')) setTimeout(() => URL.revokeObjectURL(u), 60_000) }) }
  }
  return p
}
const outs = new Map<string, Promise<string>>()
/** image à donner à quelqu'un d'autre : les zones y sont pleines, l'original n'y est pas */
export function solidUrl(src: string, cls: unknown): Promise<string> {
  const zones = zonesOf(cls), key = `${src}\n${withZones('', zones)}`
  let p = outs.get(key)
  if (!p) {
    // même contenu à chaque fois : un lien « à jour » n'est pas redéposé pour rien
    p = draw(src, zones, true).then(toBlob).then((b) => new Promise<string>((ok, ko) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => ko(new Error('image illisible')); r.readAsDataURL(b) })).catch((e) => { outs.delete(key); console.warn('Trame : image retirée du partage', e); return HIDDEN_IMAGE })
    outs.set(key, p)
    if (outs.size > 12) outs.delete(outs.keys().next().value!)
  }
  return p
}
export const zoned = (n: JSONContent) => n.type === 'image' && typeof n.attrs?.src === 'string' && zonesOf(n.attrs.cls).length > 0
const inks = new Map<string, Promise<string>>()
/** le dessin refait sans ce qui y est flouté, image et données ; '' : rien n'y est flouté */
export async function solidInk(src: string): Promise<string> {
  // une image en référence : ses octets, sans quoi elle ne peut pas être refaite
  const whole = src.startsWith('asset:') ? await media.inlineUrl(src) : src
  if (!inkBlurred(whole)) return ''
  let p = inks.get(src)
  if (!p) {
    p = media.inlineUrl(whole).then(blurredInk).then((s) => { if (inkBlurred(s)) throw new Error('reste flouté'); return s }).catch((e) => { inks.delete(src); console.warn('Trame : dessin retiré du partage', e); return HIDDEN_IMAGE })
    inks.set(src, p)
    if (inks.size > 12) inks.delete(inks.keys().next().value!)
  }
  return p
}
/** un dessin flouté dont l'image date d'avant l'aspect verre dépoli, ou refaite en clair par un ancien Trame : redessiné pour l'écran */
export async function shownInk(src: string): Promise<string> {
  if (!inkBlurred(src) || /id=(?:'|"|%27|%22)fz/.test(bareSvg(src))) return src
  const s = await solidInk(src)
  return s && s !== HIDDEN_IMAGE ? s : src
}
/** remplace chaque image floutée par sa copie nettoyée (les mots des zones s'en vont : il n'y a plus rien dessous) */
export async function solidImages(doc: JSONContent): Promise<JSONContent> {
  if (zoned(doc)) return { ...doc, attrs: { ...doc.attrs, text: null, cls: withZones(doc.attrs!.cls, []), src: await solidUrl(doc.attrs!.src as string, doc.attrs!.cls) } }
  // un dessin, ou un dessin déposé comme une image ; ce qu'un ancien Trame aurait réenregistré en clair est refait aussi
  if ((doc.type === 'drawing' || doc.type === 'image') && typeof doc.attrs?.src === 'string') { const src = await solidInk(doc.attrs.src); return src ? { ...doc, attrs: { ...doc.attrs, src, ...(doc.type === 'image' ? { text: null } : {}) } } : doc }
  if (!doc.content) return doc
  const content = await Promise.all(doc.content.map(solidImages))
  return content.some((c, i) => c !== doc.content![i]) ? { ...doc, content } : doc
}
export const solidNotes = (notes: Note[]): Promise<Note[]> => Promise.all(notes.map(async (n) => { const doc = await solidImages(n.doc); return doc === n.doc ? n : { ...n, doc } }))
