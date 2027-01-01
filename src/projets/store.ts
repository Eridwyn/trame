/**
 * Les projets, dans le coffre (meta « projets » : chiffré, synchronisé, fusionné entre appareils).
 *
 * Un projet est un dossier désigné comme tel : ses notes ne savent rien de lui, et un appareil resté à une version
 * d'avant voit de simples dossiers. Chaque information porte son heure (`…t`) : la plus récente gagne, projet par
 * projet et lien par lien. Rien n'est effacé pour de bon ici : un projet défait garde sa marque, sinon un autre
 * appareil le ferait revenir.
 *
 * Module léger : la synchro et la sauvegarde l'importent pour la fusion.
 */
import * as db from '../store/db'
import { inFolder, leafName, renamedIn, SEP } from '../clip/folder'
import type { FolderLog } from '../store/folder-log'

export const KEY = 'projets'
export interface ProjectRec {
  /** dossier, et quand il a été choisi ou renommé */
  f: string; ft: number
  /** défait (redevenu un simple dossier) ou non, et depuis quand */
  off?: boolean; ot: number
  /** projets liés, par identifiant */
  links: Record<string, { on: boolean; t: number }>
  /** quelques-unes de ses notes, et leur sous-dossier : elles le retrouvent si son dossier a changé de nom plusieurs fois */
  ids: [string, string][]; it: number
}
type Where = { id: string; folder: string }
export interface ProjectStore {
  list: Record<string, ProjectRec>
  /** « Pas là » : note + projet écartés, et quand */
  no: Record<string, number>
}
const KEEP_NO = 1000, SAMPLE = 8
const empty = (): ProjectStore => ({ list: {}, no: {} })
const num = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : 0)

/** Ce qui est lu, remis d'aplomb : une valeur abîmée n'empêche jamais Trame de s'ouvrir. */
export function cleanProjects(raw: unknown): ProjectStore {
  const s = raw as Partial<ProjectStore> | undefined, out = empty()
  for (const [id, p] of Object.entries(s?.list ?? {})) {
    if (!p || typeof p.f !== 'string' || !p.f) continue
    const links: ProjectRec['links'] = {}
    for (const [o, l] of Object.entries(p.links ?? {})) if (l) links[o] = { on: !!l.on, t: num(l.t) }
    out.list[id] = { f: p.f, ft: num(p.ft), ...(p.off ? { off: true } : {}), ot: num(p.ot), links, ids: (Array.isArray(p.ids) ? p.ids : []).filter((x) => Array.isArray(x) && x.every((y) => typeof y === 'string')).slice(0, SAMPLE), it: num(p.it) }
  }
  for (const [k, t] of Object.entries(s?.no ?? {})) if (num(t)) out.no[k] = t
  return out
}

const sorted = <T>(o: Record<string, T>): Record<string, T> => Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]]))
const pick = (x: ProjectRec, y: ProjectRec) => { const p = x.it !== y.it ? (x.it > y.it ? x : y) : JSON.stringify(x.ids) <= JSON.stringify(y.ids) ? x : y; return { ids: p.ids, it: p.it } }
/** Le plus récent gagne, information par information. À égalité, une règle fixe : chaque appareil trouve pareil. */
export function mergeProjects(mine: unknown, theirs: unknown): ProjectStore {
  const a = cleanProjects(mine), b = cleanProjects(theirs), list: ProjectStore['list'] = {}
  for (const id of new Set([...Object.keys(a.list), ...Object.keys(b.list)])) {
    const x = a.list[id], y = b.list[id]
    if (!x || !y) { const p = x ?? y; list[id] = { ...p, links: sorted(p.links) }; continue }
    const place = x.ft !== y.ft ? (x.ft > y.ft ? x : y) : x.f <= y.f ? x : y
    const state = x.ot !== y.ot ? (x.ot > y.ot ? x : y) : x.off ? y : x
    const links = { ...x.links }
    for (const [o, l] of Object.entries(y.links)) if (!links[o] || l.t > links[o].t || (l.t === links[o].t && !l.on)) links[o] = l
    list[id] = { f: place.f, ft: place.ft, ...(state.off ? { off: true } : {}), ot: state.ot, links: sorted(links), ...pick(x, y) }
  }
  const no = { ...a.no }
  for (const [k, t] of Object.entries(b.no)) no[k] = Math.max(no[k] ?? 0, t)
  const kept = Object.entries(no).sort((p, q) => q[1] - p[1] || (p[0] < q[0] ? -1 : 1)).slice(0, KEEP_NO)
  return { list: sorted(list), no: sorted(Object.fromEntries(kept)) }
}

/**
 * Où est passé un dossier supprimé ? Un renommage (fait ici ou par un Trame plus ancien, qui ne connaît pas les
 * projets) retire et ajoute des noms à la même heure dans le journal des dossiers : on le retrouve par là.
 */
export function movedTo(f: string, log: FolderLog, since: number): string | null {
  const gone = log[f]
  if (!gone?.del || gone.t <= since) return null
  const same = Object.entries(log).filter(([, e]) => e.t === gone.t), dels = same.filter(([, e]) => e.del).map(([k]) => k), adds = same.filter(([, e]) => !e.del).map(([k]) => k)
  const root = dels.filter((d) => inFolder(f, d)).sort((a, b) => a.length - b.length)[0], under = dels.filter((d) => inFolder(d, root))
  const fits = adds.filter((to) => under.every((d) => adds.includes(renamedIn(d, root, to))))
  // un dossier déplacé garde son nom ; un dossier renommé en a un nouveau
  const to = fits.find((x) => leafName(x) === leafName(root)) ?? fits.sort((a, b) => a.length - b.length)[0]
  return to ? renamedIn(f, root, to) : null
}

/**
 * Rangées ici dans un projet qu'un autre appareil renommait au même moment, des notes resteraient seules dans l'ancien
 * dossier : elles rejoignent le nouveau. Seulement si l'ancien n'existe plus, et si le nouveau est dans un projet.
 */
export function strays(log: FolderLog, notes: readonly Where[], inProject: (f: string) => boolean): Where[] {
  const to = new Map<string, string | null>(), find = (f: string) => {
    let at = f
    for (let i = 0; i < 20; i++) { // plusieurs renommages de suite
      let old = at
      while (!log[old] && old.includes(SEP)) old = old.slice(0, old.lastIndexOf(SEP)) // un sous-dossier que le journal n'a jamais vu
      const x = movedTo(old, log, 0)
      if (!x || x === old) break
      at = renamedIn(at, old, x)
    }
    return at !== f && !log[at]?.del && inProject(at) ? at : null
  }
  return notes.flatMap(({ id, folder }) => {
    if (!to.has(folder)) to.set(folder, find(folder))
    const x = to.get(folder)
    return x ? [{ id, folder: x }] : []
  })
}

/** Où sont passées ses notes ? Le journal ne garde que le dernier nom : après deux renommages, elles seules le savent. */
function byNotes(p: ProjectRec, at: Map<string, string>): string | null {
  const votes = new Map<string, number>()
  let alive = 0
  for (const [id, sub] of p.ids) {
    const f = at.get(id)
    if (!f) continue
    alive++
    const root = !sub ? f : f.endsWith(SEP + sub) ? f.slice(0, -(SEP + sub).length) : null
    if (root) votes.set(root, (votes.get(root) ?? 0) + 1)
  }
  const [to, n] = [...votes].sort((a, b) => b[1] - a[1])[0] ?? ['', 0]
  return n * 2 > alive ? to : null
}
/** Suit les dossiers renommés ou supprimés ailleurs. `notes` : celles qui ne sont pas à la corbeille. */
export function followFolders(s: ProjectStore, log: FolderLog, notes: readonly Where[]): boolean {
  let changed = false
  const at = new Map(notes.map((n) => [n.id, n.folder]))
  for (const p of Object.values(s.list)) {
    if (p.off) continue
    for (let i = 0; i < 20; i++) { // plusieurs renommages de suite
      const to = movedTo(p.f, log, p.ft)
      if (!to || to === p.f) break
      p.ft = log[p.f].t; p.f = to; changed = true
    }
    const e = log[p.f], mine = notes.filter((n) => inFolder(n.folder, p.f))
    if (e?.del && e.t > Math.max(p.ft, p.ot) && !mine.length) {
      const to = byNotes(p, at)
      if (to) { p.f = to; p.ft = e.t } else { p.off = true; p.ot = e.t }
      changed = true
      continue
    }
    const known = p.ids.filter(([id]) => inFolder(at.get(id) ?? '', p.f)).length
    if (known < Math.min(SAMPLE / 2, mine.length)) {
      p.ids = [...mine].sort((a, b) => (a.id < b.id ? -1 : 1)).slice(0, SAMPLE).map((n) => [n.id, n.folder.slice(p.f.length + SEP.length)])
      p.it = Math.max(Date.now(), p.it + 1); changed = true
    }
  }
  return changed
}

// ---------------------------------------------------------------- en mémoire, et dans le coffre
let state = empty(), writable = false
export interface Project { f: string; links: string[] }
let view: Project[] = []
const live = () => Object.entries(state.list).filter(([, p]) => !p.off)
/** Vue de travail : un dossier désigné sur deux appareils à la fois a deux fiches, il ne fait qu'un projet. */
function refresh() {
  const at = new Map(live().map(([id, p]) => [id, p.f])), m = new Map<string, Set<string>>()
  for (const [, p] of live()) {
    const L = m.get(p.f) ?? new Set<string>()
    m.set(p.f, L)
    for (const [o, l] of Object.entries(p.links)) { const f = at.get(o); if (l.on && f && f !== p.f) L.add(f) }
  }
  // un lien va toujours dans les deux sens, et un projet ne vit pas dans un autre
  for (const [f, L] of m) for (const o of L) m.get(o)?.add(f)
  const top = [...m.keys()].filter((f) => ![...m.keys()].some((x) => x !== f && inFolder(f, x)))
  view = top.sort((a, b) => leafName(a).localeCompare(leafName(b), 'fr')).map((f) => ({ f, links: [...m.get(f)!].filter((x) => top.includes(x)).sort() }))
}
export const projects = (): readonly Project[] => view

/** Au démarrage et après une synchro. `w` : cette fenêtre écrit (les autres lisent seulement). */
export async function loadProjects(w: boolean, log: FolderLog = {}, notes: readonly Where[] = []): Promise<void> {
  writable = w
  state = cleanProjects(await db.get('meta', KEY).catch((e) => { console.warn('Trame : projets illisibles', e); return undefined }))
  const moved = followFolders(state, log, notes)
  refresh()
  if (moved) await save()
}
let queue: Promise<void> = Promise.resolve()
/** Réunie avec ce qui est déjà dans le coffre : une synchro a pu y écrire entre-temps. */
function save(): Promise<void> {
  refresh()
  if (!writable) return queue
  queue = queue.catch(() => undefined).then(async () => {
    state = mergeProjects(state, await db.get('meta', KEY).catch(() => undefined))
    await db.put('meta', state, KEY)
    refresh()
  })
  return queue
}
const recs = (f: string) => live().filter(([, p]) => p.f === f)
const uid = () => crypto.randomUUID()
/** toujours après l'heure déjà notée, même si l'horloge de cet appareil retarde */
const after = (t: number) => Math.max(Date.now(), t + 1)

export async function addProject(f: string) {
  if (recs(f).length) return
  const old = Object.values(state.list).find((p) => p.off && p.f === f) // redevient un projet : il retrouve ses liens
  if (old) { delete old.off; old.ot = after(old.ot) } else state.list[uid()] = { f, ft: Date.now(), ot: Date.now(), links: {}, ids: [], it: 0 }
  await save()
}
export async function dropProject(f: string) {
  for (const [, p] of recs(f)) { p.off = true; p.ot = after(p.ot) }
  await save()
}
export async function link(a: string, b: string, on: boolean) {
  const A = recs(a), B = recs(b)
  if (a === b || !A.length || !B.length) return
  for (const [i, p] of A) for (const [j, q] of B) {
    const t = after(Math.max(p.links[j]?.t ?? 0, q.links[i]?.t ?? 0))
    p.links[j] = { on, t }; q.links[i] = { on, t }
  }
  await save()
}
/** Un dossier renommé ou déplacé ici : ses projets suivent. */
export async function renameProjects(from: string, to: string) {
  let any = false
  for (const [, p] of live()) if (inFolder(p.f, from)) { p.f = renamedIn(p.f, from, to); p.ft = after(p.ft); any = true }
  if (any) await save()
}
const noKey = (note: string, id: string) => note + ' ' + id
export async function refuse(note: string, f: string) { for (const [id] of recs(f)) state.no[noKey(note, id)] = Date.now(); await save() }
/** les projets écartés pour cette note (« Pas là ») */
export const refusedFor = (note: string): ReadonlySet<string> => new Set(live().filter(([id]) => state.no[noKey(note, id)]).map(([, p]) => p.f))
