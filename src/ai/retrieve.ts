import MiniSearch from 'minisearch'
import type { Note } from '../model'
import { F, proc } from '../ui/search'

/**
 * Choix des extraits envoyés à l'IA pour « Questions à mes notes ».
 *
 * La recherche de la liste (ui/search.ts) cherche des notes ENTIÈRES et exige d'abord tous les
 * mots : pour « comment contruire un bon cv », seuls de longs cours PDF contenaient à la fois
 * « comment », « bon » et un mot en « cv… », et la fiche CV passait à la trappe. Ici :
 * - les mots de question (comment, bon, faire…) sont retirés, les sigles courts (cv, ip, nat) gardés,
 *   cherchés en entier (pas « cv » → « cvss ») ;
 * - n'importe quel mot suffit (OU), fautes de frappe tolérées (« contruire » → construire) ;
 * - titre, dossier et #tags sont notés à part (un document par note) et pèsent plus que le texte ;
 * - le texte est découpé en passages de taille fixe : un PDF de 400 pages n'a plus d'avantage dû à
 *   sa longueur, et on envoie ses passages utiles, pas son début ;
 * - mots-clés ajoutés par l'IA (synonymes, sigles) : comptent, mais moins que les mots de la question.
 */

/** mots de question, sans valeur pour chercher (forme pliée) */
const ASK_STOP = new Set(
  (
    'comment pourquoi quand quel quelle quels quelles quoi qui que qu combien ou est sont etre ete fait faire fais font peut peux peuvent pouvoir pourrait doit dois doivent devoir faut ' +
    'je j tu il elle on nous vous ils elles me m te t moi toi lui leur leurs y en ne n pas plus moins tres bien bon bonne bons bonnes mieux meilleur meilleure ' +
    'mon ma mes ton ta tes notre nos votre vos ce c ca cela ceci celle celui ces cet cette un une des de du d l le la les et a au aux dans sur sous pour par avec sans ' +
    'entre vers chez si alors donc mais car comme aussi tout tous toute toutes autre autres quelque quelques chose choses exemple svp stp merci ' +
    'explique expliquer dis dire donne donner montre montrer trouve trouver cherche chercher sais savoir veux vouloir voudrais aimerais ai as avons avez ont avoir ' +
    'note notes carnet question est-ce estce what how why which who the a an of to and in is are do does can'
  ).split(' '),
)

/** Mots utiles d'une question (ou d'une liste de mots-clés), forme d'origine, sans doublons. */
export function keywords(q: string): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const m of String(q).matchAll(/[\p{L}\p{N}]+(?:[._:/@-][\p{L}\p{N}]+)*/gu)) {
    for (const w of /[._:/@-]/.test(m[0]) && !/^[\d.:/]+$/.test(m[0]) ? [m[0], ...m[0].split(/[._:/@-]+/)] : [m[0]]) {
      const f = F(w)
      if (!f || ASK_STOP.has(f) || (f.length < 2 && !/\d/.test(f))) continue
      const p = proc(w)
      if (!p || seen.has(p)) continue
      seen.add(p)
      out.push(w)
    }
  }
  return out
}

/** Mots-clés renvoyés par l'IA → liste propre (15 au plus). */
export function parseKeywords(text: string): string[] {
  const t = String(text || '').replace(/<[^>]+>/g, ' ').replace(/```\w*/g, ' ')
  const out: string[] = []
  for (let k of t.split(/[,;\n•·|]+/)) {
    k = k.replace(/^[\s\-*\d.)"«»']+|[\s"«».']+$/g, '').trim()
    if (!k || k.length > 40 || k.split(/\s+/).length > 4) continue
    out.push(k)
    if (out.length >= 15) break
  }
  return out
}

const CHUNK = 1200
const MIN_CHUNK = 800

/** Découpe en passages d'environ CHUNK caractères, coupés à une fin de phrase ou un espace. */
export function chunks(text: string): [number, number][] {
  const out: [number, number][] = []
  let i = 0
  while (i < text.length) {
    let end = Math.min(text.length, i + CHUNK)
    if (end < text.length) {
      const win = text.slice(i + MIN_CHUNK, end)
      const dot = Math.max(win.lastIndexOf('. '), win.lastIndexOf('\n'), win.lastIndexOf('? '), win.lastIndexOf('! '))
      const sp = win.lastIndexOf(' ')
      if (dot >= 0) end = i + MIN_CHUNK + dot + 1
      else if (sp >= 0) end = i + MIN_CHUNK + sp
    }
    // un reste minuscule va avec le passage précédent
    if (text.length - end < 200) end = text.length
    out.push([i, end])
    i = end
    while (text[i] === ' ') i++
  }
  return out
}

interface MetaRow { id: string; title: string; folder: string; tags: string }
interface PassRow { id: string; note: string; body: string }

export interface Found {
  id: string
  score: number
  /** le titre, le dossier ou un tag correspond */
  meta: boolean
  /** meilleurs passages, du plus pertinent au moins pertinent : [début, fin] dans le texte */
  parts: [number, number][]
}

export interface FindOpts {
  /** mots-clés ajoutés (IA) : comptent moitié moins */
  extra?: string[]
  /** notes à ignorer (corbeille…) */
  skip?: (id: string) => boolean
}

const tok = (s: string) => {
  const out: string[] = []
  for (const m of String(s).matchAll(/[\p{L}\p{N}]+(?:[._:/@-][\p{L}\p{N}]+)*/gu)) {
    out.push(m[0])
    if (/[._:/@-]/.test(m[0])) out.push(...m[0].split(/[._:/@-]+/))
  }
  return out
}
const fuzzy = (t: string) => (t.length >= 8 ? 2 : t.length >= 5 ? 1 : false)

/** Index par passages, tenu à jour note par note (seules les notes modifiées sont relues). */
export class Passages {
  private meta = new MiniSearch<MetaRow>({ fields: ['title', 'folder', 'tags'], storeFields: [], tokenize: tok, processTerm: proc })
  private pass = new MiniSearch<PassRow>({ fields: ['body'], storeFields: ['note'], tokenize: tok, processTerm: proc })
  private state = new Map<string, { stamp: string; spans: [number, number][] }>()

  /** Met l'index à jour. `text(id)` = texte brut de la note ; `tags(id)` = ses #tags. Rend la main au navigateur entre les lots. */
  async sync(notes: Note[], text: (id: string) => string, tags: (id: string) => string[] = () => []) {
    const seen = new Set<string>()
    let t0 = now()
    for (const n of notes) {
      seen.add(n.id)
      const stamp = `${n.updated}:${n.title}:${n.folder}`
      const st = this.state.get(n.id)
      if (st && st.stamp === stamp) continue
      this.forget(n.id)
      const body = text(n.id)
      const spans = chunks(body)
      this.meta.add({ id: n.id, title: n.title || '', folder: (n.folder || '').replace(/\//g, ' / '), tags: tags(n.id).join(' ') })
      spans.forEach(([a, b], k) => this.pass.add({ id: `${n.id}#${k}`, note: n.id, body: body.slice(a, b) }))
      this.state.set(n.id, { stamp, spans })
      if (now() - t0 > 15) { await new Promise((r) => setTimeout(r, 0)); t0 = now() }
    }
    for (const id of [...this.state.keys()]) if (!seen.has(id)) this.forget(id)
  }

  private forget(id: string) {
    const st = this.state.get(id)
    if (!st) return
    if (this.meta.has(id)) this.meta.discard(id)
    st.spans.forEach((_s, k) => { const pid = `${id}#${k}`; if (this.pass.has(pid)) this.pass.discard(pid) })
    this.state.delete(id)
  }

  /** Notes classées pour une question, avec leurs meilleurs passages. */
  find(question: string, o: FindOpts = {}): Found[] {
    const base = keywords(question)
    const extra = keywords((o.extra ?? []).join(' , '))
    const mine = new Set(base.map((w) => proc(w)).filter(Boolean) as string[])
    const all = [...base, ...extra.filter((w) => !mine.has(proc(w)!))]
    if (!all.length) return []
    const q = all.join(' ')
    const opts = {
      combineWith: 'OR' as const,
      tokenize: (s: string) => s.match(/[\p{L}\p{N}]+(?:[._:/@-][\p{L}\p{N}]+)*/gu) || [],
      processTerm: proc,
      // « cv », « ip », « nat » : mot entier seulement ; au-delà, début de mot et petites fautes
      prefix: (t: string) => t.length >= 4,
      fuzzy,
      boostTerm: (t: string) => (mine.has(t) ? 1 : 0.5),
    }
    const metaHits = new Map<string, number>()
    for (const r of this.meta.search(q, { ...opts, boost: { title: 3, folder: 1.5, tags: 2 } })) metaHits.set(r.id as string, r.score)
    const parts = new Map<string, { s: number; span: [number, number] }[]>()
    for (const r of this.pass.search(q, opts)) {
      const note = r.note as string
      const [, k] = String(r.id).split(/#(?=\d+$)/)
      const span = this.state.get(note)?.spans[+k]
      if (!span) continue
      const l = parts.get(note) ?? []
      l.push({ s: r.score, span })
      parts.set(note, l)
    }
    const maxMeta = Math.max(0, ...metaHits.values())
    const bodyOf = (l: { s: number }[]) => l[0].s + 0.25 * ((l[1]?.s ?? 0) + (l[2]?.s ?? 0))
    for (const l of parts.values()) l.sort((a, b) => b.s - a.s)
    const maxBody = Math.max(0, ...[...parts.values()].map(bodyOf))
    const ids = new Set([...metaHits.keys(), ...parts.keys()])
    const out: Found[] = []
    for (const id of ids) {
      if (o.skip?.(id)) continue
      const m = metaHits.get(id) ?? 0
      const l = parts.get(id) ?? []
      // titre/dossier compte double : une fiche dont c'est le sujet passe devant un cours qui en parle
      const score = (maxMeta ? (2 * m) / maxMeta : 0) + (maxBody && l.length ? bodyOf(l) / maxBody : 0)
      out.push({ id, score, meta: m > 0, parts: l.slice(0, 3).map((x) => x.span) })
    }
    return out.sort((a, b) => b.score - a.score)
  }
}

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now())

/** Extrait envoyé pour une note : tout si elle est courte, sinon son début et ses meilleurs passages dans l'ordre. */
export function excerpt(text: string, parts: [number, number][], max: number): string {
  if (text.length <= max) return text
  if (!parts.length) return text.slice(0, max)
  const keep: [number, number][] = [[0, Math.min(400, text.length)]]
  let room = max - 400
  for (const [a, b] of parts) {
    if (room <= 0) break
    const end = Math.min(b, a + room)
    keep.push([a, end])
    room -= end - a
  }
  keep.sort((x, y) => x[0] - y[0])
  const merged: [number, number][] = []
  for (const s of keep) {
    const last = merged.at(-1)
    if (last && s[0] <= last[1] + 1) last[1] = Math.max(last[1], s[1])
    else merged.push([...s])
  }
  return merged.map(([a, b]) => text.slice(a, b)).join(' […] ')
}
