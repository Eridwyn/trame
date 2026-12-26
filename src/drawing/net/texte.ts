/**
 * Lire la convention d'écriture d'un réseau. Cinq règles :
 *
 *   1. une ligne = une chose : un VLAN, un équipement, un câble, une route ;
 *   2. toujours le même ordre : équipement port adresse options > équipement port options ;
 *   3. une option = un mot suivi de sa valeur (gw, dns, vlan, trunk…) ; un texte avec des espaces va entre guillemets ;
 *   4. « .. » pour une plage, partout : noms, adresses, ports ;
 *   5. « # » pour un commentaire.
 *
 * Ici on ne fait que comprendre les lignes ; saisie.ts les applique au schéma.
 */
import { bareIp, ipNum, maskBits } from './ip'
import { macHex, netParse, netText } from './extra'

export interface TextError { line: number; msg: string; /** la bonne écriture, en exemple */ ex?: string }
/** un côté d'une ligne : le nom, et ce qui est écrit à son sujet (absent = pas écrit) */
export interface End {
  n: string; type?: string; ip?: string; dhcp?: string; p?: string; gw?: string; dns?: string; mac?: string; os?: string; role?: string; off?: string
  vr?: string; vip?: string; vgrp?: string; vprio?: string; vtrk?: string; vdec?: string
  /** VLAN, zone, type de câble, numéro LACP, trunk et ses VLAN, voix, natif */
  v?: string; z?: string; t?: string; lag?: string; tr?: string; tv?: string; voice?: string; native?: string
}
export type Item =
  | { k: 'zone'; line: number; v?: string; name?: string; label?: string; net: string }
  | { k: 'route'; line: number; n: string; net: string; via: string }
  | { k: 'ssid'; line: number; n: string; name: string; vlan?: string }
  | { k: 'eq'; line: number; a: End; b?: End }

export const PORT = /^(?:[a-z][a-z-]*\d+(?:\/\d+)+(?:\.\d+)?|(?:eth|vmbr|bond|lagg|eth-trunk|em|ether|wlan|br|po|fa|gi|ge|te)\d+(?:\.\d+)?|en[spo]\w*\d+(?:\.\d+)?|vlan\d+|lo\d+|wan\d*|lan\d*)$/i
const AD = /^\d+\.\d+\.\d+\.\d+(\/\d+)?$/
/** familles moins courantes : « Serial0/0/0 », « s0/0/0 » → « Se0/0/0 » ; sans « / », « eth0 » est une carte Linux */
const FAMILY: [RegExp, string][] = [[/^s(e(r(ial)?)?)?(?=\d+\/)/i, 'Se'], [/^e(t(h(ernet)?)?)?(?=\d+\/)/i, 'Et'], [/^po(rt-?channel)?(?=\d)/i, 'Po'], [/^twe\w*?(?=\d)/i, 'Twe'], [/^tw(o\w*?)?(?=\d)/i, 'Tw'], [/^fo(rty\w*?)?(?=\d)/i, 'Fo'], [/^hu(ndred\w*?)?(?=\d)/i, 'Hu'], [/^fi(ve\w*?)?(?=\d)/i, 'Fi']]
/** « g0/1 », « GigabitEthernet0/1 » → « Gi0/1 » */
export const portName = (p: string) => FAMILY.reduce((s, [re, k]) => s.replace(re, k), p).replace(/^g(i|ig[a-z-]*)?(?=\d)/i, 'Gi').replace(/^f(a|ast[a-z-]*)?(?=\d)/i, 'Fa').replace(/^te(n[a-z-]*)?(?=\d)/i, 'Te')
export const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

/** le type deviné d'après le nom */
const KIND: [RegExp, string][] = [
  [/^(internet|wan|fai)/i, 'globe'], [/^(sw|switch|commut)/i, 'switch'], [/^(r|rt|rtr|routeur|router)[-_]?\d*(?:$|[-_])/i, 'router'], [/^(routeur|router)/i, 'router'],
  [/^(fw|pf|asa|parefeu|pare-feu|forti|opnsense|stormshield|sophos)/i, 'firewall'], [/^(mikrotik|openwrt)/i, 'router'], [/^(dc|ad)[-_\d]|^(dc|ad)$/i, 'dc'], [/^(srv|serveur|server|vm)/i, 'server'], [/^(proxmox|pve|esx|hyper-?v)/i, 'vm'], [/^nas/i, 'nas'], [/^((live|free|b|sfr|neuf|orange)[-_ ]?)?box|^modem/i, 'modem'], [/^(ap|wifi|borne)/i, 'ap'],
  [/^(imp|print)/i, 'printer'], [/^(lap|port)/i, 'laptop'], [/^(tel|phone|ipphone)/i, 'ipphone'], [/^cam/i, 'camera'], [/^(pc|poste|user)/i, 'pc'],
]
export const guessKind = (name: string) => KIND.find((q) => q[0].test(name))?.[1]
/** mots après « type » ; le premier de chaque icône est celui qu'on écrit */
export const TYPE_WORDS: [string, string][] = [
  ['pc', 'pc'], ['portable', 'laptop'], ['serveur', 'server'], ['switch', 'switch'], ['switch-l3', 'l3switch'], ['routeur', 'router'], ['parefeu', 'firewall'], ['borne', 'ap'], ['nas', 'nas'], ['imprimante', 'printer'],
  ['telephone', 'ipphone'], ['smartphone', 'phone'], ['tablette', 'tablet'], ['camera', 'camera'], ['internet', 'globe'], ['nuage', 'cloud'], ['fai', 'isp'], ['box', 'modem'], ['vpn', 'vpn'], ['ad', 'dc'], ['web', 'web'], ['mail', 'mail'], ['dns', 'dns'], ['dhcp', 'dhcp'],
  ['fichiers', 'file'], ['base', 'db'], ['application', 'app'], ['hyperviseur', 'vm'], ['conteneur', 'container'], ['proxy', 'proxy'], ['repartiteur', 'loadbal'], ['san', 'san'], ['sauvegarde', 'backup'], ['supervision', 'monitor'], ['ids', 'ids'], ['onduleur', 'ups'], ['baie', 'rack'], ['prise', 'rj45'],
  ['utilisateur', 'user'], ['groupe', 'users'], ['admin', 'admin'], ['support', 'support'], ['site', 'building'], ['service', 'gear'], ['script', 'terminal'], ['antivirus', 'shield'], ['securite', 'lock'], ['certificat', 'key'], ['document', 'doc'],
  ['pare-feu', 'firewall'], ['l3', 'l3switch'], ['switchl3', 'l3switch'], ['ap', 'ap'], ['wifi', 'ap'], ['router', 'router'], ['server', 'server'], ['firewall', 'firewall'], ['printer', 'printer'], ['modem', 'modem'], ['vm', 'vm'],
]
export const typeWord = (k?: string) => TYPE_WORDS.find((q) => q[1] === k)?.[0]

/** types de câble (« trunk » est à part : une fibre ou un agrégat peut aussi en être un) */
export const CABLES: Record<string, string> = { fibre: 'fiber', fiber: 'fiber', vpn: 'vpn', wifi: 'wifi', internet: 'wan', lacp: 'lacp', console: 'console' }
export const CABLE_WORD: Record<string, string> = { fiber: 'fibre', vpn: 'vpn', wifi: 'wifi', wan: 'internet', lacp: 'lacp', console: 'console' }

/** options à valeur : où elle va, ce qui manque quand elle manque, un exemple, et ce qui est accepté */
interface Opt { f: keyof End; what: string; ex: string; ok: (v: string) => string | null; bad?: string }
const vlanOk = (v: string) => (/^\d+$/.test(v) && +v >= 1 && +v <= 4094 ? String(+v) : null), addr = (v: string) => (ipNum(bareIp(v)) == null ? null : bareIp(v)), VL = 'un VLAN va de 1 à 4094'
const IPB = 'une adresse a quatre nombres de 0 à 255'
const OPT: Record<string, Opt> = {
  gw: { f: 'gw', what: 'l\'adresse de la passerelle', ex: 'gw 192.168.10.254', ok: addr, bad: IPB },
  dns: { f: 'dns', what: 'l\'adresse du serveur DNS', ex: 'dns 192.168.10.1,9.9.9.9', ok: (v) => { const L = v.split(/[,;]/).map(bareIp); return L.every((x) => ipNum(x) != null) ? L.join(',') : null }, bad: IPB + ', et plusieurs DNS se séparent par une virgule, sans espace' },
  vlan: { f: 'v', what: 'le numéro du VLAN', ex: 'vlan 10', ok: vlanOk, bad: VL },
  voix: { f: 'voice', what: 'le numéro du VLAN voix', ex: 'vlan 10 voix 20', ok: vlanOk, bad: VL },
  natif: { f: 'native', what: 'le numéro du VLAN natif', ex: 'trunk 10,20 natif 99', ok: vlanOk, bad: VL },
  zone: { f: 'z', what: 'le nom de la zone', ex: 'zone Bureau', ok: (v) => v },
  mac: { f: 'mac', what: 'l\'adresse MAC', ex: 'mac 00:15:5d:01:02:03', ok: (v) => (macHex(v).length === 12 && /^[0-9a-f:.-]+$/i.test(v) ? v : null), bad: 'une adresse MAC a 12 chiffres de 0 à f' },
  os: { f: 'os', what: 'le système', ex: 'os "Windows Server 2022"', ok: (v) => v },
  role: { f: 'role', what: 'le rôle', ex: 'role "AD, DNS"', ok: (v) => v },
  type: { f: 'type', what: 'le type d\'équipement', ex: 'type imprimante', ok: (v) => TYPE_WORDS.find((q) => q[0] === fold(v))?.[1] || null, bad: 'ce type n\'existe pas' },
  port: { f: 'p', what: 'le nom du port', ex: 'port "Ethernet 2"', ok: (v) => v },
  hsrp: { f: 'vip', what: 'l\'adresse partagée', ex: 'hsrp 192.168.10.254', ok: addr, bad: IPB },
  vrrp: { f: 'vip', what: 'l\'adresse partagée', ex: 'vrrp 192.168.10.254', ok: addr, bad: IPB },
  prio: { f: 'vprio', what: 'la priorité', ex: 'prio 110', ok: (v) => (/^\d+$/.test(v) && +v <= 255 ? String(+v) : null), bad: 'une priorité va de 0 à 255' },
  suivi: { f: 'vtrk', what: 'le port à surveiller', ex: 'hsrp 192.168.10.254 prio 110 suivi Gi0/0', ok: (v) => v },
  baisse: { f: 'vdec', what: 'ce que perd la priorité', ex: 'suivi Gi0/0 baisse 30', ok: (v) => (/^\d+$/.test(v) && +v > 0 && +v <= 255 ? String(+v) : null), bad: 'la baisse va de 1 à 255' },
  groupe: { f: 'vgrp', what: 'le numéro du groupe', ex: 'groupe 10', ok: (v) => (/^\d+$/.test(v) && +v <= 4095 ? String(+v) : null), bad: 'un groupe est un nombre' },
}
/** entre guillemets, une adresse mal écrite dans le panneau est gardée telle quelle : c'est « Vérifier » qui la signale */
const RAW: (keyof End)[] = ['gw', 'dns', 'mac', 'vip']
export const rawWord = (f: 'gw' | 'dns' | 'mac' | 'hsrp', s: string) => (OPT[f].ok(s) == null ? quote(s) : s)
const WORDS = [...Object.keys(OPT), ...Object.keys(CABLES), 'dhcp', 'trunk', 'off', 'route', 'via', 'ssid']

// ------------------------------------------------------------------ mots d'une ligne
interface Tok { s: string; q?: true }
class Bad extends Error { constructor(msg: string, readonly ex?: string) { super(msg) } }
/** les mots, les textes entre guillemets, et « > » ; le commentaire s'arrête à la fin de la ligne */
function split(raw: string): Tok[][] {
  const o: Tok[][] = [[]], re = /\s+|"([^"]*)"|«\s*([^»]*?)\s*»|#.*$|(->|→|>)|["«]|(?:(?!->)[^\s"«#>→])+/gy
  let m: RegExpExecArray | null
  while ((m = re.exec(raw))) {
    const x = m[0]
    if (!x.trim() || x[0] === '#') { if (re.lastIndex >= raw.length) break; continue }
    if (m[3] || x === '-') o.push([])
    else if (m[1] != null || m[2] != null) o[o.length - 1].push({ s: (m[1] ?? m[2]).trim(), q: true })
    else if (x === '"' || x === '«') throw new Bad('il manque le guillemet de fin', 'os "Windows 11"')
    else o[o.length - 1].push({ s: x })
    if (re.lastIndex >= raw.length) break
  }
  return o
}
/** plus proche mot connu, pour une faute de frappe */
function near(s: string): string {
  const a = fold(s), d = (x: string, y: string) => {
    const D = Array.from({ length: x.length + 1 }, (_, i) => Array.from({ length: y.length + 1 }, (_v, j) => (i && j ? 0 : i + j)))
    for (let i = 1; i <= x.length; i++) for (let j = 1; j <= y.length; j++) {
      D[i][j] = Math.min(D[i - 1][j] + 1, D[i][j - 1] + 1, D[i - 1][j - 1] + +(x[i - 1] !== y[j - 1]))
      if (i > 1 && j > 1 && x[i - 1] === y[j - 2] && x[i - 2] === y[j - 1]) D[i][j] = Math.min(D[i][j], D[i - 2][j - 2] + 1) // deux lettres inversées
    }
    return D[x.length][y.length]
  }
  const L = WORDS.map((w) => [w, d(a, w)] as const).sort((p, q) => p[1] - q[1])[0]
  return a.length > 2 && L[1] <= (a.length > 4 ? 2 : 1) ? L[0] : ''
}
function list(s: string): string | null {
  const o: string[] = []
  for (const x of s.replace(/;/g, ',').split(',')) {
    const m = /^(\d+)(?:(?:\.\.|-)(\d+))?$/.exec(x), a = m && vlanOk(m[1]), b = m?.[2] ? vlanOk(m[2]) : a
    if (!a || !b || +b < +a) return null
    o.push(m![2] ? `${a}-${b}` : a)
  }
  return o.join(',')
}

// ------------------------------------------------------------------ plages
const MAX = 60
function expand(sd: Tok[][]): Tok[][][] {
  const R: { s: number; i: number; txt: string; at: (k: number) => string; n: number; k: 'nom' | 'adresse' | 'port' }[] = []
  const lone: { s: number; txt: string; k: 'adresse' | 'port' | 'mac' }[] = []
  sd.forEach((T, s) => T.forEach((t, i) => {
    const p = i && !T[i - 1].q ? fold(T[i - 1].s) : '', val = i > 1 && (p in OPT || p === 'trunk')
    // « port 1/0/1..3 » : la plage vaut pour tout nom de port qui finit par un nombre
    if (val && p === 'port') {
      const m = t.q ? null : /^(|.*\D)(\d+)\.\.(\d+)$/.exec(t.s)
      if (!m) { lone.push({ s, txt: t.s, k: 'port' }); return }
      const [, pre, x, y] = m
      if (+y < +x) throw new Bad(`la plage « ${t.s} » va à l'envers`, 'port 1/0/1..3')
      if (+y - +x >= MAX) throw new Bad(`la plage « ${t.s} » est trop longue (${MAX} au plus par ligne)`)
      R.push({ s, i, txt: t.s, at: (n) => pre + (+x + n), n: +y - +x + 1, k: 'port' })
      return
    }
    if (t.q) return
    if (val) { if (p === 'mac') lone.push({ s, txt: t.s, k: 'mac' }); return }
    if (!t.s.includes('..')) { if (i && AD.test(t.s)) lone.push({ s, txt: t.s, k: 'adresse' }); else if (i && PORT.test(t.s)) lone.push({ s, txt: t.s, k: 'port' }); return }
    let m: RegExpExecArray | null, a: number, b: number, at: (k: number) => string, k: 'nom' | 'adresse' | 'port'
    if (!i && (m = /^(.*?)(\d+)\.\.(.*?)(\d+)$/.exec(t.s)) && (!m[3] || fold(m[3]) === fold(m[1]))) { const [, pre, x] = m; a = +x; b = +m[4]; k = 'nom'; at = (n) => pre + String(a + n).padStart(x.length, '0') } else if (i && (m = /^(\d+\.\d+\.\d+\.)(\d+)\.\.(\d+\.\d+\.\d+\.)?(\d+)(\/\d+)?$/.exec(t.s))) {
      const [, pre, , , , end] = m
      if (m[3] && m[3] !== pre) throw new Bad(`la plage « ${t.s} » change de réseau en route`, `${pre}10..15/24`)
      a = +m[2]; b = +m[4]; k = 'adresse'; at = (n) => pre + (a + n) + (end || '')
      if (b > 255) throw new Bad(`« ${t.s} » dépasse 255`, `${pre}10..15/24`)
    } else if (i && (m = /^(.*\D)(\d+)\.\.(.*\D)?(\d+)$/.exec(t.s)) && PORT.test(m[1] + m[2]) && (!m[3] || portName(m[3]).toLowerCase() === portName(m[1]).toLowerCase())) { const pre = m[1]; a = +m[2]; b = +m[4]; k = 'port'; at = (n) => pre + (a + n) } else throw new Bad(`je ne comprends pas la plage « ${t.s} »`, i ? 'Fa0/5..10 ou 192.168.10.10..15/24' : 'PC-10..15')
    if (b < a) throw new Bad(`la plage « ${t.s} » va à l'envers`, 'PC-10..15')
    if (b - a >= MAX) throw new Bad(`la plage « ${t.s} » est trop longue (${MAX} au plus par ligne)`)
    R.push({ s, i, txt: t.s, at: at!, n: b - a + 1, k: k! })
  }))
  if (!R.length) return [sd]
  const [r0] = R, odd = R.find((r) => r.n !== r0.n)
  if (odd) throw new Bad(`${r0.txt} en compte ${r0.n}, mais ${odd.txt} en compte ${odd.n} : il en faut autant`)
  if (r0.n > 1) for (const l of lone) {
    const named = R.some((r) => r.s === l.s && r.k === 'nom')
    if (l.k === 'port' && !named) throw new Bad(`le port ${l.txt} ne peut pas recevoir ${r0.n} câbles`, l.txt.replace(/(\d+)$/, (d) => `${d}..${+d + r0.n - 1}`))
    if (l.k === 'adresse' && (named || R.some((r) => r.s === l.s))) throw new Bad(`l'adresse ${l.txt} ne peut pas servir ${r0.n} fois`, l.txt.replace(/(\d+)(\/\d+)?$/, (_x, d, e) => `${d}..${+d + r0.n - 1}${e || ''}`))
    if (l.k === 'mac' && named) throw new Bad(`l'adresse MAC ${l.txt} ne peut pas servir ${r0.n} fois`)
  }
  return Array.from({ length: r0.n }, (_, k) => sd.map((T, s) => T.map((t, i) => { const r = R.find((x) => x.s === s && x.i === i); return r ? { s: r.at(k) } : t })))
}

// ------------------------------------------------------------------ une ligne
function side(T: Tok[], cable = false): End {
  const w = [...T], h = w.shift()
  if (!h) throw new Bad('il manque un équipement', 'PC-01 > SW1')
  if (!h.q && !/^[\p{L}_]/u.test(h.s)) throw new Bad(`« ${h.s} » n'est pas un nom d'équipement : il commence par une lettre, ou va entre guillemets`, 'PC-01 192.168.10.11/24 > SW1')
  const o: End = { n: h.s }
  const set = (f: keyof End, v: string, what: string) => { if (o[f] != null && o[f] !== v) throw new Bad(`${what} est écrit deux fois du même côté`); o[f] = v }
  // « os Debian 13 » : le mot qui précède est le début d'un texte écrit sans guillemets
  let open = ''
  while (w.length) {
    const t = w.shift()!, x = t.s, k = fold(x), text = open
    open = ''
    if (t.q) throw new Bad(`que veut dire « ${x} » ? Il faut un mot devant`, `role "${x}"`)
    if (AD.test(x)) {
      const [a, b] = x.split('/')
      if (ipNum(a) == null || (b && +b > 32)) throw new Bad(`« ${x} » n'est pas une adresse valide : ${IPB}`, '192.168.10.11/24')
      if (o.ip && !o.ip.includes('/') && !b && maskBits(a) != null && a.startsWith('255.')) { o.ip += '/' + maskBits(a); continue } // « 192.168.1.10 255.255.255.0 »
      if (o.ip) throw new Bad(`deux adresses du même côté (${o.ip} et ${x}) : une ligne par carte réseau`, `${o.n} eth1 ${x}`)
      o.ip = x
    } else if (/^\/\d{1,2}$/.test(x) && o.ip && !o.ip.includes('/') && maskBits(x) != null) o.ip += x
    else if (k in OPT && w[0]) {
      const q = OPT[k], v = w.shift()!, r = v.s ? q.ok(v.s) ?? (v.q && RAW.includes(q.f) ? v.s : null) : null
      if (r == null) {
        if (!v.q && (fold(v.s) in OPT || fold(v.s) === 'dhcp')) throw new Bad(`il manque ${q.what} après « ${x} »`, q.ex)
        throw new Bad(`« ${v.s} » ne va pas après « ${x} »${q.bad ? ' : ' + q.bad : ''}`, k === 'type' ? 'type ' + TYPE_WORDS.slice(0, 10).map((z) => z[0]).join(', type ') : q.ex)
      }
      if (k === 'hsrp' || k === 'vrrp') set('vr', k, 'La passerelle de secours')
      set(q.f, q.f === 'p' || q.f === 'vtrk' ? portName(r) : r, `« ${x} »`)
      if (!v.q && ['os', 'role', 'zone'].includes(k)) open = `${k} "${v.s} `
    } else if (k in OPT) throw new Bad(`il manque ${OPT[k].what} après « ${x} »`, OPT[k].ex)
    else if (k === 'dhcp') o.dhcp = '1'
    else if (k === 'off') o.off = '1'
    else if (k === 'trunk') {
      o.tr = '1'
      const n = w[0]
      if (n && !n.q && fold(n.s) === 'tous') w.shift()
      else if (n && !n.q && /^\d/.test(n.s) && !AD.test(n.s)) {
        const L = list(n.s)
        if (!L) throw new Bad(`« ${n.s} » n'est pas une liste de VLAN : des virgules, sans espace, et « .. » pour une plage`, 'trunk 10,20,30..35')
        o.tv = L; w.shift()
      }
    } else if (k in CABLES) { set('t', CABLES[k], 'Le type de câble'); if (k === 'lacp' && /^\d+$/.test(w[0]?.s || '')) o.lag = w.shift()!.s } else if (PORT.test(x)) {
      const m = cable && /^vlan(\d+)$/i.exec(x)
      if (m) throw new Bad(`« ${x} » est l'interface d'administration, pas un port : pour le VLAN du câble, mets un espace`, 'vlan ' + m[1])
      set('p', portName(x), 'Le port')
    } else if (k === 'route' || k === 'ssid') throw new Bad(`« ${x} » s'écrit juste après l'équipement, sur sa propre ligne`, k === 'route' ? 'R1 route 192.168.20.0/24 via 10.0.0.2' : 'AP1 ssid Bureau vlan 10')
    else {
      const ty = TYPE_WORDS.find((q) => q[0] === k), n = near(x)
      if (ty && !n) throw new Bad(`« ${x} » est un type d'équipement : il faut « type » devant`, `${o.n} type ${ty[0]}`)
      if (/^\d+(\.\d+){1,4}(\/\d*)?$/.test(x)) throw new Bad(`« ${x} » n'est pas une adresse valide : ${IPB}`, '192.168.10.11/24')
      if (n) throw new Bad(`je ne connais pas « ${x} ». Tu voulais écrire « ${n} » ?`, OPT[n]?.ex)
      throw new Bad(`je ne comprends pas « ${x} ». Un texte avec des espaces va entre guillemets`, text ? `${text}${x}"` : `role "${x}…"`)
    }
  }
  if (o.vdec && !o.vtrk) throw new Bad('« baisse » va avec « suivi »', 'suivi Gi0/0 baisse 30')
  if ((o.vprio || o.vgrp || o.vtrk) && !o.vip) throw new Bad(`« ${o.vprio ? 'prio' : o.vgrp ? 'groupe' : 'suivi'} » va avec une passerelle de secours`, 'hsrp 192.168.10.254 prio 110')
  return o
}

const NET_EX = 'vlan 10 Compta 192.168.10.0/24'
function line(i: number, raw: string): Item[] {
  const sd = split(raw)
  if (sd.length === 1 && !sd[0].length) return []
  const T = sd[0], k = T[0] && !T[0].q ? fold(T[0].s) : '', k1 = T[1] && !T[1].q ? fold(T[1].s) : ''
  if (k === 'vlan' || k === 'zone') {
    if (sd.length > 1) throw new Bad(`une ligne « ${k} » décrit un réseau, pas un câble`, NET_EX)
    const id = T[1]
    if (!id) throw new Bad(k === 'vlan' ? 'il manque le numéro du VLAN' : 'il manque le nom de la zone', k === 'vlan' ? NET_EX : 'zone Bureau 192.168.1.0/24')
    if (k === 'vlan' && !vlanOk(id.s)) throw new Bad(`« ${id.s} » n'est pas un numéro de VLAN : ${VL}`, NET_EX)
    const w = T.slice(2), j = w.findIndex((q) => !q.q && /^\d+\.\d+\.\d+\.\d+/.test(q.s)), net = j >= 0 ? w.splice(j, 1)[0].s : ''
    if (net && (!net.includes('/') || !AD.test(net) || !netParse(net))) throw new Bad(`« ${net} » n'est pas un réseau${net.includes('/') ? '' : ' : il manque sa taille, comme /24'}`, NET_EX)
    if (k === 'zone' && !id.q && AD.test(id.s)) throw new Bad('il manque le nom de la zone', 'zone Bureau 192.168.1.0/24')
    // le nom d'un VLAN peut avoir des espaces, pas des réglages : la passerelle se dit sur les machines, ou sur le routeur
    const x = w.findIndex((q, i) => !q.q && (AD.test(q.s) || (fold(q.s) in OPT && !!w[i + 1] && AD.test(w[i + 1].s)))), odd = w[x]
    if (odd) throw new Bad(`« ${odd.s}${AD.test(odd.s) ? '' : ' ' + w[x + 1].s} » ne va pas sur une ligne « ${k} » : la passerelle et les DNS s'écrivent sur les machines`, 'PC-01 192.168.10.11/24 gw 192.168.10.254')
    return [k === 'vlan' ? { k: 'zone', line: i, v: vlanOk(id.s)!, label: w.map((q) => q.s).join(' '), net } : { k: 'zone', line: i, name: [id, ...w].map((q) => q.s).join(' '), net }]
  }
  if (k1 === 'route') {
    const ex = `${T[0].s} route 192.168.20.0/24 via 10.0.0.2`
    if (sd.length > 1) throw new Bad('une route s\'écrit avec « via », sans « > »', ex)
    const q = T[2] && netParse(T[2].s), via = T[4]?.s
    if (!T[2]) throw new Bad('il manque le réseau à joindre', ex)
    if (!q || !T[2].s.includes('/')) throw new Bad(`« ${T[2].s} » n'est pas un réseau${T[2].s.includes('/') ? '' : ' : il manque sa taille, comme /24'}`, ex)
    if (!T[3] || fold(T[3].s) !== 'via' || !via) throw new Bad('il manque « via » et l\'adresse du routeur suivant', ex)
    if (ipNum(via) == null) throw new Bad(`« ${via} » n'est pas une adresse : ${IPB}`, ex)
    if (T.length > 5) throw new Bad(`« ${T[5].s} » est de trop : une route par ligne`, ex)
    return expand([[T[0]]]).map(([[h]]) => { side([h]); return { k: 'route', line: i, n: h.s, net: netText(q.net, q.bits), via } })
  }
  if (k1 === 'ssid') {
    const ex = `${T[0].s} ssid "Wifi Invités" vlan 30`
    if (sd.length > 1) throw new Bad('un réseau Wi-Fi s\'écrit sur sa propre ligne, sans « > »', ex)
    if (!T[2]?.s) throw new Bad('il manque le nom du réseau Wi-Fi', ex)
    if (T[3] && (T[3].q || fold(T[3].s) !== 'vlan')) throw new Bad(`je ne comprends pas « ${T[3].s} ». Un nom avec des espaces va entre guillemets`, ex)
    const v = T[4] && vlanOk(T[4].s)
    if (T[3] && !v) throw new Bad(T[4] ? `« ${T[4].s} » n'est pas un numéro de VLAN` : 'il manque le numéro du VLAN', ex)
    if (T.length > 5) throw new Bad(`« ${T[5].s} » est de trop`, ex)
    return expand([[T[0]]]).map(([[h]]) => { side([h]); return { k: 'ssid', line: i, n: h.s, name: T[2].s, ...(v ? { vlan: v } : {}) } })
  }
  if (sd.length > 2) throw new Bad('un seul « > » par ligne : un câble a deux bouts', 'PC-01 > SW1')
  if (sd.length === 2 && !sd[1].length) throw new Bad('il manque l\'équipement d\'arrivée', 'PC-01 > SW1')
  return expand(sd).map((L) => ({ k: 'eq', line: i, a: side(L[0], !!L[1]), ...(L[1] ? { b: side(L[1], true) } : {}) }))
}

export interface Parsed { items: Item[]; errors: TextError[]; /** noms présents sur les lignes en erreur : ces équipements ne doivent pas disparaître */ hurt: string[] }
export function parse(text: string): Parsed {
  const o: Parsed = { items: [], errors: [], hurt: [] }
  text.split('\n').forEach((raw, i) => {
    try { o.items.push(...line(i, raw)) } catch (e) {
      if (!(e instanceof Bad)) throw e
      o.errors.push({ line: i, msg: e.message, ex: e.ex })
      for (const s of raw.replace(/#.*/, '').split(/->|→|>|\s-\s/)) {
        const n = /^\s*(?:"([^"]*)"|«\s*([^»]*?)\s*»|(\S+))/.exec(s), h = n && (n[1] ?? n[2] ?? n[3]), r = h && /^(.*?)(\d+)\.\.\D*(\d+)$/.exec(h)
        if (r) for (let k = +r[2]; k <= Math.min(+r[3], +r[2] + MAX); k++) o.hurt.push(r[1] + String(k).padStart(r[2].length, '0'))
        else if (h) o.hurt.push(h)
      }
    }
  })
  return o
}

/** écrit un mot ou, s'il le faut, un texte entre guillemets */
export const quote = (s: string) => `"${s.replace(/"/g, '\'').replace(/\s+/g, ' ').trim()}"`
export const nameWord = (s: string) => (/^[\p{L}_][^\s"«»#>→]*$/u.test(s) && !/\.\.|->/.test(s) && !/^(vlan|zone)$/i.test(s) ? s : quote(s))
export const valueWord = (s: string) => (/^[^\s"«»#>→]+$/.test(s) && !s.includes('->') && !(fold(s) in OPT) && fold(s) !== 'dhcp' && s !== '-' ? s : quote(s))
/** l'adresse écrite pour un masque lisible */
export const cidrText = (ip: string, mask?: string) => ip.trim() + (maskBits(mask) == null ? '' : '/' + maskBits(mask))

/**
 * Le texte `s` refait par Trame, avec les commentaires (et les lignes pas comprises) de l'ancien texte : chacun à côté
 * de ce dont il parlait, ceux du début au début.
 */
export function withNotes(old: string, s: string): string {
  const out = s ? s.split('\n') : [], up = new Map<number, string[]>(), tail = new Map<number, string[]>(), top: string[] = [], end: string[] = []
  const bad = new Set(parse(old).errors.map((e) => e.line)), low = (x: string) => x.toLowerCase()
  const about = (l: string) => parse(l).items.map((it) => (it.k === 'zone' ? { k: 'zone', n: it.v ? 'v' + it.v : 'z' + low(it.name || '') } : { k: it.k === 'eq' && it.b ? 'cable' : it.k, n: low(it.k === 'eq' ? it.a.n : it.n) }))
  const mine = out.map(about), find = (l: string) => {
    for (const same of [true, false]) for (const a of about(l)) { const i = mine.findIndex((L) => L.some((b) => b.n === a.n && (!same || b.k === a.k))); if (i >= 0) return i }
    return -1
  }
  let wait: string[] = [], first = true
  old.split('\n').forEach((l, i) => {
    if (!l.trim()) return
    if (/^\s*#/.test(l) || bad.has(i)) { wait.push(l); return }
    const at = find(l), note = /^(?:"[^"]*"|«[^»]*»|[^"«#])*(#.*)$/.exec(l)?.[1]
    if (wait.length) { if (first) top.push(...wait); else if (at < 0) end.push(...wait); else up.set(at, [...(up.get(at) || []), ...wait]) }
    if (note) { if (at < 0) end.push(note); else tail.set(at, [...(tail.get(at) || []), note]) }
    wait = []; first = false
  })
  if (first) top.push(...wait); else end.push(...wait)
  const body = out.flatMap((l, i) => [...(up.get(i) || []), tail.has(i) ? `${l} ${tail.get(i)!.join(' ')}` : l])
  return [...top, ...(top.length && body.length ? [''] : []), ...body, ...end].join('\n')
}
/** un exemple posé à côté d'un texte : un équipement du même nom qui y a une autre adresse ou une autre passerelle prend un nom libre, au lieu d'être changé */
export function beside(text: string, sample: string): { text: string; renamed: [string, string][] } {
  const ends = (s: string) => parse(s).items.flatMap((it) => (it.k === 'eq' ? [it.a, ...(it.b ? [it.b] : [])] : []))
  const card = (e: End) => e.ip?.split('/')[0] || (e.dhcp ? 'dhcp' : ''), E = ends(text), S = ends(sample), used = new Set([...E, ...S].map((e) => fold(e.n))), renamed: [string, string][] = []
  // le même nom, avec une autre adresse sur cette carte (ou sur n'importe laquelle, si l'exemple n'en nomme pas) ou une autre passerelle
  const clash = (e: End) => {
    const X = E.filter((x) => fold(x.n) === fold(e.n)), on = X.filter((x) => card(x) && (!e.p || fold(portName(e.p)) === fold(portName(x.p || ''))))
    return (!!card(e) && on.length > 0 && !on.some((x) => card(x) === card(e))) || X.some((x) => !!e.gw && !!x.gw && e.gw !== x.gw)
  }
  // « PC-10..15 » : toute la plage prend d'autres numéros
  const runs = [...new Set(sample.match(/(?<=^|[\s>])[^\s>".]*\d+\.\.\d+(?=\s|$)/gm) || [])].flatMap((w) => { const m = /^(.*?)(\d+)\.\.(\d+)$/.exec(w)!; return m[1] && !PORT.test(m[1] + m[2]) ? [{ w, pre: m[1], a: +m[2], b: +m[3], pad: m[2].length }] : [] })
  const swap = (from: string, to: string) => { const at = new RegExp(`(^|[\\s>])${from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=\\s|$)`, 'gm'), out = sample.replace(at, `$1${to}`), ok = out !== sample; sample = out; if (ok) renamed.push([from, to]); return ok }
  for (const n of new Set(S.filter(clash).map((e) => e.n))) {
    const r = runs.find((q) => fold(n).startsWith(fold(q.pre)) && /^\d+$/.test(n.slice(q.pre.length)) && +n.slice(q.pre.length) >= q.a && +n.slice(q.pre.length) <= q.b)
    if (r) {
      if (renamed.some(([w]) => w === r.w)) continue
      const num = (i: number) => String(i).padStart(r.pad, '0')
      let i = r.b + 1
      while (Array.from({ length: r.b - r.a + 1 }, (_x, k) => fold(r.pre + num(i + k))).some((x) => used.has(x))) i++
      for (let k = 0; k <= r.b - r.a; k++) used.add(fold(r.pre + num(i + k)))
      swap(r.w, `${r.pre}${num(i)}..${num(i + r.b - r.a)}`)
      continue
    }
    const m = /^(.*?)(\d*)$/.exec(n)!, name = () => m[1] + (m[2] ? '' : '-') + String(i).padStart(m[2].length, '0')
    let i = +(m[2] || 1) + 1
    while (used.has(fold(name()))) i++
    if (swap(n, name())) used.add(fold(name()))
  }
  return { text: sample, renamed }
}
