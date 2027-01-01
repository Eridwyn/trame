/**
 * « Ça ressemble à un projet » : les dossiers hors projet qui ont leurs propres machines. On part du plus bas de chaque
 * branche, puis on remonte tant que le dossier du dessus parle des mêmes machines : c'est le client qu'on propose, pas
 * son sous-dossier « Interventions », ni le dossier qui réunit tous les clients.
 */
import { inFolder, SEP } from '../clip/folder'
import type { Item } from './clues'

export interface Likely { f: string; n: number; s: string }
type ByFolder = ReadonlyMap<string, Item[]>
const MAX = 60

const under = (f: string, by: ByFolder) => [...by].flatMap(([x, l]) => (inFolder(x, f) ? l : []))
/** ce qui revient dans au moins deux de ces notes */
function repeated(L: Item[], kinds: string[]) {
  const seen = new Map<string, { s: string; n: number }>()
  for (const i of L) for (const c of i.clues) if (kinds.includes(c.kind)) { const k = seen.get(c.k); if (k) k.n++; else seen.set(c.k, { s: c.s, n: 1 }) }
  return [...seen].filter(([, x]) => x.n > 1).sort((a, b) => b[1].n - a[1].n)
}
function look(f: string, by: ByFolder): Likely | null {
  const L = under(f, by), S = L.length < 3 ? [] : repeated(L, ['nom', 'dom'])
  return S.length >= 2 ? { f, n: L.length, s: S.slice(0, 3).map(([, x]) => x.s).join(', ') } : null
}
/** Ce dossier a-t-il ses propres machines ? (au moins 3 notes qui les partagent) */
export function ownMarks(f: string, by: ByFolder, all: readonly string[]): Likely | null {
  if (!by.has(f) && all.filter((x) => x.startsWith(f + SEP) && !x.slice(f.length + SEP.length).includes(SEP)).length < 2) return null
  const x = look(f, by)
  return x && x.n <= MAX ? x : null
}
/** Le dossier du dessus est-il le même client ? Ses autres notes citent la moitié de ce qui revient ici et un même réseau ; plus de la moitié si aucune adresse n'est notée. */
function same(up: string, f: string, by: ByFolder): boolean | null {
  const rest = [...by].flatMap(([x, l]) => (inFolder(x, up) && !inFolder(x, f) ? l : []))
  if (!rest.length) return null // rien d'autre à comparer : voir plus haut
  const mine = under(f, by), said = new Set(rest.flatMap((i) => i.clues.map((c) => c.k))), S = repeated(mine, ['nom', 'dom', 'ip'])
  const nets = mine.flatMap((i) => i.clues.filter((c) => c.kind === 'ip' || c.kind === 'net'))
  const both = S.filter(([k]) => said.has(k)).length * 2 / S.length
  return nets.length ? both >= 1 && nets.some((c) => said.has(c.k)) : both > 1
}
export function climb(found: Likely[], by: ByFolder, all: readonly string[], able: (f: string) => boolean): Likely[] {
  const out = new Map<string, Likely>(), known = new Set(all)
  for (const o of found.filter((x) => !found.some((y) => y !== x && inFolder(y.f, x.f)))) {
    let at = o.f
    const parts = o.f.split(SEP)
    for (let i = parts.length - 1; i > 0; i--) {
      const up = parts.slice(0, i).join(SEP)
      if (!known.has(up) || !able(up)) continue
      const s = same(up, at, by)
      if (s === false) break
      if (s) at = up
    }
    out.set(at, at === o.f ? o : look(at, by) ?? o)
  }
  return [...out.values()].filter((o) => ![...out.keys()].some((x) => x !== o.f && inFolder(o.f, x)))
}
