/** « Vérifier » et les machines reliées à une borne qui diffuse plusieurs réseaux Wi-Fi. */
import { describe, it, expect } from 'vitest'
import { fromText } from '../src/drawing/net/saisie'
import { issuesOf, fixAll } from '../src/drawing/net/issues'
import { applyPlaces, tidy } from '../src/drawing/net/tidy'
import { layout } from '../src/drawing/net/look'
import type { InkDoc } from '../src/drawing/net/types'

const kind = (k?: string) => k || '?'
const alerts = (text: string) => {
  const d: InkDoc = { els: [], u: 1 }, r = fromText(d, kind, text)
  expect(r.errors).toEqual([])
  applyPlaces(d, kind, tidy(d, kind))
  for (const q of layout(d, kind).Z) Object.assign(q.z, { x1: q.x, y1: q.y, x2: q.x + q.w, y2: q.y + q.h })
  return issuesOf(d, kind).filter((i) => !i.tip && /réseau/.test(i.msg)).map((i) => i.msg)
}
const ZONES = 'vlan 10 Compta 192.168.10.0/24\nvlan 20 Ventes 192.168.20.0/24\n'
const NET = `R1 Gi0/1.10 192.168.10.254/24
R1 Gi0/1.20 192.168.20.254/24
R1 Gi0/1 > SW1 Gi0/24 trunk 10,20
PC-1 192.168.20.20/24 gw 192.168.20.254 > SW1 Fa0/1 vlan 20
AP1 > SW1 Gi0/20 trunk 10,20
AP1 ssid Bureau vlan 10
AP1 ssid Ventes vlan 20
`

describe('un portable sur une borne à plusieurs réseaux Wi-Fi', () => {
  it('son adresse dit lequel il a choisi : rien à signaler', () => {
    expect(alerts(ZONES + NET + 'Portable 192.168.10.90/24 gw 192.168.10.254 > AP1 wifi')).toEqual([])
    expect(alerts(NET + 'Portable 192.168.10.90/24 gw 192.168.10.254 > AP1 wifi')).toEqual([])
  })
  it('voisin : une adresse d’aucun de ces réseaux est toujours signalée', () => {
    expect(alerts(ZONES + NET + 'Portable 192.168.77.90/24 > AP1 wifi').length).toBeGreaterThan(0)
  })
  it('voisin : une seule machine mal adressée dans le même réseau Wi-Fi est toujours signalée', () => {
    expect(alerts('AP1 ssid Maison\nTab-1 192.168.1.10/24 > AP1 wifi\nTab-2 192.168.2.11/24 > AP1 wifi').length).toBeGreaterThan(0)
  })
  it('réseaux des SSID écrits nulle part : on ne sait pas, on n’accuse pas', () => {
    expect(alerts('PC-1 192.168.20.20/24 > SW1 Fa0/1 vlan 20\nAP1 > SW1 Gi0/20 trunk 10,20\nAP1 ssid Bureau vlan 10\nAP1 ssid Ventes vlan 20\nPortable 192.168.10.90/24 > AP1 wifi')).toEqual([])
  })
})

describe('le masque d’un portable en Wi-Fi', () => {
  const fixed = (line: string) => {
    const d: InkDoc = { els: [], u: 1 }
    expect(fromText(d, kind, ZONES + NET + line).errors).toEqual([])
    applyPlaces(d, kind, tidy(d, kind))
    fixAll(d, kind)
    return { mask: d.els.find((e) => e.p?.name === 'Portable')!.ifs![0].mask, left: issuesOf(d, kind).filter((i) => !i.tip) }
  }
  it('« Tout corriger » remet celui de son réseau, même hors de tout cadre', () => {
    const r = fixed('Portable 192.168.10.90/16 gw 192.168.10.254 > AP1 wifi')
    expect(r.mask).toBe('/24')
    expect(r.left).toEqual([])
  })
  it('voisin : une adresse qui n’est dans aucun réseau du schéma garde le sien', () => {
    expect(fixed('Portable 10.7.0.90/16 > AP1 wifi').mask).toBe('/16')
  })
})
