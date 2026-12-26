/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Relit à part les configurations produites (Cisco IOS, Debian, Windows) et suit les trames et les paquets, saut par saut.
 * Ne reprend rien de la simulation de Trame : un essai peut donc comparer les deux.
 */
import { genConfig, defaultTarget } from '../src/drawing/net/config'
const num = (s: string) => s.split('.').reduce((a, x) => a * 256 + +x, 0)
const range = (s: string) =>
  new Set(
    s.split(',').flatMap((p) => {
      const [a, b] = p.split('-').map(Number)
      return Array.from({ length: (b || a) - a + 1 }, (_, i) => a + i)
    }),
  )
export const canon = (s: string) =>
  s
    .toLowerCase()
    .replace(/^fastethernet/, 'fa')
    .replace(/^gigabitethernet/, 'gi')
    .replace(/^tengigabitethernet/, 'te')
    .replace(/^port-channel/, 'po')
    .replace(/\s/g, '')
const mk = (b: number) => (b ? (0xffffffff << (32 - b)) >>> 0 : 0)
interface P {
  n: string
  mode?: string
  acc: number
  nat: number
  voice?: number
  all?: Set<number>
  ip?: number
  mask?: number
  dhcp?: boolean
  tag?: number
  ch?: string
  l3?: boolean
  shut?: boolean
  vip?: number[]
}
interface Dev {
  n: string
  sw: boolean
  host: boolean
  I: Map<string, P>
  vl: Set<number>
  R: [number, number, number][]
  gw?: number
  l3: boolean
  cards?: (iface: string) => { ports: string[]; tag: number }
  brs?: string[]
}
export function ios(n: string, t: string, sw: boolean): Dev {
  const I = new Map<string, P>(),
    vl = new Set([1]),
    R: [number, number, number][] = []
  let c: P | undefined,
    gw: number | undefined,
    l3 = !sw
  for (const l of t.split('\n')) {
    let m
    if (/^interface /.test(l)) {
      const k = canon(l.slice(10))
      c = I.get(k) || { n: k, acc: 1, nat: 1 }
      I.set(k, c)
    } else if ((m = /^vlan ([\d,-]+)$/.exec(l))) {
      c = undefined
      for (const v of range(m[1])) vl.add(v)
    } else if (/^ip routing/.test(l)) l3 = true
    else if ((m = /^ip route (\S+) (\S+) (\S+)/.exec(l))) R.push([num(m[1]), num(m[2]), num(m[3])])
    else if ((m = /^ip default-gateway (\S+)/.exec(l))) gw = num(m[1])
    else if (c && l[0] === ' ') {
      const x = l.trim()
      if ((m = /^switchport mode (\S+)/.exec(x))) c.mode = m[1]
      else if ((m = /^switchport access vlan (\d+)/.exec(x))) c.acc = +m[1]
      else if ((m = /^switchport voice vlan (\d+)/.exec(x))) c.voice = +m[1]
      else if ((m = /^switchport trunk allowed vlan (.+)/.exec(x))) c.all = range(m[1])
      else if ((m = /^switchport trunk native vlan (\d+)/.exec(x))) c.nat = +m[1]
      else if (x === 'no switchport') c.l3 = true
      else if (x === 'ip address dhcp') c.dhcp = true
      else if ((m = /^ip address (\d\S+) (\S+)/.exec(x))) {
        c.ip = num(m[1])
        c.mask = num(m[2])
      } else if ((m = /^encapsulation dot1Q (\d+)( native)?/.exec(x))) c.tag = m[2] ? 0 : +m[1]
      else if ((m = /^channel-group (\d+) mode active/.exec(x))) c.ch = m[1]
      else if (x === 'shutdown') c.shut = true
      else if ((m = /^(?:standby|vrrp) (\d+) ip (\S+)/.exec(x))) c.vip = [...(c.vip || []), num(m[2])]
    }
  }
  return { n, sw, host: false, I, vl, R, gw, l3 }
}
export function deb(n: string, t: string): Dev {
  const I = new Map<string, P>(),
    S = new Map<string, any>()
  let c: any, gw: number | undefined
  const R: [number, number, number][] = [],
    auto = new Set<string>()
  for (const l of t.split('\n')) {
    let m
    if ((m = /^auto (\S+)/.exec(l))) auto.add(m[1])
    else if ((m = /^iface (\S+) inet (\S+)/.exec(l))) {
      c = S.get(m[1]) || { how: m[2] }
      S.set(m[1], c)
    } else if (c && (m = /^\s+address (\S+)\/(\d+)/.exec(l))) {
      const [, a, b] = m
      const nm = [...S].find((q) => q[1] === c)![0]
      if (nm !== 'lo') I.set(nm, { n: nm, acc: 1, nat: 1, ip: num(a), mask: mk(+b), shut: !auto.has(nm) })
    } else if (c && (m = /^\s+gateway (\S+)/.exec(l))) gw = num(m[1])
    else if (c && (m = /^\s+(bridge-ports|bond-slaves) (.+)/.exec(l))) c.kids = m[2].split(' ').filter((x: string) => x !== 'none')
    else if ((m = /ip route add (\S+)\/(\d+) via (\S+)/.exec(l))) R.push([num(m[1]), mk(+m[2]), num(m[3])])
  }
  const cards = (i: string): { ports: string[]; tag: number } => {
    const m = /^(.+)\.(\d+)$/.exec(i),
      b = m ? m[1] : i,
      k = S.get(b)?.kids
    return { ports: (k ? k.flatMap((x: string) => cards(x).ports) : [b]).map(canon), tag: m ? +m[2] : 0 }
  }
  return { n, sw: false, host: true, I, vl: new Set(), R, gw, l3: false, cards }
}
export function win(n: string, t: string): Dev {
  const I = new Map<string, P>()
  let gw: number | undefined,
    tag = 0
  const T = new Map<string, number>()
  for (const l of t.split('\n')) {
    let m
    if ((m = /-VlanId (\d+)/i.exec(l))) tag = +m[1]
    if ((m = /New-NetIPAddress -InterfaceAlias "(.+?)" -IPAddress (\S+) -PrefixLength (\d+)(?: -DefaultGateway (\S+))?/.exec(l))) {
      I.set(canon(m[1]), { n: canon(m[1]), acc: 1, nat: 1, ip: num(m[2]), mask: mk(+m[3]) })
      T.set(canon(m[1]), tag)
      tag = 0
      if (m[4]) gw = num(m[4])
    }
  }
  return { n, sw: false, host: true, I, vl: new Set(), R: [], gw, l3: false, cards: (i) => ({ ports: ['*'], tag: T.get(i) || 0 }) }
}

export class Net {
  D = new Map<string, Dev>()
  L: { a: [string, string]; b: [string, string]; cut?: boolean }[] = []
  err: string[] = []
  conf = new Map<string, string>()
  constructor(public d: any) {
    const st = d.els.filter((e: any) => e.t === 'stamp'),
      id = new Map<string, any>(st.map((e: any) => [e.id, e]))
    for (const e of st) {
      const n = e.p?.name
      if (!n || ['globe', 'cloud', 'isp'].includes(e.k)) continue
      const T = defaultTarget(e),
        c = genConfig(d, e, T)
      this.conf.set(n, c)
      this.D.set(n, T === 'cisco' ? ios(n, c, /switch/.test(e.k)) : T === 'debian' ? deb(n, c) : win(n, c))
      ;(this.D.get(n) as any).k = e.k
    }
    for (const c of d.els)
      if (c.a1 && c.a2 && id.get(c.a1) && id.get(c.a2) && !['console', 'power'].includes(c.cb || '')) {
        const e = (i: string, f: string): [string, string] => {
          const n = id.get(i)
          return [n.p?.name || '?', canon(n.ifs?.find((x: any) => x.id === f)?.name || '*')]
        }
        this.L.push({ a: e(c.a1, c.i1), b: e(c.a2, c.i2) })
      }
    // un téléphone apprend le VLAN voix de son port et étiquette ses trames
    for (const [n, D] of this.D)
      if ((D as any).k === 'ipphone') {
        const l = this.L.find((x) => x.a[0] === n || x.b[0] === n),
          o = l && (l.a[0] === n ? l.b : l.a),
          v = o && this.D.get(o[0])?.I.get(o[1])?.voice
        if (v) D.cards = () => ({ ports: ['*'], tag: v })
      }
    for (const [n, D] of this.D)
      if (D.sw) {
        const G = new Map<string, P[]>()
        for (const p of D.I.values()) if (p.ch) G.set(p.ch, [...(G.get(p.ch) || []), p])
        for (const [k, M] of G) {
          const po = D.I.get('po' + k),
            sig = (p: P) => [p.mode, p.acc, p.nat, p.all && [...p.all]].join()
          if (!po || M.some((p) => sig(p) !== sig(po))) this.err.push(`${n} Po${k} mal formé`)
          const V = new Set(
            M.map((p) => {
              const l = this.L.find((l) => [l.a, l.b].some((x) => x[0] === n && x[1] === p.n))
              return l && (l.a[0] === n ? l.b[0] : l.a[0])
            }),
          )
          V.delete(undefined)
          if (V.size > 1) this.err.push(`${n} Po${k} vers plusieurs voisins`)
        }
      }
  }
  /** VLAN d'une machine derrière une borne ou un hyperviseur, d'après le nom de sa zone */
  vlanOf(n: string): number {
    const e = this.d.els.find((x: any) => x.p?.name === n)
    return +(/vlan\s*(\d+)/i.exec(this.d.els.find((z: any) => z.id === e?.zn)?.lb || '')?.[1] || 1)
  }
  /** trame émise par n sur un port, avec une étiquette : qui la reçoit, en couche 3 ? */
  flood(from: string, port: string, tag: number, self = -1): { d: string; i: P }[] {
    const H: { d: string; i: P }[] = [],
      seen = new Set<string>()
    const out = (n: string, p: string, t: number) => {
      for (const l of this.L)
        if (!l.cut)
          for (const [me, ot] of [
            [l.a, l.b],
            [l.b, l.a],
          ] as const)
            if (me[0] === n && (me[1] === p || p === '*' || (me[1] === '*' && (p === 'sans nom' || this.D.get(n)?.host)))) into(ot[0], ot[1], t, n)
    }
    const relay = (n: string, v: number, but: string) => {
      const D = this.D.get(n)!
      if (seen.has(n + v) || !D.vl.has(v)) return
      seen.add(n + v)
      const svi = D.I.get('vlan' + v)
      if (svi && !svi.shut) H.push({ d: n, i: svi })
      const ports = new Set(
        this.L.flatMap((l) => [l.a, l.b])
          .filter((x) => x[0] === n && x[1] !== but)
          .map((x) => x[1]),
      )
      for (const q of ports) {
        const p = D.I.get(q)
        if (!p || p.shut || p.l3) continue
        if (p.mode === 'trunk') {
          if (p.all && !p.all.has(v)) continue
          out(n, q, v === p.nat ? 0 : v)
        } else if (p.acc === v) out(n, q, 0)
        else if (p.voice === v) out(n, q, v)
      }
    }
    /** borne et hyperviseur : chaque machine reliée dessus est dans son VLAN, étiqueté vers le switch si le port est un trunk */
    const air = (n: string, t: number, by: string) => {
      const L = this.L.filter((l) => !l.cut && (l.a[0] === n || l.b[0] === n)).map((l) => (l.a[0] === n ? l.b : l.a)),
        sw = (x: [string, string]) => (this.D.get(x[0])?.sw ? this.D.get(x[0])!.I.get(x[1]) : undefined)
      const src = L.find((x) => x[0] === by)
      if (!src) return
      const p = sw(src),
        v = p ? t || (p.mode === 'trunk' ? p.nat : p.acc) : this.vlanOf(by)
      if (seen.has(n + '~' + v)) return
      seen.add(n + '~' + v)
      for (const x of L) {
        if (x[0] === by) continue
        const q = sw(x)
        if (q) into(x[0], x[1], q.mode === 'trunk' && v !== q.nat ? v : 0, n)
        else if (this.vlanOf(x[0]) === v) into(x[0], x[1], 0, n)
      }
    }
    const into = (n: string, pn: string, t: number, by: string) => {
      const D = this.D.get(n)
      if (!D) return
      if (['ap', 'vm'].includes((D as any).k) && by) air(n, t, by)
      if (D.host) {
        for (const i of D.I.values()) {
          const c = D.cards!(i.n)
          if (!i.shut && c.tag === t && (c.ports.includes(pn) || c.ports.includes('*') || pn === '*')) H.push({ d: n, i })
        }
        const K = (D as any).k
        if (['ipphone', 'modem'].includes(K) && !seen.has(n + '/' + t)) {
          seen.add(n + '/' + t)
          for (const l of this.L)
            for (const [me, ot] of [
              [l.a, l.b],
              [l.b, l.a],
            ] as const)
              if (me[0] === n && !(me[1] === pn)) into(ot[0], ot[1], t, n)
        }
        return
      }
      if (!D.sw) {
        if (pn === '*') {
          for (const i of D.I.values())
            if (
              !i.shut &&
              i.ip != null &&
              (i.tag || 0) === t &&
              !this.L.some((l) => [l.a, l.b].some((x) => x[0] === n && x[1] === i.n.replace(/\.\d+$/, '')))
            )
              H.push({ d: n, i })
          return
        }
        const p = D.I.get(pn),
          base = p?.ch ? 'po' + p.ch : pn
        if (p?.shut) return
        for (const i of D.I.values())
          if (!i.shut && ((i.n === base && !t && !i.tag) || (i.n.startsWith(base + '.') && (i.tag || 0) === t))) H.push({ d: n, i })
        if ((D as any).k === 'ap') {
          const b = D.I.get('bvi1')
          if (b && !t) H.push({ d: n, i: b })
        }
        return
      }
      const p = D.I.get(pn)
      if (!p || p.shut) return
      if (p.l3) {
        if (!t) H.push({ d: n, i: p })
        return
      }
      const v = p.mode === 'trunk' ? t || p.nat : t ? (p.voice === t ? t : -1) : p.acc
      if (v < 0 || (p.mode === 'trunk' && p.all && !p.all.has(v))) return
      relay(n, v, pn)
    }
    const D = this.D.get(from)!
    if (D.sw && self > 0) relay(from, self, '')
    else out(from, port, tag)
    return H.filter((h) => h.d !== from)
  }
  /** voisins de couche 2 d'une interface de couche 3 (par chaque carte ; `all` : il faut les joindre par toutes) */
  near(n: string, i: P, all = false): { d: string; i: P }[] {
    const D = this.D.get(n)!
    if (D.host) {
      const c = D.cards!(i.n),
        L = c.ports.map((p) => this.flood(n, p, c.tag))
      return all ? L[0]?.filter((h) => L.every((M) => M.some((x) => x.i === h.i))) || [] : L.flat()
    }
    if (D.sw) return /^vlan/.test(i.n) ? this.flood(n, '', 0, +i.n.slice(4)) : this.flood(n, i.n, 0)
    const m = /^(.+)\.(\d+)$/.exec(i.n),
      b = m ? m[1] : i.n,
      po = /^po(\d+)$/.exec(b)?.[1],
      ports = po
        ? [...D.I.values()].filter((x) => x.ch === po).map((x) => x.n)
        : [this.L.some((l) => [l.a, l.b].some((x) => x[0] === n && x[1] === b)) ? b : 'sans nom']
    return ports.flatMap((p) => this.flood(n, p, i.tag || 0))
  }
  /** route puis ARP, saut par saut. '' : arrivé */
  go(n: string, dst: number, ttl = 8): string {
    const D = this.D.get(n)!
    if ([...D.I.values()].some((i) => i.ip === dst || i.vip?.includes(dst))) return ''
    if (!ttl) return 'boucle'
    if (ttl < 8 && !D.l3) return n + ' ne route pas'
    const up = [...D.I.values()].filter((i) => i.ip != null && !i.shut),
      on = (a: number) => up.filter((i) => (i.ip! & i.mask!) >>> 0 === (a & i.mask!) >>> 0).sort((x, y) => y.mask! - x.mask!)[0]
    let hop = dst,
      i = on(dst)
    if (!i) {
      const r = D.R.filter((q) => (dst & q[1]) >>> 0 === q[0]).sort((x, y) => y[1] - x[1])[0],
        g = r ? r[2] : D.gw
      if (g == null) return n + ' sans route'
      hop = g
      i = on(g)
      if (!i) return n + ' : passerelle hors réseau'
    }
    const h = this.near(n, i).find((x) => (x.i.ip === hop || x.i.vip?.includes(hop)) && x.i !== i)
    if (!h) return `${n} ne trouve pas ${[24, 16, 8, 0].map((k) => (hop >>> k) & 255).join('.')} par ${i.n}`
    return this.go(h.d, dst, ttl - 1)
  }
  ip(n: string) {
    return [...(this.D.get(n)?.I.values() || [])].find((i) => i.ip != null)?.ip
  }
  ping(a: string, b: string): string {
    const x = this.ip(a),
      y = this.ip(b)
    if (x == null || y == null) return '?'
    return this.go(a, y) || (this.go(b, x) && 'retour : ' + this.go(b, x))
  }
  /** tout ce qui devrait marcher dans un réseau ordinaire */
  fautes(): string[] {
    const W = [...this.err],
      g = (n: string) => this.D.get(n)!
    const H = [...this.D.keys()].filter((n) => this.ip(n) != null && g(n).host)
    for (const n of H)
      for (const i of g(n).I.values()) {
        if (i.ip == null) continue
        const gw = g(n).gw
        if (gw != null && (gw & i.mask!) >>> 0 === (i.ip & i.mask!) >>> 0 && !this.near(n, i).some((h) => h.i.ip === gw || h.i.vip?.includes(gw)))
          W.push(`${n} sans passerelle`)
      }
    for (const a of H)
      for (const b of H)
        if (a < b) {
          const r = this.ping(a, b)
          if (r && r !== '?') W.push(`${a} -> ${b} : ${r}`)
        }
    for (const [n, D] of this.D)
      if (D.sw && !D.l3)
        for (const i of D.I.values())
          if (i.ip != null && D.gw != null && !this.near(n, i).some((h) => h.i.ip === D.gw || h.i.vip?.includes(D.gw!)))
            W.push(`${n} administration sans passerelle`)
    // bornes : chaque SSID arrive à une passerelle de son VLAN ; téléphones : voix
    for (const e of this.d.els)
      if (e.t === 'stamp' && e.k === 'ap')
        for (const s of e.ssid || [])
          if (s.vlan) {
            const l = this.L.find((x) => x.a[0] === e.p.name || x.b[0] === e.p.name)
            if (!l) continue
            const o = l.a[0] === e.p.name ? l.b : l.a,
              p = g(o[0])?.I.get(o[1])
            if (!p) continue
            const t = p.mode === 'trunk' ? (p.nat === +s.vlan ? 0 : +s.vlan) : p.acc === +s.vlan ? 0 : +s.vlan,
              h = this.flood(e.p.name, l.a[0] === e.p.name ? l.a[1] : l.b[1], t)
            if (!h.some((x) => x.i.ip != null && !g(x.d).host && (x.i.tag === +s.vlan || x.i.n === 'vlan' + s.vlan))) W.push(`Wi-Fi ${s.name} coupé`)
          }
    return [...new Set(W)]
  }
}

