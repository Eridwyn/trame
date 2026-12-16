/**
 * Import d'un dossier entier : le plan (ce qui sera créé, ce qui est ignoré) et la conversion
 * de chaque fichier en note. L'arborescence devient des dossiers de notes « Racine / Sous / … ».
 *
 *  - PDF → une note (pages en images annotables, ou texte, ou pièce jointe) ;
 *  - Word (.docx), Markdown (.md), texte, pages web (.html) → une note modifiable ; CSV → un tableau ;
 *  - images et vidéos d'un dossier → une note « Images » (sauf celles déjà montrées par un .md) ;
 *  - le reste (.zip, .doc, .xlsx…) → une note « Fichiers » avec les pièces jointes.
 *
 * Les dossiers cachés (.obsidian, .git…) et les fichiers système sont ignorés. Chaque note garde
 * son origine : réimporter le même dossier ne crée pas de doublon.
 *
 * Un export Notion est préparé avant (voir notion.ts) : chaque fichier garde alors son chemin d'origine
 * (`notion`) pour refaire les liens, et son identifiant Notion sert d'origine.
 */
import { generateJSON, type JSONContent } from '@tiptap/core'
import { schemaExtensions } from '../editor/schema'
import { uid, type Note } from '../model'
import * as assets from '../store/assets'
import { clean } from './web'
import { notionMd, csvToHtml, parseCsv, joinRel, pathKey, notionUrlId, type NotionMeta } from './notion'

export type Kind = 'pdf' | 'word' | 'md' | 'text' | 'code' | 'table' | 'html' | 'image' | 'video' | 'other'

export const SEP = ' / '
/** au-delà, un fichier n'est pas importé (stocké dans le coffre, synchronisé…) */
export const MAX_FILE = 100 * 1024 * 1024
/** au-delà, un fichier texte est joint au lieu d'être converti */
const MAX_TEXT = 2 * 1024 * 1024

export interface InFile { file: File; rel: string; notion?: NotionMeta }
export interface Entry { file: File; rel: string; dir: string[]; name: string; kind: Kind; id: string; notion?: NotionMeta }
export interface Group { dir: string[]; kind: 'images' | 'files'; entries: Entry[]; id: string; origin: string }
export interface Plan {
  root: string
  /** une note par fichier (PDF, Word, md, texte…) */
  singles: Entry[]
  /** notes qui regroupent les images / les pièces jointes d'un dossier */
  groups: Group[]
  /** images montrées dans un .md (rangées dans la note du .md, pas dans « Images ») */
  embedded: Map<string, Entry>
  folders: string[]
  skipped: { rel: string; why: string }[]
  already: number
  counts: Record<Kind, number>
  bytes: number
}

const EXT: [RegExp, Kind][] = [
  [/\.pdf$/i, 'pdf'],
  [/\.docx$/i, 'word'],
  [/\.(md|markdown)$/i, 'md'],
  [/\.txt$/i, 'text'],
  [/\.(ps1|psm1|sh|bash|bat|cmd|py|js|ts|json|xml|ya?ml|ini|conf|cfg|log|sql|vbs|reg|toml|cisco|ios)$/i, 'code'],
  [/\.csv$/i, 'table'],
  [/\.html?$/i, 'html'],
  [/\.(png|jpe?g|gif|webp|bmp|svg|avif|ico)$/i, 'image'],
  [/\.(mp4|webm|ogv|mov|m4v)$/i, 'video'],
]
export function classify(name: string): Kind {
  for (const [re, k] of EXT) if (re.test(name)) return k
  return 'other'
}

const SYSTEM = /^(thumbs\.db|desktop\.ini|\.ds_store|~\$.*|.*\.tmp|.*\.crdownload|.*\.part)$/i
export const folderName = (dir: string[]) => dir.join(SEP)
export const originOf = (rel: string) => 'dossier:' + rel
/** Origine d'une note importée : l'identifiant Notion s'il y en a un (stable d'un export à l'autre), sinon le chemin. */
export const entryOrigin = (e: { rel: string; notion?: NotionMeta }) => (e.notion?.id ? 'notion:' + e.notion.id : originOf(e.rel))
export const baseName = (name: string) => name.replace(/\.[^.]+$/, '') || name

/** Fichiers choisis → plan d'import (rien n'est écrit). existing = origines déjà importées. */
export function planImport(files: InFile[], existing: Set<string> = new Set()): Plan {
  const counts = Object.fromEntries(['pdf', 'word', 'md', 'text', 'code', 'table', 'html', 'image', 'video', 'other'].map((k) => [k, 0])) as Record<Kind, number>
  const plan: Plan = { root: '', singles: [], groups: [], embedded: new Map(), folders: [], skipped: [], already: 0, counts, bytes: 0 }
  const groups = new Map<string, Group>()
  const folders = new Set<string>()
  for (const { file, rel, notion } of [...files].sort((a, b) => a.rel.localeCompare(b.rel, 'fr', { numeric: true }))) {
    const parts = rel.split(/[\\/]/).map((s) => s.trim()).filter(Boolean)
    const name = parts.pop() || file.name
    if (!plan.root && parts.length) plan.root = parts[0]
    if (parts.some((p) => p.startsWith('.'))) continue // dossiers cachés (.obsidian, .git…) : sans intérêt, sans le signaler
    if (name.startsWith('.') || SYSTEM.test(name)) continue
    if (file.size > MAX_FILE) { plan.skipped.push({ rel, why: `trop lourd (${mo(file.size)})` }); continue }
    if (!file.size) { plan.skipped.push({ rel, why: 'fichier vide' }); continue }
    const dir = parts.length ? parts : [plan.root || 'Import']
    let kind = classify(name)
    if ((kind === 'text' || kind === 'code' || kind === 'table' || kind === 'md' || kind === 'html') && file.size > MAX_TEXT) kind = 'other'
    const e: Entry = { file, rel, dir, name, kind, id: uid(), notion }
    plan.counts[kind]++
    plan.bytes += file.size
    if (kind === 'image' || kind === 'video' || kind === 'other') {
      const gk = kind === 'other' ? 'files' : 'images'
      const key = folderName(dir) + '#' + gk
      let g = groups.get(key)
      if (!g) groups.set(key, (g = { dir, kind: gk, entries: [], id: uid(), origin: originOf(dir.join('/') + '/#' + gk) }))
      g.entries.push(e)
    } else {
      if (existing.has(entryOrigin(e))) { plan.already++; continue }
      plan.singles.push(e)
    }
    for (let i = 1; i <= dir.length; i++) folders.add(folderName(dir.slice(0, i)))
  }
  for (const g of groups.values()) {
    if (existing.has(g.origin)) { plan.already += g.entries.length; continue }
    plan.groups.push(g)
  }
  plan.folders = [...folders]
  return plan
}

const mo = (n: number) => n >= 1048576 ? (n / 1048576).toFixed(1).replace('.', ',') + ' Mo' : Math.max(1, Math.round(n / 1024)) + ' Ko'
export const sizeLabel = mo

// ------------------------------------------------------------------ Markdown (Obsidian compris)

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim()

/** Retrouve, pour les liens d'un .md, les fichiers et notes du même import (comme Obsidian : par nom, ou par chemin relatif). */
export class Resolver {
  private byName = new Map<string, Entry>()
  private byPath = new Map<string, Entry>()
  private titles = new Map<string, { id: string; title: string }>()
  /** export Notion : chemin d'origine (avec identifiants) et identifiant Notion → fichier */
  private byOrig = new Map<string, Entry>()
  private byNotionId = new Map<string, Entry>()
  private singles: Entry[]
  constructor(plan: Plan, others: { id: string; title: string }[] = []) {
    this.singles = plan.singles
    const all = [...plan.singles, ...plan.groups.flatMap((g) => g.entries)]
    for (const n of others) if (n.title) this.titles.set(norm(n.title), n)
    for (const e of all) {
      if (!this.byName.has(norm(e.name))) this.byName.set(norm(e.name), e)
      this.byPath.set(norm(e.rel), e)
      if (e.notion) {
        this.byOrig.set(pathKey(e.notion.orig), e)
        if (e.notion.id && !this.byNotionId.has(e.notion.id)) this.byNotionId.set(e.notion.id, e)
        for (const t of e.notion.tables?.keys() ?? []) if (!this.byOrig.has(t)) this.byOrig.set(t, e) // lien vers le CSV d'une base → sa page
      }
    }
    for (const e of plan.singles) this.titles.set(norm(baseName(e.name)), { id: e.id, title: baseName(e.name) })
  }
  file(target: string, from: Entry): Entry | undefined {
    let t = target.split('|')[0].split('#')[0].trim()
    try { t = decodeURIComponent(t) } catch { /* tel quel */ }
    if (!t || /^[a-z]+:/i.test(t)) return undefined
    if (from.notion) { const e = this.byOrig.get(pathKey(joinRel(from.notion.orig, target))); if (e) return e }
    // chemin relatif au .md
    const parts = [...from.rel.split('/').slice(0, -1)]
    for (const p of t.replace(/^\.\//, '').split('/')) { if (p === '..') parts.pop(); else if (p !== '.') parts.push(p) }
    return this.byPath.get(norm(parts.join('/'))) ?? this.byName.get(norm(t.split('/').pop()!)) ?? this.byName.get(norm(t.split('/').pop()! + '.md'))
  }
  /** Note d'une page Notion (lien notion.so…-<id>). */
  notionId(id: string): Entry | undefined { return this.byNotionId.get(id) }
  /** Note d'une ligne de base Notion : page « titre » rangée dans le sous-dossier de la base. */
  row(title: string, dir: string[]): Entry | undefined {
    const t = norm(title), d = norm(dir.join('/'))
    return this.singles.find((e) => e.kind === 'md' && norm(e.dir.join('/')) === d && norm(baseName(e.name)) === t)
  }
  note(target: string): { id: string; title: string } | undefined {
    const t = target.split('|')[0].split('#')[0].trim().split('/').pop()!
    return this.titles.get(norm(baseName(t))) ?? this.titles.get(norm(t))
  }
}

const IMG_MARK = 'trame-img:'
const NOTE_MARK = 'trame-note:'
const escMd = (s: string) => s.replace(/[[\]()\\]/g, '\\$&')

/**
 * Markdown → HTML. Les images (![[x.png]], ![](x.png)) et liens [[Note]] vers des fichiers de
 * l'import sont remplacés par des marques résolues ensuite. used reçoit les images montrées.
 */
export async function mdToHtml(md: string, from: Entry, r: Resolver, used: Map<string, Entry>): Promise<{ html: string; images: Map<string, Entry> }> {
  const { marked } = await import('marked')
  const images = new Map<string, Entry>()
  const pending: Promise<void>[] = []
  const noteOf = (e: Entry | undefined) => (e && (e.kind === 'md' || e.kind === 'table' || e.kind === 'word' || e.kind === 'pdf' || e.kind === 'html' || e.kind === 'text') ? { id: e.id, title: baseName(e.name) } : undefined)
  const img = (e: Entry, alt: string) => { images.set(e.id, e); used.set(e.rel, e); return `![${escMd(alt)}](${IMG_MARK}${e.id})` }
  let t = md.replace(/^﻿/, '').replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '') // en-tête YAML (Obsidian)
  // export Notion : titre en double, propriétés, bases de données (CSV → tableau), liens notion.so
  const tables: string[] = []
  if (from.notion) {
    const meta = from.notion
    t = notionMd(t, baseName(from.name), (target) => {
      const csv = meta.tables?.get(pathKey(joinRel(meta.orig, target)))
      if (!csv) return null
      tables.push('')
      const n = tables.length - 1
      const rowsDir = [...from.dir, baseName(from.name)]
      pending.push(csv.text().then((txt) => { tables[n] = csvToHtml(parseCsv(txt), (title, tg) => noteOf(tg ? (r.file(tg, from) ?? r.notionId(notionUrlId(tg) || '')) : r.row(title, rowsDir))) }))
      return `<div data-trame-table="${n}"></div>`
    })
    t = t.replace(/(?<!!)\[([^\]]*)\]\(<?(https?:\/\/[^)>\s]+)>?\)/g, (all, txt: string, url: string) => {
      const id = notionUrlId(url)
      const e = id ? r.notionId(id) : undefined
      return e ? `[${txt || baseName(e.name)}](${NOTE_MARK}${e.id})` : all
    })
  }
  // ![[fichier]] : image montrée, ou lien vers la note du fichier
  t = t.replace(/!\[\[([^\]]+)\]\]/g, (all, target: string) => {
    const e = r.file(target, from)
    if (e && (e.kind === 'image' || e.kind === 'video')) return img(e, baseName(e.name))
    const n = r.note(target)
    return n ? `[${escMd(n.title)}](${NOTE_MARK}${n.id})` : target.split('|')[0]
  })
  // [[Note]] / [[Note|alias]] : lien entre notes
  t = t.replace(/\[\[([^\]]+)\]\]/g, (all, target: string) => {
    const alias = target.includes('|') ? target.split('|').slice(1).join('|') : target.split('#')[0].split('/').pop()!
    const n = r.note(target)
    return n ? `[${escMd(alias.trim() || n.title)}](${NOTE_MARK}${n.id})` : alias
  })
  // ![alt](chemin local)
  t = t.replace(/!\[([^\]]*)\]\(<?([^)>]+?)>?(?:\s+"[^"]*")?\)/g, (all, alt: string, src: string) => {
    if (/^[a-z]+:/i.test(src) && !src.startsWith(IMG_MARK)) return all
    const e = r.file(src, from)
    return e && (e.kind === 'image' || e.kind === 'video') ? img(e, alt || baseName(e.name)) : all
  })
  // [texte](autre.md) : lien vers une note importée (et, dans un export Notion, vers une base .csv)
  t = t.replace(/(?<!!)\[([^\]]+)\]\(<?([^)>]+?\.(?:md|csv))(#[^)>]*)?>?\)/gi, (all, txt: string, src: string) => {
    const n = noteOf(r.file(src, from))
    return n && (/\.md$/i.test(src) || from.notion) ? `[${txt}](${NOTE_MARK}${n.id})` : all
  })
  let html = await marked.parse(t, { gfm: true, breaks: false })
  await Promise.all(pending)
  html = html.replace(/<div data-trame-table="(\d+)"><\/div>/g, (all, n: string) => tables[+n] ?? '')
  // encadrés Notion (<aside>) → citation encadrée ; icônes de Notion retirées
  if (from.notion) html = html.replace(/<aside>/gi, '<blockquote>').replace(/<\/aside>/gi, '</blockquote>').replace(/<img[^>]+src="https:\/\/www\.notion\.so\/icons\/[^"]*"[^>]*>/gi, '')
  return { html, images }
}

/** HTML (d'un .md, d'une page .html…) → document de note. Images locales rangées dans le coffre. */
export async function htmlToDoc(html: string, images: Map<string, Entry> = new Map()): Promise<JSONContent> {
  const box = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html').body.firstElementChild as HTMLElement
  for (const a of [...box.querySelectorAll('a[href^="' + NOTE_MARK + '"]')]) {
    const link = box.ownerDocument.createElement('a')
    link.setAttribute('href', '#note=' + a.getAttribute('href')!.slice(NOTE_MARK.length))
    link.textContent = a.textContent
    a.replaceWith(link)
  }
  for (const im of [...box.querySelectorAll('img[src^="' + IMG_MARK + '"]')]) {
    const e = images.get(im.getAttribute('src')!.slice(IMG_MARK.length))
    if (!e) { im.remove(); continue }
    const ref = await assets.fromFile(withType(e.file))
    if (e.kind === 'video') { const v = box.ownerDocument.createElement('video'); v.setAttribute('src', ref); im.replaceWith(v) } else im.setAttribute('src', ref)
  }
  // case à cocher des listes de tâches (- [ ] / - [x]) : gardée en texte
  for (const c of [...box.querySelectorAll('input[type=checkbox]')]) c.replaceWith((c as HTMLInputElement).hasAttribute('checked') ? '☑ ' : '☐ ')
  clean(box)
  return generateJSON(box.innerHTML.trim() || '<p></p>', schemaExtensions())
}

const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', svg: 'image/svg+xml', avif: 'image/avif', ico: 'image/x-icon', mp4: 'video/mp4', webm: 'video/webm', ogv: 'video/ogg', mov: 'video/quicktime', m4v: 'video/mp4', pdf: 'application/pdf', zip: 'application/zip' }
/** Le type du fichier (souvent vide quand il vient d'un dossier) : déduit de l'extension. */
export function withType(f: File): Blob {
  if (f.type) return f
  const t = MIME[(/\.([^.]+)$/.exec(f.name)?.[1] || '').toLowerCase()]
  return t ? new Blob([f], { type: t }) : f
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

/** Texte brut → paragraphes. */
export function textToDoc(t: string): JSONContent {
  const html = t.replace(/^﻿/, '').replace(/\r\n?/g, '\n').split(/\n{2,}/).filter((p) => p.trim()).map((p) => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`).join('')
  return generateJSON(html || '<p></p>', schemaExtensions())
}

/** Script, configuration… → bloc de code. */
export function codeToDoc(t: string, name: string): JSONContent {
  const lang = (/\.([^.]+)$/.exec(name)?.[1] || '').toLowerCase()
  return { type: 'doc', content: [{ type: 'codeBlock', attrs: { language: lang || null }, content: t ? [{ type: 'text', text: t.replace(/^﻿/, '').replace(/\r\n?/g, '\n') }] : [] }] }
}

/** Note « Images » ou « Fichiers » d'un dossier. */
export async function groupDoc(g: Group, onEach?: () => void): Promise<JSONContent> {
  const content: JSONContent[] = []
  for (const e of g.entries) {
    const ref = await assets.fromFile(withType(e.file))
    if (e.kind === 'image') content.push({ type: 'image', attrs: { src: ref, alt: e.name, caption: e.name } })
    else if (e.kind === 'video') content.push({ type: 'paragraph', content: [{ type: 'text', marks: [{ type: 'bold' }], text: e.name }] }, { type: 'video', attrs: { src: ref } })
    else content.push({ type: 'paragraph', content: [{ type: 'pdfAttachment', attrs: { href: ref, name: e.name, size: sizeLabel(e.file.size) } }] })
    onEach?.()
  }
  return { type: 'doc', content: content.length ? content : [{ type: 'paragraph' }] }
}

export function groupTitle(g: Group): string {
  const last = g.dir[g.dir.length - 1]
  if (g.kind === 'images') return g.entries.length === 1 ? baseName(g.entries[0].name) : `Images — ${last}`
  return `Fichiers — ${last}`
}

export function makeNote(id: string, title: string, folder: string, doc: JSONContent, origin: string, t = Date.now()): Note {
  return { id, title, folder, doc, created: t, updated: t, pinned: false, origin, imported: t }
}

// ------------------------------------------------------------------ affichage en arbre des dossiers « A / B / C »

export interface FolderRow { key: string; label: string; depth: number; hasChildren: boolean; parent: string | null }

/** Range les dossiers en arbre : chaque sous-dossier sous son parent (s'il existe), ordre d'origine pour le premier niveau. */
export function folderTree(folders: string[]): FolderRow[] {
  const set = new Set(folders)
  const parentOf = (f: string): string | null => {
    const parts = f.split(SEP)
    for (let i = parts.length - 1; i > 0; i--) { const p = parts.slice(0, i).join(SEP); if (set.has(p)) return p }
    return null
  }
  const kids = new Map<string | null, string[]>()
  for (const f of folders) { const p = parentOf(f); if (!kids.has(p)) kids.set(p, []); kids.get(p)!.push(f) }
  for (const [p, list] of kids) if (p !== null) list.sort((a, b) => a.localeCompare(b, 'fr', { numeric: true, sensitivity: 'base' }))
  const out: FolderRow[] = []
  const walk = (p: string | null, depth: number) => {
    for (const f of kids.get(p) ?? []) {
      out.push({ key: f, label: p ? f.slice(p.length + SEP.length) : f, depth, hasChildren: !!kids.get(f)?.length, parent: p })
      walk(f, depth + 1)
    }
  }
  walk(null, 0)
  return out
}

/** Dossier et tous ses sous-dossiers ? */
export const inFolder = (f: string, root: string) => f === root || f.startsWith(root + SEP)

// ------------------------------------------------------------------ créer, renommer, déplacer des dossiers « A / B / C »

/** Nom de dossier propre : « réseau/VLAN », « réseau  /  VLAN » → « réseau / VLAN » (morceaux vides retirés). */
export const normFolder = (name: string) => name.normalize('NFC').split('/').map((s) => s.trim().replace(/\s+/g, ' ')).filter(Boolean).join(SEP)

/** Dernier morceau du nom (« VLAN » pour « réseau / VLAN »). */
export const leafName = (f: string) => f.slice(f.lastIndexOf(SEP) >= 0 ? f.lastIndexOf(SEP) + SEP.length : 0)

/** Dossier parent (« réseau » pour « réseau / VLAN »), null au premier niveau. */
export const parentName = (f: string) => (f.lastIndexOf(SEP) >= 0 ? f.slice(0, f.lastIndexOf(SEP)) : null)

/** Tous les dossiers parents d'un nom, du plus haut au plus proche (« A », « A / B » pour « A / B / C »). */
export const ancestors = (f: string) => { const p = f.split(SEP); return p.slice(1).map((_, i) => p.slice(0, i + 1).join(SEP)) }

/** Ajoute les dossiers parents manquants (pour que « A / B » s'affiche bien sous « A »). */
export function withParents(folders: string[]): string[] {
  const out = [...folders], set = new Set(out)
  for (const f of folders) for (const a of ancestors(f)) if (!set.has(a)) { set.add(a); out.push(a) }
  return out
}

/** Nouveau nom d'un dossier (ou d'un de ses sous-dossiers) quand `from` devient `to`. */
export const renamedIn = (x: string, from: string, to: string) => (inFolder(x, from) ? to + x.slice(from.length) : x)

/**
 * Nom que prend `src` déplacé dans `dest` (null = au premier niveau), ou un message d'erreur.
 * On ne peut pas mettre un dossier dans lui-même ni dans un de ses sous-dossiers.
 */
export function moveTarget(src: string, dest: string | null, folders: string[]): { to: string } | { error: string } {
  if (dest !== null && inFolder(dest, src)) return { error: 'Impossible de mettre un dossier dans lui-même' }
  const to = dest ? dest + SEP + leafName(src) : leafName(src)
  if (to === src) return { error: '' }
  if (folders.includes(to)) return { error: `« ${to} » existe déjà` }
  return { to }
}
