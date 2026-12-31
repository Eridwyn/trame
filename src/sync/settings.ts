/**
 * Réglages du coffre (modèles de commandes, ports, mémos, modules, graphe, icônes, IA…) changés sur deux appareils.
 *
 * Jusqu'à la 0.3.21, un réglage changé des deux côtés gardait le plus récent en entier : un port retouché ici et sa
 * note d'usage ailleurs, deux cases de la même ligne d'un mémo, deux réglages du graphe… l'un des deux disparaissait,
 * sans copie. Comme pour les notes (merge.ts), la base de la synchro garde l'empreinte de chaque élément : ce qui
 * n'a changé que d'un côté est repris de ce côté ; la même case changée des deux côtés garde la plus récente.
 */
import { KEY as MOD_KEY, profileOf, type ModuleState } from '../modules/modules'
import { KEY as TPL_KEY } from '../modules/commandes'
import { KEY as PORTS_KEY } from '../tools/ports'
import { KEY as MEMOS_KEY } from '../tools/memos'
import { KEY as GRAPH_KEY } from '../graph/prefs'
import { KEY as AI_KEY } from '../ai/providers'
import { KEY as LINKS_KEY } from '../share/links'
import { INK_LISTS } from '../drawing/ink-prefs'
import { hash, stable } from './merge'

/** Ce qui se fusionne élément par élément (les dossiers ont leur journal, le reste garde la règle d'avant). */
export const TREE_KEYS = [MOD_KEY, TPL_KEY, PORTS_KEY, MEMOS_KEY, GRAPH_KEY, AI_KEY, LINKS_KEY, ...INK_LISTS]
/** Tout ou rien : clés et secrets d'un lien de partage, jamais mélangés entre deux appareils. */
const WHOLE = new Set(['p2p', 'file', 'src'])
/** Heure d'un élément : ne compte pas comme un changement à garder, la plus grande reste. */
const TIMES = new Set(['updated', 't'])

/** Empreinte d'une valeur ; `o` : objet, champ par champ ; `l` : liste, élément par élément, dans l'ordre. */
export type Print = string | { o: Record<string, Print> } | { l: [string, Print][] }
type Obj = Record<string, unknown>
const ABSENT = ''

/** Ce qui désigne un élément d'une liste : son identifiant, sinon son nom ; un mot se désigne lui-même. */
function idOf(x: unknown): string | null {
  if (typeof x === 'string') return x
  if (!x || typeof x !== 'object') return null
  const o = x as Obj
  const k = o.id ?? o.name ?? o.value
  return typeof k === 'string' ? k : null
}
function idsOf(a: unknown[]): string[] | null {
  const ids = a.map(idOf)
  return ids.includes(null) || new Set(ids).size !== ids.length ? null : (ids as string[])
}

export function printOf(v: unknown, field = ''): Print {
  if (v === undefined) return ABSENT
  if (v !== null && typeof v === 'object' && !WHOLE.has(field)) {
    if (Array.isArray(v)) { const ids = idsOf(v); if (ids) return { l: v.map((x, i) => [ids[i], printOf(x)]) } }
    else return { o: Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined).map(([k, x]) => [k, printOf(x, k)])) }
  }
  return hash(stable(v))
}

const same = (a: Print, b: Print) => stable(a) === stable(b)
const timeOf = (o: Obj) => (typeof o.updated === 'number' ? o.updated : typeof o.t === 'number' ? o.t : null)

/** L'ordre d'une liste : celui du côté qui l'a changé (sinon celui d'ici), les nouveaux de l'autre côté à la suite. */
function order(mine: string[], theirs: string[], base: string[], theirsWins: boolean): string[] {
  const all = base.filter((x) => mine.includes(x) && theirs.includes(x)), kept = new Set(all)
  const moved = (l: string[]) => l.filter((x) => kept.has(x)).join('\u0000') !== all.join('\u0000')
  const m = moved(mine), t = moved(theirs)
  const [a, b] = (m === t ? theirsWins : t) ? [theirs, mine] : [mine, theirs]
  return [...new Set([...a, ...b])]
}

/** `theirsWins` : qui l'emporte si la même chose a changé des deux côtés (l'heure de l'élément, quand il en a une, décide). */
function merge(mine: unknown, theirs: unknown, base: Print, theirsWins: boolean, field = ''): unknown {
  const pm = printOf(mine, field), pt = printOf(theirs, field)
  if (same(pm, pt) || same(pt, base)) return mine
  if (same(pm, base)) return theirs
  // retiré d'un côté, modifié de l'autre : la modification reste
  if (mine === undefined || theirs === undefined) return mine ?? theirs
  if (typeof pm === 'string' || typeof pt === 'string') return theirsWins ? theirs : mine
  if ('l' in pm) {
    if (!('l' in pt)) return theirsWins ? theirs : mine
    const b = new Map(typeof base === 'object' && 'l' in base ? base.l : [])
    const a = mine as unknown[], c = theirs as unknown[]
    const ma = new Map(pm.l.map(([id], i) => [id, a[i]])), mc = new Map(pt.l.map(([id], i) => [id, c[i]]))
    return order([...ma.keys()], [...mc.keys()], [...b.keys()], theirsWins).map((id) => merge(ma.get(id), mc.get(id), b.get(id) ?? ABSENT, theirsWins)).filter((x) => x !== undefined)
  }
  if (!('o' in pt)) return theirsWins ? theirs : mine
  const a = mine as Obj, c = theirs as Obj
  const ta = timeOf(a), tc = timeOf(c)
  const wins = ta !== null && tc !== null && ta !== tc ? tc > ta : theirsWins
  // supprimé d'un côté, modifié de l'autre : un mémo reste supprimé (confirmé à la main), le reste suit le plus récent
  if (!!a.deleted !== !!c.deleted) return Array.isArray(a.cols) ? (a.deleted ? a : c) : wins ? c : a
  const b = typeof base === 'object' && 'o' in base ? base.o : {}
  const out: Obj = {}
  for (const k of new Set([...Object.keys(a), ...Object.keys(c)])) {
    const v = TIMES.has(k) && typeof a[k] === 'number' && typeof c[k] === 'number' ? Math.max(a[k], c[k]) : merge(a[k], c[k], b[k] ?? ABSENT, wins, k)
    if (v !== undefined) out[k] = v
  }
  return out
}

/** Réglage `key` changé des deux côtés, `base` : son empreinte à la dernière synchro. */
export function mergeSetting(key: string, mine: unknown, theirs: unknown, base: Print): unknown {
  // à égalité d'heure : même choix sur chaque appareil, sinon ils se renverraient le réglage sans fin
  const out = merge(mine, theirs, base, stable(theirs) > stable(mine))
  if (key === MOD_KEY) { const m = out as ModuleState; return { ...m, profile: profileOf(m.on) } }
  return out
}
