/** Petites règles partagées par le texte, les contrôles, la simulation et la configuration. */
import { isRouter, type Iface, type InkEl, type Route } from './types'
import { ipNum, ipStr, maskBits, netOf } from './ip'

const digits = (v?: string) => String(v || '').replace(/\D/g, '')
export const allVlans = (t?: string) => !t || /tous|all/i.test(t)
/** liste de VLAN telle qu'on l'écrit partout dans Trame (« 10..20 », « 10 à 20 », « 10 - 20 ») → « 10-20 » */
export const vlanClean = (t?: string) => String(t || '').trim().replace(/(\d)\s*(?:\.{2,}|…|-|–|à|jusqu'à)\s*(?=\d)/gi, '$1-')
/** « 10,20-22 » → 10, 20, 21, 22 (« tous » : rien) */
export function vlanList(t?: string): number[] {
  if (allVlans(t)) return []
  const o = new Set<number>()
  for (const x of vlanClean(t).split(/[\s,;]+/)) {
    const m = /^(\d+)(?:-(\d+))?$/.exec(x)
    if (m) for (let i = +m[1]; i <= Math.min(4094, +(m[2] || m[1])); i++) o.add(i)
  }
  return [...o].sort((a, b) => a - b)
}
/** 10, 11, 12, 20 → « 10-12,20 » */
export function vlanText(L: number[]): string {
  const o: string[] = []
  for (let i = 0; i < L.length; i++) { let j = i; while (L[j + 1] === L[j] + 1) j++; o.push(j > i + 1 ? `${L[i]}-${L[j]}` : L.slice(i, j + 1).join(',')); i = j }
  return o.join(',')
}
export const nativeOf = (f?: Iface) => digits(f?.native) || '1'

/** adresse MAC réduite à ses chiffres, pour comparer deux écritures */
export const macHex = (m?: string) => String(m || '').replace(/[^0-9a-f]/gi, '').toLowerCase()

/** passerelle de secours : priorité et groupe effectifs */
export const prioOf = (f: Iface) => (/^\d+$/.test(f.vprio || '') ? +f.vprio! : 100)
/** ce que perd la priorité quand le lien surveillé tombe */
export const DROP = 20
export const dropOf = (f: Iface) => (/^\d+$/.test(f.vdec || '') ? +f.vdec! : DROP)
export function groupOf(f: Iface): string {
  if (/^\d+$/.test(f.vgrp || '')) return String(+f.vgrp!)
  const n = String(f.name || ''), v = digits(f.vlan) || /^vlan\s*(\d+)$/i.exec(n)?.[1] || /\.(\d+)$/.exec(n)?.[1] || ''
  return v && +v <= (f.vr === 'vrrp' ? 255 : 4095) ? String(+v) : '1'
}

/** « 192.168.20.7/24 » → 192.168.20.0 et 24 */
export function netParse(s?: string): { net: number; bits: number } | null {
  const [a, m] = String(s || '').trim().split(/[/\s]+/), ip = ipNum(a), bits = maskBits(m)
  return ip == null || bits == null ? null : { net: netOf(ip, bits), bits }
}
/** les routes bien écrites ; la passerelle par défaut n'en fait pas partie */
export const routesOf = (n: InkEl) => (n.routes || []).flatMap((r: Route) => { const q = netParse(r.net), via = ipNum(r.via); return q && via != null ? [{ ...q, via, r }] : [] })
export const netText = (net: number, bits: number) => ipStr(net) + '/' + bits

/** équipement qui porte une adresse partagée active */
export const vipsOf = (n: InkEl) => (isRouter(n) ? n.ifs || [] : []).filter((f) => f.vr && ipNum(f.vip) != null)
/** réglages dont la valeur ne se lit pas : ignorés sans rien dire, ils tromperaient */
export function unread(f: Iface): string[] {
  const o: string[] = [], num = (v: string | undefined, max: number) => !v || (/^\d+$/.test(v.trim()) && +v <= max)
  if (f.vr && !num(f.vprio, 255)) o.push(`priorité pas comprise « ${f.vprio} » : un nombre de 0 à 255`)
  if (f.vr && !num(f.vgrp, 4095)) o.push(`groupe pas compris « ${f.vgrp} » : un nombre`)
  if (f.vtrk && !num(f.vdec, 255)) o.push(`baisse de priorité pas comprise « ${f.vdec} » : un nombre de 1 à 255`)
  for (const [k, w] of [['vlan', 'VLAN'], ['voice', 'VLAN voix'], ['native', 'VLAN natif']] as const) {
    const v = f[k]?.trim(), m = v && /^\D*(\d+)\D*$/.exec(v)
    if (v && !/tous|all|trunk/i.test(v) && !(m && +m[1] >= 1 && +m[1] <= 4094)) o.push(`${w} pas compris « ${v} » : un nombre de 1 à 4094`)
  }
  return o
}
export const VR_NAME: Record<string, string> = { hsrp: 'HSRP', vrrp: 'VRRP' }
export const dnsList = (s?: string) => String(s || '').split(/[\s,;]+/).filter(Boolean)
