/**
 * Deux réseaux de part et d'autre des mêmes machines : un switch à gauche, un switch à droite, et au milieu les machines
 * qui ont une carte dans chacun (un cluster et son réseau de stockage, par exemple).
 */
import { isRouter, isSwitch, type InkEl } from './types'
import type { Graph } from './graph'

export interface Two { left: InkEl; right: InkEl; mid: InkEl[]; /** ce qui n'est relié qu'à un des deux switchs, du plus proche au plus loin */ L: InkEl[][]; R: InkEl[][] }

const net24 = (ip: string) => ip.split('.').slice(0, 3).join('.')
/** au moins deux cartes, dans des réseaux différents : deux câbles vers le même réseau sont un secours, pas deux réseaux */
const twoNets = (n: InkEl) => new Set((n.ifs || []).filter((f) => f.ip).map((f) => net24(f.ip!))).size > 1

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
  return out(B) && !out(A) ? { left: b, right: a, mid, L: B, R: A } : { left: a, right: b, mid, L: A, R: B }
}
