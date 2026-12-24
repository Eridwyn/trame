/**
 * Ce que montre le mode « Vérifier » : chaque point dit où il est, ce qui ne va pas, pourquoi c'est gênant et,
 * quand c'est possible, la correction. Les contrôles d'adressage viennent de check.ts ; ceux du réseau entier sont ici.
 *
 * `tip` : un simple conseil (schéma pas fini), compté à part pour ne jamais crier au loup.
 */
import { isHost, isRouter, isSwitch, type InkDoc, type InkEl } from './types'
import { ipNum, ipStr, bcOf } from './ip'
import { checkDoc, type Finding } from './check'
import { Graph, vlanNum, type Link } from './graph'
import { cableFor, fixAddress, fixGateway, fixMask, fixTrunk, freePort, gatewayOf, portFor, type Fix } from './fix'
import { newIfaceId } from './migrate'
import { Sim } from './sim'

export interface Issue { at: string; msg: string; why: string; fix?: Fix; tip?: boolean }

const WHY: Record<string, string> = {
  'mac-dup': 'Deux cartes ne peuvent pas avoir la même adresse MAC sur un réseau.',
  'if-name': 'On ne sait plus sur laquelle un câble est branché.',
  'ip-bad': 'Il faut quatre nombres de 0 à 255, par exemple 192.168.10.11.',
  'mask-bad': 'Un masque s\'écrit /24 ou 255.255.255.0.',
  'ip-net': 'La première adresse d\'un réseau le désigne tout entier.',
  'ip-bc': 'La dernière adresse d\'un réseau sert à parler à tout le monde.',
  'ip-zone': 'La machine ne sera pas joignable par ses voisines.',
  'mask-zone': 'Elle se trompera sur qui est joignable directement.',
  'vlan-zone': 'Le port et la zone ne disent pas la même chose.',
  'gw-bad': 'Il faut quatre nombres de 0 à 255.',
  'gw-self': 'Un équipement ne peut pas être sa propre sortie.',
  'gw-out': 'Il parle à ses voisins, mais ne sort pas de son réseau.',
  'gw-absent': 'Soit l\'adresse est fausse, soit le routeur manque sur le schéma.',
  'if-lost': 'Choisis l\'interface du câble dans ses réglages.',
  'trunk-one': 'Les deux bouts d\'un câble doivent être réglés pareil.',
  'vlan-diff': 'Les deux bouts d\'un câble doivent être réglés pareil.',
  'net-diff': 'Ils sont branchés ensemble mais ne se verront pas.',
  'mask-diff': 'L\'un des deux se trompera sur la taille du réseau.',
}

export function issuesOf(doc: InkDoc, kind: (k?: string) => string = (k) => k || '?'): Issue[] {
  const g = new Graph(doc, kind), out: Issue[] = [], nm = (n: InkEl) => g.name(n)
  const add = (at: InkEl, msg: string, why: string, fix?: Fix, tip?: boolean) => { if (at.id) out.push({ at: at.id, msg, why, fix, tip }) }
  const F = checkDoc(doc, kind).list, codes = new Map<InkEl, Set<string>>()
  const has = (n: InkEl, ...c: string[]) => c.some((x) => codes.get(n)?.has(x))
  for (const f of F) codes.set(f.at, (codes.get(f.at) || new Set()).add(f.code))
  for (const f of F) {
    // la même cause ne donne qu'un seul point
    if ((f.code === 'net-diff' || f.code === 'mask-diff') && [f.at, f.e2!].some((n) => has(n, 'ip-zone', 'mask-zone', 'ip-bad', 'mask-bad', 'ip-net', 'ip-bc') || wrongPort(n))) continue
    if (f.code === 'gw-out' && has(f.at, 'ip-zone', 'mask-zone', 'ip-bad', 'mask-bad')) continue
    add(f.at, title(f), f.code === 'ip-dup' ? `${f.f!.ip} : les deux vont se gêner, la connexion coupera par moments.` : f.code === 'name-dup' ? 'On ne sait plus duquel parlent le tableau et les configurations.' : WHY[f.code] || '', fixOf(f))
  }

  for (const n of g.nodes) {
    const L = g.linksOf(n), z = g.zone(n), host = isHost(n)
    // deux câbles sur le même port
    const by = new Map<string, Link[]>()
    for (const l of L) { const f = g.portOf(l, n); if (f?.name && !/^(vlan|lo)/i.test(f.name)) by.set(f.id, [...(by.get(f.id) || []), l]) }
    if (isSwitch(n) || isRouter(n)) for (const [id, Q] of by) if (Q.length > 1) {
      const f = n.ifs!.find((x) => x.id === id)!, l = Q[Q.length - 1], up = isSwitch(g.other(l, n)) || isRouter(g.other(l, n)), p = freePort(n, up)
      add(n, `${nm(n)} : le port ${f.name} sert deux fois`, 'Un port ne reçoit qu\'un seul câble.', { t: `Passer le second en ${p}`, run: () => { const q = { ...f, id: newIfaceId(), name: p }; delete q.ip; delete q.mask; n.ifs!.push(q); if (l.a === n) l.c.i1 = q.id; else l.c.i2 = q.id } })
    }
    if (!L.length && g.nodes.length > 1 && (host || isSwitch(n) || isRouter(n)) && n.id) {
      const s = g.nodes.filter((m) => isSwitch(m) && m !== n).map((m) => [m, g.linksOf(m).filter((l) => z && g.zone(g.other(l, m)) === z).length] as const).sort((a, b) => b[1] - a[1])[0]?.[0]
      add(n, `${nm(n)} n'est relié à rien`, 'Il est posé sur le schéma, mais aucun câble n\'y arrive.', s?.id ? { t: `Relier à ${nm(s)}`, run: () => { connect(doc, kind, s.id!, n.id!) } } : undefined, true)
    }
    if (!host || !z) continue
    const net = g.zoneNet(z), ip = g.addrs(n)[0]
    if (!ip && net && !(n.ifs || []).some((f) => f.ip)) add(n, `${nm(n)} n'a pas d'adresse`, `Il est dans ${title1(z)}, une adresse est libre.`, fixAddress(g, n), true)
    else if (ip && !n.p?.gw && gatewayOf(g, z)) add(n, `${nm(n)} n'a pas de passerelle`, 'Il parle à ses voisins, mais ne sort pas de son réseau.', fixGateway(g, n))
    else if (ip && n.p?.gw && !has(n, 'gw-bad', 'gw-self', 'gw-out', 'gw-absent')) {
      const w = gatewayOf(g, z), own = ipNum(n.p.gw)
      if (w && own !== ipNum(w) && !g.nodes.some((r) => (isRouter(r) || r.k === 'server' || r.k === 'vm') && (r.ifs || []).some((f) => ipNum(f.ip) === own))) add(n, `${nm(n)} : la passerelle n'est pas la bonne`, `${n.p.gw}, alors que le routeur de ce réseau est en ${w}.`, fixGateway(g, n))
    }
  }

  // chaque VLAN arrive-t-il jusqu'à son routeur ?
  const sim = new Sim(g), cut = new Map<string, { l: Link; v: string; H: InkEl[] }>()
  for (const z of g.zones) {
    const net = g.zoneNet(z), v = g.zoneVlan(z), H = g.members(z).filter(isHost)
    if (!net || !H.length) continue
    const w = gatewayOf(g, z), R = g.nodes.find((r) => isRouter(r) && (r.ifs || []).some((f) => w && ipNum(f.ip) === ipNum(w)))
    if (!R) {
      if (g.nodes.some(isRouter)) add(z, `${title1(z)} n'a pas de passerelle`, 'Aucun routeur du schéma n\'a d\'adresse dans ce réseau : ses machines restent entre elles.', newGateway(g, z, H, nm), true)
      continue
    }
    if (v) for (const n of H) { const q = sim.l2(n, R, v); if (q?.bad) { const k = (q.bad.c.id || g.links.indexOf(q.bad)) + '/' + v, c = cut.get(k) || { l: q.bad, v, H: [] }; c.H.push(n); cut.set(k, c) } }
  }
  for (const { l, v, H } of cut.values()) {
    const who = H.slice(0, 4).map(nm).join(', ') + (H.length > 4 ? ` et ${H.length - 4} autres` : ''), many = H.length > 1
    if (l.trunk) add(l.c, `Le VLAN ${v} s'arrête entre ${nm(l.a)} et ${nm(l.b)}`, `Ce trunk ne le laisse pas passer : ${who} ne ${many ? 'joignent' : 'joint'} plus ${many ? 'leur' : 'sa'} passerelle.`, fixTrunk(g, l, v))
    else {
      const sw = [[l.a, l.fa], [l.b, l.fb]].find(([n, f]) => isSwitch(n as InkEl) && f && vlanNum((f as { vlan?: string }).vlan) !== v)
      const f = sw?.[1] as { name?: string; vlan?: string } | undefined
      if (isSwitch(l.a) && isSwitch(l.b)) add(l.c, `Lien simple entre ${nm(l.a)} et ${nm(l.b)}`, `Plusieurs VLAN doivent passer ici, dont le ${v} : il faut un trunk.`, { t: 'Passer ce lien en trunk', run: () => setTrunk(l, 'tous') })
      else if (f) add(l.c, `Le port ${f.name || ''} n'est pas dans le VLAN ${v}`.replace('  ', ' '), `${who} ${many ? 'sont' : 'est'} dans une zone du VLAN ${v}, mais le port est en VLAN ${vlanNum(f.vlan)}.`, { t: `Mettre le port en VLAN ${v}`, run: () => { f.vlan = v } })
    }
  }
  // boucle entre switchs
  const up = new Map(g.nodes.filter(isSwitch).map((n) => [n, n])), root = (n: InkEl): InkEl => { const p = up.get(n)!; return p === n ? n : root(p) }
  for (const l of g.links) {
    if (!up.has(l.a) || !up.has(l.b) || l.c.cb === 'lacp' || l.c.cb === 'console' || l.c.cb === 'power' || l.c.cb === 'logic') continue
    const a = root(l.a), b = root(l.b)
    if (a === b) add(l.c, `Une boucle passe par ${nm(l.a)} et ${nm(l.b)}`, 'C\'est utile en secours, à condition que le Spanning Tree soit actif sur ces switchs.', undefined, true)
    else up.set(a, b)
  }
  return out.sort((a, b) => +!!a.tip - +!!b.tip)

  /** branché sur un port d'un autre VLAN que sa zone : signalé à part, sur le câble */
  function wrongPort(n: InkEl) { const v = isHost(n) ? g.zoneVlan(g.zone(n)) : ''; return !!v && g.vlan(n) !== v }
  function title(f: Finding): string {
    const n = f.at, o = f.e2
    if (n.t !== 'stamp') return f.msg
    if (f.code === 'ip-dup') return o === n ? `${nm(n)} porte deux fois la même adresse` : `${nm(n)} et ${nm(o!)} ont la même adresse`
    if (f.code === 'mac-dup') return `${nm(n)} et ${nm(o!)} ont la même adresse MAC`
    if (f.code === 'name-dup') return `Deux équipements s'appellent ${nm(n)}`
    if (f.code === 'ip-zone') return `${nm(n)} n'est pas dans le bon réseau`
    return f.code === 'net-diff' || f.code === 'mask-diff' ? f.msg : `${nm(n)} : ${f.msg.charAt(0).toLowerCase() + f.msg.slice(1)}`.replace(/ : ip /, ' : IP ').replace(/ : vLAN /, ' : VLAN ')
  }
  function fixOf(f: Finding): Fix | undefined {
    const n = f.at
    switch (f.code) {
      case 'ip-dup': case 'ip-bad': case 'ip-net': case 'ip-bc': case 'ip-zone': return isHost(n) ? fixAddress(g, n, f.f) : undefined
      case 'mask-bad': case 'mask-zone': case 'mask-diff': return fixMask(g, n, f.f) || (f.e2 && fixMask(g, f.e2, f.f2))
      case 'gw-bad': case 'gw-self': case 'gw-out': case 'gw-absent': return fixGateway(g, n)
      case 'vlan-zone': return f.z?.vlan && f.f ? { t: `Mettre le VLAN ${f.z.vlan}`, run: () => { f.f!.vlan = f.z!.vlan } } : undefined
      case 'name-dup': return { t: 'Renommer le second', run: () => { const all = new Set(g.nodes.map((m) => nm(m).toLowerCase())), b = nm(n); let i = 2; while (all.has((b + '-' + i).toLowerCase())) i++; n.p = { ...n.p, name: b + '-' + i } } }
      case 'trunk-one': return { t: 'Passer les deux bouts en trunk', run: () => { const l = g.links.find((x) => x.c === n); if (l) setTrunk(l, l.fa?.trunk || l.fb?.trunk || 'tous') } }
    }
    return undefined
  }
  function title1(z: InkEl) { return String(z.lb || 'Zone').split('\n')[0] }
}
/** met le câble et ses deux ports en trunk */
export function setTrunk(l: Link, allowed: string) {
  l.c.cb = 'trunk'
  for (const [n, f] of [[l.a, l.fa], [l.b, l.fb]] as const) if (f && (isSwitch(n) || f.trunk) && !f.ip) { f.trunk = f.trunk && l.trunk && allowed === 'tous' ? f.trunk : allowed; delete f.vlan }
}
const nid = (p: string) => p + Math.random().toString(36).slice(2, 9)
/** relie deux équipements : type de câble probable, port libre des switchs */
export function connect(doc: InkDoc, kind: (k?: string) => string, aid: string, bid: string, cb?: string): InkEl | null {
  const g = new Graph(doc, kind), a = g.byId.get(aid), b = g.byId.get(bid)
  if (!a || !b || a === b) return null
  const t = cb || cableFor(a, b), c: InkEl = { t: 'line', id: nid('l'), c: '#475069', w: 2 * (doc.u || 1), a1: aid, a2: bid, x1: 0, y1: 0, x2: 0, y2: 0, cb: t }
  if (a.ns || b.ns) c.ns = 1
  const fa = portFor(g, a, b, t === 'trunk'), fb = portFor(g, b, a, t === 'trunk')
  if (fa) { c.i1 = fa.id; c.l1 = fa.name }
  if (fb) { c.i2 = fb.id; c.l2 = fb.name }
  doc.els.push(c)
  return c
}
/** toutes les corrections, l'une après l'autre (chacune peut en faire disparaître d'autres) */
export function fixAll(doc: InkDoc, kind?: (k?: string) => string): number {
  let n = 0
  for (const seen = new Map<string, number>(); n < 200;) {
    const i = issuesOf(doc, kind).find((x) => x.fix && (seen.get(x.at + x.msg) || 0) < 2)
    if (!i) break
    seen.set(i.at + i.msg, (seen.get(i.at + i.msg) || 0) + 1)
    i.fix!.run()
    n++
  }
  return n
}

/** l'adresse qui manque sur le routeur : une sous-interface s'il est relié par un trunk, son port sinon */
function newGateway(g: Graph, z: InkEl, H: InkEl[], nm: (n: InkEl) => string): Fix | undefined {
  const net = g.zoneNet(z), v = g.zoneVlan(z)
  if (!net || net.bits > 30) return undefined
  const last = bcOf(net.net, net.bits) - 1, sub = /\.\d+$/
  if (g.nodes.some((n) => (n.ifs || []).some((f) => ipNum(f.ip) === last))) return undefined
  const links = g.links.filter((l) => (isRouter(l.a) && isSwitch(l.b)) || (isRouter(l.b) && isSwitch(l.a))), one = g.zones.filter((q) => g.zoneNet(q)).length === 1
  const S = g.nodes.find((r) => isRouter(r) && (r.ifs || []).some((f) => sub.test(f.name || '')))
  const l = links.find((x) => S && (x.a === S || x.b === S)) || links.find((x) => x.trunk) || (one ? links[0] : undefined), R = S || (l && (isRouter(l.a) ? l.a : l.b))
  if (!R) return undefined
  const port = l && (l.a === R ? l.fa : l.fb), tagged = !!S || !!l?.trunk
  if (tagged ? !v : !!port?.ip) return undefined
  return {
    t: tagged ? `Créer l'interface du VLAN ${v} sur ${nm(R)}` : `Donner ${ipStr(last)} à ${nm(R)}`, run: () => {
      const F = (R.ifs ||= [])
      let base = S?.ifs!.find((f) => sub.test(f.name || ''))!.name!.replace(sub, '') || port?.name || '', at = port
      if (!base) { let i = 0; while (F.some((f) => f.name === `Gi0/${i}`)) i++; base = `Gi0/${i}` }
      if (l && !at) { at = { id: newIfaceId(), name: base }; F.push(at); if (l.a === R) l.c.i1 = at.id; else l.c.i2 = at.id }
      if (tagged) F.push({ id: newIfaceId(), name: `${base}.${v}`, ip: ipStr(last), mask: '/' + net.bits, vlan: v })
      else if (at) { at.ip = ipStr(last); at.mask = '/' + net.bits }
      for (const n of H) n.p = { ...n.p, gw: ipStr(last) }
    },
  }
}
