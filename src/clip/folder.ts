/**
 * Import d'un dossier entier : le plan (ce qui sera créé, ce qui est ignoré) et la conversion
 * de chaque fichier en note. L'arborescence devient des dossiers de notes « Racine / Sous / … ».
 *
 *  - PDF → une note (pages en images annotables, ou texte, ou pièce jointe) ;
 *  - Word (.docx), Markdown (.md), texte, pages web (.html) → une note modifiable ;
 *  - images et vidéos d'un dossier → une note « Images » (sauf celles déjà montrées par un .md) ;
 *  - le reste (.zip, .doc, .xlsx…) → une note « Fichiers » avec les pièces jointes.
 *
 * Les dossiers cachés (.obsidian, .git…) et les fichiers système sont ignorés. Chaque note garde
 * son origine et la liste des fichiers qu'elle reprend (chemin, taille, date) : réimporter le même
 * dossier ne crée pas de doublon, et ce qui a été ajouté depuis est importé.
 */
import { generateJSON, type JSONContent } from '@tiptap/core'
import { schemaExtensions } from '../editor/schema'
import { uid, type Note } from '../model'
import * as assets from '../store/assets'
import { clean } from './web'

export type Kind = 'pdf' | 'word' | 'md' | 'text' | 'code' | 'html' | 'image' | 'video' | 'other'

export const SEP = ' / '
/** au-delà, un fichier n'est pas importé (stocké dans le coffre, synchronisé…) */
export const MAX_FILE = 100 * 1024 * 1024
/** au-delà, un fichier texte est joint au lieu d'être converti */
const MAX_TEXT = 2 * 1024 * 1024

export interface InFile { file: File; rel: string }
export interface Entry { file: File; rel: string; dir: string[]; name: string; kind: Kind; id: string }
export interface Group { dir: string[]; kind: 'images' | 'files'; entries: Entry[]; id: string; origin: string; /** 2, 3… : il y a déjà une note pour ce dossier (fichiers ajoutés depuis) */ nth?: number }
export interface Plan {
  root: string
  /** une note par fichier (PDF, Word, md, texte…) */
  singles: Entry[]
  /** notes qui regroupent les images / les pièces jointes d'un dossier */
  groups: Group[]
  /** images montrées dans un .md (rangées dans la note du .md, pas dans « Images ») */
  embedded: Map<string, Entry>
  /** toutes les images et vidéos du dossier, déjà importées comprises : un .md nouveau peut les montrer */
  media: Entry[]
  folders: string[]
  skipped: { rel: string; why: string }[]
  already: number
  /** fichiers déjà importés mais modifiés depuis (ou d'un autre dossier de même nom) : pas repris, sauf si demandé */
  changed: number
  /** images d'un dossier importé avant la 0.3.8, déjà là au dernier import mais qu'aucune note ne nomme : sans doute
   *  déjà dans les notes (montrées sous un autre nom), pas reprises sauf si demandé ; jamais dites « modifiées » */
  unsure: number
  counts: Record<Kind, number>
  bytes: number
}

const EXT: [RegExp, Kind][] = [
  [/\.pdf$/i, 'pdf'],
  [/\.docx$/i, 'word'],
  [/\.(md|markdown)$/i, 'md'],
  [/\.txt$/i, 'text'],
  [/\.(ps1|psm1|sh|bash|bat|cmd|py|js|ts|json|xml|ya?ml|ini|conf|cfg|log|csv|sql|vbs|reg|toml|cisco|ios)$/i, 'code'],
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
export const baseName = (name: string) => name.replace(/\.[^.]+$/, '') || name
/** Repère d'un fichier importé (rangé dans Note.parts) : chemin, taille et date de modification. */
export const partOf = (e: { rel: string; file: File }) => `${e.rel}|${e.file.size}|${e.file.lastModified}`
const relOfPart = (p: string) => p.split('|').slice(0, -2).join('|')

/** Ce qui a déjà été importé (d'après les notes du coffre). */
export interface Known {
  /** chemin → repères des fichiers importés sous ce chemin (notes avec `parts`) */
  parts: Map<string, Set<string>>
  /** notes d'avant 0.3.8 (sans `parts`) : origine → date d'import (undefined : inconnue) et noms montrés */
  legacy: Map<string, { imported?: number; names?: Set<string> }>
  /** nombre de notes « Images » / « Fichiers » déjà là, par origine */
  groups: Map<string, number>
  /** dossiers racines importés avant la 0.3.8 (« dossier:Racine/ ») : date du dernier import (undefined : inconnue)
   *  et noms des images montrées par leurs notes (alt d'une image d'un .md = nom du fichier sans extension).
   *  Calculé une fois ici, pas pour chaque image (audit v5, perfs M1). */
  roots?: Map<string, { last?: number; shown: Set<string> }>
}

const GROUP_ORIGIN = /\/#(images|files)$/
/** Noms de fichiers cités dans une note « Images » / « Fichiers » (légende, nom de la pièce jointe, texte). */
function namesIn(d: JSONContent | undefined, out = new Set<string>()): Set<string> {
  if (!d) return out
  for (const k of ['alt', 'caption', 'name']) { const v = d.attrs?.[k]; if (typeof v === 'string' && v) out.add(v) }
  if (d.text) out.add(d.text.trim())
  for (const c of d.content ?? []) namesIn(c, out)
  return out
}

/** Notes du coffre (hors corbeille) → ce qui est déjà importé. */
export function knownFrom(notes: Iterable<Pick<Note, 'origin' | 'parts' | 'imported' | 'doc' | 'trashed'>>): Known {
  const k: Known = { parts: new Map(), legacy: new Map(), groups: new Map(), roots: new Map() }
  for (const n of notes) {
    if (n.trashed || !n.origin || typeof n.origin !== 'string') continue
    const group = GROUP_ORIGIN.test(n.origin)
    if (group) k.groups.set(n.origin, (k.groups.get(n.origin) ?? 0) + 1)
    // parts abîmé (note reçue d'ailleurs, coffre bricolé) : ignoré, l'import ne doit jamais planter pour ça
    if (Array.isArray(n.parts)) {
      for (const p of n.parts) {
        if (typeof p !== 'string') continue
        const r = relOfPart(p); if (!k.parts.has(r)) k.parts.set(r, new Set()); k.parts.get(r)!.add(p)
      }
    } else if (n.parts == null) {
      // import d'avant 0.3.8 : une note par origine, sans la liste de ses fichiers
      const imported = typeof n.imported === 'number' ? n.imported : 0
      const prev = k.legacy.get(n.origin)
      const names = group ? namesIn(n.doc, prev?.names) : undefined
      k.legacy.set(n.origin, { imported: Math.max(prev?.imported ?? 0, imported) || undefined, names })
      const root = rootOf(n.origin)
      if (root) {
        const r = k.roots!.get(root) ?? { shown: new Set<string>() }
        r.last = Math.max(r.last ?? 0, imported) || undefined
        // images montrées par les notes d'un .md (pas par une note « Images » : celles-là ont leur propre règle)
        if (!group) namesIn(n.doc, r.shown)
        k.roots!.set(root, r)
      }
    }
  }
  return k
}

/** « dossier:Racine/… » → « dossier:Racine/ » (undefined : pas un import de dossier, ou fichier à la racine). */
function rootOf(origin: string): string | undefined {
  if (!origin.startsWith('dossier:')) return undefined
  const i = origin.indexOf('/', 8)
  return i > 8 ? origin.slice(0, i + 1) : undefined
}

/** Dossiers racines des imports d'avant 0.3.8, si knownFrom ne les a pas donnés (Known construit à la main). */
function rootsOf(k: Known): NonNullable<Known['roots']> {
  const m: NonNullable<Known['roots']> = new Map()
  for (const [o, v] of k.legacy) {
    const root = rootOf(o)
    if (!root) continue
    const r = m.get(root) ?? { shown: new Set<string>() }
    r.last = Math.max(r.last ?? 0, v.imported ?? 0) || undefined
    m.set(root, r)
  }
  return m
}

/** Ancienne forme (ensemble d'origines) : chaque origine vaut « tout est importé ». */
const fromOrigins = (s: Set<string>): Known => ({
  parts: new Map(), groups: new Map([...s].filter((o) => GROUP_ORIGIN.test(o)).map((o) => [o, 1])),
  legacy: new Map([...s].map((o) => [o, {}])),
})

type Status = 'new' | 'already' | 'changed' | 'unsure'
function statusOf(e: Entry, k: Known, groupOrigin?: string): Status {
  const mine = k.parts.get(e.rel)
  if (mine) return mine.has(partOf(e)) ? 'already' : 'changed'
  const old = k.legacy.get(originOf(e.rel))
  if (old) return old.imported === undefined || e.file.lastModified <= old.imported ? 'already' : 'changed'
  const g = groupOrigin ? k.legacy.get(groupOrigin) : undefined
  if (g) {
    // note « Images » / « Fichiers » d'avant 0.3.8 : déjà là à l'import (montré dans la note ou par un .md) = déjà importé
    if (g.imported === undefined || e.file.lastModified <= g.imported) return 'already'
    return g.names?.has(e.name) ? 'changed' : 'new'
  }
  // image d'un dossier importé avant la 0.3.8 sans note « Images » (montrée par ses .md, ex. coffre Obsidian),
  // déjà là au dernier import de ce dossier : nommée par une de ses notes = déjà importée ; sinon (alt personnalisé,
  // copie qui garde sa date…) Trame ne peut pas en être sûr : à part, reprise seulement si on le demande.
  // Plus récente que le dernier import : nouvelle.
  if (e.kind === 'image' || e.kind === 'video') {
    const r = k.roots?.get(originOf(e.rel.split(/[\\/]/)[0] + '/'))
    if (r && (r.last === undefined || e.file.lastModified <= r.last)) return r.shown.has(baseName(e.name)) || r.shown.has(e.name) ? 'already' : 'unsure'
  }
  return 'new'
}

/**
 * Fichiers choisis → plan d'import (rien n'est écrit). existing = ce qui est déjà importé (knownFrom),
 * ou un ensemble d'origines. withChanged : reprendre aussi les fichiers déjà importés mais modifiés depuis.
 */
export function planImport(files: InFile[], existing: Set<string> | Known = new Set(), opts: { withChanged?: boolean; withUnsure?: boolean } = {}): Plan {
  const k0 = existing instanceof Set ? fromOrigins(existing) : existing
  const known = k0.roots ? k0 : { ...k0, roots: rootsOf(k0) }
  const take = (st: Status, n = 1) => {
    if (st === 'already') { plan.already += n; return false }
    if (st === 'changed' && !opts.withChanged) { plan.changed += n; return false }
    if (st === 'unsure' && !opts.withUnsure) { plan.unsure += n; return false }
    return true
  }
  const counts = Object.fromEntries(['pdf', 'word', 'md', 'text', 'code', 'html', 'image', 'video', 'other'].map((k) => [k, 0])) as Record<Kind, number>
  const plan: Plan = { root: '', singles: [], groups: [], embedded: new Map(), media: [], folders: [], skipped: [], already: 0, changed: 0, unsure: 0, counts, bytes: 0 }
  const groups = new Map<string, Group>()
  const folders = new Set<string>()
  for (const { file, rel } of [...files].sort((a, b) => a.rel.localeCompare(b.rel, 'fr', { numeric: true }))) {
    const parts = rel.split(/[\\/]/).map((s) => s.trim()).filter(Boolean)
    const name = parts.pop() || file.name
    if (!plan.root && parts.length) plan.root = parts[0]
    if (parts.some((p) => p.startsWith('.'))) continue // dossiers cachés (.obsidian, .git…) : sans intérêt, sans le signaler
    if (name.startsWith('.') || SYSTEM.test(name)) continue
    if (file.size > MAX_FILE) { plan.skipped.push({ rel, why: `trop lourd (${mo(file.size)})` }); continue }
    if (!file.size) { plan.skipped.push({ rel, why: 'fichier vide' }); continue }
    const dir = parts.length ? parts : [plan.root || 'Import']
    let kind = classify(name)
    if ((kind === 'text' || kind === 'code' || kind === 'md' || kind === 'html') && file.size > MAX_TEXT) kind = 'other'
    const e: Entry = { file, rel, dir, name, kind, id: uid() }
    if (kind === 'image' || kind === 'video' || kind === 'other') {
      const gk = kind === 'other' ? 'files' : 'images'
      const key = folderName(dir) + '#' + gk
      let g = groups.get(key)
      if (!g) groups.set(key, (g = { dir, kind: gk, entries: [], id: uid(), origin: originOf(dir.join('/') + '/#' + gk) }))
      if (gk === 'images') plan.media.push(e)
      if (!take(statusOf(e, known, g.origin))) continue
      g.entries.push(e)
    } else {
      if (!take(statusOf(e, known))) continue
      plan.singles.push(e)
    }
    plan.counts[kind]++
    plan.bytes += file.size
    for (let i = 1; i <= dir.length; i++) folders.add(folderName(dir.slice(0, i)))
  }
  for (const g of groups.values()) {
    if (!g.entries.length) continue
    const n = known.groups.get(g.origin)
    if (n) g.nth = n + 1
    plan.groups.push(g)
  }
  plan.folders = [...folders]
  return plan
}

/** Ce que la fenêtre d'import dit d'abord, d'après le plan (fonction pure, testée). */
export type FirstStep =
  | { kind: 'close'; body: string }
  | { kind: 'changed'; body: string }
  | { kind: 'summary' }
export function firstStep(plan: Pick<Plan, 'singles' | 'groups' | 'already' | 'changed' | 'unsure'>): FirstStep {
  if (plan.singles.length + plan.groups.length) return { kind: 'summary' }
  if (plan.changed) return { kind: 'changed', body: `Ce dossier est déjà importé (${plan.already} fichier(s)), mais ${plan.changed} fichier(s) ont changé depuis (ou viennent d'un autre dossier du même nom). Les réimporter ? (nouvelles notes ; les anciennes sont gardées)` }
  // images d'un import d'avant 0.3.8 que Trame ne peut pas vérifier : rien n'a changé, on ne pousse pas à les reprendre
  if (plan.unsure) return { kind: 'close', body: `Tout ce dossier est déjà importé (${plan.already ? `${plan.already} fichier(s) ; ` : ''}${plan.unsure} image(s) sans doute déjà dans tes notes). Rien de nouveau.` }
  if (plan.already) return { kind: 'close', body: `Tout ce dossier est déjà importé (${plan.already} fichier(s)). Rien de nouveau.` }
  return { kind: 'close', body: 'Je ne trouve aucun fichier à importer dans ce dossier.' }
}

/** Case du résumé pour les images « peut-être déjà là » (décochée). */
export const unsureLabel = (n: number) => ` Importer aussi ${n} image(s) peut-être déjà là (présentes au premier import, fait avant la 0.3.8 ; elles iront dans une note « Images », en double si elles sont déjà dans tes notes)`

/**
 * Liens et images d'un .md. 0.3.13 : longueurs bornées ; sans elles, un fichier plein de « ![ » ou de « [[ »
 * jamais fermés était relu depuis chacun d'eux jusqu'à la fin, et l'import se figeait.
 */
const EMBED = /!\[\[([^\]]{1,500})\]\]/g
const WIKI = /\[\[([^\]]{1,500})\]\]/g
const IMAGE = /!\[([^\]]{0,1000})\]\(<?([^)>]{1,1000}?)>?(?:\s{1,20}"[^"]{0,500}")?\)/g
const MD_LINK = /(?<!!)\[([^\]]{1,1000})\]\(<?([^)>]{1,1000}?\.md)(#[^)>]{0,500})?>?\)/gi

/** Images et vidéos montrées par un .md (mêmes règles que mdToHtml, sans rien convertir). */
export function shownIn(md: string, from: Entry, r: Resolver): Entry[] {
  const t = shieldCode(frontMatter(md.replace(/^\uFEFF/, ''))).text
  const out: Entry[] = []
  const add = (e?: Entry) => { if (e && (e.kind === 'image' || e.kind === 'video')) out.push(e) }
  for (const m of t.matchAll(EMBED)) add(r.file(m[1], from))
  for (const m of t.matchAll(IMAGE)) if (!/^[a-z]+:/i.test(m[2])) add(r.file(m[2], from))
  return out
}

/**
 * Nombre de notes que l'import créera : une note « Images » dont toutes les images sont montrées par un .md
 * du plan n'est pas créée (elles vont dans la note du .md). Lit les .md (léger : rien n'est converti).
 */
export async function notesToCreate(plan: Plan): Promise<number> {
  const all = plan.singles.length + plan.groups.length
  const mds = plan.singles.filter((e) => e.kind === 'md')
  if (!mds.length || !plan.groups.some((g) => g.kind === 'images')) return all
  const r = new Resolver(plan)
  const shown = new Set<string>()
  for (const e of mds) {
    try { for (const x of shownIn(await e.file.text(), e, r)) shown.add(x.rel) } catch { /* illisible : sa note sera en erreur, ses images restent dans « Images » */ }
  }
  return plan.singles.length + plan.groups.filter((g) => g.entries.some((e) => !shown.has(e.rel))).length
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
  constructor(plan: Plan, others: { id: string; title: string }[] = []) {
    // les .md déjà importés ne sont pas là (leur note est dans others) ; les images, toutes (même fichier = même pièce du coffre)
    const all = [...plan.singles, ...plan.groups.flatMap((g) => g.entries), ...plan.media]
    for (const n of others) if (n.title) this.titles.set(norm(n.title), n)
    for (const e of all) {
      if (!this.byName.has(norm(e.name))) this.byName.set(norm(e.name), e)
      this.byPath.set(norm(e.rel), e)
    }
    for (const e of plan.singles) this.titles.set(norm(baseName(e.name)), { id: e.id, title: baseName(e.name) })
  }
  file(target: string, from: Entry): Entry | undefined {
    let t = target.split('|')[0].split('#')[0].trim()
    try { t = decodeURIComponent(t) } catch { /* tel quel */ }
    if (!t || /^[a-z]+:/i.test(t)) return undefined
    // chemin relatif au .md
    const parts = [...from.rel.split('/').slice(0, -1)]
    for (const p of t.replace(/^\.\//, '').split('/')) { if (p === '..') parts.pop(); else if (p !== '.') parts.push(p) }
    return this.byPath.get(norm(parts.join('/'))) ?? this.byName.get(norm(t.split('/').pop()!)) ?? this.byName.get(norm(t.split('/').pop()! + '.md'))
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
 * Met de côté le code (blocs ``` / ~~~ et `code en ligne`) : les liens et images d'Obsidian ne sont
 * cherchés qu'en dehors (un `if [[ -f x ]]` de bash reste tel quel). back() remet le code à sa place.
 */
export function shieldCode(md: string): { text: string; back: (s: string) => string } {
  const kept: string[] = []
  const keep = (s: string) => `\uE000${kept.push(s) - 1}\uE001`
  const lines = md.split(/(?<=\n)/)
  let out = ''
  for (let i = 0; i < lines.length; i++) {
    const m = /^[ \t]*(?:>[ \t]*)*(`{3,}|~{3,})(.*)$/.exec(lines[i].replace(/\r?\n$/, ''))
    if (!m || (m[1][0] === '`' && m[2].includes('`'))) { out += lines[i]; continue }
    const close = new RegExp(`^[ \\t]*(?:>[ \\t]*)*${m[1][0] === '`' ? '`' : '~'}{${m[1].length},}[ \\t]*$`)
    let j = i + 1
    while (j < lines.length && !close.test(lines[j].replace(/\r?\n$/, ''))) j++
    const block = lines.slice(i, j + 1).join('')
    const nl = /\r?\n$/.exec(block)?.[0] ?? ''
    out += keep(block.slice(0, block.length - nl.length)) + nl
    i = j
  }
  // code en ligne : même nombre d'accents graves pour ouvrir et fermer, sans ligne vide entre les deux
  out = out.replace(/(?<![`\\])(`+)(?!`)(?:[^`\n]|\n(?![ \t]*\n)|`+(?=[^`]))*?(?<!`)\1(?!`)/g, (c) => keep(c))
  const back = (t: string): string => {
    for (let n = 0; n < 5 && t.includes('\uE000'); n++) t = t.replace(/\uE000(\d+)\uE001/g, (all, i: string) => kept[+i] ?? all)
    return t
  }
  return { text: out, back }
}

/** En-tête YAML d'Obsidian (tags, alias, dates) : gardé, en bloc de code « yaml » en tête de note. */
function frontMatter(t: string): string {
  const m = /^---\r?\n(?:([\s\S]*?)\r?\n)?---[ \t]*(?:\r?\n|$)/.exec(t)
  if (!m) return t
  const body = (m[1] ?? '').trim()
  if (!body) return t.slice(m[0].length)
  const fence = /^[ \t]*~{3,}/m.test(body) ? '````' : '~~~'
  return `${fence}yaml\n${body}\n${fence}\n\n` + t.slice(m[0].length)
}

/**
 * Markdown → HTML. Les images (![[x.png]], ![](x.png)) et liens [[Note]] vers des fichiers de
 * l'import sont remplacés par des marques résolues ensuite (hors code). images : celles montrées.
 */
export async function mdToHtml(md: string, from: Entry, r: Resolver): Promise<{ html: string; images: Map<string, Entry> }> {
  const { marked } = await import('marked')
  const images = new Map<string, Entry>()
  const img = (e: Entry, alt: string) => { images.set(e.id, e); return `![${escMd(alt)}](${IMG_MARK}${e.id})` }
  const shield = shieldCode(frontMatter(md.replace(/^\uFEFF/, '')))
  let t = shield.text
  // ![[fichier]] : image montrée, ou lien vers la note du fichier
  t = t.replace(EMBED, (all, target: string) => {
    const e = r.file(target, from)
    if (e && (e.kind === 'image' || e.kind === 'video')) return img(e, baseName(e.name))
    const n = r.note(target)
    return n ? `[${escMd(n.title)}](${NOTE_MARK}${n.id})` : target.split('|')[0]
  })
  // [[Note]] / [[Note|alias]] : lien entre notes
  t = t.replace(WIKI, (all, target: string) => {
    const alias = target.includes('|') ? target.split('|').slice(1).join('|') : target.split('#')[0].split('/').pop()!
    const n = r.note(target)
    return n ? `[${escMd(alias.trim() || n.title)}](${NOTE_MARK}${n.id})` : alias
  })
  // ![alt](chemin local)
  t = t.replace(IMAGE, (all, alt: string, src: string) => {
    if (/^[a-z]+:/i.test(src) && !src.startsWith(IMG_MARK)) return all
    const e = r.file(src, from)
    return e && (e.kind === 'image' || e.kind === 'video') ? img(e, alt || baseName(e.name)) : all
  })
  // [texte](autre.md) : lien vers une note importée
  t = t.replace(MD_LINK, (all, txt: string, src: string) => {
    const e = r.file(src, from)
    return e && e.kind === 'md' ? `[${txt}](${NOTE_MARK}${e.id})` : all
  })
  const html = await marked.parse(shield.back(t), { gfm: true, breaks: false })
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
  const html = t.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split(/\n{2,}/).filter((p) => p.trim()).map((p) => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`).join('')
  return generateJSON(html || '<p></p>', schemaExtensions())
}

/** Script, configuration… → bloc de code. */
export function codeToDoc(t: string, name: string): JSONContent {
  const lang = (/\.([^.]+)$/.exec(name)?.[1] || '').toLowerCase()
  return { type: 'doc', content: [{ type: 'codeBlock', attrs: { language: lang || null }, content: t ? [{ type: 'text', text: t.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n') }] : [] }] }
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
  const nth = g.nth ? ` (${g.nth})` : ''
  if (g.kind === 'images') return g.entries.length === 1 ? baseName(g.entries[0].name) : `Images — ${last}${nth}`
  return `Fichiers — ${last}${nth}`
}

export function makeNote(id: string, title: string, folder: string, doc: JSONContent, origin: string, t = Date.now(), parts?: string[]): Note {
  return { id, title, folder, doc, created: t, updated: t, pinned: false, origin, imported: t, ...(parts ? { parts } : {}) }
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
