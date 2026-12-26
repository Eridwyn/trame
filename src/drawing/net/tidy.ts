/**
 * « Ranger » : du plus proche d'Internet au plus éloigné, chaque zone regroupée sous son switch.
 * Rend la nouvelle place (coin haut gauche de la carte, en unités du dessin / u) de chaque équipement, sans rien modifier.
 * Une zone qui contient ses propres switchs ou routeurs (un site) est rangée à part, comme un bloc.
 */
import { isOutside, isRouter, isSwitch, lookFull, type InkDoc, type InkEl } from './types'
import { Graph } from './graph'
import { twoSides, type Two } from './deux'
import { framesOf } from './cadres'
import { LANE, cardSize, columnKey, roughMeasure, zoneMinW, zoneText, type Measure } from './look'

export type Places = Map<string, [number, number]>
const avg = (a: number[]) => a.reduce((s, v) => s + v, 0) / a.length

/** gros schéma (30 machines et plus) : celles d'un même switch et d'une même zone se rangent en colonnes */
export function columns(g: Graph): Set<InkEl> {
  const H = g.nodes.filter((n) => n.ns && n.id && !n.lk && !isOutside(n) && !isRouter(n) && !isSwitch(n)), by = new Map<string, InkEl[]>()
  if (H.length < 30) return new Set()
  for (const n of H) { const k = columnKey(g, n); if (k) by.set(k, [...(by.get(k) || []), n]) }
  return new Set([...by.values()].filter((L) => L.length > 4).flat())
}

/** un switch de chaque côté, les machines communes empilées au milieu, le reste derrière son switch */
function facing(t: Two, g: Graph, size: (n: InkEl) => { w: number; h: number }): Places {
  const Q: Places = new Map(), ord = (n: InkEl) => { const l = g.linksOf(n)[0]; return l ? g.links.indexOf(l) : 1e6 }
  // la sortie vers Internet en face de son switch, les autres autour
  const center = (c: InkEl[]) => { const r = c.filter((n) => isRouter(n) || isOutside(n)), o = c.filter((n) => !r.includes(n)).sort((a, b) => ord(a) - ord(b)); o.splice(Math.ceil(o.length / 2), 0, ...r); return o }
  const cols = [...t.L.map(center).reverse(), [t.left], [...t.mid].sort((a, b) => (a.zn || '').localeCompare(b.zn || '') || ord(a) - ord(b)), [t.right], ...t.R.map(center)]
  const wide = (c: InkEl[]) => Math.max(...c.map((n) => size(n).w)), mid = t.L.length + 1
  let x = 0
  cols.forEach((c, i) => {
    // de part et d'autre du milieu : la place d'une adresse ou d'un port au bout de chaque câble
    if (i) x += i === mid || i === mid + 1 ? 190 : 100
    const w = wide(c), gap = i === mid ? 56 : 44, h = c.reduce((s, n) => s + size(n).h, 0) + gap * (c.length - 1)
    let y = -h / 2
    for (const n of c) { Q.set(n.id!, [x + (w - size(n).w) / 2, y]); y += size(n).h + gap }
    x += w
  })
  return Q
}

export function tidy(doc: InkDoc, kind: (k?: string) => string, me: Measure = roughMeasure, fresh: Set<string> = new Set()): Places {
  const g = new Graph(doc, kind), look = lookFull(doc), u = doc.u || 1
  const nodes = g.nodes.filter((n) => n.ns && n.id && !n.lk), cols = columns(g), size = new Map(nodes.map((n) => [n, cardSize(g, n, look, me, (m) => cols.has(m))]))
  const W = (n: InkEl) => size.get(n)!.w, H = (n: InkEl) => size.get(n)!.h
  const zoneOf = (n: InkEl) => (n.zn ? g.byId.get(n.zn) : undefined)
  const top = (z?: InkEl): InkEl | undefined => { let q = z; for (let i = 0; q?.zn && i < 6; i++) { const p = g.byId.get(q.zn); if (!p || p === q) break; q = p } return q }
  // sites : zones du dessus qui ont leurs propres switchs ou routeurs et des machines
  const sites = new Map<InkEl, InkEl[]>()
  for (const z of new Set(nodes.map((n) => top(zoneOf(n))).filter((z): z is InkEl => !!z))) {
    const M = nodes.filter((n) => top(zoneOf(n)) === z)
    if (M.some((n) => isSwitch(n) || isRouter(n)) && M.some((n) => !isSwitch(n) && !isRouter(n))) sites.set(z, M)
  }
  const framed = new Map<InkEl, string>()
  framesOf(doc, nodes.filter((n) => !fresh.has(n.id!)).map((n) => { const [x, y] = now(n); return [n, { x: x * u, y: y * u, X: (x + W(n)) * u, Y: (y + H(n)) * u }] as const })).forEach((f, i) => { for (const n of f.N) framed.set(n, 'cadre ' + i) })
  const P: Places = new Map()
  if (sites.size > 1 || (sites.size === 1 && nodes.length > [...sites.values()][0].length)) {
    const inSite = new Set([...sites.values()].flat()), rest = nodes.filter((n) => !inSite.has(n))
    let x = 0
    const blocks: { L: InkEl[]; x: number; w: number }[] = []
    for (const L of sites.values()) {
      const q = block(L), b = bounds(q, L)
      for (const n of L) { const p = q.get(n.id!)!; P.set(n.id!, [p[0] - b.x + x, p[1] - b.y]) }
      blocks.push({ L, x, w: b.w })
      x += b.w + 130
    }
    if (rest.length) {
      const q = block(rest), b = bounds(q, rest), mid = (x - 130) / 2
      for (const n of rest) { const p = q.get(n.id!)!; P.set(n.id!, [p[0] - b.x + mid - b.w / 2, p[1] - b.y - b.h - 150]) }
    }
  } else {
    const two = cols.size ? null : twoSides(g, nodes)
    for (const [k, v] of two ? facing(two, g, (n) => size.get(n)!) : block(nodes)) P.set(k, v)
  }
  return pinned(P)

  function now(n: InkEl): [number, number] { const s = size.get(n)!; return [n.x! / u + n.s! / u / 2 - (s.ix + s.is / 2), n.y! / u - s.iy] }
  function bounds(q: Places, L: InkEl[]) {
    const x = Math.min(...L.map((n) => q.get(n.id!)![0])), y = Math.min(...L.map((n) => q.get(n.id!)![1]))
    return { x, y, w: Math.max(...L.map((n) => q.get(n.id!)![0] + W(n))) - x, h: Math.max(...L.map((n) => q.get(n.id!)![1] + H(n))) - y }
  }

  function block(N: InkEl[]): Places {
    const own = new Set(N), Q: Places = new Map()
    const nbs = (n: InkEl) => g.linksOf(n).map((l) => g.other(l, n)).filter((m) => own.has(m))
    const rank = (n: InkEl) => (isOutside(n) ? 0 : isRouter(n) && !isSwitch(n) ? 1 : isSwitch(n) || (n.k === 'ap' && nbs(n).length > 1) ? 2 : 3)
    const row = (r: number) => N.filter((n) => rank(n) === r), hosts = row(3), cores = row(2)
    // switchs : en ligne s'ils se suivent, sinon en étages sous le cœur de réseau
    const sn = (n: InkEl) => nbs(n).filter((m) => rank(m) === 2), line = cores.every((n) => sn(n).length < 3)
    const near = (n: InkEl) => (nbs(n).some((m) => rank(m) === 1) ? 1 : 0)
    const core = [...cores].sort((a, b) => near(b) - near(a) || sn(b).length - sn(a).length), dep = new Map<InkEl, number>(), sw: InkEl[] = []
    const dfs = (n: InkEl, d: number) => { if (dep.has(n)) return; dep.set(n, d); sw.push(n); for (const m of sn(n)) dfs(m, d + 1) }
    core.forEach((n) => dfs(n, 0))
    if (line && sw.length > 2) {
      const e = sw.find((n) => sn(n).length === 1 && n !== sw[0])
      if (sn(sw[0]).length === 2 && e) { sw.length = 0; dep.clear(); dfs(e, 0); core.forEach((n) => dfs(n, 0)) }
    }
    if (!line) {
      dep.clear()
      const q: [InkEl, number][] = core.length ? [[core[0], 0]] : []
      while (q.length) { const [n, d] = q.shift()!; if (dep.has(n)) continue; dep.set(n, d); for (const m of sn(n)) q.push([m, d + 1]) }
      for (const n of core) if (!dep.has(n)) dep.set(n, 0)
    }
    const rows: InkEl[][] = []
    for (const n of sw) { const r = line ? 0 : dep.get(n)!; (rows[r] ??= []).push(n) }
    // machines : par zone, dans l'ordre des switchs où elles sont branchées
    const pi = (n: InkEl) => { const p = nbs(n).map((m) => sw.indexOf(m)).filter((i) => i >= 0); return p.length ? Math.min(...p) : null }
    const li = (n: InkEl) => { const l = g.linksOf(n)[0]; return l ? g.links.indexOf(l) : 1e6 }
    // un cadre dessiné à la main autour de machines les garde côte à côte
    const key = (n: InkEl) => (n.zn && g.byId.has(n.zn) ? n.zn : framed.get(n) || n.id!), zp = new Map<string, number[]>()
    for (const n of hosts) { const p = pi(n); zp.set(key(n), [...(zp.get(key(n)) || []), ...(p == null ? [] : [p])]) }
    const zr = (n: InkEl) => { const v = zp.get(key(n))!; return v.length ? avg(v) : 99 }
    const first = new Map<string, number>()
    hosts.forEach((n, i) => { if (!first.has(key(n))) first.set(key(n), i) })
    hosts.sort((a, b) => zr(a) - zr(b) || first.get(key(a))! - first.get(key(b))! || (pi(a) ?? 99) - (pi(b) ?? 99) || li(a) - li(b) || (a.x! - b.x!))
    const title = (n: InkEl) => { const z = zoneOf(n); if (!z) return 0; const t = zoneText(z); return me(t.name, 13, 700) + (t.net ? me(t.net, 13, 500) + 12 : 0) + 2 }
    // par groupes : une zone nombreuse passe sur deux rangs décalés, une foule sans zone sur plusieurs rangs
    const groups: InkEl[][] = []
    for (const n of hosts) { const q = groups[groups.length - 1]; if (q && (n.zn ? q[0].zn === n.zn : cols.has(n) && cols.has(q[0]) && columnKey(g, q[0]) === columnKey(g, n))) q.push(n); else groups.push([n]) }
    const low = new Map<InkEl, number>()
    let x = 0
    /** pose les machines ; en colonnes, `tall` machines l'une sous l'autre au plus */
    const place = (tall: number) => {
      x = 0
      low.clear()
      groups.forEach((all, i) => {
        const z = !!zoneOf(all[0]), prev = groups[i - 1]
        if (prev) x += z || zoneOf(prev[0]) ? 62 : cols.has(all[0]) || cols.has(prev[0]) ? 50 : 28
        const x0 = x, q = all.filter((n) => !cols.has(n)), by = new Map<string, InkEl[]>()
        for (const n of all) if (cols.has(n)) { const k = columnKey(g, n); by.set(k, [...(by.get(k) || []), n]) }
        if (q.length < 5) { for (const n of q) { Q.set(n.id!, [x, 0]); x += W(n) + 16 } if (q.length) x -= 16 } else {
          const w = Math.max(...q.map(W)), st = (w + 26) / 2, h = Math.max(...q.map(H)) + 30
          q.forEach((n, j) => { Q.set(n.id!, [x0 + j * st + (w - W(n)) / 2, 0]); if (j % 2) low.set(n, h) })
          x = x0 + (q.length - 1) * st + w
        }
        for (const L of by.values()) {
          if (x > x0) x += 34
          const w = Math.max(...L.map(W)), h = Math.max(...L.map(H)) + 16, C = L.length <= tall ? 1 : 2 * Math.ceil(L.length / tall / 2), R = Math.ceil(L.length / C), at = (k: number) => x + (k >> 1) * (2 * w + LANE + 26) + (k % 2) * (w + LANE)
          L.forEach((n, j) => { const k = Math.floor(j / R); Q.set(n.id!, [k % 2 ? at(k) : at(k) + w - W(n), 0]); low.set(n, (j % R) * h) })
          x = C === 1 ? x + w + LANE / 2 : at(C - 1) + w
        }
        x = Math.max(x, x0 + title(all[0]))
      })
    }
    let tall = 2
    // de quoi garder une image environ deux fois plus large que haute
    do place(++tall); while (cols.size && tall < 14 && x > 2.1 * (tall * 116 + 480))
    const cx = (n: InkEl) => Q.get(n.id!)![0] + W(n) / 2, mid = x / 2
    const spread = (R: InkEl[], want: (n: InkEl) => number | null, keep = false) => {
      const A = R.map((n) => ({ n, w: W(n), c: want(n), x: 0, free: false }))
      if (!keep) A.sort((a, b) => (a.c ?? mid) - (b.c ?? mid))
      let e: number | null = null
      for (const a of A) {
        a.free = a.c == null
        const c: number = a.c ?? (e == null ? mid : e + 110 + a.w / 2)
        a.c = c
        a.x = e == null ? c - a.w / 2 : Math.max(c - a.w / 2, e + 110)
        e = a.x + a.w
      }
      const F = A.filter((a) => !a.free), sh = F.length ? avg(F.map((a) => a.c! - (a.x + a.w / 2))) : 0
      for (const a of A) Q.set(a.n.id!, [a.x + sh, 0])
    }
    for (let d = rows.length - 1; d >= 0; d--) if (rows[d]) spread(rows[d], (n) => { const c = nbs(n).filter((m) => Q.has(m.id!) && (rank(m) === 3 || (!line && (dep.get(m) ?? -1) > d))); return c.length ? avg(c.map(cx)) : null }, line)
    const L1 = row(1), L0 = row(0)
    for (const [r, R] of [[1, L1], [0, L0]] as const) spread(R, (n) => { const c = nbs(n).filter((m) => rank(m) > r && Q.has(m.id!)); return c.length ? avg(c.map(cx)) : null })
    const side = L1.length === 1 && L0.length === 1 && nbs(L1[0]).includes(L0[0])
    if (side) Q.set(L0[0].id!, [Q.get(L1[0].id!)![0] - W(L0[0]) - 110, 0])
    let y = 0
    const hh = (R: InkEl[]) => Math.max(0, ...R.map(H)), SR = rows.filter(Boolean), keys = new Set([...cols].filter((n) => own.has(n)).map((n) => columnKey(g, n))).size, room = 118 + (keys > 10 ? Math.min(560, 80 + (keys - 10) * 13) : 8 * keys)
    const stack: [InkEl[], number][] = [[side ? [] : L0, 84], [L1, 84], ...SR.map((r, i): [InkEl[], number] => [r, i < SR.length - 1 ? 100 : room]), [hosts, 0]]
    for (const [R, gap] of stack) {
      if (!R.length) continue
      for (const n of R) Q.get(n.id!)![1] = y + (low.get(n) ?? 0)
      if (side && R === L1) Q.get(L0[0].id!)![1] = y + (hh(R) - H(L0[0])) / 2
      y += hh(R) + gap
    }
    return Q
  }

  /** ce qui est épinglé ne bouge pas, le reste se range autour */
  function pinned(P: Places): Places {
    const pin = nodes.filter((n) => n.pin)
    const med = (a: number[]) => a.sort((p, q) => p - q)[a.length >> 1] || 0
    const ref = nodes.filter((n) => !fresh.has(n.id!)), F = pin.length ? ref.filter((n) => !n.pin) : ref
    if (!F.length && !pin.length) return P
    // le schéma reste où il est sur la feuille
    const dx = pin.length ? med(F.map((n) => now(n)[0] - P.get(n.id!)![0])) : Math.min(...ref.map((n) => now(n)[0])) - Math.min(...nodes.map((n) => P.get(n.id!)![0]))
    const dy = pin.length ? med(F.map((n) => now(n)[1] - P.get(n.id!)![1])) : Math.min(...ref.map((n) => now(n)[1])) - Math.min(...nodes.map((n) => P.get(n.id!)![1]))
    const ok = pin.map((n) => { P.set(n.id!, now(n)); return n })
    for (const n of nodes.filter((n) => !n.pin).sort((a, b) => P.get(a.id!)![0] - P.get(b.id!)![0])) {
      const p = P.get(n.id!)!
      p[0] += dx; p[1] += dy
      if (!pin.length) continue
      for (let i = 0; i < 40; i++) {
        const m = ok.find((m) => { const q = P.get(m.id!)!; return p[0] < q[0] + W(m) + 12 && q[0] < p[0] + W(n) + 12 && p[1] < q[1] + H(m) + 12 && q[1] < p[1] + H(n) + 12 })
        if (!m) break
        p[0] = P.get(m.id!)![0] + W(m) + 16
      }
      ok.push(n)
    }
    return P
  }
}
/**
 * Ancien schéma passé au nouveau style : la même disposition, écartée juste ce qu'il faut pour des cartes plus larges que les icônes.
 * null quand elle n'y tient pas (trop de monde, zones qui se chevaucheraient) : mieux vaut alors ranger.
 */
export function spaced(doc: InkDoc, kind: (k?: string) => string, me: Measure = roughMeasure): Places | null {
  const g = new Graph(doc, kind), look = lookFull(doc), u = doc.u || 1, N = g.nodes.filter((n) => n.ns && n.id)
  if (N.length < 2 || N.length > 40 || N.some((n) => n.lk)) return null
  const S = N.map((n) => cardSize(g, n, look, me, () => false)), ix = new Map(N.map((n, i) => [n, i]))
  // presque alignés : alignés
  const snap = (v: number[]) => {
    const o = v.map((_, i) => i).sort((a, b) => v[a] - v[b]), r = [...v]
    for (let i = 0; i < o.length;) { let j = i; while (j < o.length && v[o[j]] - v[o[i]] < 26) j++; const m = avg(o.slice(i, j).map((k) => v[k])); for (; i < j; i++) r[o[i]] = m }
    return r
  }
  const X = snap(N.map((n) => (n.x! + n.s! / 2) / u)), Y = snap(N.map((n) => (n.y! + n.s! / 2) / u))
  const tied = new Set(g.links.flatMap((l) => { const a = ix.get(l.a), b = ix.get(l.b); return a == null || b == null ? [] : [`${a},${b}`, `${b},${a}`] }))
  // une zone ne se pose ni sur une autre ni sur un équipement qui n'est pas à elle
  const zs = g.zones.filter((z) => z.ns).map((z) => { const M = N.filter((n) => { let q: string | undefined = n.zn; for (let i = 0; q && i < 7; i++) { if (q === z.id) return true; q = g.byId.get(q)?.zn } return false }); return { M: M.map((n) => ix.get(n)!), w: zoneMinW(zoneText(z), me) } }).filter((z) => z.M.length)
  const ok = (kx: number, ky: number) => {
    const B = N.map((_, i) => ({ x: X[i] * kx - S[i].w / 2, y: Y[i] * ky - S[i].h / 2, X: X[i] * kx + S[i].w / 2, Y: Y[i] * ky + S[i].h / 2 }))
    for (let i = 0; i < B.length; i++) for (let j = 0; j < i; j++) {
      const p = B[i], q = B[j], t = tied.has(`${i},${j}`)
      if (Math.max(p.x - q.X, q.x - p.X) < (t ? 110 : 28) && Math.max(p.y - q.Y, q.y - p.Y) < (t ? 60 : 36)) return false
    }
    const Z = zs.map((z) => { const M = z.M.map((i) => B[i]), x = Math.min(...M.map((b) => b.x)) - 18; return { M: z.M, x, y: Math.min(...M.map((b) => b.y)) - 46, X: Math.max(x + z.w, Math.max(...M.map((b) => b.X)) + 18), Y: Math.max(...M.map((b) => b.Y)) + 18 } })
    const over = (p: { x: number; y: number; X: number; Y: number }, q: { x: number; y: number; X: number; Y: number }) => p.x < q.X && q.x < p.X && p.y < q.Y && q.y < p.Y
    return Z.every((z, i) => B.every((b, j) => z.M.includes(j) || !over(z, b)) && Z.every((o, j) => j >= i || z.M.some((m) => o.M.includes(m)) || !over(z, o)))
  }
  let best: [number, number] | null = null
  for (let a = 0; a <= 32; a++) for (let b = 0; b <= 32; b++) {
    const kx = 1 + a * 0.08, ky = 1 + b * 0.08
    if (best && kx * ky >= best[0] * best[1]) break
    if (ok(kx, ky)) best = [kx, ky]
  }
  if (!best) return null
  const [kx, ky] = best, x0 = Math.min(...X), y0 = Math.min(...Y)
  return new Map(N.map((n, i) => [n.id!, [x0 + (X[i] - x0) * kx - S[i].w / 2, y0 + (Y[i] - y0) * ky - S[i].h / 2]]))
}
/** pose les cartes aux places données ; vrai si une zone vide a dû s'écarter */
export function applyPlaces(doc: InkDoc, kind: (k?: string) => string, P: Places, me: Measure = roughMeasure): boolean {
  const g = new Graph(doc, kind), look = lookFull(doc), u = doc.u || 1, cols = columns(g)
  for (const n of g.nodes) if (cols.has(n)) n.sq = 1; else delete n.sq
  for (const n of g.nodes) {
    const p = n.id ? P.get(n.id) : undefined
    if (!p) continue
    const s = cardSize(g, n, look, me)
    n.x = Math.round((p[0] + s.ix + s.is / 2) * u - n.s! / 2)
    n.y = Math.round((p[1] + s.iy) * u)
  }
  return empties(doc, g, look, me, cols)
}
/** une zone sans machine ne se pose ni sur un équipement ni sur une autre : elle s'aligne à droite du schéma */
function empties(doc: InkDoc, g: Graph, look: ReturnType<typeof lookFull>, me: Measure, cols: Set<InkEl>): boolean {
  const u = doc.u || 1, used = new Set(doc.els.map((e) => e.zn).filter(Boolean)), E = g.zones.filter((z) => z.ns && !z.lk && !used.has(z.id))
  if (!E.length) return false
  type B = { x: number; y: number; X: number; Y: number }
  const cards = new Map(g.nodes.filter((n) => n.ns).map((n): [InkEl, B] => { const s = cardSize(g, n, look, me, (m) => cols.has(m)), x = n.x! + n.s! / 2 - (s.ix + s.is / 2) * u, y = n.y! - s.iy * u; return [n, { x, y, X: x + s.w * u, Y: y + s.h * u }] }))
  const wrap = (L: B[], m: number): B => ({ x: Math.min(...L.map((b) => b.x)) - m, y: Math.min(...L.map((b) => b.y)) - m, X: Math.max(...L.map((b) => b.X)) + m, Y: Math.max(...L.map((b) => b.Y)) + m + (m ? 26 * u : 0) })
  const full: B[] = [...cards.values(), ...[...new Set([...cards.keys()].map((n) => n.zn).filter(Boolean))].map((id) => wrap([...cards].filter(([n]) => n.zn === id).map((q) => q[1]), 16 * u))]
  let moved = false
  for (const z of E) {
    const b: B = { x: Math.min(z.x1!, z.x2!), y: Math.min(z.y1!, z.y2!), X: Math.max(z.x1!, z.x2!, Math.min(z.x1!, z.x2!) + zoneMinW(zoneText(z), me) * u), Y: Math.max(z.y1!, z.y2!) }
    if (full.some((q) => b.x < q.X && q.x < b.X && b.y < q.Y && q.y < b.Y)) {
      const a = wrap(full, 0), w = b.X - b.x, h = b.Y - b.y
      b.x = Math.round(a.X + 40 * u); b.y = Math.round(Math.max(a.y, a.Y - h)); b.X = b.x + w; b.Y = b.y + h
      z.x1 = b.x; z.y1 = b.y; z.x2 = b.X; z.y2 = b.Y
      moved = true
    }
    full.push(b)
  }
  return moved
}
