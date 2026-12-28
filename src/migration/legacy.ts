/**
 * Conversion de l'ancien carnet (notesTSSR.html) vers Trame.
 *
 * Entrée : le fichier de sauvegarde JSON que l'ancien carnet écrit (sauvegarde auto ou manuelle).
 * L'ancien carnet n'est jamais modifié : on ne fait que lire ce fichier, et on peut réimporter à volonté.
 *
 * Pour chaque note : HTML → (préparation) → document Tiptap, puis CONTRÔLE : on compare le texte et le
 * nombre de chaque objet (images, dessins, tableaux, cellules, vidéos, PDF, liens…) avant/après.
 * Le rapport liste toute différence ; rien n'est jeté en silence.
 */
import { getSchema, type JSONContent } from '@tiptap/core'
import { DOMParser as PMDOMParser, type Schema } from '@tiptap/pm/model'
import { schemaExtensions } from '../editor/schema'
import { dataUrlToBytes, prepare, ASSET_PREFIX, type Asset } from '../store/assets'
import { externalizeSvg, isSvgDataUrl, MIN_EXTERNAL } from '../store/externalize'
import type { Note, Version } from '../model'

export interface LegacyNote {
  id: string
  title?: string
  folder?: string
  html?: string
  created?: number
  updated?: number
  pinned?: boolean
  [k: string]: unknown
}

export interface LegacyBackup {
  version?: number
  saved?: number
  folders?: string[]
  deleted?: string[]
  notes: LegacyNote[]
  templates?: unknown[]
  tplDeleted?: unknown[]
  /** export complet (optionnel) : historique des versions par note */
  history?: Record<string, { imgs: Record<string, string>; list: { t: number; title: string; html: string; why?: string }[] }>
}

export interface Stats {
  text: string
  images: number
  drawings: number
  tables: number
  cells: number
  videos: number
  youtube: number
  pdfs: number
  noteLinks: number
  links: number
  checklists: number
  callouts: number
  codeBlocks: number
  raw: number
}

export interface NoteReport {
  id: string
  title: string
  ok: boolean
  problems: string[]
  before: Omit<Stats, 'text'> & { chars: number }
  after: Omit<Stats, 'text'> & { chars: number }
}

export interface ConversionResult {
  notes: Note[]
  versions: Version[]
  assets: Asset[]
  folders: string[]
  reports: NoteReport[]
  templates: unknown[]
}

let schemaCache: Schema | null = null
export const noteSchema = () => (schemaCache ??= getSchema(schemaExtensions()))

export function isLegacyBackup(x: unknown): x is LegacyBackup {
  return !!x && typeof x === 'object' && Array.isArray((x as LegacyBackup).notes)
}

// ------------------------------------------------------------------ préparation du HTML
const BLOCK_CHILD = /^(P|DIV|H[1-6]|UL|OL|BLOCKQUOTE|PRE|TABLE|HR|FIGURE|VIDEO|DETAILS|DL)$/

/** Corrige ce que le parseur ne sait pas lire tel quel, et sort les gros fichiers du texte. */
export async function prepareHtml(html: string, assets: Map<string, Asset>): Promise<HTMLElement> {
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html')
  const body = doc.body

  // <font color> (vieux execCommand) → <span style="color">
  body.querySelectorAll('font').forEach((f) => {
    const s = doc.createElement('span')
    const c = f.getAttribute('color')
    if (c) s.style.color = c
    s.append(...f.childNodes)
    f.replaceWith(s)
  })
  // <div> simple (sans classe connue) au contenu « en ligne » → <p> (garde l'alignement)
  ;[...body.querySelectorAll('div')].reverse().forEach((d) => {
    if (d.classList.contains('callout') || d.classList.contains('imgrow') || d.hasAttribute('data-raw')) return
    if ([...d.children].some((c) => BLOCK_CHILD.test(c.tagName))) return
    const p = doc.createElement('p')
    for (const a of [...d.attributes]) p.setAttribute(a.name, a.value)
    p.append(...d.childNodes)
    d.replaceWith(p)
  })
  // <p> qui ne contient qu'un objet (image collée…) : l'objet devient un bloc, sans paragraphe vide autour
  body.querySelectorAll('p').forEach((p) => {
    const kids = [...p.childNodes].filter((c) => !(c.nodeType === 3 && !c.textContent!.trim()) && !(c.nodeName === 'BR'))
    if (kids.length && kids.every((c) => c.nodeType === 1 && (c as Element).matches('img, video, a.yt, figure'))) p.replaceWith(...kids)
  })
  // alignement posé avec l'ancien attribut align=""
  body.querySelectorAll('[align]').forEach((e) => {
    const h = e as HTMLElement
    if (!h.style.textAlign) h.style.textAlign = h.getAttribute('align') || ''
  })

  // fichiers intégrés (data:) → magasin de fichiers ; les dessins gardent leur SVG (il contient leurs
  // données), mais les images qu'il embarque (fond d'une capture annotée, page de PDF) sortent aussi
  const take = async (e: Element, attr: string) => {
    const v = e.getAttribute(attr) || ''
    if (!v.startsWith('data:') || v.length < MIN_EXTERNAL) return
    const b = dataUrlToBytes(v)
    if (!b) return
    const a = await prepare(b.type, b.data)
    assets.set(a.id, a)
    e.setAttribute(attr, ASSET_PREFIX + a.id)
  }
  for (const e of body.querySelectorAll('img:not(.ink)')) await take(e, 'src')
  for (const e of body.querySelectorAll('video, video source')) await take(e, 'src')
  for (const e of body.querySelectorAll('a.pdfatt')) await take(e, 'href')
  for (const e of body.querySelectorAll('img.ink')) {
    const v = e.getAttribute('src') || ''
    if (isSvgDataUrl(v)) { const s = await externalizeSvg(v, assets); if (s !== v) e.setAttribute('src', s) }
  }
  return body
}

// ------------------------------------------------------------------ statistiques de contrôle
const squash = (s: string) => s.replace(/[\s\u200b]+/g, '')

export function statsOfHtml(body: HTMLElement): Stats {
  const c = body.cloneNode(true) as HTMLElement
  const n = (sel: string) => c.querySelectorAll(sel).length
  const st: Stats = {
    text: '',
    images: n('img:not(.ink)') - n('a.yt img'),
    drawings: n('img.ink'),
    tables: n('table'),
    cells: n('td, th'),
    videos: n('video'),
    youtube: n('a.yt'),
    pdfs: n('a.pdfatt'),
    noteLinks: n('a[href^="#note="]'),
    links: n('a[href]:not(.yt):not(.pdfatt):not([href^="#note="])'),
    checklists: n('ul.checklist'),
    callouts: n('div.callout'),
    codeBlocks: n('pre'),
    raw: n('details, svg, canvas, iframe, object, embed, audio, dl, math'),
  }
  c.querySelectorAll('a.yt, a.pdfatt').forEach((x) => x.remove())
  c.querySelectorAll('details, svg, canvas, iframe, object, embed, audio, dl, math').forEach((x) => x.replaceWith(c.ownerDocument.createTextNode(x.textContent || '')))
  st.text = squash(c.textContent || '')
  return st
}

export function statsOfDoc(doc: JSONContent): Stats {
  const st: Stats = { text: '', images: 0, drawings: 0, tables: 0, cells: 0, videos: 0, youtube: 0, pdfs: 0, noteLinks: 0, links: 0, checklists: 0, callouts: 0, codeBlocks: 0, raw: 0 }
  const parts: string[] = []
  const walk = (n: JSONContent) => {
    switch (n.type) {
      case 'text':
        parts.push(n.text || '')
        if (n.marks?.some((m) => m.type === 'link')) st.links++ // compté par morceau : regroupé plus bas
        break
      case 'image': st.images++; if (n.attrs?.caption) parts.push(n.attrs.caption); break
      case 'drawing': st.drawings++; if (n.attrs?.caption) parts.push(n.attrs.caption); break
      case 'table': st.tables++; break
      case 'tableCell': case 'tableHeader': st.cells++; break
      case 'video': st.videos++; break
      case 'youtube': st.youtube++; break
      case 'pdfAttachment': st.pdfs++; break
      case 'noteLink': st.noteLinks++; parts.push(n.attrs?.title || ''); break
      case 'taskList': st.checklists++; break
      case 'callout': st.callouts++; break
      case 'codeBlock': st.codeBlocks++; break
      case 'rawHtml': {
        st.raw++
        const d = new DOMParser().parseFromString(`<body>${n.attrs?.html || ''}</body>`, 'text/html')
        parts.push(d.body.textContent || '')
        break
      }
    }
    n.content?.forEach(walk)
  }
  walk(doc)
  st.links = countLinks(doc)
  st.text = squash(parts.join(''))
  return st
}

/** Nombre de liens distincts : des morceaux de texte consécutifs avec le même lien = un seul lien. */
function countLinks(doc: JSONContent): number {
  let k = 0
  const walk = (n: JSONContent) => {
    if (n.content) {
      let prev: string | null = null
      for (const c of n.content) {
        const href = c.type === 'text' ? c.marks?.find((m) => m.type === 'link')?.attrs?.href ?? null : null
        if (href && href !== prev) k++
        prev = href
        walk(c)
      }
    }
  }
  walk(doc)
  return k
}

function compare(a: Stats, b: Stats): string[] {
  const out: string[] = []
  const label: Record<string, string> = { images: 'images', drawings: 'dessins', tables: 'tableaux', cells: 'cellules de tableau', videos: 'vidéos', youtube: 'vidéos YouTube', pdfs: 'PDF joints', noteLinks: 'liens vers des notes', links: 'liens web', checklists: 'listes de tâches', callouts: 'encadrés', codeBlocks: 'blocs de code', raw: 'éléments gardés tels quels' }
  for (const k of Object.keys(label) as (keyof Stats)[]) {
    if (a[k] !== b[k]) out.push(`${label[k]} : ${a[k]} avant, ${b[k]} après`)
  }
  if (a.text !== b.text) {
    let i = 0
    while (i < a.text.length && a.text[i] === b.text[i]) i++
    out.push(`texte différent à partir de « ${a.text.slice(Math.max(0, i - 20), i + 30)} » (avant) / « ${b.text.slice(Math.max(0, i - 20), i + 30)} » (après) — ${a.text.length} → ${b.text.length} caractères`)
  }
  return out
}

const pub = (s: Stats) => { const { text, ...rest } = s; return { ...rest, chars: text.length } }

// ------------------------------------------------------------------ conversion
export async function htmlToDoc(html: string, assets: Map<string, Asset>): Promise<{ doc: JSONContent; before: Stats; after: Stats }> {
  const body = await prepareHtml(html || '', assets)
  const before = statsOfHtml(body)
  const pm = PMDOMParser.fromSchema(noteSchema()).parse(body)
  const doc = pm.toJSON() as JSONContent
  return { doc, before, after: statsOfDoc(doc) }
}

export interface ConvertOptions {
  /** notes déjà présentes dans Trame (pour la réimportation) */
  existing?: Map<string, Note>
  onProgress?: (done: number, total: number) => void
}

export async function convertBackup(b: LegacyBackup, opt: ConvertOptions = {}): Promise<ConversionResult> {
  const assets = new Map<string, Asset>()
  const notes: Note[] = []
  const versions: Version[] = []
  const reports: NoteReport[] = []
  const deleted = new Set(b.deleted || [])
  const now = Date.now()
  const list = b.notes.filter((n) => n && n.id && !deleted.has(n.id))
  let i = 0
  for (const ln of list) {
    const { doc, before, after } = await htmlToDoc(String(ln.html ?? ''), assets)
    const problems = compare(before, after)
    reports.push({ id: ln.id, title: ln.title || 'Sans titre', ok: !problems.length, problems, before: pub(before), after: pub(after) })

    const note: Note = {
      id: ln.id,
      title: ln.title || '',
      folder: ln.folder || 'Général',
      doc,
      created: ln.created || ln.updated || now,
      updated: ln.updated || now,
      pinned: !!ln.pinned,
      legacyId: ln.id,
      imported: now,
    }
    const cur = opt.existing?.get(ln.id)
    if (cur) {
      const editedInTrame = cur.imported ? cur.updated > cur.imported : true
      if (editedInTrame) {
        // modifiée dans Trame depuis le dernier import : on GARDE la version Trame, l'ancienne va dans l'historique
        versions.push({ noteId: ln.id, t: now, title: note.title, doc, why: "Version de l'ancien carnet (réimport)" })
        i++
        opt.onProgress?.(i, list.length)
        continue
      }
      versions.push({ noteId: ln.id, t: now - 1, title: cur.title, doc: cur.doc, why: 'Avant réimport' })
    }
    notes.push(note)

    // historique (si l'export le contient)
    const h = b.history?.[ln.id]
    if (h?.list?.length) {
      for (const v of h.list) {
        const html = v.html.replace(/dataref:([\w]+_\d+)/g, (_m, k) => h.imgs?.[k] || '')
        const r = await htmlToDoc(html, assets)
        versions.push({ noteId: ln.id, t: v.t, title: v.title, doc: r.doc, why: v.why || 'Ancien carnet' })
      }
    }
    i++
    opt.onProgress?.(i, list.length)
    if (i % 20 === 0) await new Promise((r) => setTimeout(r, 0)) // laisse respirer l'interface
  }
  const folders = [...new Set([...(b.folders || []), ...notes.map((n) => n.folder)])]
  return { notes, versions, assets: [...assets.values()], folders, reports, templates: b.templates || [] }
}
