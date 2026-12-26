/**
 * Ce que montre le mode « Vérifier » : chaque point dit où il est, ce qui ne va pas, pourquoi c'est gênant et,
 * quand c'est possible, la correction. Les contrôles d'adressage viennent de check.ts ; ceux du réseau entier sont ici.
 *
 * `tip` : un simple conseil (schéma pas fini), compté à part pour ne jamais crier au loup.
 */
import { isAggregate, isHost, isOutside, isRouter, isSwitch, isVirtual, type Iface, type InkDoc, type InkEl } from './types'
import { ipNum, ipStr, bcOf, maskBits, netOf } from './ip'
import { checkDoc, isPrivate, type Finding } from './check'
import { Graph, carriesData, says, vlanNum, type Link } from './graph'
import { cableFor, fixAddress, fixGateway, fixMask, fixNative, fixTrunk, followDns, freeHigh, freePort, ownOfPair, gatewayOf, isDns, meantFor, portFor, renumber, sameNetGateway, setNative, subbed, toL3, type Fix } from './fix'
import { VR_NAME, allVlans, groupOf, nativeOf, routesOf, vipsOf, vlanList, vlanText } from './extra'
import { setTrack, trackable } from './relais'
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
  'dns-bad': 'Il faut quatre nombres de 0 à 255 ; plusieurs serveurs se séparent par une virgule.',
  'net-twice': 'Un routeur a une seule interface par réseau, sinon il ne sait pas par où sortir.',
  'vip-alone': 'Chaque routeur garde son adresse, et partage en plus celle de secours.',
  'vip-out': 'Les machines du réseau ne pourront pas l\'utiliser comme passerelle.',
  'vip-used': 'Chaque routeur a son adresse à lui. L\'adresse partagée est en plus, et n\'est à aucun des deux : celui qui répond la prend.',
  'vip-bad': 'Il faut quatre nombres de 0 à 255. Tant qu\'elle n\'est pas lisible, Trame fait comme si elle n\'existait pas.',
  'vip-none': 'Écris l\'adresse que les postes auront pour passerelle, la même sur les deux routeurs.',
  'value-bad': 'Trame ne peut pas en tenir compte.',
  'vip-diff': 'Les deux routeurs doivent partager la même adresse, dans le même groupe.',
  'track-none': 'Le secours ne verra jamais ce lien tomber.',
  'track-low': 'Le routeur garde l\'adresse partagée alors que son lien est coupé.',
  'vip-lone': 'Il faut un second routeur dans ce réseau, avec la même adresse partagée, pour prendre le relais.',
  'route-bad': 'Une route s\'écrit avec un réseau (192.168.20.0/24) et l\'adresse du routeur suivant.',
  'route-out': 'Le routeur suivant doit être joignable directement.',
  'route-self': 'Cette route ne sert à rien.',
  'route-absent': 'Soit l\'adresse est fausse, soit ce routeur manque sur le schéma.',
  'ip-name': 'Elle n\'est donc sur aucune carte : la machine n\'a pas d\'adresse.',
  'trunk-bad': 'Des numéros séparés par des virgules, et « .. » pour une plage : 10,20,30..35.',
  'if-lost': 'Choisis l\'interface du câble dans ses réglages.',
  'trunk-one': 'Les deux bouts d\'un câble doivent être réglés pareil.',
  'vlan-diff': 'Les deux bouts d\'un câble doivent être réglés pareil.',
  'net-diff': 'Ils sont branchés ensemble mais ne se verront pas.',
  'mask-diff': 'L\'un des deux se trompera sur la taille du réseau.',
}

const title1 = (z: InkEl) => String(z.lb || 'Zone').split('\n')[0]
type Add = (at: InkEl, msg: string, why: string, fix?: Fix, tip?: boolean) => void
// une route oubliée coupe un site entier : seulement si le schéma se sert de routes écrites, et si rien d'autre n'est faux
function missingRoutes(g: Graph, sim: Sim, add: Add) {
  const nm = (n: InkEl) => g.name(n)
  const far = (r: InkEl) => { const a = ipNum(r.p?.gw); return a != null && g.nodes.some((n) => n !== r && isRouter(n) && (n.ifs || []).some((f) => ipNum(f.ip) === a)) }
  if (g.nodes.some((r) => isRouter(r) && (r.routes?.length || far(r)))) {
    const reps = new Map<string, InkEl>()
    for (const n of g.nodes) { const a = isHost(n) && n.p?.gw ? g.addrs(n)[0] : undefined, k = a && netOf(a.ip, a.bits) + '/' + a.bits + n.p!.gw; if (k && !reps.has(k)) reps.set(k, n) }
    // un réseau où tout est en DHCP compte aussi : une de ses machines le représente
    for (const n of g.nodes) { const z = g.zone(n), w = z && g.zoneNet(z), k = w && isHost(n) && (n.ifs || []).some((f) => f.dhcp && !f.off) && !g.addrs(n).length ? netOf(w.net, w.bits) + '/' + w.bits + gatewayOf(g, z) : ''; if (k && !reps.has(k)) reps.set(k, n) }
    const net = g.nodes.find(isOutside), H = [...reps.values()].slice(0, 14), said = new Set<string>()
    // un switch de niveau 3 ne fait jamais de NAT ; un routeur ou un pare-feu, peut-être : la route est alors un simple conseil
    const sure = (f: Fix) => { const via = / via (\S+) sur /.exec(f.t)?.[1]; return g.nodes.some((n) => n.k === 'l3switch' && (n.ifs || []).some((x) => x.ip === via)) }
    // la réponse d'Internet doit aussi savoir revenir : la route oubliée du pare-feu vers le cœur de réseau
    if (net) for (const a of H) {
      const t = sim.run(a.id!, net.id!), r = t?.at ? g.byId.get(t.at) : undefined, m = !t?.ok && r && /^Ajouter la route (\S+) via \S+ sur (.+)/.exec(t?.fix?.t || '')
      if (!m || said.has(t!.fix!.t)) continue
      said.add(t!.fix!.t)
      add(r, `${m[2]} n'a pas de route vers ${m[1]}`, `${nm(a)} sort vers Internet, mais la réponse ne revient pas jusqu'à ${nm(a)}.`, sure(t!.fix!) ? t!.fix : { ...t!.fix!, ask: true }, true)
    }
    H.forEach((a, i) => { for (const b of H.slice(i + 1)) if (!g.apart(a, b)) {
      const t = sim.run(a.id!, b.id!), r = t?.at ? g.byId.get(t.at) : undefined, m = !t?.ok && r && /^Ajouter la route (\S+) via (\S+) sur (.+)/.exec(t?.fix?.t || '')
      if (!m || said.has(t!.fix!.t) || r.k === 'modem') continue
      const N = g.nodes.find((n) => isRouter(n) && (n.ifs || []).some((f) => f.ip === m[2]))
      if (N && sim.nats(N, r)) continue
      said.add(t!.fix!.t)
      add(r, `${m[3]} n'a pas de route vers ${m[1]}`, `${nm(a)} et ${nm(b)} ne se joignent pas.`, sim.exits(r) ? { ...t!.fix!, ask: true } : t!.fix, true)
    } })
  }
}
// boucle entre switchs
function loops(g: Graph, add: Add) {
  const nm = (n: InkEl) => g.name(n)
  const up = new Map(g.nodes.filter(isSwitch).map((n) => [n, n])), root = (n: InkEl): InkEl => { const p = up.get(n)!; return p === n ? n : root(p) }
  for (const l of g.links) {
    if (!up.has(l.a) || !up.has(l.b) || l.c.cb === 'lacp' || (l.fa?.lag && l.fb?.lag) || !carriesData(l) || g.dead(l)) continue
    const a = root(l.a), b = root(l.b)
    if (a === b) add(l.c, `Une boucle passe par ${nm(l.a)} et ${nm(l.b)}`, 'C\'est utile en secours, à condition que le Spanning Tree soit actif sur ces switchs.', undefined, true)
    else up.set(a, b)
  }
}

/** cette interface seule passe dans l'autre VLAN */
function alone(n: InkEl, f: Iface, v: string): Fix {
  return { t: `Passer ${f.name || 'cette interface'} dans le VLAN ${v}`, run: () => { const s = (f.name || '').replace(/^(vlan\s*|.*\.)0*\d+$/i, '$1' + v); if (!n.ifs!.some((x) => x !== f && x.name === s)) f.name = s || undefined; if (f.vlan || !s) f.vlan = v } }
}
/** plus aucune zone de ce site n'a l'ancien numéro, et personne n'y a un autre réseau : le VLAN a été renuméroté, tout suit */
function moved(g: Graph, from: string, to: string, at: InkEl, net: { net: number; bits: number }): Fix | undefined {
  const here = (n: InkEl) => n === at || !g.apart(n, at)
  if (g.zones.some((q) => { const M = g.zoneVlan(q) === from ? g.members(q) : null; return M && (!M.length || M.some(here)) })) return undefined
  // une seule adresse mal tapée ne déplace pas tout un VLAN
  const stays = (n: InkEl) => here(n) && g.addrs(n).some(({ f, ip }) => netOf(ip, net.bits) !== netOf(net.net, net.bits) && (isHost(n) ? g.vlan(n, f) : g.ifVlan(f)) === from)
  return g.nodes.some(stays) ? undefined : renumber(g, at, from, to)
}
/** interfaces (hors machines) dont l'adresse est dans ce réseau, mais encore dans un autre VLAN */
function oldNumber(g: Graph, add: Add, z: InkEl, net: { net: number; bits: number }, v: string, at?: InkEl, gate?: Iface) {
  const here = g.nodes.filter((n) => !isHost(n) && !(at && g.apart(n, at))).flatMap((n) => g.addrs(n).filter((a) => a.bits === net.bits && netOf(a.ip, a.bits) === netOf(net.net, a.bits)).map((a) => ({ n, f: a.f })))
  // zone sans machine : son site est celui qui a déjà ce numéro ; deux sites au même réseau, on ne sait pas lequel c'est
  const own = at || here.find((x) => g.ifVlan(x.f) === v)?.n
  if (!own && here.some((x) => g.apart(x.n, here[0].n))) return
  for (const { n, f } of here) {
    const old = f === gate || (own && g.apart(n, own)) ? '' : g.ifVlan(f)
    if (old && old !== v) add(n, `${g.name(n)} ${f.name || f.ip} est dans le VLAN ${old}, pas dans le ${v}`, `Son adresse est dans le réseau de ${title1(z)} : elle n'y est plus joignable.`, moved(g, old, v, n, net) || { ...alone(n, f, v), ...(gate?.vip && f.vip === gate.vip ? {} : { ask: true as const }) }, old === '1')
  }
}
/** le routeur de secours doit recevoir le VLAN, sinon personne ne prend le relais */
function backup(g: Graph, sim: Sim, cut: Map<string, unknown>, add: Add, R: InkEl, gate: Iface, v: string, H: InkEl[], on: (n: InkEl) => Iface | undefined) {
  const off = new Sim(g, new Set([R.id!]))
  for (const r of g.nodes) for (const f of r !== R && !g.apart(r, R) ? vipsOf(r) : []) {
    if (ipNum(f.vip) !== ipNum(gate.vip) || g.ifVlan(f) !== v) continue
    // le chemin des machines quand le premier routeur est éteint : le câble direct entre les deux routeurs ne les aide pas
    const bad = H.map((n) => off.l2(n, r, v, on(n), f)?.bad).find(Boolean) || sim.l2(R, r, v, gate, f)?.bad, k = bad && (bad.c.id || g.links.indexOf(bad)) + '/' + v
    if (!bad || g.nativeOdd(bad, v) || cut.has(k!)) continue
    add(bad.c, `Le VLAN ${v} n'arrive pas à ${g.name(r)}, le routeur de secours`, `Si ${g.name(R)} tombe, ${g.name(r)} ne pourra pas prendre le relais à l'adresse ${gate.vip}.`, bad.trunk ? fixTrunk(g, bad, v) : undefined)
  }
}
/** corrections d'une passerelle de secours */
function pairFix(g: Graph, x: Finding, nm: (n: InkEl) => string): Fix | undefined {
  const f = x.f!, o = x.f2
  if (x.code === 'vip-diff') return o?.vip && ipNum(o.vip) != null ? { t: `Mettre ${VR_NAME[o.vr!]} ${o.vip} groupe ${groupOf(o)}`, run: () => { f.vr = o.vr; f.vip = o.vip; f.vgrp = groupOf(o) } } : undefined
  if (x.code === 'vip-used') {
    // l'adresse partagée ne bouge pas : c'est la passerelle des postes
    const r = x.e2!, vip = ipNum(f.vip), ip = isRouter(r) ? freeHigh(g, o!) : ''
    return !isRouter(r) ? fixAddress(g, r, o) : ip ? { t: `Donner ${ip} à ${nm(r)}`, run: () => { if (ipNum(o!.ip) === vip) o!.ip = ip } } : undefined
  }
  const low = x.code === 'track-low', p = low ? f.vtrk : trackable(g, x.at)[0]
  return p ? { t: low ? 'Baisser assez la priorité' : `Suivre ${p}`, run: () => setTrack(g, x.at, f, p) } : undefined
}
/** un câble simple dont un bout étiquette ses trames : il faut un trunk, un port d'accès ne les prend pas */
function needsTrunk(g: Graph, l: Link, add: Add) {
  // des sous-interfaces attendent des trames étiquetées : le port du switch ne peut pas être un port d'accès
  const M = g.mates(l), many = [l.a, l.b].find((n) => isRouter(n) && !isSwitch(n) && isSwitch(g.other(l, n))), mp = many && g.portOf(l, many), tied = M.length > 1 || l.c.cb === 'lacp'
  // un agrégat ne se signale qu'une fois
  if (M.find((x) => !x.trunk) !== l) return
  // « Po1.10 » et « Po2 » : seuls les câbles de Po1 étiquettent. Sans numéro sur les câbles, un autre agrégat déjà en trunk est le bon
  const mine = (f: Iface) => tied && isAggregate(f.name) && g.inLag(many!, l, f.name!.replace(/\.\d+$/, '')) && !g.linksOf(many!).some((x) => x.trunk && !M.includes(x) && x.c.cb === 'lacp')
  const subs = many ? (many.ifs || []).filter((f) => /\.\d+$/.test(f.name || '') && (mp?.name ? f.name!.toLowerCase().startsWith(mp.name.toLowerCase() + '.') || mine(f) : g.linksOf(many).filter((x) => isSwitch(g.other(x, many))).length === 1)) : []
  if (many && subs.length) add(l.c, `Le câble entre ${g.name(l.a)} et ${g.name(l.b)} doit être un trunk`, `${g.name(many)} y attend ${subs.length > 1 ? 'plusieurs VLAN' : 'un VLAN étiqueté'} (${subs.slice(0, 3).map((f) => f.name).join(', ')}${subs.length > 3 ? '…' : ''}) : un câble simple ne laisse passer qu'un réseau.`, { t: 'Passer ce lien en trunk', run: () => setTrunk(g, l, 'tous') })
  // un hyperviseur dont les machines sont dans plusieurs VLAN, sur un port qui n'en dit aucun : la configuration n'en ferait passer qu'un
  const vm = [l.a, l.b].find((n) => n.k === 'vm' && isSwitch(g.other(l, n))), vp = vm && g.portOf(l, g.other(l, vm)), VM = vm && !vlanNum(vp?.vlan) && !vp?.ip && g.linksOf(vm).every((x) => !carriesData(x) || !isSwitch(g.other(x, vm)) || M.includes(x)) ? g.serves(vm) : []
  if (VM.length > 1) { add(l.c, `Le câble entre ${g.name(l.a)} et ${g.name(l.b)} doit être un trunk`, `Plusieurs VLAN passent par ${g.name(vm)} (${VM.sort((a, b) => +a - +b).join(', ')}) : un câble simple n'en laisse passer qu'un.`, { t: 'Passer ce lien en trunk', run: () => setTrunk(g, l, 'tous') }); return }
  // une carte « eth0.30 » étiquette ses trames : un port d'accès ne les prend pas
  const hs = [l.a, l.b].find((n) => isHost(n) && isSwitch(g.other(l, n))), hp = hs && g.portOf(l, g.other(l, hs)), hm = hs && g.portOf(l, hs), ups = hs ? g.linksOf(hs).filter((x) => isSwitch(g.other(x, hs))) : []
  const tags1 = hs && hp && !hp.ip ? (hs.ifs || []).filter((f) => { const m = /^(.+)\.(\d+)$/.exec(f.name || ''); return m && (f.ip || f.dhcp) && (m[1].toLowerCase() === hm?.name?.toLowerCase() || (!ups.some((x) => x.trunk || g.portOf(x, hs)?.name?.toLowerCase() === m[1].toLowerCase()) && l === ups[0])) }) : []
  if (hs && hp && tags1.length) {
    const V = tags1.map((f) => +/\d+$/.exec(f.name!)![0]), acc = +vlanNum(hp.vlan)
    add(l.c, `Le câble entre ${g.name(l.a)} et ${g.name(l.b)} doit être un trunk`, `${g.name(hs)} étiquette le VLAN ${V.join(', ')} (${tags1[0].name}), mais le port ${hp.name || ''} est un port d'accès : il ne prend pas ces trames.`.replace('  ', ' '), { t: 'Passer ce lien en trunk', run: () => { setTrunk(g, l, vlanText([...new Set([...V, ...(acc ? [acc] : [])])].sort((a, b) => a - b))); if (acc > 1 && !V.includes(acc)) for (const x of M) { const q = g.portOf(x, g.other(x, hs)); if (q) q.native = String(acc) } } })
  }
}
/** les câbles d'un agrégat doivent laisser passer les mêmes VLAN : sinon, le secours n'en est pas un */
function uneven(g: Graph, add: Add) {
  const seen = new Set<Link>()
  for (const l of g.links) {
    if (seen.has(l)) continue
    const M = g.mates(l), T = g.twins(l)
    if (T.length > 1) {
      T.flat().forEach((x) => seen.add(x))
      add(l.c, `Deux agrégats entre ${g.name(l.a)} et ${g.name(l.b)} n'ont pas de numéro`, 'Sans numéro, la configuration les réunit en un seul alors que leurs VLAN sont différents.', { t: 'Donner un numéro à chacun', ask: true, run: () => number(g, T) }, true)
      continue
    }
    M.forEach((x) => seen.add(x))
    if (M.length < 2) continue
    const S = [...new Set(M.flatMap((x) => [x.a, x.b]).filter(isSwitch))], P = S.map((n) => M.filter((x) => x.a === n || x.b === n).map((x) => g.portOf(x, n)).filter((f): f is Iface => !!f && !f.ip && !!says(f)))
    const i = P.findIndex((F) => new Set(F.map(says)).size > 1)
    if (i < 0) continue
    // une liste écrite vaut mieux que « tous », posé d'office par la souris
    const A = P.flat(), W = A.flatMap((f) => (f.trunk && !allVlans(f.trunk) ? vlanList(f.trunk) : [])), all = W.length ? vlanText([...new Set(W)].sort((a, b) => a - b)) : 'tous'
    const run = () => { for (const x of M) { if (!x.c.cb || x.c.cb === 'eth') x.c.cb = 'trunk'; for (const [n, f] of [[x.a, x.fa], [x.b, x.fb]] as const) if (f && !f.ip && (isSwitch(n) || f.trunk)) { f.trunk = all; delete f.vlan } } }
    // un port d'accès au milieu des trunks : on ne sait pas lequel est juste
    add(l.c, `Les câbles de l'agrégat entre ${g.name(l.a)} et ${g.name(l.b)} n'ont pas les mêmes VLAN`, `${P[i].map((f) => f.name).join(' et ')} de ${g.name(S[i])} doivent être réglés pareil : si un câble tombe, les autres prennent tout.`, A.some((f) => f.trunk) ? { t: 'Donner les mêmes VLAN à tous', ...(A.every((f) => f.trunk) ? {} : { ask: true as const }), run } : undefined)
  }
}
/** un numéro libre des deux côtés pour chaque paquet de câbles */
function number(g: Graph, T: Link[][]) {
  const E = [T[0][0].a, T[0][0].b], used = new Set(E.flatMap((n) => (n.ifs || []).map((f) => vlanNum(f.lag))))
  let i = 0
  for (const P of T) {
    do i++; while (used.has(String(i)))
    for (const l of P) for (const f of [l.fa, l.fb]) if (f) f.lag = String(i)
  }
}
/** une carte étiquetée (« vmbr0.50 », « eth0.10 ») dont aucun trunk de la machine ne laisse passer le VLAN */
function lostTag(g: Graph, cut: Map<string, unknown>, add: Add) {
  for (const h of g.nodes) if (isHost(h)) for (const f of h.ifs || []) {
    const m = /^(.+)\.0*(\d+)$/.exec(f.name || ''), v = m && (f.ip || f.dhcp) && !f.off ? m[2] : ''
    if (!v) continue
    const L = g.linksOf(h).filter((l) => carriesData(l) && isSwitch(g.other(l, h))), own = L.filter((l) => g.portOf(l, h)?.name?.toLowerCase() === m![1].toLowerCase()), W = own.length ? own : L.filter((l) => !isAggregate(m![1]) || g.inLag(h, l, m![1])), l = W.find((x) => x.trunk)
    // un câble simple est signalé à part ; un seul câble qui laisse passer suffit
    if (!l || W.some((x) => !x.trunk || g.carries(x, v)) || W.some((x) => cut.has((x.c.id || g.links.indexOf(x)) + '/' + v) || g.nativeOdd(x, v))) continue
    add(l.c, `Le VLAN ${v} s'arrête entre ${g.name(l.a)} et ${g.name(l.b)}`, `${g.name(h)} ${f.name} envoie ses trames dans ce VLAN, mais ce trunk ne le laisse pas passer.`, new Set(W.map((x) => g.other(x, h))).size > 1 && g.mates(l).length < W.length ? { ...fixTrunk(g, l, v), ask: true } : fixTrunk(g, l, v))
  }
}
/** routeur à deux adresses, un seul câble : la seconde n'est branchée sur rien */
function noCable(g: Graph, r: InkEl, add: Add) {
  const U = g.uncabled(r)
  if (!U.length) return
  const L = g.linksOf(r).filter((l) => carriesData(l) && !g.portOf(l, r) && isSwitch(g.other(l, r))), F = (r.ifs || []).filter((f) => U.includes(f) || (f.name && f.ip && g.addrVlan(f.ip) && !vlanNum(f.vlan) && !/\.\d+$/.test(f.name) && !isVirtual(f.name) && !g.linksOf(r).some((l) => g.portOf(l, r) === f))), V = F.map((f) => g.addrVlan(f.ip))
  const one = L.length === 1 && F.length > 1 && V.every(Boolean) && new Set(V).size === V.length && !g.portOf(L[0], g.other(L[0], r))?.ip
  add(r, `${g.name(r)} ${U.map((f) => f.name).join(', ')} n'a pas de câble`, `${U.length > 1 ? 'Ces ports ont' : 'Ce port a'} une adresse, mais aucun câble n'y arrive. Relie-${U.length > 1 ? 'les' : 'le'} au switch, ou fais passer plusieurs VLAN sur le même câble.`, one ? { t: 'Tout passer sur un seul câble, en trunk', ask: true, run: () => {
    const base = F[0].name!, p: Iface = { id: newIfaceId(), name: base }, l = L[0]
    F.forEach((f, i) => { f.name = `${base}.${V[i]}`; f.vlan = V[i] })
    r.ifs!.push(p)
    if (l.a === r) { l.c.i1 = p.id; l.c.l1 = base } else { l.c.i2 = p.id; l.c.l2 = base }
    setTrunk(g, l, vlanText(V.map(Number).sort((a, b) => a - b)))
  } } : undefined)
}
/** le seul VLAN qui sert encore sans avoir de zone, quand le VLAN de cette zone ne sert nulle part : sans doute son ancien numéro */
function orphan(g: Graph, z: InkEl): string {
  const net = g.zoneNet(z)!, v = g.zoneVlan(z), F = g.nodes.flatMap((n) => (n.ifs || []).map((f) => ({ n, f })))
  const uses = F.some(({ n, f }) => g.ifVlan(f) === v || [f.vlan, f.voice, f.native].some((x) => vlanNum(x) === v) || (f.trunk && !allVlans(f.trunk) && vlanList(f.trunk).includes(+v)) || g.addrs(n).some((a) => a.f === f && netOf(a.ip, net.bits) === netOf(net.net, net.bits))) || g.nodes.some((n) => (n.ssid || []).some((s) => vlanNum(s.vlan) === v))
  if (uses) return ''
  const old = new Set(F.filter(({ n, f }) => !isHost(n) && ipNum(f.ip) != null && isPrivate(ipNum(f.ip)!) && (maskBits(f.mask) ?? 24) < 29 && g.ifVlan(f) && !g.addrVlan(f.ip) && !g.zones.some((q) => g.zoneVlan(q) === g.ifVlan(f))).map(({ f }) => g.ifVlan(f)))
  return old.size === 1 ? [...old][0] : ''
}
/** VLAN sans machine dessinée (administration) dont le réseau a changé : les interfaces de ce VLAN doivent suivre */
function emptyZone(g: Graph, z: InkEl, add: Add) {
  const net = g.zoneNet(z)!, to1 = g.zoneVlan(z), v = orphan(g, z) || to1
  if (net.bits > 30 || g.zones.filter((q) => g.zoneVlan(q) === to1).length > 1) return
  const all = g.nodes.filter((n) => !isHost(n)).flatMap((n) => g.addrs(n).filter((a) => g.ifVlan(a.f) === v).map((a) => ({ n, ...a }))), first = netOf(net.net, net.bits), last = bcOf(net.net, net.bits), good = all.find((a) => netOf(a.ip, net.bits) === first), out = all.filter((a) => a !== good && netOf(a.ip, net.bits) !== first && !(good && g.apart(a.n, good.n)))
  // un autre site peut avoir le même numéro de VLAN, avec son réseau à lui : on ne sait pas duquel parle la zone
  const far = !good && !!out[0] && g.nodes.some((n) => !isOutside(n) && g.apart(n, out[0].n))
  // toutes dans un même autre réseau : c'est lui qui a changé ; sinon, on ne sait pas laquelle est juste
  const whole = !good && new Set(out.map((a) => netOf(a.ip, a.bits))).size === 1 && out.every((a) => first + a.ip - netOf(a.ip, a.bits) < last)
  const run = () => {
    const to = (x?: string) => { const a = ipNum(x), o = a == null || netOf(a, out[0].bits) !== netOf(out[0].ip, out[0].bits) ? 0 : a - netOf(a, out[0].bits); return o ? ipStr(first + o) : '' }
    for (const { n, f } of out) { const was = f.ip, vip = to(f.vip); f.ip = to(f.ip); f.mask = '/' + net.bits; if (vip) f.vip = vip; followDns(g, was, f.ip, n) }
    for (const n of g.nodes) { const w = to(n.p?.gw); if (w) n.p = { ...n.p, gw: w } }
  }
  if (v !== to1) {
    // numéro et réseau ont changé tous les deux, ou une zone vient d'être ajoutée : rien ne le dit, donc pas de bouton
    if (out[0]) add(z, `${title1(z)} : aucun équipement ne se sert du VLAN ${to1}`, `${out.map(({ n, f }) => `${g.name(n)} ${f.name || f.ip}`).join(', ')} ${out.length > 1 ? 'sont' : 'est'} dans le VLAN ${v}, qui n'a pas de zone. Si c'est le même réseau, un des deux numéros est à changer.`, undefined, true)
    return
  }
  for (const { n, f } of out) add(n, `${g.name(n)} ${f.name || f.ip} n'est pas dans le réseau du VLAN ${v}`, `Son adresse est ${f.ip}, alors que ce VLAN est en ${ipStr(first)}/${net.bits}.`, whole ? { t: `Passer le VLAN ${v} dans ${ipStr(first)}/${net.bits}`, run, ...(far ? { ask: true as const } : {}) } : undefined, far)
}
/** le serveur DNS du schéma a changé d'adresse : ses clients visent encore l'ancienne */
function lostDns(g: Graph, add: Add) {
  const S = g.nodes.filter((n) => isDns(g, n)).flatMap((n) => g.addrs(n).map((a) => ({ n, ...a }))), F = g.nodes.flatMap((n) => (n.ifs || []).flatMap((f) => (f.dns ? [{ n, L: f.dns.split(/[\s,;]+/).map(ipNum) }] : [])))
  const known = new Set(g.nodes.flatMap((n) => (n.ifs || []).flatMap((f) => [ipNum(f.ip), ipNum(f.vip)])))
  for (const old of new Set(F.flatMap((x) => x.L))) {
    if (old == null || known.has(old)) continue
    const who = F.filter((x) => x.L.includes(old)), same = S.filter((s) => netOf(s.ip, s.bits) === netOf(old, s.bits))
    // le serveur a pu passer dans un autre VLAN : l'ancienne adresse est alors d'un réseau dessiné ici
    const drawn = isPrivate(old) && g.zones.some((z) => { const w = g.zoneNet(z); return w && netOf(old, w.bits) === netOf(w.net, w.bits) }), near = same.length || !drawn ? same : S.filter((s) => !who.some((x) => g.apart(x.n, s.n))), s = near[0]
    if (near.length !== 1 || who.some((x) => x.L.includes(s.ip) || g.apart(x.n, s.n))) continue
    const now = ipStr(s.ip)
    add(s.n, `Le DNS ${ipStr(old)} n'est sur aucun équipement`, `${who.length > 1 ? `${who.length} machines l'ont` : `${g.name(who[0].n)} l'a`} pour serveur DNS, alors que ${g.name(s.n)} est en ${now}.`, { t: `Mettre le DNS ${now} partout`, ask: true, run: () => followDns(g, ipStr(old), now, s.n) }, true)
  }
}

/** adresse d'administration d'un switch, réseau Wi-Fi : leur VLAN doit aller jusqu'à sa passerelle, même sans machine dessinée dedans */
function adminCut(g: Graph, sim: Sim, cut: Map<string, unknown>, add: Add) {
  const gate = (v: string, but: InkEl, from?: Iface) => {
    const a = ipNum(from?.ip), L = g.nodes.flatMap((r) => (r !== but && isRouter(r) && !g.apart(r, but) ? (r.ifs || []).flatMap((f) => { const ip = ipNum(f.ip), b = maskBits(f.mask) ?? 24; return ip != null && g.ifVlan(f) === v ? [{ r, f, net: netOf(ip, b), b }] : [] }) : []))
    // deux bâtiments peuvent avoir le même numéro, chacun avec son réseau
    return a != null ? L.find((x) => netOf(a, x.b) === x.net) : new Set(L.map((x) => x.net)).size === 1 ? L[0] : undefined
  }
  const seen = new Set<string>(), look = (n: InkEl, v: string, from: Iface | undefined, why: string) => {
    const to = gate(v, n, from), q = to && sim.l2(n, to.r, v, from, to.f), l = q?.bad, k = l ? (l.c.id || g.links.indexOf(l)) + '/' + v : ''
    if (!l?.trunk || g.nativeOdd(l, v) || cut.has(k) || seen.has(k)) return
    seen.add(k)
    add(l.c, `Le VLAN ${v} s'arrête entre ${g.name(l.a)} et ${g.name(l.b)}`, why, fixTrunk(g, l, v))
  }
  for (const n of g.nodes) {
    if (isSwitch(n) && !isRouter(n)) for (const f of n.ifs || []) if (ipNum(f.ip) != null && g.ifVlan(f)) look(n, g.ifVlan(f), f, `Ce trunk ne le laisse pas passer : ${g.name(n)} n'est plus joignable à son adresse ${f.ip}.`)
    // une borne reliée par un câble qui oublie déjà ce VLAN est signalée à part
    if (n.k === 'ap') for (const s of n.ssid || []) { const v = vlanNum(s.vlan); if (v && g.linksOf(n).filter(carriesData).every((l) => g.carries(l, v))) look(n, v, undefined, `Ce trunk ne le laisse pas passer : le Wi-Fi « ${s.name} » n'a plus de passerelle.`) }
  }
}
/** numéro changé sur la seule ligne « vlan » : les ports des machines sont restés dans l'ancien, qui n'a plus de réseau */
function strays(g: Graph, add: Add) {
  for (const z of g.zones) {
    const net = g.zoneNet(z), v = g.zoneVlan(z), same = (q: InkEl) => { const w = g.zoneNet(q); return !!net && !!w && (netOf(w.net, net.bits) === netOf(net.net, net.bits) || netOf(net.net, w.bits) === w.net) }
    // un autre réseau dessiné sur les mêmes adresses : on ne sait pas duquel il s'agit
    if (!net || !v || g.zones.some((q) => q !== z && (same(q) || g.zoneVlan(q) === v))) continue
    const L = g.links.flatMap((l) => ([[l.a, l.fa, l.b], [l.b, l.fb, l.a]] as const).flatMap(([s, f, h]) => {
      const p = vlanNum(f?.vlan), H = h.ifs?.filter((x) => ipNum(x.ip) != null) || []
      return isSwitch(s) && isHost(h) && h.k !== 'vm' && f && !l.trunk && p && p !== v && !g.zones.some((q) => g.zoneVlan(q) === p && !!g.zoneNet(q)) && H.length === 1 && netOf(ipNum(H[0].ip)!, net.bits) === netOf(net.net, net.bits) ? [{ h, f, p }] : []
    }))
    for (const old of new Set(L.map((x) => x.p))) {
      const M = L.filter((x) => x.p === old), who = M.slice(0, 4).map((x) => g.name(x.h)).join(', ') + (M.length > 4 ? ` et ${M.length - 4} autres` : '')
      add(z, `${title1(z)} : ${M.length > 1 ? 'des machines sont encore' : 'une machine est encore'} dans le VLAN ${old}`, `${who} : ${M.length > 1 ? 'leurs adresses sont' : 'son adresse est'} de ce réseau, mais ${M.length > 1 ? 'leurs ports sont' : 'son port est'} dans le VLAN ${old}.`, { ...renumber(g, M[0].h, old, v), ask: true })
    }
  }
}
/** routeur ou switch de niveau 3 derrière une box ou un routeur relié à Internet, sans sortie écrite */
function noExit(g: Graph, r: InkEl, add: Add) {
  if (!isRouter(r) || r.k === 'modem' || isOutside(r) || (r.ifs || []).some((f) => f.dhcp)) return
  const gw = ipNum(r.p?.gw), own = gw != null && g.addrs(r).some((a) => a.ip === gw), wide = routesOf(r).some((x) => !x.bits), out = (n: InkEl) => g.linksOf(n).some((l) => carriesData(l) && isOutside(g.other(l, n)))
  // des routes écrites : la personne a choisi où il va ; relié à Internet lui-même : son adresse vient de l'opérateur
  if (own ? wide : !!r.p?.gw || !!r.routes?.length) return
  const up = out(r) ? [] : g.linksOf(r).filter(carriesData).flatMap((l) => {
    const u = g.other(l, r), p = g.portOf(l, r)
    if (!isRouter(u) || !out(u)) return []
    return g.addrs(r).flatMap((a) => (p?.ip && p !== a.f ? [] : g.addrs(u).filter((b) => b.ip !== a.ip && b.bits === a.bits && netOf(a.ip, a.bits) === netOf(b.ip, a.bits)))).map((b) => ({ u, ip: ipStr(b.ip) }))
  })
  const one = new Set(up.map((x) => x.ip)).size === 1 ? up[0] : undefined, set: Fix | undefined = one && { t: `Mettre la passerelle ${one.ip}`, run: () => { r.p = { ...r.p, gw: one.ip } } }
  if (own) add(r, `${g.name(r)} a sa propre adresse pour passerelle`, WHY['gw-self'], set)
  else if (one) add(r, `${g.name(r)} n'a pas de passerelle`, `Il est derrière ${g.name(one.u)}, qui mène à Internet : sans passerelle, ses machines ne sortent pas.`, set, true)
}

const TIPS = ['vip-lone', 'vip-none', 'route-absent']

export function issuesOf(doc: InkDoc, kind: (k?: string) => string = (k) => k || '?'): Issue[] {
  const g = new Graph(doc, kind), out: Issue[] = [], nm = (n: InkEl) => g.name(n)
  const add: Add = (at, msg, why, fix, tip) => { if (at.id) out.push({ at: at.id, msg, why, fix, tip }) }
  const F = checkDoc(doc, kind).list, codes = new Map<InkEl, Set<string>>()
  const has = (n: InkEl, ...c: string[]) => c.some((x) => codes.get(n)?.has(x))
  for (const f of F) codes.set(f.at, (codes.get(f.at) || new Set()).add(f.code))
  for (const f of F) {
    // la même cause ne donne qu'un seul point
    if ((f.code === 'net-diff' || f.code === 'mask-diff') && [f.at, f.e2!].some((n) => has(n, 'ip-zone', 'mask-zone', 'ip-bad', 'mask-bad', 'ip-net', 'ip-bc') || wrongPort(n))) continue
    if (f.code === 'gw-out' && has(f.at, 'ip-zone', 'mask-zone', 'ip-bad', 'mask-bad')) continue
    add(f.at, title(f), f.code === 'ip-dup' ? `${f.f!.ip} : les deux vont se gêner, la connexion coupera par moments.` : f.code === 'name-dup' ? 'On ne sait plus duquel parlent le tableau et les configurations.' : WHY[f.code] || '', fixOf(f), TIPS.includes(f.code))
  }

  for (const n of g.nodes) {
    const L = g.linksOf(n), z = g.zone(n), host = isHost(n)
    // deux câbles sur le même port
    const by = new Map<string, Link[]>()
    for (const l of L) { const f = g.portOf(l, n); if (f?.name && !isVirtual(f.name)) by.set(f.id, [...(by.get(f.id) || []), l]) }
    if (isSwitch(n) || isRouter(n)) for (const [id, Q] of by) if (Q.length > 1) {
      const f = n.ifs!.find((x) => x.id === id)!, l = Q[Q.length - 1], up = isSwitch(g.other(l, n)) || isRouter(g.other(l, n)), p = freePort(n, up)
      add(n, `${nm(n)} : le port ${f.name} sert deux fois`, 'Un port ne reçoit qu\'un seul câble.', { t: `Passer le second en ${p}`, run: () => { const q = { ...f, id: newIfaceId(), name: p }; delete q.ip; delete q.mask; n.ifs!.push(q); if (l.a === n) l.c.i1 = q.id; else l.c.i2 = q.id } })
    }
    if (!L.length && g.nodes.length > 1 && (host || isSwitch(n) || isRouter(n)) && n.id) {
      const s = g.nodes.filter((m) => isSwitch(m) && m !== n).map((m) => [m, g.linksOf(m).filter((l) => z && g.zone(g.other(l, m)) === z).length] as const).sort((a, b) => b[1] - a[1])[0]?.[0]
      add(n, `${nm(n)} n'est relié à rien`, 'Il est posé sur le schéma, mais aucun câble n\'y arrive.', s?.id ? { t: `Relier à ${nm(s)}`, run: () => { connect(doc, kind, s.id!, n.id!) } } : undefined, true)
    }
    for (const l of L) { const f = g.portOf(l, n); if (f?.off) add(l.c, `Le port ${f.name || ''} de ${nm(n)} est éteint`.replace('  ', ' '), `Le câble vers ${nm(g.other(l, n))} ne sert à rien tant qu'il l'est.`, { t: 'Allumer le port', run: () => { delete f.off } }, true) }
    if (!host) continue
    const net = g.zoneNet(z), A = g.addrs(n), ip = A[0], gw = ipNum(n.p?.gw), dhcp = (n.ifs || []).some((f) => f.dhcp)
    // une passerelle partagée existe, mais la machine vise l'un des deux routeurs
    const dup = gw == null ? undefined : g.nodes.flatMap((r) => (isRouter(r) && !g.apart(r, n) ? vipsOf(r).filter((f) => ipNum(f.ip) === gw && ipNum(f.vip) !== gw).map((f) => ({ r, f })) : []))[0]
    if (dup) { const { r, f } = dup; add(n, `${nm(n)} vise ${nm(r)}, pas la passerelle de secours`, `Si ${nm(r)} tombe, ${nm(n)} est coupé : l'adresse partagée est ${f.vip}.`, { t: `Mettre la passerelle ${f.vip}`, run: () => { n.p = { ...n.p, gw: f.vip } } }, true) }
    if (dhcp) continue
    if (!net) {
      const w = ip && !n.p?.gw ? sameNetGateway(g, n) : ''
      if (w) add(n, `${nm(n)} n'a pas de passerelle`, 'Il parle à ses voisins, mais ne sort pas de son réseau.', fixGateway(g, n))
      continue
    }
    if (!z) continue
    if (!ip && net && !(n.ifs || []).some((f) => f.ip)) add(n, `${nm(n)} n'a pas d'adresse`, `Il est dans ${title1(z)}, une adresse est libre.`, fixAddress(g, n), true)
    else if (A.some((a) => netOf(a.ip, net.bits) === netOf(net.net, net.bits)) && !n.p?.gw && gatewayOf(g, z)) add(n, `${nm(n)} n'a pas de passerelle`, 'Il parle à ses voisins, mais ne sort pas de son réseau.', fixGateway(g, n))
    else if (ip && !dup && n.p?.gw && A.some((a) => netOf(a.ip, net.bits) === netOf(net.net, net.bits)) && !has(n, 'gw-bad', 'gw-self', 'gw-out', 'gw-absent')) {
      const w = gatewayOf(g, z), own = ipNum(n.p.gw)
      if (w && !ownOfPair(g, w) && own !== ipNum(w) && !g.nodes.some((r) => (isRouter(r) || r.k === 'server' || r.k === 'vm') && (r.ifs || []).some((f) => ipNum(f.ip) === own || ipNum(f.vip) === own))) add(n, `${nm(n)} : la passerelle n'est pas la bonne`, `${n.p.gw}, alors que le routeur de ce réseau est en ${w}.`, fixGateway(g, n))
    }
  }

  // chaque VLAN arrive-t-il jusqu'à son routeur ?
  const sim = new Sim(g), cut = new Map<string, { l: Link; v: string; H: InkEl[]; among?: true }>()
  for (const z of g.zones) {
    const net = g.zoneNet(z), v = g.zoneVlan(z), H = g.members(z).filter(isHost)
    const stop = (q: ReturnType<Sim['l2']>, n: InkEl, among?: true) => {
      if (!q?.bad || g.nativeOdd(q.bad, v)) return
      // la carte d'administration d'un hyperviseur n'a pas à porter le VLAN de ses machines : c'est le trunk d'à côté
      const hv = q.bad.trunk ? undefined : [q.bad.a, q.bad.b].find((x) => x.k === 'vm'), bad = (hv && g.linksOf(hv).find((l) => l.trunk && !g.carries(l, v))) || q.bad
      const k = (bad.c.id || g.links.indexOf(bad)) + '/' + v, c = cut.get(k) || { l: bad, v, H: [], among }
      if (!c.H.includes(n)) c.H.push(n)
      cut.set(k, c)
    }
    // deux machines du même VLAN doivent se joindre, qu'il y ait un routeur ou non
    if (v && H.length > 1) for (const n of H.slice(1)) { const q = sim.l2(H[0], n, v); if (q?.bad?.trunk) stop(q, n, true) }
    if (net && v && !H.length) { emptyZone(g, z, add); oldNumber(g, add, z, net, v) }
    if (!net || !H.length) continue
    const w = gatewayOf(g, z), R = g.nodes.find((r) => isRouter(r) && (r.ifs || []).some((f) => w && (ipNum(f.ip) === ipNum(w) || (f.vr && ipNum(f.vip) === ipNum(w)))))
    if (!R) {
      // un switch simple porte la passerelle : il lui manque de savoir router
      const S = g.nodes.find((n) => isSwitch(n) && !isRouter(n) && (n.ifs || []).some((f) => { const a = ipNum(f.ip); return a != null && H.some((h) => ipNum(h.p?.gw) === a) }))
      if (S) { if (!out.some((x) => x.at === S.id && / doit être un (routeur|switch de niveau 3)$/.test(x.msg))) add(S, `${nm(S)} doit être un ${subbed(S) ? 'routeur' : 'switch de niveau 3'}`, 'Des machines l\'ont pour passerelle, mais un switch simple ne fait pas passer d\'un VLAN à l\'autre.', toL3(nm(S), S)); continue }
      if (g.nodes.some(isRouter)) add(z, `${title1(z)} n'a pas de passerelle`, 'Aucun routeur du schéma n\'a d\'adresse dans ce réseau : ses machines restent entre elles.', newGateway(g, z, H, nm), true)
      continue
    }
    // de la carte qui est dans ce réseau à l'interface qui porte la passerelle : jamais par la prise d'un autre réseau
    const on = (n: InkEl) => g.addrs(n).find((a) => netOf(a.ip, net.bits) === netOf(net.net, net.bits))?.f, gate = R.ifs!.find((f) => ipNum(f.ip) === ipNum(w) || (f.vr && ipNum(f.vip) === ipNum(w)))
    const lone = new Set<InkEl>(), gv = gate ? g.ifVlan(gate) : ''
    // le second routeur d'une passerelle de secours, et l'adresse d'administration d'un switch, comptent autant que la passerelle
    if (v) oldNumber(g, add, z, net, v, H[0], gate)
    if (v && gv && gv !== v) add(R, `${nm(R)} ${gate!.name || w} est dans le VLAN ${gv}, pas dans le ${v}`, `${title1(z)} l'a pour passerelle : ses machines ne la joignent plus.`, moved(g, gv, v, R, net) || alone(R, gate!, v))
    // une machine rangée dans aucune zone, mais avec une adresse d'ici, compte aussi
    const far = v ? g.nodes.filter((n) => isHost(n) && !g.zone(n) && g.linksOf(n).length && on(n) && !g.apart(n, R)) : []
    if (v) for (const n of [...H, ...far]) {
      const q = sim.l2(n, R, v, on(n), gate), c = q?.bad && cut.get((q.bad.c.id || g.links.indexOf(q.bad)) + '/' + v)
      if (c?.among) { delete c.among; c.H = [] }
      stop(q, n)
      if (g.linksOf(n).length && (!q || q.port) && g.nodes.some(isSwitch)) lone.add(n)
    }
    // sans VLAN : seulement si aucun câble ne relie les deux
    else if (!v) for (const n of H) if ((on(n) || n.ifs?.some((f) => f.dhcp)) && g.linksOf(n).length && g.linksOf(R).length && g.site(n).id !== g.site(R).id && !g.apart(n, R)) lone.add(n)
    if (v && gate?.vr && gate.vip) backup(g, sim, cut, add, R, gate, v, H, on)
    if (gate && lone.size && !g.uncabled(R).includes(gate) && !g.linksOf(R).some((l) => g.dead(l)) && !g.apart(R, [...lone][0])) add(R, `${nm(R)} : le ${title1(z)} n'arrive pas à ${gate.name || 'son interface'}`, `Aucun câble ne mène de ${nm([...lone][0])}${lone.size > 1 ? ' et ses voisins' : ''} à l'interface qui porte ${w}.`, undefined, true)
  }
  const allCut = [...cut.values()], told = new Set<Link>()
  for (const { l, v, H, among } of allCut) {
    const who = H.slice(0, 4).map(nm).join(', ') + (H.length > 4 ? ` et ${H.length - 4} autres` : ''), many = H.length > 1
    if (l.trunk) add(l.c, `Le VLAN ${v} s'arrête entre ${nm(l.a)} et ${nm(l.b)}`, among ? 'Ce trunk ne le laisse pas passer : ses machines de chaque côté ne se joignent pas.' : `Ce trunk ne le laisse pas passer : ${who} ne ${many ? 'joignent' : 'joint'} plus ${many ? 'leur' : 'sa'} passerelle.`, fixTrunk(g, l, v))
    else {
      const sw = [[l.a, l.fa], [l.b, l.fb]].find(([n, f]) => isSwitch(n as InkEl) && f && vlanNum((f as { vlan?: string }).vlan) !== v)
      const f = sw?.[1] as { name?: string; vlan?: string; voice?: string } | undefined
      const o = sw && g.other(l, sw[0] as InkEl), tagged = !!o && (o.k === 'vm' || (isRouter(o) && (o.ifs || []).filter((x) => /\.\d+$/.test(x.name || '')).length > 0) || new Set(allCut.filter((x) => x.l === l).map((x) => x.v)).size > 1)
      if (told.has(l)) continue
      if (tagged || (isSwitch(l.a) && isSwitch(l.b))) told.add(l)
      if (tagged) add(l.c, `Le câble entre ${nm(l.a)} et ${nm(l.b)} doit être un trunk`, o!.k === 'vm' ? `Des machines de plusieurs VLAN passent par ${nm(o!)}, mais le port ne laisse passer que le ${vlanNum(f!.vlan)}.` : `${nm(o!)} attend plusieurs VLAN sur ce câble, mais le port ne laisse passer que le ${vlanNum(f!.vlan)}.`, { t: 'Passer ce lien en trunk', run: () => setTrunk(g, l, 'tous') })
      else if (isSwitch(l.a) && isSwitch(l.b)) add(l.c, `Lien simple entre ${nm(l.a)} et ${nm(l.b)}`, `Plusieurs VLAN doivent passer ici, dont le ${v} : il faut un trunk.`, { t: 'Passer ce lien en trunk', run: () => setTrunk(g, l, 'tous') })
      else if (f && f.voice && H.every((n) => n.k === 'ipphone')) add(l.c, `Le port ${f.name || ''} n'a pas le VLAN voix ${v}`.replace('  ', ' '), `${who} ${many ? 'sont' : 'est'} dans une zone du VLAN ${v}, mais la voix du port est en VLAN ${vlanNum(f.voice)}.`, { t: `Mettre la voix en VLAN ${v}`, run: () => { f.voice = v } })
      else if (f) add(l.c, `Le port ${f.name || ''} n'est pas dans le VLAN ${v}`.replace('  ', ' '), `${who} ${many ? 'sont' : 'est'} dans une zone du VLAN ${v}, mais le port est en VLAN ${vlanNum(f.vlan)}.`, { t: `Mettre le port en VLAN ${v}`, run: () => { const was1 = f.vlan; for (const q of g.mates(l).flatMap((x) => [x.fa, x.fb])) if (q === f || (q && !q.trunk && vlanNum(was1) && q.vlan === was1)) q.vlan = v } })
    }
  }
  for (const l of g.links) {
    if (!carriesData(l)) continue
    // VLAN natif : le même aux deux bouts d'un trunk
    if (l.trunk && isSwitch(l.a) && isSwitch(l.b) && l.fa && l.fb && nativeOf(l.fa) !== nativeOf(l.fb)) {
      add(l.c, `VLAN natif différent entre ${nm(l.a)} et ${nm(l.b)}`, `${nm(l.a)} envoie le VLAN ${nativeOf(l.fa)} sans étiquette, ${nm(l.b)} le range dans le ${nativeOf(l.fb)} : deux réseaux se mélangent.`, fixNative(g, l))
    }
    if (!l.trunk && !told.has(l)) needsTrunk(g, l, add)
    // l'adresse du port même d'un routeur, au bout d'un trunk, part sans étiquette : elle doit être dans le VLAN natif
    const rt = l.trunk ? [l.a, l.b].find((n) => isRouter(n) && !isSwitch(n) && isSwitch(g.other(l, n))) : undefined, rp = rt && g.portOf(l, rt), rs = rt && g.portOf(l, g.other(l, rt)), rv = rp?.ip && !/\.\d+$/.test(rp.name || '') ? g.addrVlan(rp.ip) : ''
    if (rt && rs?.trunk && rv && rv !== nativeOf(rs) && !vlanNum(rp!.vlan)) add(rt, `${nm(rt)} ${rp!.name || rp!.ip} : son réseau est le VLAN ${rv}, pas le natif du trunk`, `Cette adresse part sans étiquette : le port ${rs.name || ''} de ${nm(g.other(l, rt))} la range dans le VLAN ${nativeOf(rs)}.`.replace('  ', ' '), setNative(rs, rv))
    // réseaux Wi-Fi : leurs VLAN doivent arriver jusqu'à la borne
    const ap = [l.a, l.b].find((n) => n.k === 'ap'), S = ap && g.other(l, ap), W = [...new Set((ap?.ssid || []).map((s) => vlanNum(s.vlan)).filter(Boolean))]
    const sp = S && g.portOf(l, S), own = ap?.ifs?.find((f) => f.ip), nv = own ? vlanNum(own.vlan) || g.addrVlan(own.ip) : ''
    if (ap && isSwitch(S) && l.trunk && sp && nv && nv !== nativeOf(sp)) add(ap, `${nm(ap)} : son adresse est dans le VLAN ${nv}, pas dans le natif du trunk`, `Une borne envoie sa propre adresse sans étiquette : le port ${sp.name || ''} de ${nm(S)} la range dans le VLAN ${nativeOf(sp)}.`.replace('  ', ' '), setNative(sp, nv), true)
    const air = ap?.ssid?.every((s) => vlanNum(s.vlan)) ? g.linksOf(ap).map((q) => g.other(q, ap)).find((n) => { const v = isHost(n) ? g.zoneVlan(g.zone(n)) : ''; return v && !W.includes(v) }) : undefined
    if (ap && air && isSwitch(S)) {
      const v = g.zoneVlan(g.zone(air)), old = ap.ssid!.filter((s) => !g.zones.some((z) => g.zoneVlan(z) === vlanNum(s.vlan)))
      add(ap, `${nm(ap)} ne diffuse pas le VLAN ${v}`, `${nm(air)} s'y connecte en Wi-Fi, mais les réseaux de la borne sont dans ${W.length > 1 ? 'les VLAN' : 'le VLAN'} ${W.join(', ')}.`, old.length === 1 ? { t: `Mettre « ${old[0].name} » en VLAN ${v}`, run: () => { old[0].vlan = v } } : undefined, true)
    }
    if (!ap || !isSwitch(S) || !W.length) continue
    const miss = W.filter((v) => !g.carries(l, v)), who = (v: string) => ap.ssid!.filter((s) => vlanNum(s.vlan) === v).map((s) => `« ${s.name} »`).join(', ')
    if (l.trunk) { for (const v of miss) if (!cut.has(l.c.id + '/' + v)) add(l.c, `Le Wi-Fi ${who(v)} n'arrive pas à ${nm(ap)}`, `Son VLAN ${v} n'est pas autorisé sur le trunk.`, fixTrunk(g, l, v)) } else if (W.length > 1 || miss.length || g.serves(ap).length > 1) add(l.c, `Le câble de ${nm(ap)} doit être un trunk`, `${W.length > 1 ? `Ses réseaux Wi-Fi sont dans les VLAN ${W.join(', ')}` : `Son Wi-Fi ${who(W[0])} est dans le VLAN ${W[0]}${miss.length ? '' : ', le reste de la borne n\'y est pas'}`}, et le port n'en laisse passer qu'un.`, { t: 'Passer ce lien en trunk', run: () => setTrunk(g, l, g.serves(ap).some((v) => !W.includes(v)) ? 'tous' : W.join(',')) })
  }
  adminCut(g, sim, cut, add)
  for (const r of g.nodes) noExit(g, r, add)
  strays(g, add)
  lostTag(g, cut, add)
  uneven(g, add)
  for (const r of g.nodes) noCable(g, r, add)
  if (out.every((x) => x.tip)) missingRoutes(g, sim, add)
  lostDns(g, add)
  loops(g, add)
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
    return f.code === 'net-diff' || f.code === 'mask-diff' ? f.msg : `${nm(n)} : ${/^\S*\d/.test(f.msg) ? f.msg : f.msg.charAt(0).toLowerCase() + f.msg.slice(1)}`.replace(/ : ip /, ' : IP ').replace(/ : vLAN /, ' : VLAN ')
  }
  function fixOf(f: Finding): Fix | undefined {
    const n = f.at
    switch (f.code) {
      case 'ip-bad': { const x = isHost(n) ? fixAddress(g, n, f.f) : undefined; return x && { ...x, ask: true } }
      case 'ip-dup': case 'ip-net': case 'ip-bc': case 'ip-zone': return isHost(n) ? fixAddress(g, n, f.f) : undefined
      case 'mask-bad': case 'mask-zone': case 'mask-diff': return fixMask(g, n, f.f) || (f.e2 && fixMask(g, f.e2, f.f2))
      case 'gw-bad': case 'gw-self': case 'gw-out': case 'gw-absent': return fixGateway(g, n)
      case 'ip-name': { const [a, m] = f.f!.name!.trim().split('/'); return { t: 'La mettre dans l\'adresse', run: () => { f.f!.ip = a; if (m && maskBits(m) != null) f.f!.mask = '/' + maskBits(m); delete f.f!.name } } }
      case 'vlan-zone': return f.z?.vlan && f.f ? { t: `Mettre le VLAN ${f.z.vlan}`, run: () => { f.f!.vlan = f.z!.vlan } } : undefined
      case 'name-dup': return { t: 'Renommer le second', run: () => { const all = new Set(g.nodes.map((m) => nm(m).toLowerCase())), b = nm(n); let i = 2; while (all.has((b + '-' + i).toLowerCase())) i++; n.p = { ...n.p, name: b + '-' + i } } }
      case 'vip-diff': case 'vip-used': case 'track-none': case 'track-low': return pairFix(g, f, nm)
      case 'trunk-one': return { t: 'Passer les deux bouts en trunk', run: () => { const l = g.links.find((x) => x.c === n); if (l) setTrunk(g, l, l.fa?.trunk || l.fb?.trunk || 'tous') } }
    }
    return undefined
  }
}
/** met le câble et ses deux ports en trunk */
export function setTrunk(g: Graph, at: Link, allowed: string) {
  // une fibre ou un agrégat LACP reste ce qu'il est, avec plusieurs VLAN dessus
  for (const l of g.mates(at)) {
    if (!l.c.cb || l.c.cb === 'eth') l.c.cb = 'trunk'
    for (const [n, f] of [[l.a, l.fa], [l.b, l.fb]] as const) if (f && (isSwitch(n) || f.trunk) && !f.ip) { f.trunk = f.trunk && l.trunk && allowed === 'tous' ? f.trunk : allowed; delete f.vlan }
  }
}
const nid = (p: string) => p + Math.random().toString(36).slice(2, 9)
/** relie deux équipements : type de câble probable, port libre des switchs */
export function connect(doc: InkDoc, kind: (k?: string) => string, aid: string, bid: string, cb?: string): InkEl | null {
  const g = new Graph(doc, kind), a = g.byId.get(aid), b = g.byId.get(bid)
  if (!a || !b || a === b) return null
  const ma = meantFor(g, a, b), mb = meantFor(g, b, a), t = cb || (ma?.ip || mb?.ip ? 'eth' : ma?.trunk && mb?.trunk ? 'trunk' : cableFor(a, b)), c: InkEl = { t: 'line', id: nid('l'), c: '#475069', w: 2 * (doc.u || 1), a1: aid, a2: bid, x1: 0, y1: 0, x2: 0, y2: 0, cb: t }
  if (a.ns || b.ns) c.ns = 1
  const fa = portFor(g, a, b, t === 'trunk'), fb = portFor(g, b, a, t === 'trunk')
  if (fa) { c.i1 = fa.id; c.l1 = fa.name }
  if (fb) { c.i2 = fb.id; c.l2 = fb.name }
  // deux ports déjà réglés en agrégat (configuration collée)
  if (fa?.lag && fb?.lag && !cb) c.cb = 'lacp'
  doc.els.push(c)
  return c
}
/** toutes les corrections, l'une après l'autre (chacune peut en faire disparaître d'autres) */
export function fixAll(doc: InkDoc, kind?: (k?: string) => string): number {
  let n = 0
  const seen = new Map<string, number>(), ok = (x: Issue) => x.fix && !x.fix.ask && (seen.get(x.at + x.msg) || 0) < 2
  for (const end = Date.now() + 20_000; Date.now() < end;) {
    const L = issuesOf(doc, kind).filter(ok), at = new Set<string>()
    if (!L.length) break
    // les corrections qui ne touchent que leur machine se font ensemble, les autres une à une
    for (const i of L[0].fix!.lone ? L.filter((x) => x.fix!.lone) : [L[0]]) {
      if (at.has(i.at)) continue
      at.add(i.at)
      seen.set(i.at + i.msg, (seen.get(i.at + i.msg) || 0) + 1)
      i.fix!.run()
      n++
    }
  }
  return n
}

/** le réseau d'un VLAN a changé : la passerelle y passe, et avec elle les autres adresses de ce VLAN (second routeur, administration d'un switch), avec la même fin */
function moveNet(g: Graph, net: { net: number; bits: number }, v: string, R: InkEl, cur: Iface, nm: (n: InkEl) => string, point: () => void): Fix {
  const last = bcOf(net.net, net.bits) - 1, first = netOf(net.net, net.bits), bits = maskBits(cur.mask) ?? net.bits, base = netOf(ipNum(cur.ip)!, bits)
  const to = (x?: string) => { const a = ipNum(x), o = a == null || netOf(a, bits) !== base ? 0 : a - base; return o > 0 && first + o <= last ? ipStr(first + o) : '' }
  const peers = g.nodes.filter((n) => !isHost(n) && !g.apart(n, R)).flatMap((n) => (n.ifs || []).filter((f) => f !== cur && g.ifVlan(f) === v && to(f.ip)).map((f) => ({ n, f }))), pair = !!to(cur.vip) && !!to(cur.ip)
  return {
    t: pair ? `Passer ${[nm(R), ...new Set(peers.map((p) => nm(p.n)))].join(' et ')} dans ${ipStr(first)}/${net.bits}` : `Donner ${ipStr(last)} à ${nm(R)} ${cur.name || ''}`.trim(), run: () => {
      const old = [cur.ip, cur.vip].map(ipNum), was = [cur.ip, cur.vip], set = (f: Iface, ip: string) => { const vip = to(f.vip); f.ip = ip; f.mask = '/' + net.bits; if (vip) f.vip = vip }
      for (const { f } of peers) if (pair || to(f.ip) !== ipStr(last)) set(f, to(f.ip))
      set(cur, pair ? to(cur.ip) : ipStr(last))
      if (!pair) point()
      const now = [cur.ip, cur.vip]
      for (const n of g.nodes) { const i = old.indexOf(ipNum(n.p?.gw)); if (n.p?.gw && ipNum(n.p.gw) != null && i >= 0 && now[i]) n.p = { ...n.p, gw: now[i] } }
      was.forEach((x, i) => followDns(g, x, now[i], R))
    },
  }
}
/** l'adresse qui manque sur le routeur : une sous-interface s'il est relié par un trunk, son port sinon */
function newGateway(g: Graph, z: InkEl, H: InkEl[], nm: (n: InkEl) => string): Fix | undefined {
  const net = g.zoneNet(z), v = g.zoneVlan(z)
  if (!net || net.bits > 30) return undefined
  // une machine à deux cartes garde sa passerelle de l'autre réseau ; s'il y en a une et que personne n'attend de passerelle ici, le réseau (stockage, sauvegarde) est sans doute isolé exprès
  const here = (a: number) => netOf(a, net.bits) === netOf(net.net, net.bits), away = (n: InkEl) => { const a = ipNum(n.p?.gw); return a != null && !here(a) && g.addrs(n).some((x) => !here(x.ip) && netOf(x.ip, x.bits) === netOf(a, x.bits)) }
  const wants = (known: boolean): { ask?: true } => (known || !g.nodes.some((n) => isHost(n) && g.addrs(n).some((x) => here(x.ip)) && g.addrs(n).some((x) => !here(x.ip))) || H.some((n) => n.p?.gw && !away(n)) ? {} : { ask: true }), point = () => { for (const n of H) if (!away(n)) n.p = { ...n.p, gw: ipStr(last) } }
  const last = bcOf(net.net, net.bits) - 1, sub = /\.\d+$/
  if (g.nodes.some((n) => (n.ifs || []).some((f) => ipNum(f.ip) === last || ipNum(f.vip) === last))) return undefined
  const svis = (n: InkEl) => (n.ifs || []).filter((f) => /^vlan\s*\d/i.test(f.name || '') && ipNum(f.ip) != null)
  // un switch de niveau 3 qui route déjà des VLAN : son interface de VLAN, pas une sous-interface
  const near = (n: InkEl) => !H[0] || !g.apart(n, H[0]), C = v ? g.nodes.filter((n) => n.k === 'l3switch' && near(n) && !g.nodes.some((r) => r !== n && isRouter(r) && (r.ifs || []).some((f) => sub.test(f.name || '')) && !svis(n).length)).sort((a, b) => svis(b).length - svis(a).length)[0] : undefined
  const svi = C && svis(C).find((f) => g.ifVlan(f) === v)
  if (C && svi) return moveNet(g, net, v, C, svi, nm, point)
  if (C) return {
    ...wants(false), t: `Créer l'interface du VLAN ${v} sur ${nm(C)}`, run: () => {
      const f: Iface = (C.ifs ||= []).find((x) => new RegExp(`^vlan\\s*0*${v}$`, 'i').test(x.name || '')) || { id: newIfaceId(), name: 'vlan' + v }
      if (!C.ifs.includes(f)) C.ifs.push(f)
      f.ip = ipStr(last); f.mask = '/' + net.bits; f.vlan = v
      point()
    },
  }
  // deux sites reliés par Internet : le routeur est celui de ces machines
  const links = g.links.filter((l) => near(l.a) && ((isRouter(l.a) && isSwitch(l.b)) || (isRouter(l.b) && isSwitch(l.a)))), one = g.zones.filter((q) => g.zoneNet(q)).length === 1
  const S = g.nodes.find((r) => isRouter(r) && near(r) && (r.ifs || []).some((f) => sub.test(f.name || '')))
  // plusieurs VLAN derrière un seul câble simple : il doit devenir un trunk, avec une interface par VLAN
  const simple = v && !S && !one && links.length === 1 && !links[0].trunk && ![links[0].fa, links[0].fb].some((f) => f?.ip || f?.dhcp || vlanNum(f?.vlan)) && ![links[0].a, links[0].b].some((n) => n.k === 'l3switch') ? links[0] : undefined
  const l = links.find((x) => S && (x.a === S || x.b === S)) || links.find((x) => x.trunk) || simple || (one ? links[0] : undefined), R = S || (l && (isRouter(l.a) ? l.a : l.b))
  if (!R) return undefined
  const port = l && (l.a === R ? l.fa : l.fb), tagged = !!S || !!l?.trunk || !!simple
  if (tagged ? !v : !!port?.ip) return undefined
  // le réseau du VLAN a changé : son interface existe déjà, seule son adresse est à refaire
  const cur = tagged ? (R.ifs || []).find((f) => (sub.test(f.name || '') || isSwitch(R)) && g.ifVlan(f) === v) : undefined, was = ipNum(cur?.ip)
  if (cur && was != null) {
    if (g.zones.some((q) => { const w = q !== z && g.zoneNet(q); return w && netOf(was, w.bits) === netOf(w.net, w.bits) })) return undefined
    return moveNet(g, net, v, R, cur, nm, point)
  }
  return {
    // une box sait rarement faire des VLAN : à la personne de le dire
    ...wants(!!cur || !tagged), ...(R.k === 'modem' && tagged ? { ask: true as const } : {}), t: simple ? `Passer le câble en trunk et créer l'interface du VLAN ${v} sur ${nm(R)}` : tagged ? `Créer l'interface du VLAN ${v} sur ${nm(R)}` : `Donner ${ipStr(last)} à ${nm(R)}`, run: () => {
      const F = (R.ifs ||= [])
      if (simple) setTrunk(g, simple, 'tous')
      // le routeur a déjà l'adresse d'un autre VLAN sur un port sans câble : c'est ce port que le câble prend, et ce VLAN devient lui aussi une sous-interface
      const idle = l && tagged && !port && !S ? F.filter((f) => ipNum(f.ip) != null && !vlanNum(f.vlan) && g.addrVlan(f.ip) && !isVirtual(f.name) && !isAggregate(f.name) && !g.linksOf(R).some((x) => g.portOf(x, R) === f)) : []
      let base = idle.find((f) => f.name)?.name || S?.ifs!.find((f) => sub.test(f.name || ''))!.name!.replace(sub, '') || port?.name || '', at = port
      if (!base) { let i = 0; while (F.some((f) => f.name === `Gi0/${i}`)) i++; base = `Gi0/${i}` }
      for (const f of idle) { const w = g.addrVlan(f.ip); if (!F.some((x) => x.name === `${base}.${w}`)) { f.name = `${base}.${w}`; f.vlan = w } }
      if (l && !at) { at = { id: newIfaceId(), name: base }; F.push(at); if (l.a === R) { l.c.i1 = at.id; l.c.l1 = base } else { l.c.i2 = at.id; l.c.l2 = base } }
      if (cur) { cur.ip = ipStr(last); cur.mask = '/' + net.bits } else if (tagged) F.push({ id: newIfaceId(), name: `${base}.${v}`, ip: ipStr(last), mask: '/' + net.bits, vlan: v })
      else if (at) { at.ip = ipStr(last); at.mask = '/' + net.bits }
      point()
    },
  }
}
