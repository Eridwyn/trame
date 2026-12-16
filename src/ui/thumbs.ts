/**
 * Vignettes des cartes du mode exploration.
 *
 * Avant : chaque carte chargeait son image en taille réelle dès sa création (200 captures = +270 Mo,
 * près d'une seconde). Maintenant :
 *  - l'image n'est lue qu'à l'approche de l'écran (IntersectionObserver, même logique que l'éditeur) ;
 *  - on en fait une petite vignette (recadrée comme l'affiche la carte, ~360 × 220 px), gardée dans un
 *    petit cache borné ; l'image d'origine n'est pas gardée.
 */
import * as assets from '../store/assets'
import * as media from '../store/media'

const TW = 360, TH = 220
const MAX = 300
/** au plus N images décodées en même temps (pas de pic de mémoire en faisant défiler vite) */
const PARALLEL = 3

const thumbs = new Map<string, string>()
const inflight = new Map<string, Promise<string>>()
let running = 0
const queue: (() => void)[] = []

async function slot<T>(f: () => Promise<T>): Promise<T> {
  if (running >= PARALLEL) await new Promise<void>((r) => queue.push(r))
  running++
  try { return await f() } finally { running--; queue.shift()?.() }
}

/** URL des images affichées en ce moment : un seul parcours des <img> (et non un querySelector par vignette). */
const shownNow = () => {
  const s = new Set<string>(), imgs = document.getElementsByTagName('img')
  for (let i = 0; i < imgs.length; i++) s.add(imgs[i].getAttribute('src') || '')
  return s
}

/**
 * Range la nouvelle vignette `src` ; au-delà de MAX, rend les plus anciennes, sauf celles qu'une carte
 * affiche encore et sauf la nouvelle (pas encore posée dans la carte : la rendre casserait l'image).
 * Si tout est affiché, le cache dépasse MAX le temps que des cartes disparaissent.
 */
export function keep(src: string, u: string) {
  thumbs.set(src, u)
  if (thumbs.size <= MAX) return
  const live = shownNow()
  for (const [k, v] of [...thumbs]) {
    if (thumbs.size <= MAX) break
    if (k === src || live.has(v)) continue
    thumbs.delete(k)
    URL.revokeObjectURL(v)
  }
}

/** Pour les tests. */
export const _cache = thumbs

/** `own` : vignette créée ici (à rendre un jour) ; sinon URL d'affichage, qui appartient à son propre cache. */
type Made = { url: string; own: boolean }
const plain = async (src: string): Promise<Made> => ({ url: await media.displayUrl(src), own: false })

async function make(src: string): Promise<Made> {
  // dessins, liens, images intégrées : affichés tels quels (ils sont légers ou déjà en mémoire)
  if (!assets.isAssetRef(src) || typeof createImageBitmap === 'undefined') return plain(src)
  return slot(async (): Promise<Made> => {
    const a = await assets.load(src)
    if (!a) return { url: '', own: false }
    if (!/^image\//.test(a.type) || a.type === 'image/svg+xml' || a.type === 'image/gif') return plain(src)
    let bmp: ImageBitmap
    try { bmp = await createImageBitmap(new Blob([a.data], { type: a.type })) } catch { return plain(src) }
    try {
      // recadrage « cover » centré, comme la carte
      const r = Math.max(TW / bmp.width, TH / bmp.height)
      const sw = Math.min(bmp.width, TW / r), sh = Math.min(bmp.height, TH / r)
      const k = Math.min(1, r)
      const c = document.createElement('canvas')
      c.width = Math.max(1, Math.round(sw * k)); c.height = Math.max(1, Math.round(sh * k))
      const g = c.getContext('2d')
      if (!g) return plain(src)
      g.imageSmoothingQuality = 'high'
      g.drawImage(bmp, (bmp.width - sw) / 2, (bmp.height - sh) / 2, sw, sh, 0, 0, c.width, c.height)
      const blob = await new Promise<Blob | null>((res) => c.toBlob(res, 'image/webp', 0.82))
      if (!blob) return plain(src)
      return { url: URL.createObjectURL(blob), own: true }
    } finally { bmp.close() }
  })
}

/** URL d'une vignette pour la source d'une image (asset:…, data:, http…). */
export function thumbUrl(src: string): Promise<string> {
  const hit = thumbs.get(src)
  if (hit) { thumbs.delete(src); thumbs.set(src, hit); return Promise.resolve(hit) }
  let p = inflight.get(src)
  if (!p) {
    p = make(src).then((m) => {
      if (m.own) keep(src, m.url)
      return m.url
    }).finally(() => inflight.delete(src))
    inflight.set(src, p)
  }
  return p
}

/**
 * Chargement à l'approche de l'écran, pour un rendu (une grille). `stop()` oublie tout ce qui
 * n'a pas encore été chargé (la grille a été remplacée).
 */
export function nearLoader(margin = '600px') {
  const pending = new WeakMap<Element, () => void>()
  const io = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue
      io!.unobserve(e.target)
      const f = pending.get(e.target)
      pending.delete(e.target)
      f?.()
    }
  }, { rootMargin: `${margin} 0px` })
  return {
    watch(el: Element, run: () => void) {
      if (!io) { run(); return }
      pending.set(el, run)
      io.observe(el)
    },
    stop() { io?.disconnect() },
  }
}
