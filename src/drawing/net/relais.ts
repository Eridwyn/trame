/** Passerelle de secours : qui répond, quel lien il surveille, et pourquoi l'autre ne prend pas le relais. */
import { isOutside, type Iface, type InkEl } from './types'
import { portLabel, type Graph, type Link } from './graph'
import { DROP, dropOf, prioOf, vipsOf } from './extra'
import { ipNum } from './ip'
import { portName } from './texte'

const same = (a?: string, b?: string) => !!a && !!b && portName(a).toLowerCase() === portName(b).toLowerCase()
const label = (l: Link, n: InkEl) => portLabel(l, l.a === n ? 'a' : 'b')
/** câbles branchés sur ce port */
const cables = (g: Graph, n: InkEl, port: string) => g.linksOf(n).filter((l) => same(label(l, n), port.replace(/\.\d+$/, '')) || same(label(l, n), port))
export const hasPort = (g: Graph, n: InkEl, port: string) => (n.ifs || []).some((f) => same(f.name, port)) || cables(g, n, port).length > 0
/** ce port ne mène plus nulle part : éteint, câble coupé, ou plus rien au bout */
export function linkDown(g: Graph, n: InkEl, port: string, off: Set<string>): boolean {
  if ((n.ifs || []).some((f) => same(f.name, port) && f.off)) return true
  const L = cables(g, n, port)
  return L.length > 0 && L.every((l) => !!g.dead(l) || off.has(l.c.id || '') || off.has(g.other(l, n).id || ''))
}
/** les autres routeurs qui partagent cette adresse */
export const matesOf = (g: Graph, n: InkEl, f: Iface) => g.nodes.flatMap((r) => (r !== n && !g.apart(r, n) ? vipsOf(r).filter((x) => x.vr === f.vr && ipNum(x.vip) === ipNum(f.vip)).map((x) => ({ n: r, f: x })) : []))
/** celui qui répondait avant de perdre son lien suivi, et qui a passé la main à celui-ci */
export const rival = (g: Graph, n: InkEl, f: Iface, off: Set<string>) => matesOf(g, n, f).find((m) => !off.has(m.n.id || '') && !m.f.off && m.f.vtrk && prioOf(m.f) >= prioOf(f) && linkDown(g, m.n, m.f.vtrk, off))
/** ports qu'il a un sens de surveiller : ceux qui ont un câble et ne portent pas l'adresse partagée ; la sortie vers Internet d'abord */
export function trackable(g: Graph, n: InkEl): string[] {
  const V = vipsOf(n).map((f) => (f.name || '').replace(/\.\d+$/, ''))
  return [...new Set(g.linksOf(n).filter((l) => label(l, n)).sort((a, b) => +isOutside(g.other(b, n)) - +isOutside(g.other(a, n))).map((l) => portName(label(l, n))))].filter((p) => !V.some((v) => same(v, p)))
}
/** baisse qu'il faut pour passer derrière le meilleur des autres ; rien quand la baisse habituelle suffit, ou quand ce n'est pas lui qui répond */
export function needDrop(g: Graph, n: InkEl, f: Iface): number | undefined {
  const best = Math.max(0, ...matesOf(g, n, f).map((m) => prioOf(m.f))), p = prioOf(f)
  return best && p > best && p - DROP >= best ? Math.min(255, p - best + 10) : undefined
}
/** la baisse écrite est trop petite : l'autre routeur ne prendra pas le relais */
export const weakDrop = (g: Graph, n: InkEl, f: Iface) => { const L = matesOf(g, n, f).map((m) => prioOf(m.f)), best = Math.max(0, ...L), p = prioOf(f); return !!f.vtrk && L.length > 0 && p > best && p - dropOf(f) >= best }
/** surveiller ce port, avec une baisse qui suffit */
export function setTrack(g: Graph, n: InkEl, f: Iface, port: string) {
  if (!port) { delete f.vtrk; delete f.vdec; return }
  f.vtrk = port
  const d = needDrop(g, n, f)
  if (d) f.vdec = String(d); else delete f.vdec
}

export interface Unwatched { n: InkEl; ports: string[]; F: Iface[]; why: string; fix?: { t: string; run: () => void } }
/** routeurs qui restent la passerelle alors qu'un de leurs autres liens est coupé et qu'ils ne le suivent pas assez */
export function unwatched(g: Graph, off: Set<string>): Unwatched[] {
  const out: Unwatched[] = []
  for (const n of g.nodes) {
    if (off.has(n.id || '')) continue
    const F = vipsOf(n).filter((f) => !f.off && matesOf(g, n, f).some((m) => !off.has(m.n.id || '') && !m.f.off && prioOf(m.f) <= prioOf(f)))
    const down = trackable(g, n).filter((p) => linkDown(g, n, p, off)), open = F.filter((f) => !f.vtrk || (down.some((p) => same(p, f.vtrk)) && weakDrop(g, n, f)))
    if (!down.length || !open.length) continue
    const p = down[0], nm = g.name(n), weak = open.every((f) => f.vtrk), r = matesOf(g, n, open[0])[0].n
    out.push({ n, ports: down, F: open,
      why: weak ? `${nm} suit son lien ${p}, mais sa priorité ne baisse pas assez : il reste la passerelle.` : `${nm} reste la passerelle : son lien ${p} n'est pas suivi, alors ${g.name(r)} ne prend pas le relais.`,
      fix: { t: weak ? `Baisser assez la priorité de ${nm}` : `Suivre ${p} sur ${nm}`, run: () => { for (const f of open) setTrack(g, n, f, p) } } })
  }
  return out
}
