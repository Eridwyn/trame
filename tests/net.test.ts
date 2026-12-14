import { describe, it, expect } from 'vitest'
import { migrateDoc, lossCheck, legacyPropsOf, parseEndLabel } from '../src/drawing/net/migrate'
import { checkDoc } from '../src/drawing/net/check'
import { stampLabel } from '../src/drawing/net/label'
import { genConfig } from '../src/drawing/net/config'
import type { InkDoc, InkEl } from '../src/drawing/net/types'

const ids = () => { let i = 0; return () => 'f' + ++i }
const st = (id: string, k: string, extra: Partial<InkEl> = {}, x = 0): InkEl => ({ t: 'stamp', id, k, x, y: 0, s: 40, ...extra })
const ln = (a1: string, a2: string, extra: Partial<InkEl> = {}): InkEl => ({ t: 'line', a1, a2, x1: 0, y1: 0, x2: 1, y2: 1, ...extra })
const clone = <T>(o: T): T => JSON.parse(JSON.stringify(o))
const flat = (m: Map<InkEl, string[]>) => [...m.values()].flat()

describe('migration vers les interfaces', () => {
  it("l'IP de la fiche devient la première interface, rien d'autre ne bouge", () => {
    const d: InkDoc = { els: [st('a', 'server', { p: { name: 'SRV', ip: '10.0.0.5', mask: '/24', vlan: '10', mac: 'aa', role: 'DNS' }, pv: ['name', 'ip'], lb: 'SRV\n10.0.0.5/24' })] }
    const b = clone(d)
    migrateDoc(d, ids())
    expect(d.els[0].ifs).toEqual([{ id: 'f1', ip: '10.0.0.5', mask: '/24', vlan: '10', mac: 'aa' }])
    expect(d.els[0].p).toEqual({ name: 'SRV', role: 'DNS' })
    expect(d.els[0].lb).toBe('SRV\n10.0.0.5/24')
    expect(lossCheck(b, d)).toEqual([])
  })
  it('icône sans fiche : nom et IP lus dans l’étiquette, étiquette gardée telle quelle', () => {
    const d: InkDoc = { els: [st('a', 'pc', { lb: 'PC-DSI-01 192.168.1.20' })] }
    const b = clone(d)
    migrateDoc(d, ids())
    expect(d.els[0].p).toEqual({ name: 'PC-DSI-01' })
    expect(d.els[0].ifs).toEqual([{ id: 'f1', ip: '192.168.1.20' }])
    expect(d.els[0].lb).toBe('PC-DSI-01 192.168.1.20')
    expect(lossCheck(b, d)).toEqual([])
  })
  it('cas proxmox : les IP mises dans les étiquettes de liaison deviennent des interfaces', () => {
    const d: InkDoc = { els: [
      st('pve', 'vm', { p: { name: 'pve-01', ip: '10.10.20.253' }, pv: ['name'] }), st('s1', 'switch'), st('s2', 'switch'),
      ln('pve', 's1', { l1: '10.10.20.253' }), ln('pve', 's2', { l1: '10.10.30.1' }),
    ] }
    const b = clone(d)
    const r = migrateDoc(d, ids())
    expect(d.els[0].ifs).toEqual([{ id: 'f1', ip: '10.10.20.253' }, { id: 'f2', ip: '10.10.30.1' }])
    expect([d.els[3].i1, d.els[4].i1]).toEqual(['f1', 'f2'])
    expect(d.els[3].l1).toBe('10.10.20.253')
    expect(r).toMatchObject({ fromLinks: 1, attached: 2 })
    expect(lossCheck(b, d)).toEqual([])
  })
  it('PC avec une IP et un seul câble nommé : une seule interface', () => {
    const d: InkDoc = { els: [st('pc', 'pc', { p: { name: 'test', ip: '192.168.1.20', mask: '/24' } }), st('sw', 'switch', { lb: 'sw1' }), ln('sw', 'pc', { l1: 'fa0/1', l2: 'fa0' })] }
    const b = clone(d)
    migrateDoc(d, ids())
    expect(d.els[0].ifs).toEqual([{ id: 'f1', ip: '192.168.1.20', mask: '/24', name: 'fa0' }])
    expect(d.els[1].ifs).toEqual([{ id: 'f2', name: 'fa0/1' }])
    expect([d.els[2].i1, d.els[2].i2]).toEqual(['f2', 'f1'])
    expect(lossCheck(b, d)).toEqual([])
  })
  it('routeur avec une IP et plusieurs câbles nommés : pas de fusion hasardeuse', () => {
    const d: InkDoc = { els: [st('r', 'router', { p: { name: 'R1', ip: '10.0.0.1' } }), st('a', 'pc'), st('b', 'pc'), ln('r', 'a', { l1: 'Gi0/0' }), ln('r', 'b', { l1: 'Gi0/1 172.16.0.1/30' })] }
    const b = clone(d)
    migrateDoc(d, ids())
    expect(d.els[0].ifs).toEqual([{ id: 'f1', ip: '10.0.0.1' }, { id: 'f2', name: 'Gi0/0' }, { id: 'f3', name: 'Gi0/1', ip: '172.16.0.1', mask: '/30' }])
    expect(lossCheck(b, d)).toEqual([])
  })
  it('même étiquette sur deux câbles : même interface ; migrer deux fois = une fois', () => {
    const d: InkDoc = { els: [st('s', 'switch'), st('a', 'pc'), st('b', 'pc'), ln('s', 'a', { l1: 'trunk' }), ln('s', 'b', { l1: 'TRUNK' })] }
    migrateDoc(d, ids())
    expect(d.els[0].ifs).toHaveLength(1)
    const once = JSON.stringify(d)
    migrateDoc(d, ids())
    expect(JSON.stringify(d)).toBe(once)
  })
  it('lecture des étiquettes', () => {
    expect(parseEndLabel('eth1 - 10.0.0.1/30')).toEqual({ name: 'eth1', ip: '10.0.0.1', mask: '/30' })
    expect(parseEndLabel('Gi0/1')).toEqual({ name: 'Gi0/1' })
    expect(legacyPropsOf({ t: 'stamp', lb: 'SRV01\n10.0.0.1/24\nDNS' }).p).toEqual({ name: 'SRV01', ip: '10.0.0.1', mask: '/24', note: 'DNS' })
  })
  it("le contrôle anti-perte voit une IP perdue", () => {
    const b: InkDoc = { els: [st('a', 'pc', { p: { ip: '10.0.0.1' } })] }
    const d = clone(b)
    migrateDoc(d, ids())
    d.els[0].ifs![0].ip = '10.0.0.2'
    expect(lossCheck(b, d).join()).toMatch(/perdu/)
  })
})

describe('vérifications', () => {
  it('IP en double, y compris entre deux interfaces', () => {
    const d: InkDoc = { nv: 1, els: [st('a', 'pc', { p: { name: 'A' }, ifs: [{ id: '1', ip: '10.0.0.1' }] }), st('b', 'pc', { p: { name: 'B' }, ifs: [{ id: '2', ip: '10.0.0.1' }] })] }
    expect(flat(checkDoc(d).byEl).join()).toMatch(/IP en double \(avec B\)/)
  })
  it('câble direct : sous-réseaux différents signalés, identiques acceptés', () => {
    const mk = (ip2: string): InkDoc => ({ nv: 1, els: [
      st('r1', 'router', { p: { name: 'R1' }, ifs: [{ id: 'a', name: 'Gi0/0', ip: '10.0.0.1', mask: '/30' }, { id: 'b', name: 'Gi0/1', ip: '192.168.1.254', mask: '/24' }] }),
      st('r2', 'router', { p: { name: 'R2' }, ifs: [{ id: 'c', name: 'Gi0/0', ip: ip2, mask: '/30' }] }),
      ln('r1', 'r2', { i1: 'a', i2: 'c' }),
    ] })
    const bad = checkDoc(mk('10.0.0.5'))
    expect([...bad.byLink.values()].flat().join()).toMatch(/R1 Gi0\/0.*R2 Gi0\/0.*pas dans le même sous-réseau/)
    expect(flat(checkDoc(mk('10.0.0.2')).byEl)).toEqual([])
  })
  it('à travers un switch, en respectant les VLAN', () => {
    const d = (v1?: string, v2?: string): InkDoc => ({ nv: 1, els: [
      st('a', 'pc', { p: { name: 'A' }, ifs: [{ id: 'fa', ip: '192.168.10.1', mask: '/24' }] }),
      st('b', 'pc', { p: { name: 'B' }, ifs: [{ id: 'fb', ip: '192.168.20.1', mask: '/24' }] }),
      st('s', 'switch', { p: { name: 'SW' }, ifs: [{ id: 'p1', name: 'Fa0/1', vlan: v1 }, { id: 'p2', name: 'Fa0/2', vlan: v2 }] }),
      ln('a', 's', { i2: 'p1' }), ln('b', 's', { i2: 'p2' }),
    ] })
    expect(flat(checkDoc(d()).byEl).join()).toMatch(/même réseau local mais pas dans le même sous-réseau/)
    expect(flat(checkDoc(d('10', '20')).byEl)).toEqual([])
  })
  it('routeur sur trunk avec sous-interfaces : chaque VLAN retrouve son réseau', () => {
    const d: InkDoc = { nv: 1, els: [
      st('r', 'router', { p: { name: 'R' }, ifs: [{ id: 'r0', name: 'Gi0/0' }, { id: 'r10', name: 'Gi0/0.10', ip: '192.168.10.254', mask: '/24', vlan: '10' }] }),
      st('s', 'switch', { p: { name: 'SW' }, ifs: [{ id: 't', name: 'Gi0/1', trunk: '10,20' }, { id: 'p1', name: 'Fa0/1', vlan: '10' }] }),
      st('a', 'pc', { p: { name: 'A', gw: '192.168.10.254' }, ifs: [{ id: 'fa', ip: '192.168.10.1', mask: '/24' }] }),
      ln('r', 's', { i1: 'r0', i2: 't' }), ln('a', 's', { i2: 'p1' }),
    ] }
    expect(flat(checkDoc(d).byEl)).toEqual([])
    d.els[0].ifs![1].ip = '192.168.11.254'
    expect(flat(checkDoc(d).byEl).join()).toMatch(/R Gi0\/0.10.*pas dans le même sous-réseau/)
  })
  it('trunk d’un côté, accès de l’autre ; passerelle hors réseau', () => {
    const d: InkDoc = { nv: 1, els: [
      st('s1', 'switch', { p: { name: 'S1' }, ifs: [{ id: 'a', name: 'Gi0/1', trunk: 'tous' }] }),
      st('s2', 'switch', { p: { name: 'S2' }, ifs: [{ id: 'b', name: 'Gi0/1', vlan: '10' }] }),
      st('pc', 'pc', { p: { name: 'PC', gw: '10.0.1.254' }, ifs: [{ id: 'c', ip: '10.0.0.1', mask: '/24' }] }),
      ln('s1', 's2', { i1: 'a', i2: 'b' }),
    ] }
    const all = flat(checkDoc(d).byEl).join(' | ')
    expect(all).toMatch(/trunk.*accès/)
    expect(all).toMatch(/Passerelle 10.0.1.254 hors des réseaux/)
  })
  it('adresse réseau, broadcast et zone', () => {
    const d: InkDoc = { nv: 1, els: [
      { t: 'rect', lb: 'VLAN 10 — 192.168.10.0/24', x1: -10, y1: -10, x2: 200, y2: 200 },
      st('a', 'pc', { p: { name: 'A' }, ifs: [{ id: '1', ip: '192.168.10.255', vlan: '20' }] }),
    ] }
    const all = flat(checkDoc(d).byEl).join(' | ')
    expect(all).toMatch(/diffusion/)
    expect(all).toMatch(/VLAN 20 alors que la zone est en VLAN 10/)
  })
})

describe('étiquettes et config', () => {
  it('une interface : même étiquette que l’ancien carnet ; plusieurs : une ligne par interface', () => {
    expect(stampLabel({ name: 'SRV' }, [{ id: '1', ip: '10.0.0.1', mask: '/24' }], ['name', 'ip', 'mask'])).toBe('SRV\n10.0.0.1/24')
    expect(stampLabel({ name: 'R1', gw: '1.1.1.1' }, [{ id: '1', name: 'Gi0/0', ip: '10.0.0.1', mask: '/30' }, { id: '2', name: 'Gi0/1', ip: '192.168.1.254', mask: '/24' }], ['name', 'ip', 'mask', 'gw']))
      .toBe('R1\nGi0/0 10.0.0.1/30\nGi0/1 192.168.1.254/24\nGW 1.1.1.1')
  })
  it('config Cisco d’un routeur avec sous-interface et description', () => {
    const d: InkDoc = { nv: 1, els: [
      st('r', 'router', { p: { name: 'R1', gw: '203.0.113.1' }, ifs: [{ id: 'a', name: 'Gi0/0.10', ip: '192.168.10.254', mask: '/24', vlan: '10' }, { id: 'b', name: 'Gi0/1', ip: '203.0.113.2', mask: '255.255.255.252' }] }),
      st('i', 'isp', { p: { name: 'FAI' }, ifs: [{ id: 'c', ip: '203.0.113.1', mask: '/30' }] }),
      ln('r', 'i', { i1: 'b' }),
    ] }
    const c = genConfig(d, d.els[0])
    expect(c).toContain('hostname R1')
    expect(c).toContain('interface Gi0/0.10\n encapsulation dot1Q 10\n ip address 192.168.10.254 255.255.255.0')
    expect(c).toContain('interface Gi0/1\n description vers FAI\n ip address 203.0.113.2 255.255.255.252')
    expect(c).toContain('ip route 0.0.0.0 0.0.0.0 203.0.113.1')
  })
  it('config Debian et Windows', () => {
    const d: InkDoc = { nv: 1, els: [st('s', 'server', { p: { name: 'srv-lx', gw: '10.0.0.254' }, ifs: [{ id: 'a', name: 'ens18', ip: '10.0.0.1', mask: '/24' }] })] }
    expect(genConfig(d, d.els[0], 'debian')).toContain('iface ens18 inet static\n    address 10.0.0.1/24\n    gateway 10.0.0.254')
    expect(genConfig(d, d.els[0], 'windows')).toContain('New-NetIPAddress -InterfaceAlias "ens18" -IPAddress 10.0.0.1 -PrefixLength 24 -DefaultGateway 10.0.0.254')
  })
})
