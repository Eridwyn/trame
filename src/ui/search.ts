import MiniSearch from 'minisearch'
import type { JSONContent } from '@tiptap/core'
import type { Note } from '../model'
import { docText, drawingText } from '../editor/text'

/**
 * Recherche dans les notes (reprise de l'ancien carnet) :
 * - mots dans n'importe quel ordre ; accents et majuscules ignorés ; pluriels et petites fautes tolérés ;
 *   début de mot suffit (« serv » → serveur) ;
 * - classement : titre > #tags > intitulés > dossier > texte, petit bonus aux notes récentes ;
 * - cherche aussi le texte des dessins et des pages PDF importées ;
 * - syntaxe : "phrase exacte"  -mot  -"phrase"  tag:vlan (ou #vlan)  dossier:linux  titre:mot.
 */

/** minuscules, sans accents, œ → oe */
export const F = (s: string) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/œ/g, 'oe').replace(/æ/g, 'ae')
const WORD = /[\p{L}\p{N}]+(?:[._:/@-][\p{L}\p{N}]+)*/gu
const stem = (t: string) => {
  if (t.length > 4 && /aux$/.test(t)) return t.slice(0, -3) + 'al'
  if (t.length > 3 && /[sx]$/.test(t) && !/(ss|us|is)$/.test(t)) return t.slice(0, -1)
  return t
}
const STOP = new Set('le la les un une des de du d l et ou a au aux en dans sur pour par avec sans ce ces cet cette se sa son ses qui que quoi est sont the of to and in is'.split(' '))
/** 192.168.1.10 ou mon-serveur.lan sont gardés entiers ET découpés */
const tokIndex = (txt: string) => {
  const out: string[] = []
  for (const m of String(txt).matchAll(WORD)) { const w = m[0]; out.push(w); if (/[._:/@-]/.test(w)) out.push(...w.split(/[._:/@-]+/)) }
  return out
}
export const proc = (t: string): string | null => { t = F(t); if (!t || STOP.has(t)) return null; return /^[\d.:/]+$/.test(t) ? t : stem(t) }
const fuzzy = (t: string) => (t.length >= 8 ? 2 : t.length >= 5 ? 1 : false)
const DAY = 864e5

interface Row { id: string; title: string; heads: string; tags: string; folder: string; body: string }
interface Cached { stamp: string; text: string; full: string; tags: string[]; trashed: boolean; title: string; folder: string; words: number }

export interface Parsed { words: string[]; phrases: string[]; not: string[]; notPh: string[]; tags: string[]; notTags: string[]; dirs: string[]; titles: string[] }
export interface Hit { id: string; score: number; terms: string[]; trashed: boolean }
export interface Result { hits: Hit[]; approx: boolean; q: Parsed }
/** ce qu'il faut surligner : mots (forme pliée, début de mot) et phrases exactes (pliées) */
export interface Marks { terms: string[]; phrases: string[] }

export function headings(doc: JSONContent | undefined): string {
  const out: string[] = []
  const walk = (n: JSONContent) => { if (n.type === 'heading') out.push(docText(n)); else n.content?.forEach(walk) }
  if (doc) walk(doc)
  return out.join(' · ')
}

export function tagsOf(text: string): string[] {
  return [...new Set([...(' ' + text).matchAll(/(?:^|[\s(])#([\p{L}\p{N}][\p{L}\p{N}_/-]+)/gu)].map((m) => F(m[1])))]
}

export function parse(raw: string): Parsed {
  const q: Parsed = { words: [], phrases: [], not: [], notPh: [], tags: [], notTags: [], dirs: [], titles: [] }
  for (const m of String(raw).matchAll(/(-)?(?:(tag|dossier|folder|titre|title):)?(?:"([^"]*)"?|(\S+))/gi)) {
    const neg = !!m[1], k = (m[2] || '').toLowerCase(), v = (m[3] != null ? m[3] : m[4] || '').trim()
    if (!v) continue
    if (k === 'tag') { (neg ? q.notTags : q.tags).push(F(v.replace(/^#/, ''))); continue }
    if (k === 'dossier' || k === 'folder') { q.dirs.push(F(v)); continue }
    if (k === 'titre' || k === 'title') { q.titles.push(F(v)); continue }
    if (m[3] != null) { (neg ? q.notPh : q.phrases).push(F(v).replace(/\s+/g, ' ')); continue }
    if (neg) { q.not.push(F(v)); continue }
    if (v.startsWith('#') && v.length > 2) { q.tags.push(F(v.slice(1))); continue }
    q.words.push(v)
  }
  return q
}

const reEsc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

export class Search {
  private ms = this.make()
  private cache = new Map<string, Cached>()
  private updated = new Map<string, number>()
  private pinned = new Set<string>()
  private last: { raw: string; gen: number; res: Result } | null = null
  private gen = 0

  private make() {
    return new MiniSearch<Row>({
      fields: ['title', 'heads', 'tags', 'folder', 'body'],
      storeFields: [],
      tokenize: tokIndex,
      processTerm: proc,
      searchOptions: { tokenize: (s: string) => s.match(WORD) || [], processTerm: proc },
    })
  }

  /** Met l'index à jour (notes actives ET corbeille) ; seules les notes modifiées sont relues. */
  sync(notes: Note[]) {
    // un indexage par lots était en route : il est fini ici, et son rendu promis a lieu quand même
    const j = this.job
    this.stopJob()
    let changed = false
    for (const n of notes) if (this.one(n)) changed = true
    if (this.drop(new Set(notes.map((n) => n.id)))) changed = true
    if (j && (changed || j.changed)) setTimeout(j.done, 0)
    this.settle()
  }

  /**
   * Se résout quand l'index est complet (aucun lot en attente), sans rien indexer d'un coup : à attendre
   * avant un calcul qui en a besoin et qui n'est pas demandé par la personne (audit 0.3.8 v4 : le mini-graphe
   * du tableau de bord appelait sync() pendant l'indexation du démarrage et gelait l'écran).
   */
  whenReady(): Promise<void> {
    if (!this.job) return Promise.resolve()
    return new Promise((resolve) => this.waiting.push(resolve))
  }
  private waiting: (() => void)[] = []
  private settle() {
    if (this.job || !this.waiting.length) return
    const w = this.waiting; this.waiting = []
    for (const f of w) f()
  }

  /**
   * Même chose, mais par lots de ~12 ms entre deux images (au démarrage, 600 notes bloquaient
   * l'écran 350 ms d'un coup). `done` est appelé à la fin si quelque chose a changé. Une recherche
   * tapée entre-temps appelle sync() : ses résultats sont toujours complets.
   */
  syncSoon(notes: Note[], done: () => void) {
    this.stopJob()
    const job = { notes, i: 0, changed: false, done }
    this.job = job
    const step = () => {
      this.jobTimer = 0
      if (this.job !== job) return
      const end = performance.now() + 12
      while (job.i < notes.length && performance.now() < end) if (this.one(notes[job.i++])) job.changed = true
      if (job.i < notes.length) { this.later(step); return }
      if (this.drop(new Set(notes.map((n) => n.id)))) job.changed = true
      this.job = null
      if (job.changed) done()
      this.settle()
    }
    step()
  }

  /** l'index est-il à jour (aucun lot en attente) ? */
  get ready() { return !this.job }

  private job: { notes: Note[]; i: number; changed: boolean; done: () => void } | null = null
  private jobTimer = 0
  private idle = false
  private later(f: () => void) {
    const ric = (globalThis as { requestIdleCallback?: (f: () => void, o?: { timeout: number }) => number }).requestIdleCallback
    if (ric) { this.idle = true; this.jobTimer = ric(f, { timeout: 200 }) }
    else { this.idle = false; this.jobTimer = setTimeout(f, 0) as unknown as number }
  }
  private stopJob() {
    if (this.jobTimer) {
      const cic = (globalThis as { cancelIdleCallback?: (h: number) => void }).cancelIdleCallback
      if (this.idle && cic) cic(this.jobTimer); else clearTimeout(this.jobTimer)
    }
    this.jobTimer = 0
    this.job = null
  }

  /** Indexe une note si elle a changé ; vrai si l'index a bougé. */
  private one(n: Note): boolean {
    this.updated.set(n.id, n.updated)
    if (n.pinned) this.pinned.add(n.id); else this.pinned.delete(n.id)
    const stamp = `${n.updated}:${n.title}:${n.folder}:${n.trashed ? 1 : 0}`
    const c = this.cache.get(n.id)
    if (c && c.stamp === stamp && this.ms.has(n.id)) return false
    const body = docText(n.doc).replace(/\s+/g, ' ').trim()
    const extra = drawingText(n.doc).replace(/\s+/g, ' ').trim()
    const text = body + (extra ? ' · ' + extra : '')
    const tags = tagsOf(body)
    const row: Row = { id: n.id, title: n.title || '', heads: headings(n.doc), tags: tags.join(' '), folder: n.folder || '', body: text }
    if (this.ms.has(n.id)) this.ms.replace(row)
    else this.ms.add(row)
    this.cache.set(n.id, { stamp, text, full: F((n.title || '') + ' \n ' + text).replace(/\s+/g, ' '), tags, trashed: !!n.trashed, title: n.title || '', folder: n.folder || '', words: text ? text.split(' ').length : 0 })
    this.gen++
    return true
  }

  /** Oublie les notes qui ne sont plus là. */
  private drop(seen: Set<string>): boolean {
    let changed = false
    for (const id of [...this.cache.keys()]) if (!seen.has(id)) { if (this.ms.has(id)) this.ms.discard(id); this.cache.delete(id); this.updated.delete(id); this.gen++; changed = true }
    return changed
  }

  /** texte brut indexé d'une note (aperçus) */
  text(id: string) { return this.cache.get(id)?.text ?? '' }

  /** notes actives dont le texte, le titre ou les schémas contiennent ce bout (déjà plié par F) */
  containing(part: string): string[] { return [...this.cache].filter(([, c]) => !c.trashed && c.full.includes(part)).map(([id]) => id) }

  /** nombre de mots du texte indexé (calculé une fois par version de la note) */
  words(id: string) { return this.cache.get(id)?.words ?? 0 }

  /** Résultats classés, du plus pertinent au moins pertinent (corbeille comprise, marquée trashed). */
  run(raw: string): Result | null {
    raw = String(raw || '').trim()
    if (!raw) return null
    if (this.last && this.last.raw === raw && this.last.gen === this.gen) return this.last.res
    const q = parse(raw)
    const words = [...q.words, ...q.phrases.flatMap((p) => p.match(WORD) || []), ...q.titles.flatMap((p) => p.match(WORD) || [])]
    const now = Date.now()
    const opts = (combineWith: 'AND' | 'OR') => ({
      combineWith, prefix: (t: string) => t.length >= 2, fuzzy,
      boost: { title: 6, tags: 3, heads: 2.5, folder: 1.5, body: 1 },
      boostDocument: (id: unknown) => {
        const age = (now - (this.updated.get(id as string) ?? 0)) / DAY
        return 1 + 0.25 * Math.exp(-age / 45) + (this.pinned.has(id as string) ? 0.05 : 0)
      },
    })
    let hits: { id: string; score: number; terms: string[] }[]
    let approx = false
    if (words.length) {
      hits = this.ms.search(words.join(' '), opts('AND')).map((r) => ({ id: r.id as string, score: r.score, terms: r.terms }))
      if (!hits.length && words.length > 1) {
        hits = this.ms.search(words.join(' '), opts('OR')).map((r) => ({ id: r.id as string, score: r.score, terms: r.terms }))
        approx = hits.length > 0
      }
    } else hits = [...this.cache.keys()].map((id) => ({ id, score: (this.updated.get(id) ?? 0) / 1e13, terms: [] }))
    const notRe = q.not.map((w) => new RegExp('(^|[^\\p{L}\\p{N}])' + reEsc(w), 'u'))
    const out: Hit[] = []
    for (const h of hits) {
      const c = this.cache.get(h.id)
      if (!c) continue
      if (q.phrases.some((p) => !c.full.includes(p))) continue
      if (q.notPh.some((p) => c.full.includes(p))) continue
      if (notRe.some((r) => r.test(c.full))) continue
      if (q.tags.some((t) => !c.tags.some((x) => x.startsWith(t)))) continue
      if (q.notTags.some((t) => c.tags.some((x) => x.startsWith(t)))) continue
      if (q.dirs.some((f) => !F(c.folder).includes(f))) continue
      if (q.titles.some((t) => !F(c.title).includes(t))) continue
      let score = h.score
      if (q.phrases.some((p) => F(c.title).includes(p))) score *= 2
      out.push({ id: h.id, score, terms: h.terms, trashed: c.trashed })
    }
    out.sort((a, b) => b.score - a.score)
    const res = { hits: out, approx, q }
    this.last = { raw, gen: this.gen, res }
    return res
  }

  /** Compatibilité (explorateur) : notes actives qui correspondent, classées. */
  query(q: string): { id: string; terms: string[] }[] {
    return (this.run(q)?.hits ?? []).filter((h) => !h.trashed)
  }

  /** Ce qu'il faut surligner pour une recherche (et une note précise si donnée). */
  marks(raw: string, id?: string): Marks {
    const r = this.run(raw)
    if (!r) return { terms: [], phrases: [] }
    const t = new Set<string>()
    const hit = id ? r.hits.find((h) => h.id === id) : null
    for (const x of hit ? hit.terms : r.hits.flatMap((h) => h.terms)) t.add(F(x))
    for (const w of [...r.q.words, ...r.q.titles.flatMap((p) => p.match(WORD) || [])]) { const p = proc(w); if (p && p.length >= 2) t.add(p) }
    for (const g of r.q.tags) t.add(g)
    return { terms: [...t].filter((s) => s.length >= 2), phrases: r.q.phrases.filter(Boolean) }
  }
}

// ------------------------------------------------------------------ surlignage (liste et note)

/** Pliage d'un caractère hors ASCII (mémorisé : normalize() est lent). */
const foldChar = new Map<string, string>()
const fc = (c: string) => { let f = foldChar.get(c); if (f === undefined) { f = F(c); foldChar.set(c, f) } return f }

/** Texte « plié » (sans accents, minuscules) + correspondance position pliée → position d'origine. */
export function foldMap(t: string): { out: string; map: number[] } {
  const parts: string[] = []
  const map: number[] = []
  for (let i = 0; i < t.length; i++) {
    const code = t.charCodeAt(i)
    if (code < 128) { parts.push(code >= 65 && code <= 90 ? String.fromCharCode(code + 32) : t[i]); map.push(i); continue }
    const f = fc(t[i])
    for (let k = 0; k < f.length; k++) { parts.push(f[k]); map.push(i) }
  }
  return { out: parts.join(''), map }
}

const isW = (c: string | undefined) => !!c && /[\p{L}\p{N}]/u.test(c)

/** Plages [début, fin[ (dans le texte plié) des mots et phrases à surligner, fusionnées. */
export function spans(ft: string, m: Marks): [number, number][] {
  const sp: [number, number][] = []
  for (const p of m.phrases) { let i = ft.indexOf(p); while (i > -1) { sp.push([i, i + p.length]); i = ft.indexOf(p, i + p.length) } }
  for (const t of m.terms) {
    let i = ft.indexOf(t)
    while (i > -1) {
      if (!isW(ft[i - 1])) { let j = i + t.length; while (j < ft.length && isW(ft[j])) j++; sp.push([i, j]) }
      i = ft.indexOf(t, i + 1)
    }
  }
  sp.sort((a, b) => a[0] - b[0] || b[1] - a[1])
  const res: [number, number][] = []
  for (const s of sp) { const l = res[res.length - 1]; if (l && s[0] < l[1]) l[1] = Math.max(l[1], s[1]); else res.push([s[0], s[1]]) }
  return res
}

/** Plages dans le texte d'ORIGINE. */
export function rawSpans(text: string, m: Marks): [number, number][] {
  const { out, map } = foldMap(text)
  return spans(out, m).map(([a, b]) => [map[a], (map[b - 1] ?? map[a]) + 1])
}

/** Extrait de ~150 caractères autour de la première correspondance : morceaux [texte, surligné ?]. */
export function snippet(text: string, m: Marks, len = 150): [string, boolean][] {
  const t = text.replace(/\s+/g, ' ').trim()
  if (!t) return []
  // repère grossier de la 1re correspondance (texte plié, mêmes positions à quelques lettres près),
  // puis surlignage exact sur une fenêtre seulement : les longues notes ne sont pas pliées en entier
  if (t.length > 1200) {
    const ft = F(t)
    let at = -1
    const first = (x: string, start: boolean) => {
      for (let i = ft.indexOf(x); i > -1; i = ft.indexOf(x, i + 1)) if (!start || !isW(ft[i - 1])) return i
      return -1
    }
    for (const [x, start] of [...m.phrases.map((p) => [p, false] as const), ...m.terms.map((p) => [p, true] as const)]) {
      const i = first(x, start); if (i > -1 && (at < 0 || i < at)) at = i
    }
    const from = Math.max(0, (at < 0 ? 0 : at) - 200)
    const cut = t.slice(from, from + 800)
    const parts = snippet(cut, m, len)
    if (from && parts.length && parts[0][0] !== '…') parts.unshift(['…', false])
    if (from + 800 < t.length && parts.length && !parts[parts.length - 1][0].endsWith('…')) parts[parts.length - 1][0] += '…'
    return parts
  }
  const sp = rawSpans(t, m)
  if (!sp.length) return [[t.slice(0, 110) + (t.length > 110 ? '…' : ''), false]]
  let s = Math.max(0, sp[0][0] - 30)
  while (s > 0 && isW(t[s - 1]) && sp[0][0] - s < 45) s--
  const e = Math.min(t.length, s + len)
  const parts: [string, boolean][] = []
  if (s) parts.push(['…', false])
  let pos = s
  for (const [a, b] of sp) {
    if (a < pos) continue
    if (a >= e) break
    parts.push([t.slice(pos, a), false], [t.slice(a, Math.min(b, e)), true])
    pos = Math.min(b, e)
  }
  parts.push([t.slice(pos, e) + (e < t.length ? '…' : ''), false])
  return parts.filter(([x]) => x)
}
