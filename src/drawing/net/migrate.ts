/**
 * Passage des dessins de l'ancien carnet au modèle par interfaces.
 *
 * Règles (aucune donnée perdue, le dessin s'affiche exactement pareil) :
 *  1. L'IP / masque / VLAN / MAC de la fiche deviennent la première interface.
 *  2. Une étiquette de bout de liaison qui contient une IP (« 10.10.30.1 », « eth1 10.0.0.1/30 »)
 *     devient une interface avec cette IP (ou rejoint l'interface qui a déjà cette IP).
 *  3. Une étiquette qui est un nom (« fa0/1 ») devient une interface de ce nom (ou rejoint celle du même nom).
 *     Cas du PC : une seule IP sans nom + un seul câble nommé → une seule interface.
 *  4. On ne touche ni aux étiquettes affichées (lb, l1, l2), ni à rien d'autre.
 *
 * La migration est faite à l'ouverture du dessin, en mémoire : le fichier n'est réécrit que si on enregistre.
 */
import { bareIp, bareIps } from './ip'
import { isConn, isStamp, type Iface, type InkDoc, type InkEl, type LegacyProps, type EquipProps } from './types'

export const NET_VERSION = 1
const IP_RE = /\b((?:\d{1,3}\.){3}\d{1,3})(\/\d{1,2})?\b/
const FIELDS = ['name', 'ip', 'mask', 'gw', 'vlan', 'mac', 'os', 'role', 'note'] as const
const PDEF = ['name', 'ip']

/** Même lecture que l'ancien carnet quand l'icône n'a pas de fiche : nom + IP tirés de l'étiquette. */
export function legacyPropsOf(el: InkEl): { p: LegacyProps; pv: string[] } {
  if (el.p) return { p: { ...el.p }, pv: (el.pv || PDEF).slice() }
  const L = String(el.lb || '').split('\n').map((x) => x.trim()).filter(Boolean)
  const p: Record<string, string> = {}, rest: string[] = []
  L.forEach((l, i) => {
    const m = l.match(IP_RE)
    if (m && !p.ip) {
      p.ip = m[1]
      if (m[2]) p.mask = m[2]
      const r = l.replace(m[0], '').replace(/\(\s*\)/g, '').replace(/[\s\-–—:|,(]+$/, '').replace(/^[\s\-–—:|,)]+/, '').trim()
      if (r) { if (i === 0) p.name = r; else rest.push(r) }
    } else if (i === 0) p.name = l
    else rest.push(l)
  })
  if (rest.length) p.note = rest.join(' · ')
  const pv = FIELDS.filter((k) => p[k])
  return { p, pv: pv.length ? [...pv] : PDEF.slice() }
}

/** Étiquette de bout de liaison → nom et/ou IP. */
export function parseEndLabel(s: string): { name?: string; ip?: string; mask?: string; /** autres adresses écrites sur le même bout */ more?: { ip: string; mask?: string }[] } {
  const t = s.trim()
  const m = t.match(IP_RE)
  if (!m) return t ? { name: t } : {}
  const all = [...t.matchAll(new RegExp(IP_RE, 'g'))], more = all.slice(1).map((x) => ({ ip: x[1], ...(x[2] ? { mask: x[2] } : {}) }))
  const rest = all.reduce((o, x) => o.replace(x[0], ''), t).replace(/\(\s*\)/g, '').replace(/^[\s\-–—:|,()]+|[\s\-–—:|,()]+$/g, '').trim()
  return { ...(rest ? { name: rest } : {}), ip: m[1], ...(m[2] ? { mask: m[2] } : {}), ...(more.length ? { more } : {}) }
}

/**
 * Interface désignée par une étiquette de bout de liaison (« Gi0/1 », « 10.0.0.1 », « eth1 10.0.0.1/30 ») :
 * celle qui a cette IP ou ce nom, sinon une nouvelle (ajoutée à `ifs`). `onlyLink` : l'équipement n'a que
 * ce câble → une interface IP encore sans nom prend ce nom (cas du PC). Rend undefined si l'étiquette est vide.
 */
export function ifaceForLabel(ifs: Iface[], label: string, onlyLink: boolean, mkId: () => string = newIfaceId): Iface | undefined {
  const { more, ...e } = parseEndLabel(label)
  if (!e.ip && !e.name) return undefined
  try { return own() } finally { for (const x of more || []) if (!ifs.some((f) => f.ip === x.ip)) ifs.push({ id: mkId(), ...x }) }

  function own(): Iface {
  let f: Iface | undefined
  if (e.ip) f = ifs.find((x) => x.ip === e.ip)
  if (!f && e.name) f = ifs.find((x) => (x.name || '').toLowerCase() === e.name!.toLowerCase() && (!e.ip || !x.ip))
  if (!f && !e.ip && onlyLink && ifs.length === 1 && !ifs[0].name) f = ifs[0]
  if (f) {
    if (e.name && !f.name) f.name = e.name
    if (e.ip && !f.ip) f.ip = e.ip
    if (e.mask && !f.mask) f.mask = e.mask
    return f
  }
  f = { id: mkId(), ...e }
  ifs.push(f)
  return f
  }
}

let seq = 0
export const newIfaceId = () => 'if' + Date.now().toString(36) + (seq++).toString(36) + Math.random().toString(36).slice(2, 6)

export interface MigrationReport {
  equipments: number
  ifaces: number
  /** interfaces créées depuis une étiquette de liaison */
  fromLinks: number
  /** bouts de liaison rattachés à une interface */
  attached: number
}

/**
 * Migre un dessin (modifié sur place). Sans effet si déjà migré.
 * `mkId` permet des identifiants prévisibles dans les tests.
 */
export function migrateDoc(doc: InkDoc, mkId: () => string = newIfaceId): MigrationReport {
  const rep: MigrationReport = { equipments: 0, ifaces: 0, fromLinks: 0, attached: 0 }
  if (!doc || !Array.isArray(doc.els)) return rep
  if ((doc.nv || 0) >= NET_VERSION) { tidyUp(doc); return rep }
  const conns = doc.els.filter(isConn)
  for (const el of doc.els) {
    if (!isStamp(el) || el.ifs) continue
    rep.equipments++
    const had = !!el.p
    const { p, pv } = legacyPropsOf(el)
    const ifs: Iface[] = []
    if (p.ip || p.mask || p.vlan || p.mac) {
      const f: Iface = { id: mkId() }
      if (p.ip) f.ip = p.ip
      if (p.mask) f.mask = p.mask
      if (p.vlan) f.vlan = p.vlan
      if (p.mac) f.mac = p.mac
      ifs.push(f)
    }
    const mine = el.id ? conns.filter((c) => c.a1 === el.id || c.a2 === el.id) : []
    for (const c of mine) {
      for (const side of [1, 2] as const) {
        if ((side === 1 ? c.a1 : c.a2) !== el.id) continue
        const lab = side === 1 ? c.l1 : c.l2
        if (!lab || !String(lab).trim()) continue
        const n0 = ifs.length
        const f = ifaceForLabel(ifs, String(lab), mine.length === 1, mkId)!
        if (ifs.length > n0) rep.fromLinks++
        if (side === 1) c.i1 = f.id; else c.i2 = f.id
        rep.attached++
      }
    }
    // l'équipement ne garde que ses propres champs ; IP / masque / VLAN / MAC sont sur les interfaces
    const q: EquipProps = {}
    for (const k of ['name', 'gw', 'os', 'role', 'note'] as const) if (p[k]) q[k] = p[k]
    if (Object.keys(q).length || had) el.p = q
    if (!el.pv && (had || Object.keys(q).length || ifs.length)) el.pv = pv
    if (ifs.length) el.ifs = ifs
    rep.ifaces += ifs.length
  }
  doc.nv = NET_VERSION
  tidyUp(doc)
  return rep
}

/**
 * À chaque ouverture, en mémoire : un identifiant pour les câbles et les zones (avant la 0.3.15 ils n'en avaient pas, et
 * rien ne pouvait les désigner), et une adresse écrite avec son masque, ou « DHCP » à la place, comprise comme telle.
 */
function tidyUp(doc: InkDoc) {
  const used = new Set(doc.els.map((e) => e.id).filter(Boolean)), S = doc.els.filter(isStamp)
  const inside = (z: InkEl, n: InkEl) => { const x = n.x! + n.s! / 2, y = n.y! + n.s! / 2; return x > Math.min(z.x1!, z.x2!) && x < Math.max(z.x1!, z.x2!) && y > Math.min(z.y1!, z.y2!) && y < Math.max(z.y1!, z.y2!) }
  doc.els.forEach((e, i) => {
    if (!e.id && ((isConn(e) && (e.a1 || e.a2)) || (e.t === 'rect' && e.lb && e.sh !== 'dia' && S.some((n) => inside(e, n))))) {
      let id = 'e' + i
      while (used.has(id)) id += 'x'
      used.add(id)
      e.id = id
    }
    // un masque écrit là où seule l'adresse compte
    if (isStamp(e) && e.p?.gw) e.p.gw = bareIp(e.p.gw)
    if (isStamp(e)) for (const r of e.routes || []) if (r.via) r.via = bareIp(r.via)
    if (isStamp(e)) for (const f of e.ifs || []) {
      if (f.vip) f.vip = bareIp(f.vip)
      if (f.dns) f.dns = bareIps(f.dns)
      const m = /^\s*((?:\d{1,3}\.){3}\d{1,3})\s*(\/\d{1,2})\s*$/.exec(f.ip || '')
      if (m) { f.ip = m[1]; f.mask ||= m[2] } else if (/^\s*dhcp\s*$/i.test(f.ip || '')) { delete f.ip; f.dhcp = '1' }
    }
  })
}

/**
 * Contrôle anti-perte : tout ce que l'ancien dessin disait (IP, masque, VLAN, MAC, nom, étiquettes…)
 * se retrouve dans le dessin migré, et rien d'autre n'a bougé. Rend la liste des écarts (vide = OK).
 */
export function lossCheck(before: InkDoc, after: InkDoc): string[] {
  const out: string[] = []
  if (before.els.length !== after.els.length) return ['nombre d\'éléments différent']
  const strip = (e: InkEl) => { const o: Record<string, unknown> = { ...e }; for (const k of ['p', 'pv', 'ifs', 'i1', 'i2', ...(isStamp(e) ? [] : ['id'])]) delete o[k]; return JSON.stringify(o) }
  before.els.forEach((b, i) => {
    const a = after.els[i]
    if (strip(b) !== strip(a)) out.push(`élément ${i} (${b.t}) modifié`)
    if (!isStamp(b)) {
      if (isConn(b)) for (const s of [1, 2] as const) {
        const iid = s === 1 ? a.i1 : a.i2, lab = s === 1 ? b.l1 : b.l2
        const end = s === 1 ? b.a1 : b.a2
        if (!end || !after.els.some((x) => isStamp(x) && x.id === end)) continue // bout libre : l'étiquette reste du texte
        if (!iid) { if (lab && String(lab).trim()) out.push(`liaison ${i} : étiquette « ${lab} » non rattachée`); continue }
        const eq = after.els.find((x) => x.id === (s === 1 ? a.a1 : a.a2))
        const f = eq?.ifs?.find((x) => x.id === iid)
        if (!f) { out.push(`liaison ${i} : interface ${iid} introuvable`); continue }
        const e = parseEndLabel(String(lab || ''))
        if (e.ip && f.ip !== e.ip) out.push(`liaison ${i} : IP « ${e.ip} » perdue`)
        if (e.name && (f.name || '').toLowerCase() !== e.name.toLowerCase()) out.push(`liaison ${i} : nom « ${e.name} » perdu`)
      }
      return
    }
    const { p: old, pv } = legacyPropsOf(b)
    const p = a.p || {}, ifs = a.ifs || []
    for (const k of ['name', 'gw', 'os', 'role', 'note'] as const) if ((old[k] || '') !== (p[k] || '')) out.push(`icône ${i} : ${k} « ${old[k] || ''} » → « ${p[k] || ''} »`)
    for (const k of ['ip', 'mask', 'vlan', 'mac'] as const) if (old[k] && !ifs.some((f) => f[k] === old[k] || (k === 'ip' && (old.ip!.trim() === f.ip + (f.mask || '') || (/^\s*dhcp\s*$/i.test(old.ip!) && !!f.dhcp))))) out.push(`icône ${i} : ${k} « ${old[k]} » perdu`)
    if (old.ip && ifs[0]?.ip !== old.ip && !old.ip.trim().startsWith(ifs[0]?.ip || ' ') && !ifs[0]?.dhcp) out.push(`icône ${i} : l'IP de la fiche n'est pas la première interface`)
    if (JSON.stringify(a.pv || PDEF) !== JSON.stringify(b.pv || pv) && (b.p || a.pv)) out.push(`icône ${i} : champs affichés modifiés`)
  })
  return out
}
