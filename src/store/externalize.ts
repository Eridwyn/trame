/**
 * Sortir les gros fichiers du texte des notes.
 *
 * Un document de note ne doit contenir que du texte et des références « asset:<empreinte> ».
 * Ce module repère tout ce qui est encore intégré en « data: » et le range dans le magasin de fichiers :
 *  - images, vidéos, PDF joints : l'attribut entier devient une référence ;
 *  - dessins : le dessin (SVG + ses données) reste dans la note, mais les images qu'il embarque
 *    (fond d'une capture annotée, page de PDF…) deviennent des références à l'intérieur du SVG.
 *
 * Règle anti-perte : on ne remplace un dessin que si sa version « ré-assemblée » (références
 * remplacées par les octets) est identique, caractère pour caractère, au SVG d'origine.
 */
import type { JSONContent } from '@tiptap/core'
import { ASSET_PREFIX, bytesToDataUrl, dataUrlToBytes, prepare, type Asset } from './assets'

/** En dessous de cette taille, une donnée intégrée reste dans le texte (petites icônes). */
export const MIN_EXTERNAL = 1024

const SVG_PREFIX = /^data:image\/svg\+xml(;[^,]*)?,/i
/** href / xlink:href d'une balise <image> dans le SVG, avec la valeur (data: ou asset:). */
const HREF_RE = /(\s(?:xlink:)?href\s*=\s*)(['"])((?:data|asset):[^'"]*)\2/g

export type Sink = Map<string, Asset>
export type Loader = (id: string) => Promise<Asset | undefined>

// ------------------------------------------------------------------ SVG des dessins
export interface SvgParts { svg: string; base64: boolean }

/** Décode un dessin stocké en URL data:image/svg+xml (encodage %… ou base64). */
export function decodeSvg(src: string): SvgParts | null {
  const m = SVG_PREFIX.exec(src)
  if (!m) return null
  const body = src.slice(m[0].length)
  const base64 = /;base64/i.test(m[1] || '')
  try {
    if (base64) {
      const bin = atob(body.replace(/\s+/g, ''))
      const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0))
      return { svg: new TextDecoder().decode(bytes), base64 }
    }
    return { svg: decodeURIComponent(body), base64 }
  } catch {
    return null
  }
}

/** Même encodage que le module de dessin (lisible, compact). */
export function encodeSvg(svg: string): string {
  try {
    // un seul passage : rien n'est encodé deux fois, et decodeURIComponent redonne exactement le SVG
    return 'data:image/svg+xml;charset=utf-8,' + svg.replace(/[%#"<>&]|[^\x20-\x7E]+/g, (c) =>
      /^[%#"<>&]$/.test(c) ? '%' + c.charCodeAt(0).toString(16).toUpperCase() : encodeURIComponent(c))
  } catch {
    // caractère invalide (moitié de caractère Unicode) : base64, sans perte
    const b = new TextEncoder().encode(svg)
    let s = ''
    for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000))
    return 'data:image/svg+xml;base64,' + btoa(s)
  }
}

export const isSvgDataUrl = (s: unknown): s is string => typeof s === 'string' && SVG_PREFIX.test(s)
/** Le dessin contient-il des images encore intégrées ? */
export function svgHasInlineImages(src: string): boolean {
  const p = decodeSvg(src)
  if (!p) return false
  for (const m of p.svg.matchAll(HREF_RE)) if (m[3].startsWith('data:') && m[3].length >= MIN_EXTERNAL) return true
  return false
}
/** Le dessin contient-il des références au magasin de fichiers ? */
export function svgHasRefs(src: string): boolean {
  if (!isSvgDataUrl(src) || !src.includes('asset')) return false
  const p = decodeSvg(src)
  return !!p && [...p.svg.matchAll(HREF_RE)].some((m) => m[3].startsWith(ASSET_PREFIX))
}

/**
 * Sort les images intégrées d'un dessin. Rend la nouvelle URL du dessin (ou l'originale si rien à faire
 * ou si le contrôle de fidélité échoue). Les fichiers sortis sont ajoutés à `sink`.
 */
export async function externalizeSvg(src: string, sink: Sink): Promise<string> {
  const p = decodeSvg(src)
  if (!p) return src
  const found = [...p.svg.matchAll(HREF_RE)].filter((m) => m[3].startsWith('data:') && m[3].length >= MIN_EXTERNAL)
  if (!found.length) return src
  const local = new Map<string, Asset>()
  const byValue = new Map<string, string>()
  for (const m of found) {
    if (byValue.has(m[3])) continue
    const b = dataUrlToBytes(m[3])
    if (!b) continue
    const a = await prepare(b.type, b.data)
    local.set(a.id, a)
    byValue.set(m[3], a.id)
  }
  if (!byValue.size) return src
  const out = p.svg.replace(HREF_RE, (all, pre, q, v) => {
    const id = byValue.get(v)
    return id ? `${pre}${q}${ASSET_PREFIX}${id}${q}` : all
  })
  // contrôle : ré-assembler doit redonner exactement le SVG d'origine
  const back = await inlineSvgText(out, async (id) => local.get(id))
  if (back.svg !== p.svg || back.missing.length) return src
  const enc = encodeSvg(out)
  if (decodeSvg(enc)?.svg !== out) return src
  for (const a of local.values()) sink.set(a.id, a)
  return enc
}

async function inlineSvgText(svg: string, load: Loader): Promise<{ svg: string; missing: string[] }> {
  const ids = new Set<string>()
  for (const m of svg.matchAll(HREF_RE)) if (m[3].startsWith(ASSET_PREFIX)) ids.add(m[3].slice(ASSET_PREFIX.length))
  const urls = new Map<string, string>()
  const missing: string[] = []
  for (const id of ids) {
    const a = await load(id)
    if (a) urls.set(id, bytesToDataUrl(a.type, a.data))
    else missing.push(id)
  }
  const out = svg.replace(HREF_RE, (all, pre, q, v: string) => {
    if (!v.startsWith(ASSET_PREFIX)) return all
    const u = urls.get(v.slice(ASSET_PREFIX.length))
    return u ? `${pre}${q}${u}${q}` : all // fichier introuvable : la référence reste (jamais effacée)
  })
  return { svg: out, missing }
}

/** Remet les octets des images dans le dessin (pour l'afficher ou l'ouvrir dans le module de dessin). */
export async function inlineSvg(src: string, load: Loader): Promise<{ src: string; svg: string; missing: string[] }> {
  const p = decodeSvg(src)
  if (!p) return { src, svg: '', missing: [] }
  const r = await inlineSvgText(p.svg, load)
  return { src: r.missing.length || r.svg !== p.svg ? encodeSvg(r.svg) : src, svg: r.svg, missing: r.missing }
}

// ------------------------------------------------------------------ documents de notes
const ATTR_OF: Record<string, string> = { image: 'src', video: 'src', pdfAttachment: 'href' }

const bigData = (v: unknown): v is string => typeof v === 'string' && v.startsWith('data:') && v.length >= MIN_EXTERNAL

/** Le document contient-il encore un gros fichier intégré ? (rapide : ne fait aucun calcul d'empreinte) */
export function docHasInline(doc: JSONContent | undefined): boolean {
  if (!doc) return false
  const a = doc.attrs
  if (doc.type && a) {
    const k = ATTR_OF[doc.type]
    if (k && bigData(a[k])) return true
    if (doc.type === 'drawing' && isSvgDataUrl(a.src) && a.src.length >= MIN_EXTERNAL && svgHasInlineImages(a.src)) return true
  }
  return !!doc.content?.some(docHasInline)
}

/**
 * Rend une copie du document où tous les gros fichiers intégrés sont devenus des références.
 * Le document d'entrée n'est jamais modifié. Si rien n'est à sortir, rend le même objet.
 */
export async function externalizeDoc(doc: JSONContent, sink: Sink): Promise<JSONContent> {
  if (!docHasInline(doc)) return doc
  const walk = async (n: JSONContent): Promise<JSONContent> => {
    let out = n
    const a = n.attrs
    if (n.type && a) {
      const k = ATTR_OF[n.type]
      if (k && bigData(a[k])) {
        const b = dataUrlToBytes(a[k])
        if (b) {
          const asset = await prepare(b.type, b.data)
          sink.set(asset.id, asset)
          out = { ...out, attrs: { ...a, [k]: ASSET_PREFIX + asset.id } }
        }
      } else if (n.type === 'drawing' && isSvgDataUrl(a.src)) {
        const s = await externalizeSvg(a.src, sink)
        if (s !== a.src) out = { ...out, attrs: { ...a, src: s } }
      }
    }
    if (n.content?.length && n.content.some(docHasInline)) {
      const kids: JSONContent[] = []
      for (const c of n.content) kids.push(await walk(c))
      out = { ...out, content: kids }
    }
    return out
  }
  return walk(doc)
}

/**
 * Forme enregistrée d'un dessin ou d'une image (fichiers intégrés devenus des références « asset: »), sans rien
 * écrire : deux formes d'un même contenu, l'une encore dans l'éditeur, l'autre relue de la base, donnent la même
 * (l'identifiant d'un fichier est son empreinte). Sert à reconnaître un dessin (audit 0.3.8 v6, données M3).
 */
export async function storedForm(src: string): Promise<string> {
  if (isSvgDataUrl(src)) return externalizeSvg(src, new Map())
  if (!bigData(src)) return src
  const b = dataUrlToBytes(src)
  return b ? ASSET_PREFIX + (await prepare(b.type, b.data)).id : src
}

/** Toutes les références « asset: » d'un document (images, vidéos, PDF, et images des dessins). */
export function docRefs(doc: JSONContent | undefined, out = new Set<string>()): Set<string> {
  if (!doc) return out
  const a = doc.attrs
  if (doc.type && a) {
    const k = ATTR_OF[doc.type]
    if (k && typeof a[k] === 'string' && a[k].startsWith(ASSET_PREFIX)) out.add(a[k].slice(ASSET_PREFIX.length))
    if (doc.type === 'drawing' && typeof a.src === 'string') {
      if (a.src.startsWith(ASSET_PREFIX)) out.add(a.src.slice(ASSET_PREFIX.length))
      else if (svgHasRefs(a.src)) {
        const p = decodeSvg(a.src)!
        for (const m of p.svg.matchAll(HREF_RE)) if (m[3].startsWith(ASSET_PREFIX)) out.add(m[3].slice(ASSET_PREFIX.length))
      }
    }
  }
  doc.content?.forEach((c) => docRefs(c, out))
  return out
}
