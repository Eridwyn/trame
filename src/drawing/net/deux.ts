/**
 * Deux réseaux de part et d'autre des mêmes machines : un switch à gauche, un switch à droite, et au milieu les machines
 * qui ont une carte dans chacun (un cluster et son réseau de stockage, par exemple).
 */
import { isOutside, isRouter, isSwitch, type InkEl } from './types'
import type { Graph } from './graph'

export interface Two { left: InkEl; right: InkEl; mid: InkEl[]; /** ce qui n'est relié qu'à un des deux switchs, du plus proche au plus loin */ L: InkEl[][]; R: InkEl[][] }

const net24 = (ip: string) => ip.split('.').slice(0, 3).join('.')
/** au moins deux cartes, dans des réseaux différents : deux câbles vers le même réseau sont un secours, pas deux réseaux */
const twoNets = (n: InkEl) => new Set((n.ifs || []).filter((f) => f.ip).map((f) => net24(f.ip!))).size > 1

/** les colonnes de gauche à droite, chacune de haut en bas */
export function columnsOf(t: Two, g: Graph): InkEl[][] {
  const ord = (n: InkEl) => { const l = g.linksOf(n)[0]; return l ? g.links.indexOf(l) : 1e6 }
  // les machines d'une même zone se suivent, et la sortie vers Internet reste en face de son switch sans couper une zone en deux
  const center = (c: InkEl[]) => {
    const r = c.filter((n) => isRouter(n) || isOutside(n)), by = new Map<string, InkEl[]>()
    for (const n of c.filter((n) => !r.includes(n)).sort((a, b) => ord(a) - ord(b))) { const k = n.zn || n.id!; by.set(k, [...(by.get(k) || []), n]) }
    const G = [...by.values()], half = Math.ceil((c.length - r.length) / 2)
    let i = 0
    for (let sum = 0; i < G.length && sum + G[i].length / 2 < half; i++) sum += G[i].length
    G.splice(i, 0, r)
    return G.flat()
  }
  return [...t.L.map(center).reverse(), [t.left], [...t.mid].sort((a, b) => (a.zn || '').localeCompare(b.zn || '') || ord(a) - ord(b)), [t.right], ...t.R.map(center)]
}

/** le cadre d'une zone passerait-il sur un équipement qui n'en fait pas partie ? */
function covers(g: Graph, cols: InkEl[][]): boolean {
  const inside = (n: InkEl, z: InkEl) => { let q = n.zn; for (let i = 0; q && i < 6; i++) { if (q === z.id) return true; q = g.byId.get(q)?.zn } return false }
  return g.zones.some((z) => {
    const at = cols.map((c) => c.flatMap((n, i) => (inside(n, z) ? [i] : []))), used = at.flatMap((a, i) => (a.length ? [i] : []))
    if (!used.length) return false
    const from = used[0], to = used[used.length - 1]
    // sur plusieurs colonnes, le cadre prend toute la largeur ; sur une seule, de sa première à sa dernière machine
    if (from < to) return cols.slice(from, to + 1).some((c) => c.some((n) => !inside(n, z)))
    const a = at[from]
    return a[a.length - 1] - a[0] >= a.length
  })
}

export function twoSides(g: Graph, N: InkEl[]): Two | null {
  const own = new Set(N), S = N.filter(isSwitch)
  if (S.length !== 2) return null
  const nbs = (n: InkEl) => [...new Set(g.linksOf(n).map((l) => g.other(l, n)).filter((m) => own.has(m)))]
  const [a, b] = S, na = nbs(a), nb = nbs(b)
  if (na.includes(b)) return null
  const mid = na.filter((n) => nb.includes(n))
  if (mid.length < 2 || mid.length > 8 || mid.filter(twoNets).length < 2 || !mid.every((n) => isRouter(n) || twoNets(n)) || mid.some((n) => nbs(n).length > 2)) return null
  // chaque côté, en s'éloignant de son switch
  const seen = new Set([a, b, ...mid])
  const side = (first: InkEl[]) => {
    const out: InkEl[][] = []
    for (let F = first.filter((n) => !seen.has(n)); F.length;) {
      F.forEach((n) => seen.add(n)); out.push(F)
      F = [...new Set(F.flatMap(nbs))].filter((n) => !seen.has(n))
    }
    return out
  }
  const A = side(na), B = side(nb)
  // un équipement sans câble, ou qui rejoint les deux côtés par un autre chemin : la disposition habituelle le montre mieux
  if (seen.size !== N.length || [...A, ...B].some((c) => c.length > 6) || A.flat().some((n) => nb.includes(n))) return null
  // le côté de la sortie vers Internet se lit en premier
  const out = (c: InkEl[][]) => c.flat().some((n) => isRouter(n))
  const t: Two = out(B) && !out(A) ? { left: b, right: a, mid, L: B, R: A } : { left: a, right: b, mid, L: A, R: B }
  return covers(g, columnsOf(t, g)) ? null : t
}
