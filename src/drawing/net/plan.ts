/**
 * Plan d'adressage tiré du schéma : une ligne par interface (et par câble branché dessus).
 */
import { isConn, isHost, isStamp, shownIn, type Iface, type InkDoc, type InkEl } from './types'
import { endIface, zonesOf } from './check'
import { Graph } from './graph'
import { VR_NAME, allVlans } from './extra'

export interface PlanRow {
  eq: string; type: string; itf: string; ip: string; mask: string; vlan: string; mac: string
  dns: string; vip: string; routes: string; ssid: string
  peer: string; pitf: string; cable: string; info: string
  gw: string; os: string; role: string; note: string; zone: string
  /** première ligne de l'équipement, et nombre de lignes qu'il occupe (fusion des cellules) */
  first: boolean; span: number
  /** l'équipement du dessin */
  id: string
}
export const PLAN_COLS: [keyof PlanRow, string][] = [
  ['eq', 'Équipement'], ['type', 'Type'], ['itf', 'Interface'], ['ip', 'Adresse IP'], ['mask', 'Masque'], ['vlan', 'VLAN'], ['dns', 'DNS'], ['vip', 'Adresse de secours'], ['mac', 'Adresse MAC'],
  ['peer', 'Relié à'], ['pitf', 'Interface distante'], ['cable', 'Liaison'], ['info', 'Infos liaison'],
  ['gw', 'Passerelle'], ['os', 'Système / modèle'], ['role', 'Rôle / services'], ['routes', 'Routes'], ['ssid', 'Wi-Fi'], ['note', 'Remarque'], ['zone', 'Zone'],
]
/** colonnes propres à l'équipement (cellules fusionnées sur toutes ses lignes) */
export const PLAN_EQ: (keyof PlanRow)[] = ['eq', 'type', 'gw', 'os', 'role', 'routes', 'ssid', 'note', 'zone']

/** ce qui est flouté dans le dessin l'est aussi dans son tableau : les cases dont la valeur n'est plus la même une fois le flou posé */
export function planSecrets(real: PlanRow[], shown: PlanRow[]): Set<string>[] {
  const by = new Map<string, Set<string>>()
  for (const r of shown) for (const [k] of PLAN_COLS) by.set(`${r.id} ${k}`, (by.get(`${r.id} ${k}`) ?? new Set()).add(String(r[k])))
  return real.map((r) => new Set(PLAN_COLS.flatMap(([k]) => (r[k] && !by.get(`${r.id} ${k}`)?.has(String(r[k])) ? [k] : []))))
}
export function planRows(doc: InkDoc, kindName: (k?: string) => string, cableName: (cb?: string) => string = () => ''): PlanRow[] {
  const show = shownIn(doc), g0 = new Graph(doc, kindName), SS = doc.els.filter((e) => isStamp(e) && show(e))
  const byId = new Map(doc.els.filter((e) => e.id).map((e) => [e.id!, e]))
  const hid = (id?: unknown) => { const e = byId.get(String(id || '')); return !!e && !show(e) }
  const CC = doc.els.filter((c) => isConn(c) && show(c) && !hid(c.a1) && !hid(c.a2))
  const nm = (n?: InkEl) => !n ? '' : n.p?.name || (n.lb ? n.lb.split('\n')[0].replace(/\b(?:\d{1,3}\.){3}\d{1,3}(?:\/\d{1,2})?\b/g, '').replace(/\(\s*\)/g, '').replace(/[\s\-–—:|,(]+$/, '').trim() : '') || (isStamp(n) ? kindName(n.k) : '')
  const zone = (n: InkEl) => zonesOf(doc, n).filter((z) => show(z.el)).reverse().map((z) => z.label).join(' › ')
  const rows: PlanRow[] = []
  for (const n of SS.slice().sort((a, b) => nm(a).localeCompare(nm(b), 'fr', { numeric: true }))) {
    const p = n.p || {}
    const base = { id: n.id || '', eq: nm(n), type: kindName(n.k), gw: p.gw || '', os: p.os || '', role: p.role || '', note: p.note || '', routes: (n.routes || []).map((r) => `${r.net} via ${r.via}`).join(', '), ssid: (n.ssid || []).map((s) => s.name + (s.vlan ? ` (VLAN ${s.vlan})` : '')).join(', '), zone: zone(n) }
    const ifs = n.ifs || []
    const mine: PlanRow[] = []
    const ifCols = (f?: Iface) => ({ itf: f?.name || '', ip: f?.ip || (f?.dhcp ? 'DHCP' : ''), mask: f?.mask || '', vlan: f ? vlanOf(f) : '', dns: (f?.dns || '').replace(/[\s,;]+/g, ', '), vip: f?.vr && f.vip ? `${VR_NAME[f.vr]} ${f.vip}` : '', mac: f?.mac || '' })
    // une machine n'a pas toujours son VLAN écrit : c'est celui de son port, ou de sa zone
    const vlanOf = (f: Iface) => [f.trunk ? 'trunk ' + (allVlans(f.trunk) ? 'tous' : f.trunk) : f.vlan || (isHost(n) && (f.ip || f.dhcp) ? g0.vlan(n, f) : ''), f.trunk && f.native ? 'natif ' + f.native : '', f.voice && !f.trunk ? 'voix ' + f.voice : '', f.off ? 'éteint' : ''].filter(Boolean).join(', ')
    const links = n.id ? CC.filter((c) => c.a1 === n.id || c.a2 === n.id) : []
    const used = new Set<InkEl>()
    for (const f of ifs) {
      const L = links.filter((c) => endIface(n, c.a1 === n.id ? c.i1 : c.i2) === f)
      if (!L.length) mine.push({ ...base, ...ifCols(f), peer: '', pitf: '', cable: '', info: '', first: false, span: 0 })
      for (const c of L) { used.add(c); mine.push({ ...base, ...ifCols(f), ...linkCols(c, n), first: false, span: 0 }) }
    }
    for (const c of links) if (!used.has(c)) {
      const lab = (c.a1 === n.id ? c.l1 : c.l2) || ''
      mine.push({ ...base, ...ifCols(), itf: lab, ...linkCols(c, n), first: false, span: 0 })
    }
    if (!mine.length) mine.push({ ...base, ...ifCols(), peer: '', pitf: '', cable: '', info: '', first: false, span: 0 })
    mine[0].first = true
    mine[0].span = mine.length
    rows.push(...mine)
  }
  return rows

  function linkCols(c: InkEl, n: InkEl) {
    const me = c.a1 === n.id ? 1 : 2, peer = byId.get((me === 1 ? c.a2 : c.a1) || '')
    const g = peer ? endIface(peer, me === 1 ? c.i2 : c.i1) : undefined
    return { peer: nm(peer), pitf: (me === 1 ? c.l2 : c.l1) || g?.name || '', cable: cableName(c.cb as string | undefined), info: String(c.lm || '') }
  }
}
