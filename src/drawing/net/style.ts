/** Passage d'un dessin au nouveau style (0.3.15). Rien n'est perdu : mêmes équipements, câbles, adresses et textes. */
import { isConn, isStamp, type InkDoc, type InkEl } from './types'
import { zoneAround } from './graph'
import { ICON, ZONE_COLORS } from './look'

const DARK = /^#(1d2033|000000|475069)$/i
function stamp(e: InkEl, u: number) {
  const s = ICON * u, cx = e.x! + e.s! / 2, cy = e.y! + e.s! / 2
  e.x = cx - s / 2; e.y = cy - s / 2; e.s = s; e.ns = 1
}
function cable(e: InkEl) {
  e.ns = 1
  // tracé calculé : les réglages de l'ancien tracé n'ont plus d'effet
  for (const k of ['rt', 'wp', 's1', 's2', 'em', 'ho']) delete e[k]
}
const joined = (doc: InkDoc) => {
  const S = new Set(doc.els.filter((e) => isStamp(e) && e.id).map((e) => e.id!))
  return (e: InkEl) => isConn(e) && !!e.a1 && !!e.a2 && e.a1 !== e.a2 && S.has(e.a1) && S.has(e.a2)
}
/** un dessin déjà au nouveau style où un Trame plus ancien a ajouté des éléments : ils suivent */
export function adopt(doc: InkDoc) {
  const net = joined(doc)
  const Z = zonesIn(doc).filter((z) => !z.ns)
  if (Z.length) {
    const all = doc.els.filter((z) => z.t === 'rect' && z.lb && (z.ns || Z.includes(z)))
    for (const [i, z] of Z.entries()) zone(z, i)
    for (const n of doc.els) if (isStamp(n)) { const z = zoneAround(all, n); if (z && Z.includes(z)) n.zn = z.id }
    for (const z of all) { const o = zoneAround(all, z); if (o) z.zn = o.id }
  }
  for (const e of doc.els) if (!e.ns) { if (isStamp(e)) stamp(e, doc.u || 1); else if (net(e)) cable(e) }
}
/** cadres nommés qui entourent au moins un équipement */
const zonesIn = (doc: InkDoc) => { const S = doc.els.filter(isStamp); return doc.els.filter((z) => z.t === 'rect' && z.lb && z.sh !== 'dia' && !z.bx && S.some((n) => zoneAround([z], n) || (!!z.id && n.zn === z.id))) }
function zone(z: InkEl, i: number) {
  if (!z.id) z.id = 'z' + Math.random().toString(36).slice(2, 9)
  if (!z.c || DARK.test(z.c)) z.c = ZONE_COLORS[i % ZONE_COLORS.length]
  z.ns = 1; z.f = 1; delete z.dash; delete z.fc
}
/** ancien dessin → nouveau style (à ranger ensuite) */
export function restyle(doc: InkDoc) {
  const u = doc.u || 1, S = doc.els.filter(isStamp), net = joined(doc)
  const zones = zonesIn(doc)
  zones.forEach(zone)
  for (const n of S) if (!n.zn || !zones.some((z) => z.id === n.zn)) { const z = zoneAround(zones, n); if (z) n.zn = z.id; else delete n.zn }
  for (const z of zones) { const o = zoneAround(zones, z); if (o) z.zn = o.id; else delete z.zn }
  for (const e of S) if (!e.ns) stamp(e, u)
  for (const e of doc.els) if (!e.ns && net(e)) cable(e)
  // la légende se fait toute seule
  doc.els = doc.els.filter((e) => e.t !== 'legend')
}
