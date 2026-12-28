/** Noms de ports sur un switch très chargé : jamais l'un sur l'autre. */
import { describe, it, expect } from 'vitest'
import { fromText } from '../src/drawing/net/saisie'
import { applyPlaces, tidy } from '../src/drawing/net/tidy'
import { layout, type Box } from '../src/drawing/net/look'
import type { InkDoc } from '../src/drawing/net/types'

const kind = (k?: string) => k || '?'
// les étiquettes ont 5 de blanc de chaque côté du texte
const over = (a: Box, b: Box) => a.x < b.x + b.w - 7 && b.x < a.x + a.w - 7 && a.y < b.y + b.h - 2 && b.y < a.y + a.h - 2
const NETS: [string, string][] = [
  ['quatre switchs et un NAS', `SW1 Gi1/4 > SW2 Gi1/1 fibre trunk 10
SW1 Gi1/6 > SW3 Gi1/1 fibre trunk 10
SW1 Gi1/8 > SW4 Gi1/1 fibre trunk 10
PC-03..05 10.1.10.40..42/24 gw 10.1.10.254 > SW3 Fa0/1..3 vlan 10
NAS-01 eth0..1 > SW1 Gi0/22..23 lacp vlan 10`],
  ['deux VLAN croisés entre deux switchs', `PC-18..21 192.168.30.20..23/24 gw 192.168.30.254 > SW1 Fa0/5..8 vlan 30
PC-23..26 192.168.30.50..53/24 gw 192.168.30.254 > SW4 Fa0/2..5 vlan 30
SRV-01 192.168.40.11/24 gw 192.168.40.254 role "AD, DNS" os "Windows Server 2022" > SW4 vlan 40`],
]

describe.each(NETS)('noms de ports : %s', (_, net) => {
  const d: InkDoc = { els: [], u: 1 }
  expect(fromText(d, kind, net).errors).toEqual([])
  applyPlaces(d, kind, tidy(d, kind))
  const T = layout(d, kind).T
  it('aucun ne se chevauche', () => {
    expect(T.length).toBeGreaterThan(6)
    expect(T.flatMap((a, i) => T.slice(i + 1).filter((b) => over(a, b)).map((b) => a.s + ' / ' + b.s))).toEqual([])
  })
  it('chacun reste sur son câble', () => {
    for (const t of T) {
      const cx = t.x + t.w / 2, cy = t.y + t.h / 2
      const on = t.e.P.slice(1).some((q, i) => { const p = t.e.P[i]; return cx > Math.min(p[0], q[0]) - 1 && cx < Math.max(p[0], q[0]) + 1 && cy > Math.min(p[1], q[1]) - 1 && cy < Math.max(p[1], q[1]) + 1 })
      expect(on, t.s).toBe(true)
    }
  })
})
