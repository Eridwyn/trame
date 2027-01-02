/**
 * Le flou dans un dessin ou un schéma. Le réglage est porté par l'élément (`fl`) : un Trame plus ancien le garde sans le
 * connaître. Ce qu'on montre, ce qu'on enregistre comme image et ce qui sort viennent d'une copie du dessin où la donnée
 * a été remplacée par une barre, jamais d'un cache posé par-dessus.
 *   équipement : `fl` = la liste de ce qui est flouté (nom, données, remarque)
 *   texte, trait, image, câble, zone, cadre avec un texte : `fl` = 1
 *   rectangle plein posé sur une partie du dessin : `fl` = 2, ce qui est dessous est retiré
 */
import { isConn, isStamp, type Iface, type InkDoc, type InkEl } from './types'
import { stampLabel } from './label'
import type { Frost, Stub } from './frost'
import { BAR } from '../../secret/words'

export const MASK_FILL = '#1c1f26'
export type Part = 'name' | 'data' | 'note'
export const PARTS: [Part, string][] = [['name', 'Nom'], ['data', 'Adresses et détails'], ['note', 'Remarque']]
/** ce que « Flouter » cache d'un équipement si on ne choisit pas : on sait encore de quelle machine on parle */
export const PART_DEFAULT: Part[] = ['data', 'note']
export interface Rect { x: number; y: number; X: number; Y: number }
/** ce que le moteur du dessin sait et que ce module ne peut pas mesurer */
export interface Eye {
  box?(e: InkEl): Rect
  /** où est écrit le texte d'un cadre ou d'une zone */
  label?(e: InkEl): Rect
  /** le trajet d'un câble ou d'un trait droit */
  path?(e: InkEl): number[][]
  /** les couleurs d'une photo autour de cette partie, aux quatre coins ; rien : pas de photo dessous */
  tone?(r: Rect): string[] | null
  /** la même image, avec ces parties (de 0 à 1) pleines ; null : impossible */
  image?(src: string, holes: Rect[]): string | null
}
export const isMask = (e: InkEl) => e.fl === 2
export const partsOf = (e: InkEl): Part[] => (isStamp(e) ? (Array.isArray(e.fl) ? (e.fl as Part[]).filter((k) => PARTS.some((p) => p[0] === k)) : e.fl ? PARTS.map((p) => p[0]) : []) : [])
export const isBlurred = (e: InkEl) => (isStamp(e) ? partsOf(e).length > 0 : !!e.fl)
export const hasBlur = (doc: InkDoc) => doc.els.some(isBlurred)

const shape = (e: InkEl) => e.t === 'rect' || e.t === 'ell'
const n = (v: unknown) => Number(v) || 0
function roughBox(e: InkEl): Rect {
  if (e.t === 'ink') { const P = (e.pts as number[]) || [], X = P.filter((_v, i) => i % 3 === 0), Y = P.filter((_v, i) => i % 3 === 1), m = n(e.w) / 2; return X.length ? { x: Math.min(...X) - m, y: Math.min(...Y) - m, X: Math.max(...X) + m, Y: Math.max(...Y) + m } : { x: 0, y: 0, X: 0, Y: 0 } }
  if (e.t === 'img') return { x: n(e.x), y: n(e.y), X: n(e.x) + n(e.iw), Y: n(e.y) + n(e.ih) }
  if (e.t === 'text') { const L = String(e.s || '').split('\n'), f = n(e.fs); return { x: n(e.x), y: n(e.y), X: n(e.x) + Math.max(...L.map((l) => l.length)) * f * 0.62, Y: n(e.y) + L.length * f * 1.25 } }
  if (e.x1 != null) return { x: Math.min(n(e.x1), n(e.x2)), y: Math.min(n(e.y1), n(e.y2)), X: Math.max(n(e.x1), n(e.x2)), Y: Math.max(n(e.y1), n(e.y2)) }
  return { x: n(e.x), y: n(e.y), X: n(e.x) + n(e.s), Y: n(e.y) + n(e.s) * 1.5 }
}
/** le nom d'une zone du schéma est écrit en bas, sur sa dernière ligne */
const roughLabel = (e: InkEl, b: Rect, u: number): Rect => (e.ns && shape(e) ? { ...b, y: Math.max(b.y, b.Y - 44 * u) } : b)
const meet = (a: Rect, b: Rect) => a.x < b.X && a.X > b.x && a.y < b.Y && a.Y > b.y
const within = (a: Rect, b: Rect) => a.x >= b.x && a.X <= b.X && a.y >= b.y && a.Y <= b.Y
const round = (v: number) => Math.round(v * 100) / 100
const grow = (r: Rect, m: number): Rect => ({ x: r.x - m, y: r.y - m, X: r.X + m, Y: r.Y + m })
/** le segment passe-t-il dans le rectangle ? */
const crosses = (a: number[], b: number[], r: Rect) => !!through(a, b, r)
/** la partie du segment qui est dans le rectangle, de 0 à 1 */
function through(a: number[], b: number[], r: Rect): [number, number] | null {
  let t0 = 0, t1 = 1
  const dx = b[0] - a[0], dy = b[1] - a[1]
  for (const [p, q] of [[-dx, a[0] - r.x], [dx, r.X - a[0]], [-dy, a[1] - r.y], [dy, r.Y - a[1]]]) {
    if (!p) { if (q < 0) return null; continue }
    const t = q / p
    if (p < 0) { if (t > t1) return null; t0 = Math.max(t0, t) } else { if (t < t0) return null; t1 = Math.min(t1, t) }
  }
  return [t0, t1]
}

/** remplace ces valeurs partout où elles sont écrites en entier (« 10.0.0.1 », jamais le début de « 10.0.0.12 ») */
export function coverer(values: Iterable<string>): (s: string) => string {
  const L = [...new Set([...values].map((v) => v.trim()).filter((v) => v && v !== BAR))].sort((a, b) => b.length - a.length)
  if (!L.length) return (s) => s
  const re = new RegExp(`(?<![\\p{L}\\p{N}])(?:${L.map((v) => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?![\\p{L}\\p{N}])`, 'giu')
  return (s) => s.replace(re, BAR)
}
/** ce qu'on tait de cet équipement : tout, s'il est sous un rectangle (`_und`, posé par `masked`) */
const known = (e: InkEl): Part[] => (e._und ? PARTS.map((p) => p[0]) : partsOf(e))
/** le nom, les adresses de cet équipement : cités ailleurs dans le schéma, ils doivent s'y cacher aussi */
function owned(e: InkEl, k = known(e)): string[] {
  const out: string[] = []
  if (k.includes('name') && String(e.p?.name || '').trim().length > 2) out.push(e.p!.name!)
  if (k.includes('data')) { for (const f of e.ifs || []) out.push(f.ip || '', f.vip || '', f.mac || ''); out.push(e.p?.ip || '', e.p?.mac || '') }
  return out
}
/** tout ce qui est flouté et assez parlant pour être reconnu dans une phrase de l'outil (contrôles, listes, panneau) */
export function secretsOf(doc: InkDoc): string[] {
  const out: string[] = [], long = (s: unknown) => String(s || '').split('\n').map((x) => x.trim()).filter((x) => x.length > 3)
  for (const e of doc.els) {
    if ((!isBlurred(e) && !e._und) || isMask(e)) continue
    if (isStamp(e)) {
      const k = known(e)
      out.push(...owned(e))
      if (k.includes('note')) out.push(...long(e.p?.note))
      if (k.includes('data')) { out.push(...(e.ifs || []).flatMap((f) => long(f.desc)), ...(e.ssid || []).flatMap((s) => long(s.name))) }
    } else if (isConn(e)) out.push(...long(e.lm)); else out.push(...long(e.s), ...zoneLines(e))
  }
  return out
}
const VLAN = /\bvlan\s*\d+\b/i
const zoneLines = (e: InkEl) => String(e.lb || '').split('\n').flatMap((l) => [l.trim(), l.replace(VLAN, '').replace(/^[\s\-–—:·|,()]+|[\s\-–—:·|,()]+$/g, '')]).filter((x) => x.length > 3 && !/^vlan\s*\d+$/i.test(x))
/** le numéro de VLAN d'une zone reste : il donne leur couleur aux câbles, et n'apprend rien */
const barZone = (lb: string) => { const v = VLAN.exec(lb); return v ? `${v[0]} ${BAR}` : BAR }

function barStamp(e: InkEl, k: Part[], pdef: string[]) {
  const own = !!(e.p || e.ifs)
  if (own) {
    const p = { ...(e.p || {}) }
    if (k.includes('name') && p.name) p.name = BAR
    if (k.includes('note') && p.note) p.note = BAR
    if (k.includes('data')) {
      for (const f of ['ip', 'gw', 'os', 'role', 'mac'] as const) if (p[f]) p[f] = BAR
      delete p.mask
      if (e.ifs) e.ifs = e.ifs.map((f): Iface => { const o = { ...f }; for (const q of ['ip', 'mac', 'dns', 'vip', 'desc'] as const) if (o[q]) o[q] = BAR; delete o.mask; return o })
      if (e.routes) e.routes = e.routes.map(() => ({ net: BAR, via: BAR }))
      if (e.ssid) e.ssid = e.ssid.map((s) => ({ ...s, name: BAR }))
    }
    if (e.p) e.p = p
    const lb = stampLabel(p, e.ifs || [], e.pv || pdef)
    if (lb) e.lb = lb; else delete e.lb
  } else if (e.lb) {
    const [a, ...r] = e.lb.split('\n')
    e.lb = [k.includes('name') ? BAR : a.replace(/\b(?:\d{1,3}\.){3}\d{1,3}(?:\s*\/\s*\d{1,2})?\b/g, BAR), ...(r.length && (k.includes('data') || k.includes('note')) ? [BAR] : r)].join('\n')
  }
}

/** Le dessin sans ce qui est flouté. L'original n'est jamais modifié ; ce qui n'est pas touché est partagé avec lui.
 *  Un élément refait garde dans `_r` celui qu'il remplace, et l'original caché par un rectangle reçoit `_cov`. */
export function masked<T extends InkDoc>(doc: T, pdef: string[] = ['name', 'ip'], eye: Eye = {}): T {
  for (const e of doc.els) { delete e._cov; delete e._und }
  if (!hasBlur(doc)) return doc
  const box = (e: InkEl) => eye.box?.(e) ?? roughBox(e), first = doc.els.findIndex((e) => e.ns), u = doc.u || 1
  const masks = doc.els.flatMap((e, i) => (isMask(e) ? [{ i, r: roughBox(e), e }] : [])), stubs = new Map<Rect, Stub[]>(masks.map((m) => [m.r, []]))
  const as: Record<string, string> = { ...((doc.as as Record<string, string>) || {}) }
  // les éléments du réseau sont dessinés tous ensemble, à la place du premier
  const above = (e: InkEl, i: number) => masks.filter((m) => m.i > (e.ns ? first : i)).map((m) => m.r)
  if (masks.length) doc.els.forEach((e, i) => { if (isStamp(e) && above(e, i).some((m) => meet(m, box(e)))) e._und = 1 })
  const cover = coverer(doc.els.flatMap((e) => (isStamp(e) ? owned(e) : [])))
  const copy = (e: InkEl): InkEl => { const c: InkEl = { ...e, _r: e }; for (const k of ['fl', '_p', '_h', '_b', '_cov', '_und', '_jps', '_jp']) delete c[k]; return c }
  const solid = (e: InkEl): InkEl => { const b = box(e); return { t: 'rect', id: e.id, x1: b.x, y1: b.y, x2: b.X, y2: b.Y, w: u, c: MASK_FILL, fc: MASK_FILL, f: 1, dash: 0, fz: { s: [] }, _r: e, ...(e.ly ? { ly: e.ly } : {}) } }
  const holes = (r: Rect, over: Rect[]) => over.filter((m) => meet(m, r)).map((m) => ({ x: Math.max(0, (m.x - r.x) / (r.X - r.x)), y: Math.max(0, (m.y - r.y) / (r.Y - r.y)), X: Math.min(1, (m.X - r.x) / (r.X - r.x)), Y: Math.min(1, (m.Y - r.y) / (r.Y - r.y)) }))
  /** l'aspect d'une zone : les traits qui y entrent sont ajoutés quand on les rencontre */
  const frost = (e: InkEl): Frost => { const m = masks.find((q) => q.e === e)!, q = eye.tone?.(m.r); return { s: stubs.get(m.r)!, ...(q ? { q } : {}) } }
  /** le contour d'une forme ou le trajet d'un câble, en points */
  const outline = (e: InkEl): number[][] => {
    if (isConn(e)) return eye.path?.(e) ?? [[n(e.x1), n(e.y1)], [n(e.x2), n(e.y2)]]
    if (!shape(e) || e.sh) return []
    const r = roughBox(e), cx = (r.x + r.X) / 2, cy = (r.y + r.Y) / 2
    return e.t === 'rect' ? [[r.x, r.y], [r.X, r.y], [r.X, r.Y], [r.x, r.Y], [r.x, r.y]] : Array.from({ length: 49 }, (_v, i) => [cx + (Math.cos(i * Math.PI / 24) * (r.X - r.x)) / 2, cy + (Math.sin(i * Math.PI / 24) * (r.Y - r.y)) / 2])
  }
  /** note où ce tracé entre dans la zone, avec la direction qu'il a dehors */
  function enter(P: number[][], m: Rect, e: InkEl) {
    const L = stubs.get(m)
    if (!L) return
    const add = (a: number[], b: number[], t: number) => { const d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; L.push([Math.round(a[0] + (b[0] - a[0]) * t), Math.round(a[1] + (b[1] - a[1]) * t), round((b[0] - a[0]) / d), round((b[1] - a[1]) / d), /^#[\da-f]{6}$/i.test(String(e.c)) ? String(e.c) : '#475069', n(e.w) || u]) }
    for (let i = 1; i < P.length; i++) { const t = through(P[i - 1], P[i], grow(m, -0.01)); if (!t || t[1] - t[0] < 1e-9) continue; if (t[0] > 0) add(P[i - 1], P[i], t[0]); if (t[1] < 1) add(P[i], P[i - 1], 1 - t[1]) }
  }
  let fresh = 0
  const hide = (e: InkEl, i: number): InkEl[] => {
    if (isMask(e)) { const c = copy(e); delete c.ai; delete c.sh; return [Object.assign(c, { t: 'rect', f: 1, fc: MASK_FILL, c: MASK_FILL, dash: 0, fz: frost(e) })] }
    const over = above(e, i), b = over.length ? box(e) : null, hit = b ? over.filter((m) => meet(m, b)) : []
    if (hit.length && !isStamp(e) && !e.ns) e._cov = 1
    if (hit.length && e.t !== 'ink' && !e.fl) { const P = outline(e); for (const m of hit) enter(P, m, e) }
    let c = e
    const own = () => (c === e ? (c = copy(e)) : c)
    if (e.fl) own()
    if (isStamp(e)) {
      const k = hit.length ? PARTS.map((p) => p[0]) : partsOf(e)
      if (k.length) barStamp(own(), k, pdef)
      if (hit.length && e.ai) { delete own().ai; if (!e.k) c.k = 'pc' }
    } else if (e.t === 'ink') {
      if (e.fl) return [solid(e)]
      if (hit.length) return cutInk(e, hit)
    } else if (e.t === 'img') {
      if (e.fl) return [solid(e)]
      if (hit.length) {
        const src = as[String(e.ai)], url = src && eye.image ? eye.image(src, holes(b!, hit)) : null
        if (!url) return [solid(e)]
        const id = `flou${++fresh}`
        as[id] = url; own().ai = id
      }
    } else if (e.t === 'text') { if (e.fl || hit.length) (own() as { s?: unknown }).s = BAR } else if (isConn(e)) {
      const P = hit.length ? eye.path?.(e) ?? [[n(e.x1), n(e.y1)], [n(e.x2), n(e.y2)]] : [], under = hit.filter((m) => { const g = grow(m, 18 * u); return P.some((p, j) => j > 0 && crosses(P[j - 1], p, g)) })
      if (!e.ns && !e.a1 && !e.a2 && hit.some((m) => within(b!, m))) return []
      if (under.length && (e.lm || e.l1 || e.l2 || e.i1 || e.i2)) { own(); for (const k of ['lm', 'l1', 'l2', 'i1', 'i2']) delete c[k] } else if (e.fl) for (const k of ['lm', 'l1', 'l2'] as const) if (c[k]) c[k] = BAR
    } else {
      if (hit.length && !e.ns && !e.zn && hit.some((m) => within(b!, m))) return []
      if (e.lb && (e.fl || (hit.length && over.some((m) => meet(m, eye.label?.(e) ?? roughLabel(e, b!, u)))))) own().lb = shape(e) ? barZone(e.lb) : BAR
    }
    return [c]
  }
  let els = doc.els.flatMap(hide)
  els = els.map((e) => {
    const next: Record<string, unknown> = {}, put = (k: string, v: string | undefined) => { if (v) { const w = cover(v); if (w !== v) next[k] = w } }
    for (const k of ['s', 'lb', 'lm', 'l1', 'l2']) if (typeof e[k] === 'string') put(k, e[k] as string)
    if (isStamp(e) && !e._r) {
      if (e.p) { const p = { ...e.p }; let ch = false; for (const k of ['gw', 'role', 'note', 'os'] as const) if (p[k]) { const w = cover(p[k]!); if (w !== p[k]) { p[k] = w; ch = true } } if (ch) next.p = p }
      if (e.ifs) { let ch = false; const F = e.ifs.map((f) => { const o = { ...f }; for (const k of ['ip', 'dns', 'vip', 'desc'] as const) if (o[k]) { const w = cover(o[k]!); if (w !== o[k]) { o[k] = w; ch = true } } return o }); if (ch) next.ifs = F }
      if (e.routes) { const R = e.routes.map((r) => ({ net: cover(r.net), via: cover(r.via) })); if (JSON.stringify(R) !== JSON.stringify(e.routes)) next.routes = R }
    }
    return Object.keys(next).length ? { ...(e._r ? e : copy(e)), ...next } : e
  })
  const out: T = { ...doc, els, as }
  // le texte tel qu'il a été tapé dit tout
  delete out.tx
  if (doc.img && masks.length) {
    const r = { x: n(doc.ix), y: n(doc.iy), X: n(doc.ix) + n(doc.iw), Y: n(doc.iy) + n(doc.ih) }, h = holes(r, masks.map((m) => m.r))
    if (h.length) {
      const url = eye.image?.(String(doc.img), h) ?? null
      ;(out as InkDoc).img = url
      // dans le doute, tout le fond est caché
      if (!url) out.els = [{ t: 'rect', x1: r.x, y1: r.y, x2: r.X, y2: r.Y, w: u, c: MASK_FILL, fc: MASK_FILL, f: 1, dash: 0, fz: { s: [] } }, ...els]
    }
  }
  return out

  /** le trait s'arrête au bord exact de la zone, d'où il se dissout dans le verre */
  function cutInk(e: InkEl, hit: Rect[]): InkEl[] {
    const P = e.pts as number[], at = (i: number) => [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]], N = P.length / 3, runs: number[][] = [], pts = Array.from({ length: N }, (_v, i) => at(i))
    const inside = (p: number[]) => hit.some((m) => p[0] >= m.x && p[0] <= m.X && p[1] >= m.y && p[1] <= m.Y)
    for (const m of hit) enter(pts, m, e)
    let whole = !(N && inside(pts[0])), run: number[] = N && whole ? [...pts[0]] : []
    const close = () => { if (run.length) runs.push(run); run = [] }
    for (let i = 1; i < N; i++) {
      const a = pts[i - 1], b = pts[i], cut = hit.map((m) => through(a, b, m)).filter((t) => t && t[1] > t[0]).sort((p, q) => p![0] - q![0]) as [number, number][]
      const mid = (t: number) => a.map((v, k) => v + (b[k] - v) * t)
      if (cut.length) whole = false
      let t0 = 0
      for (const [p, q] of cut) { if (p > t0) { if (!run.length) run.push(...mid(t0)); run.push(...mid(p)) } if (q > t0) { close(); t0 = q } }
      if (t0 < 1) { if (!run.length) run.push(...mid(t0)); run.push(...b) } else close()
    }
    close()
    if (whole) return [e]
    // la courbe s'arrête à mi-chemin de ses deux derniers points : le bord est répété pour qu'elle le touche
    return runs.filter((r) => r.length > 3).map((r0, j) => { const r = [...r0.slice(0, 3), ...r0, ...r0.slice(-3)]; const c = copy(e); (c as { pts?: unknown }).pts = r; if (j) { delete c.id; delete c._r } return c })
  }
}
/** un rectangle vient d'être posé : ce qu'il couvre du réseau et des textes devient flouté pour de bon, même déplacé ensuite */
export function soak(doc: InkDoc, mask: InkEl, eye: Eye = {}) {
  const r = roughBox(mask)
  for (const e of doc.els) {
    if (e === mask || isMask(e)) continue
    const b = eye.box?.(e) ?? roughBox(e)
    if (!meet(r, b)) continue
    if (isStamp(e)) e.fl = PARTS.map((p) => p[0])
    else if (e.t === 'text') e.fl = 1
    else if (e.ns && shape(e) && e.lb && meet(r, eye.label?.(e) ?? b)) e.fl = 1
    else if (e.ns && isConn(e) && e.lm) { const P = eye.path?.(e) ?? []; if (P.some((p, j) => j > 0 && crosses(P[j - 1], p, r))) e.fl = 1 }
  }
}
/** cet élément a-t-il quelque chose à flouter ? */
export const canBlur = (e: InkEl) => e.t !== 'legend' && (!isConn(e) || !!(e.lm || (!e.ns && (e.l1 || e.l2))))
/** floute (parts : pour un équipement) ; un cadre vide devient une zone floutée */
export function blurEl(e: InkEl, parts: Part[] = PART_DEFAULT) {
  if (isStamp(e)) { if (parts.length) e.fl = [...parts]; else delete e.fl; return }
  if (!canBlur(e)) return
  if (shape(e) && !e.lb && !e.ns) {
    const b = roughBox(e)
    Object.assign(e, { t: 'rect', fl: 2, f: 1, fc: MASK_FILL, c: MASK_FILL, dash: 0, x1: b.x, y1: b.y, x2: b.X, y2: b.Y })
    delete e.sh
  } else e.fl = 1
}
