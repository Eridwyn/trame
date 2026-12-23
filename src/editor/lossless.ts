/**
 * Captures d'écran collées en PNG : souvent 2 à 3 fois plus légères en WebP SANS PERTE.
 *
 * Aucun navigateur ne promet que canvas.toBlob('image/webp', 1) soit sans perte (Chromium le fait,
 * Firefox pas forcément, Safari ne sait pas encoder le WebP). On ne fait donc confiance à rien : la
 * version WebP est redécodée et comparée pixel par pixel à l'original. Au moindre écart, ou si elle
 * n'est pas nettement plus petite, on garde le PNG tel quel. Jamais de redimensionnement (le texte
 * d'une capture doit rester net).
 */

import { isPhone } from '../ui/phone'

/** en dessous, le gain ne vaut pas le travail */
const MIN_BYTES = 64 * 1024
/** au-delà, on ne tente pas (mémoire) : 4 octets par pixel, deux fois ; un téléphone en a bien moins */
const maxPixels = () => (isPhone() ? 12e6 : 40e6)
/** comparaison par bandes de cette taille : la page reste vivante, et l'image décodée n'est jamais copiée en entier */
const STRIP = 1e6

const canvas = (w: number, h: number) => {
  const c = document.createElement('canvas')
  c.width = w; c.height = h
  return { c, g: c.getContext('2d', { willReadFrequently: true }) }
}
const decoded = (b: Blob) => createImageBitmap(b, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' })
const breathe = () => new Promise((r) => setTimeout(r, 0))

/**
 * Un PNG « simple » : 8 bits au plus par canal, couleurs sRGB (pas de profil ICC ni de gamma propre,
 * qu'un WebP produit par le canvas ne garderait pas : les couleurs changeraient à l'affichage).
 */
export function plainPng(b: Uint8Array): boolean {
  const sig = [137, 80, 78, 71, 13, 10, 26, 10]
  if (b.length < 33 || sig.some((x, i) => b[i] !== x)) return false
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength)
  const seen = new Set<string>()
  for (let o = 8; o + 8 <= b.length;) {
    const len = dv.getUint32(o), type = String.fromCharCode(b[o + 4], b[o + 5], b[o + 6], b[o + 7])
    if (type === 'IHDR' && b[o + 8 + 8] > 8) return false // 16 bits par canal
    if (type === 'IDAT' || type === 'IEND') break
    seen.add(type)
    o += 12 + len
  }
  if (seen.has('iCCP')) return false
  if ((seen.has('gAMA') || seen.has('cHRM')) && !seen.has('sRGB')) return false
  return true
}

/** Le même fichier en WebP sans perte s'il est plus petit et VÉRIFIÉ identique ; sinon le fichier d'origine. */
export async function smallerLossless(f: File): Promise<Blob> {
  if (f.type !== 'image/png' || f.size < MIN_BYTES || typeof createImageBitmap === 'undefined') return f
  try {
    if (!plainPng(new Uint8Array(await f.slice(0, 64 * 1024).arrayBuffer()))) return f
    const bmp = await decoded(f)
    const w = bmp.width, h = bmp.height
    if (w * h > maxPixels()) { bmp.close(); return f }
    const { c, g } = canvas(w, h)
    if (!g) { bmp.close(); return f }
    g.drawImage(bmp, 0, 0)
    bmp.close()
    const rows = Math.max(1, Math.floor(STRIP / w))
    // transparence : le passage par le canvas (alpha prémultiplié) peut arrondir des pixels → on n'y touche pas
    for (let y = 0; y < h; y += rows) {
      const d = g.getImageData(0, y, w, Math.min(rows, h - y)).data
      for (let i = 3; i < d.length; i += 4) if (d[i] !== 255) return f
      await breathe()
    }
    const webp = await new Promise<Blob | null>((res) => c.toBlob(res, 'image/webp', 1))
    if (!webp || webp.type !== 'image/webp' || webp.size > f.size * 0.9) return f
    const back = await decoded(webp)
    try {
      if (back.width !== w || back.height !== h) return f
      const strip = canvas(w, Math.min(rows, h))
      if (!strip.g) return f
      for (let y = 0; y < h; y += rows) {
        const n = Math.min(rows, h - y)
        strip.g.clearRect(0, 0, w, n)
        strip.g.drawImage(back, 0, y, w, n, 0, 0, w, n)
        const x = g.getImageData(0, y, w, n).data, z = strip.g.getImageData(0, 0, w, n).data
        for (let i = 0; i < x.length; i++) if (x[i] !== z[i]) return f
        await breathe()
      }
    } finally { back.close(); c.width = c.height = 0 }
    return webp
  } catch { return f }
}
