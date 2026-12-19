/** Lecture de la version allégée (page du lien) : vignettes décodées, page reconstruite. Sans l'éditeur. */
import { pageFromBodies } from '../page'
export { loadNoteCss, setNoteCss } from '../page'
import { PLACEHOLDER, type LiteMeta } from './lite'

/** Les vignettes en adresses data: (WebP), dans l'ordre. Tableau vide si le navigateur ne sait pas les décoder. */
export async function thumbUrls(meta: LiteMeta, data: Uint8Array): Promise<string[]> {
  const t = meta.thumbs
  if (!t || !t.frames.length) return []
  const parts: Uint8Array[] = []
  let at = 0
  for (const n of t.sizes) { parts.push(data.subarray(at, at + n)); at += n }
  if (t.codec === 'webp') return Promise.all(parts.map((p) => new Promise<string>((res) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.readAsDataURL(new Blob([p as BlobPart], { type: 'image/webp' })) })))
  if (typeof VideoDecoder === 'undefined') return []
  const cfg: VideoDecoderConfig = { codec: t.codecString ?? 'av01.0.08M.08', codedWidth: t.w, codedHeight: t.h }
  try { if (!(await VideoDecoder.isConfigSupported(cfg)).supported) return [] } catch { return [] }
  const out: string[] = new Array(t.frames.length).fill('')
  const cv = document.createElement('canvas')
  let err = false
  const dec = new VideoDecoder({
    output: (f) => {
      const i = Math.round(f.timestamp / 1_000_000)
      const fr = t.frames[i]
      if (fr) {
        cv.width = fr.w; cv.height = fr.h
        cv.getContext('2d')!.drawImage(f, 0, 0, fr.w, fr.h, 0, 0, fr.w, fr.h)
        out[i] = cv.toDataURL('image/webp', 0.92)
      }
      f.close()
    },
    error: () => { err = true },
  })
  // une erreur de décodage ne doit jamais bloquer la page : sans aperçus, le texte reste lisible
  try {
    dec.configure(cfg)
    parts.forEach((p, i) => dec.decode(new EncodedVideoChunk({ type: (t.keys?.[i] ?? i === 0) ? 'key' : 'delta', timestamp: i * 1_000_000, data: p })))
    await dec.flush()
  } catch { err = true }
  if (dec.state !== 'closed') try { dec.close() } catch { /* déjà fermé */ }
  return err ? [] : out
}

/** La page HTML de la version allégée (vignettes en place, ou un cadre « image dans la version complète »). */
export function litePage(meta: LiteMeta, thumbs: string[], banner: string): string {
  const missing = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="480" height="90"><rect width="100%" height="100%" rx="10" fill="#eceef6"/><text x="50%" y="54%" text-anchor="middle" font-family="Segoe UI,sans-serif" font-size="15" fill="#6b7090">Image : dans la version complète</text></svg>')
  const re = new RegExp(PLACEHOLDER.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&') + '#T(\\d+)', 'g')
  const notes = meta.notes.map((n) => ({ ...n, html: n.html.replace(re, (_, i: string) => thumbs[+i] || missing) }))
  return pageFromBodies(notes, { title: meta.title, when: new Date(meta.when), banner })
}
