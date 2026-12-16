/**
 * Captures d'écran collées en PNG : souvent 2 à 3 fois plus légères en WebP SANS PERTE.
 *
 * Aucun navigateur ne promet que canvas.toBlob('image/webp', 1) soit sans perte (Chromium le fait,
 * Firefox pas forcément, Safari ne sait pas encoder le WebP). On ne fait donc confiance à rien : la
 * version WebP est redécodée et comparée pixel par pixel à l'original. Au moindre écart, ou si elle
 * n'est pas nettement plus petite, on garde le PNG tel quel. Jamais de redimensionnement (le texte
 * d'une capture doit rester net).
 */

/** en dessous, le gain ne vaut pas le travail */
const MIN_BYTES = 64 * 1024
/** au-delà (≈ 40 Mpx), on ne tente pas (mémoire) */
const MAX_PIXELS = 40e6

async function pixels(src: Blob, w: number, h: number): Promise<Uint8ClampedArray | null> {
  const bmp = await createImageBitmap(src, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' })
  try {
    if (bmp.width !== w || bmp.height !== h) return null
    const c = document.createElement('canvas')
    c.width = w; c.height = h
    const g = c.getContext('2d', { willReadFrequently: true })
    if (!g) return null
    g.drawImage(bmp, 0, 0)
    return g.getImageData(0, 0, w, h).data
  } finally { bmp.close() }
}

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
    const bmp = await createImageBitmap(f, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' })
    const w = bmp.width, h = bmp.height
    if (w * h > MAX_PIXELS) { bmp.close(); return f }
    const c = document.createElement('canvas')
    c.width = w; c.height = h
    const g = c.getContext('2d', { willReadFrequently: true })
    if (!g) { bmp.close(); return f }
    g.drawImage(bmp, 0, 0)
    bmp.close()
    const orig = g.getImageData(0, 0, w, h).data
    // transparence : le passage par le canvas (alpha prémultiplié) peut arrondir des pixels → on n'y touche pas
    for (let i = 3; i < orig.length; i += 4) if (orig[i] !== 255) return f
    const webp = await new Promise<Blob | null>((res) => c.toBlob(res, 'image/webp', 1))
    c.width = c.height = 0
    if (!webp || webp.type !== 'image/webp' || webp.size > f.size * 0.9) return f
    const back = await pixels(webp, w, h)
    if (!back || back.length !== orig.length) return f
    for (let i = 0; i < orig.length; i++) if (orig[i] !== back[i]) return f
    return webp
  } catch { return f }
}
