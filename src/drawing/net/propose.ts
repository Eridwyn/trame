/** Les mots proposés pendant qu'on écrit un réseau, d'après ce qui est déjà sur la ligne et dans le schéma. */
import { isRouter, isSwitch, type InkDoc, type InkEl } from './types'
import { trackable } from './relais'
import { Graph, portLabel } from './graph'
import { freePort } from './fix'
import { ipNum } from './ip'
import { zoneText } from './look'
import { PORT, TYPE_WORDS, fold, guessKind, nameWord, portName } from './texte'

export interface Tip { /** ce qui s'écrit */ w: string; /** à quoi ça sert */ d: string }
const uniq = (L: string[]) => [...new Set(L.filter(Boolean))]
const WORDS: Record<string, string> = {
  gw: 'la passerelle', dns: 'les serveurs DNS', dhcp: 'adresse automatique', vlan: 'le VLAN du port', zone: 'le réseau, sans VLAN', trunk: 'plusieurs VLAN', natif: 'le VLAN natif', voix: 'le VLAN voix', off: 'port éteint', mac: 'l\'adresse MAC', os: 'le système', role: 'son rôle', type: 'ce que c\'est',
  hsrp: 'passerelle de secours', vrrp: 'passerelle de secours', prio: 'la priorité', suivi: 'le lien à surveiller', baisse: 'ce que perd la priorité', lacp: 'plusieurs câbles en un', fibre: 'type de câble', wifi: 'type de câble', vpn: 'type de câble', route: 'vers un autre réseau', ssid: 'un réseau Wi-Fi',
}

/** `line` : la ligne jusqu'au curseur. Rend le mot en cours et ce qui peut le finir, le plus utile d'abord. */
export function propose(doc: InkDoc, kind: (k?: string) => string, line: string): { word: string; tips: Tip[] } {
  const none = { word: '', tips: [] }
  if (/(^|\s)#/.test(line) || (line.match(/"/g)?.length || 0) % 2) return none
  const word = /[^\s>]*$/.exec(line)![0], cut = line.slice(0, line.length - word.length), at = cut.lastIndexOf('>'), right = at >= 0
  const T = (right ? cut.slice(at + 1) : cut).trim().match(/"[^"]*"|\S+/g) as string[] | null || [], first = right ? (cut.slice(0, at).trim().match(/"[^"]*"|\S+/g) || [])[0] : ''
  const g = new Graph(doc, kind), names = g.nodes.map((n) => [n, nameWord(g.name(n).trim().replace(/\s+/g, '-'))] as const).filter((q) => q[1] !== '""')
  const vl = uniq(g.zones.map((z) => g.zoneVlan(z))), vname = (v: string) => { const z = g.zones.find((q) => g.zoneVlan(q) === v); return z ? zoneText(z).name : 'VLAN ' + v }
  const out = (L: Tip[]) => {
    const w = fold(word), seen = new Set<string>()
    return { word, tips: L.filter((x) => fold(x.w).startsWith(w) && fold(x.w) !== w && !seen.has(x.w) && !!seen.add(x.w)).slice(0, 6) }
  }
  const words = (L: string[]) => L.map((w) => ({ w, d: WORDS[w] }))
  const say = (n: InkEl) => ({ w: names.find((q) => q[0] === n)![1], d: kind(n.k) })
  const last = T.length > 1 ? fold(T[T.length - 1]) : '', prev = T.length > 2 ? fold(T[T.length - 2]) : ''
  if (!T[0]) {
    const L = names.filter((q) => q[1] !== first).map((q) => q[0])
    if (right) return out(L.sort((a, b) => +(isSwitch(b) || isRouter(b)) - +(isSwitch(a) || isRouter(a))).map(say))
    return out([...(word ? L.map(say) : []), { w: 'vlan', d: 'un VLAN et son réseau' }, { w: 'zone', d: 'un réseau sans VLAN' }, ...(word ? [] : L.slice(0, 4).map(say))])
  }
  const head = fold(T[0])
  if (!right && (head === 'vlan' || head === 'zone')) return none
  const me = names.find((q) => fold(q[1]) === fold(T[0]))?.[0], k = me?.k || guessKind(T[0].replace(/"/g, '')) || 'pc', sw = isSwitch({ k } as InkEl), rt = isRouter({ k } as InkEl)
  // la valeur attendue après un mot
  const gws = () => uniq(g.nodes.flatMap((n) => [n.p?.gw || '', ...(isRouter(n) ? (n.ifs || []).flatMap((f) => [f.vip || '', f.ip || '']) : [])])).filter((x) => ipNum(x) != null)
  if (['vlan', 'voix', 'natif'].includes(last)) return out(vl.map((v) => ({ w: v, d: vname(v) })))
  if (last === 'trunk') return out([...(vl.length > 1 ? [{ w: vl.join(','), d: 'tous les VLAN du schéma' }] : []), ...vl.map((v) => ({ w: v, d: vname(v) }))])
  if (last === 'gw' || last === 'via') return out(gws().map((w) => ({ w, d: g.nodes.filter((n) => (n.ifs || []).some((f) => f.ip === w || f.vip === w)).map((n) => g.name(n))[0] || 'passerelle' })))
  if (last === 'dns') return out(uniq(g.nodes.flatMap((n) => (n.ifs || []).flatMap((f) => [...(f.dns || '').split(/[\s,;]+/), ...(n.k === 'dc' || n.k === 'dns' || /dns/i.test(n.p?.role || '') ? [f.ip || ''] : [])]))).map((w) => ({ w, d: 'serveur DNS' })))
  if (last === 'zone') return out(g.zones.filter((z) => !g.zoneVlan(z)).map((z) => ({ w: nameWord(zoneText(z).name.replace(/\s+/g, '-')), d: 'zone du schéma' })))
  if (last === 'type') return out(TYPE_WORDS.filter((q, i) => TYPE_WORDS.findIndex((p) => p[1] === q[1]) === i).map(([w, q]) => ({ w, d: kind(q) })))
  if (last === 'suivi') return out((me ? trackable(g, me) : []).map((w) => ({ w, d: 'relié à ' + g.name(g.linksOf(me!).filter((l) => fold(portName(portLabel(l, l.a === me ? 'a' : 'b'))) === fold(portName(w))).map((l) => g.other(l, me!))[0]) })))
  if (['mac', 'os', 'role', 'port', 'hsrp', 'vrrp', 'prio', 'baisse', 'groupe', 'ssid', 'route'].includes(last)) return none
  if (!right && fold(T[1] || '') === 'route') return T.length === 3 ? out([{ w: 'via', d: 'l\'adresse du routeur suivant' }]) : none
  if (!right && fold(T[1] || '') === 'ssid') return T.length === 3 ? out([{ w: 'vlan', d: 'son VLAN' }]) : none
  // la suite de la ligne
  const has = (w: string) => T.slice(1).some((x) => fold(x) === w), ip = T.slice(1).some((x, i) => /^\d+\.\d+\.\d+\.\d+/.test(x) && !['gw', 'dns', 'hsrp', 'vrrp'].includes(fold(T[i]))), port = T.slice(1).some((x) => PORT.test(x)) || has('port')
  const free = me && (sw || rt) && !port && !has('vlan') && !has('trunk') ? [{ w: nextPort(me), d: 'prochain port libre' }].filter((x) => x.w) : []
  /** le port que cette ligne occupe déjà, sinon le premier libre ; pour une plage de machines, autant de ports qui se suivent */
  function nextPort(n: InkEl): string {
    const up = right && !!first && ['switch', 'l3switch', 'router', 'firewall'].includes(guessKind(first) || ''), r = /(\d+)\.\.\D*(\d+)/.exec(first || ''), many = r ? +r[2] - +r[1] + 1 : 1
    const from = fold(portName((cut.slice(0, at).trim().match(/"[^"]*"|\S+/g) || []).slice(1).find((x) => PORT.test(x)) || ''))
    // un autre port à gauche : c'est un second câble, il lui faut son propre port
    const mine = (q: string) => g.linksOf(n).filter((l) => { const o = g.other(l, n), s = fold(portName(g.portOf(l, o)?.name || '')); return fold(g.name(o)) === fold(q) && (!from || !s || s === from) }).map((l) => g.portOf(l, n)?.name).find(Boolean)
    const p = (right && !r && first && mine(first.replace(/"/g, ''))) || freePort(n, up), m = /^(.*?)(\d+)$/.exec(p)
    if (many < 2 || many > 48 || !m) return p
    const pre = fold(first!.replace(/"/g, '').slice(0, r!.index).replace(/^"/, '')), own = new Set(g.linksOf(n).filter((l) => { const q = fold(g.name(g.other(l, n))), k = q.slice(pre.length); return q.startsWith(pre) && /^\d+$/.test(k) && +k >= +r![1] && +k <= +r![2] }).map((l) => g.portOf(l, n)))
    const used = new Set((n.ifs || []).filter((f) => !own.has(f)).map((f) => (f.name || '').toLowerCase()))
    let i = 1
    while (i < 200 && Array.from({ length: many }, (_x, k) => m[1] + (i + k)).some((x) => used.has(x.toLowerCase()))) i++
    return `${p.slice(0, m[1].length)}${i}..${i + many - 1}`
  }
  const L: string[] = []
  if (right) L.push(...(sw || !sw && !rt ? ['vlan', 'trunk'] : ['trunk']), ...(has('vlan') || prev === 'vlan' ? ['voix'] : []), ...(has('trunk') ? ['natif'] : []), 'lacp', 'fibre', 'wifi', 'zone', 'off')
  else if (sw) L.push('gw', ...(has('trunk') ? ['natif'] : []), 'trunk', 'vlan', 'off', 'role', 'os', 'type')
  else if (rt) L.push(...(ip ? ['hsrp', 'vrrp', ...(has('hsrp') || has('vrrp') ? ['prio', 'suivi', ...(has('suivi') ? ['baisse'] : [])] : [])] : []), ...(T.length === 1 ? ['route'] : []), 'gw', 'dhcp', 'off', 'role', 'os', 'type')
  else L.push(...(k === 'ap' && T.length === 1 ? ['ssid'] : []), ...(ip ? [] : ['dhcp']), 'gw', 'dns', 'role', 'os', 'mac', 'type')
  const alone = (w: string) => !has(w) && !(w === 'vlan' && has('trunk')) && !(w === 'trunk' && has('vlan')) && !(w === 'vrrp' && has('hsrp')) && !(w === 'hsrp' && has('vrrp'))
  return out([...free, ...(!right && !word ? [{ w: '>', d: 'relié à' }] : []), ...words(L.filter(alone))])
}
