import { describe, it, expect } from 'vitest'
import { fromText } from '../src/drawing/net/saisie'
import { genConfig, defaultTarget } from '../src/drawing/net/config'
import { applyConf, diffConf, readConf } from '../src/drawing/net/conf'
import { tidy, applyPlaces } from '../src/drawing/net/tidy'
import type { InkDoc, InkEl } from '../src/drawing/net/types'

const kind = (k?: string) => k || '?'
const make = (t: string) => { const d: InkDoc = { els: [], u: 1 }, r = fromText(d, kind, t); expect(r.errors).toEqual([]); applyPlaces(d, kind, tidy(d, kind, undefined, r.fresh)); return d }
const node = (d: InkDoc, n: string): InkEl => d.els.find((e) => e.t === 'stamp' && e.p?.name === n)!
const conf = (d: InkDoc, n: string) => genConfig(d, node(d, n))

const NET = `vlan 10 Compta 192.168.10.0/24
vlan 20 Voix sur IP 192.168.20.0/24
vlan 30 Invités 192.168.30.0/24
COEUR type switch-l3
COEUR vlan10 192.168.10.252/24 hsrp 192.168.10.254 prio 110
COEUR vlan20 192.168.20.254/24
COEUR Gi0/24 10.0.0.2/30 gw 10.0.0.1 dns 9.9.9.9
COEUR route 172.16.0.0/16 via 10.0.0.1
R1 Gi0/1 10.0.0.1/30
R1 Gi0/0 dhcp
R1 Gi0/2.10 192.168.40.1/24 vrrp 192.168.40.254 groupe 4 prio 90
SW1 vlan99 192.168.99.2/24 gw 192.168.99.1
AP1 ssid "Wifi Invités" vlan 30
COEUR Gi0/24 > R1 Gi0/1
Internet > R1 Gi0/0
SW1 Gi0/1..2 > COEUR Gi0/1..2 lacp trunk 10,20..23 natif 99
SW1 Gi0/3 > SW2 Gi0/1 trunk 10,20
PC-10..12 192.168.10.10..12/24 > SW1 Fa0/5..7 vlan 10
TEL-1 dhcp > SW1 Fa0/8 vlan 10 voix 20
AP1 > SW1 Gi0/4 trunk 30
SW1 Fa0/20..22 off`

describe('configuration générée', () => {
  const d = make(NET)
  it('switch : VLAN nommés (plages, voix, natif, administration), agrégat, ports éteints', () => {
    const c = conf(d, 'SW1')
    expect(c.match(/^vlan \d+$/gm)).toEqual(['vlan 10', 'vlan 20', 'vlan 21', 'vlan 22', 'vlan 23', 'vlan 30', 'vlan 99'])
    expect(c).toContain('vlan 20\n name Voix-sur-IP\n')
    expect(c).toContain('vlan 30\n name Invites\n')
    expect(c).toContain(' switchport trunk allowed vlan 10,20-23,99\n switchport trunk native vlan 99\n channel-group 1 mode active\n')
    expect(c.match(/^interface Port-channel1$/gm)).toHaveLength(1)
    expect(c).toContain(' switchport access vlan 10\n switchport voice vlan 20\n')
    expect(c.match(/^ shutdown$/gm)).toHaveLength(3)
    expect(c).toContain('ip default-gateway 192.168.99.1')
  })
  it('switch de niveau 3 : ip routing, port routé, HSRP, routes', () => {
    const c = conf(d, 'COEUR')
    expect(c).toMatch(/^ip routing$/m)
    expect(c).toContain(' no switchport\n ip address 10.0.0.2 255.255.255.252\n')
    expect(c).toContain(' switchport trunk encapsulation dot1q\n switchport mode trunk\n')
    expect(c).toContain(' standby 10 ip 192.168.10.254\n standby 10 priority 110\n standby 10 preempt\n')
    expect(c).toContain('ip route 0.0.0.0 0.0.0.0 10.0.0.1\nip route 172.16.0.0 255.255.0.0 10.0.0.1\nip name-server 9.9.9.9')
  })
  it('routeur : port physique d’une sous-interface, DHCP, VRRP ; borne : Wi-Fi', () => {
    const c = conf(d, 'R1')
    expect(c).toContain('interface Gi0/2\n no ip address\n no shutdown\n')
    expect(c).toContain(' ip address dhcp\n')
    expect(c).toContain(' vrrp 4 ip 192.168.40.254\n vrrp 4 priority 90\n')
    expect(conf(d, 'AP1')).toContain('dot11 ssid Wifi Invités\n vlan 30\n')
  })
  it('trunk « 10 20 », MAC notée, masque absent : rien de faux ni de collé derrière une commande', () => {
    const d2: InkDoc = { els: [
      { t: 'stamp', id: 's', k: 'switch', p: { name: 'S' }, ifs: [{ id: 'a', name: 'Gi0/1', trunk: '10 20' }, { id: 'b' }, { id: 'e', name: 'Fa0/1', vlan: '5' }] },
      { t: 'stamp', id: 'r', k: 'router', p: { name: 'R' }, ifs: [{ id: 'c', ip: '10.0.0.1', mac: '00:11:22:33:44:55' }] },
    ] }, a = genConfig(d2, d2.els[0]), b = genConfig(d2, d2.els[1])
    expect(a).toContain('allowed vlan 10,20\n')
    expect(a).toContain('interface FastEthernet0/2\n')
    expect(b).not.toMatch(/^\s*mac-address/m)
    for (const c of [a, b, ...['SW1', 'COEUR', 'R1', 'AP1'].map((n) => conf(d, n))]) expect(c).not.toMatch(/^\s*[^!\s].*!/m)
  })
  it('Debian et Windows : DHCP, DNS, routes, carte éteinte, pont Proxmox', () => {
    const e = make('SRV-1 192.168.1.5/24 dns 1.1.1.1,9.9.9.9 gw 192.168.1.1\nSRV-1 route 10.0.0.0/8 via 192.168.1.2\nPC-2 dhcp\nProxmox 192.168.1.9/24 gw 192.168.1.1')
    expect(conf(e, 'SRV-1')).toContain('    gateway 192.168.1.1\n    dns-nameservers 1.1.1.1 9.9.9.9\n    up ip route add 10.0.0.0/8 via 192.168.1.2')
    expect(genConfig(e, node(e, 'SRV-1'), 'windows')).toMatch(/-ServerAddresses "1\.1\.1\.1","9\.9\.9\.9"\nNew-NetRoute -InterfaceAlias "Ethernet" -DestinationPrefix 10\.0\.0\.0\/8 -NextHop 192\.168\.1\.2/)
    expect(genConfig(e, node(e, 'PC-2'))).toContain('Set-NetIPInterface -InterfaceAlias "Ethernet" -Dhcp Enabled')
    expect(genConfig(e, node(e, 'PC-2'), 'debian')).toContain('inet dhcp')
    expect(conf(e, 'Proxmox')).toContain('auto vmbr0\niface vmbr0 inet static\n    address 192.168.1.9/24\n    gateway 192.168.1.1\n    bridge-ports eno1')
  })
})

describe('aller-retour', () => {
  it('la configuration générée, recollée sur le même schéma, ne trouve aucun écart', () => {
    const d = make(NET), b = JSON.parse(JSON.stringify(d.els))
    for (const n of ['SW1', 'SW2', 'COEUR', 'R1', 'AP1']) {
      const c = readConf(conf(d, n))!
      expect(diffConf(d, kind, c).lines, n).toEqual([])
      applyConf(d, kind, c)
    }
    expect(JSON.parse(JSON.stringify(d.els))).toEqual(b)
  })
  it('recollée dans un schéma vide, elle redonne le même équipement, donc la même configuration', () => {
    const d = make(NET)
    for (const n of ['SW1', 'SW2', 'COEUR', 'R1', 'AP1']) {
      const c = conf(d, n), e: InkDoc = { els: d.els.filter((x) => x.t === 'rect').map((x) => ({ ...x })), u: 1 }
      expect(genConfig(e, applyConf(e, kind, readConf(c)!).node), n).toBe(c)
    }
  })
})

describe('configuration collée', () => {
  const C = `hostname SW1
ip routing
vlan 10
 name COMPTA
interface range FastEthernet0/1 - 5 , Gi0/1 - 2
 switchport access vlan 10
 switchport mode access
 switchport trunk allowed vlan 20,30
interface FastEthernet0/6
interface GigabitEthernet0/3
 channel-group 2 mode active
interface GigabitEthernet0/4
 channel-group 2 mode active
interface Port-channel2
 switchport trunk allowed vlan 10,20
 switchport trunk allowed vlan add 30-32
 switchport trunk native vlan 99
 switchport mode trunk
interface Vlan10
 ip address 192.168.10.2 255.255.255.0
 standby 10 ip 192.168.10.1
 standby 10 priority 120
ip route 0.0.0.0 0.0.0.0 10.9.9.9 250
ip route 0.0.0.0 0.0.0.0 10.0.0.1
ip route 172.16.0.0 255.240.0.0 GigabitEthernet0/1 10.0.0.2
end`
  it('plage de ports, mode qui l’emporte, agrégat, HSRP, routes, passerelle principale', () => {
    const c = readConf(C)!, f = (n: string) => c.ifs.find((x) => x.name === n)
    expect(c.ifs.map((x) => x.name)).toEqual(['Fa0/1', 'Fa0/2', 'Fa0/3', 'Fa0/4', 'Fa0/5', 'Gi0/1', 'Gi0/2', 'Gi0/3', 'Gi0/4', 'Vlan10'])
    expect(f('Fa0/5')).toMatchObject({ vlan: '10' })
    expect(f('Fa0/5')!.trunk).toBeUndefined()
    expect(f('Gi0/4')).toMatchObject({ trunk: '10,20,30-32', native: '99', lag: '2' })
    expect(f('Vlan10')).toMatchObject({ vr: 'hsrp', vip: '192.168.10.1', vprio: '120' })
    expect(c).toMatchObject({ kind: 'l3switch', gw: '10.0.0.1', routes: [{ net: '172.16.0.0/12', via: '10.0.0.2' }] })
  })
  it('un port vidé se voit et se vide ; un nom long ou court est le même port ; la zone sans nom prend celui du VLAN', () => {
    const d = make('vlan 10 192.168.10.0/24\nPC-1 > SW1 Fa0/6 vlan 10')
    node(d, 'SW1').ifs!.push({ id: 'long', name: 'GigabitEthernet0/1', vlan: '7' })
    const c = readConf(C)!, L = diffConf(d, kind, c).lines.join('\n')
    expect(L).toMatch(/Fa0\/6 : VLAN 10 sur le schéma, sans réglage dans la configuration/)
    expect(L).toMatch(/VLAN 10 : sans nom sur le schéma, « COMPTA »/)
    applyConf(d, kind, c)
    const S = node(d, 'SW1')
    expect(S.k).toBe('l3switch')
    expect(S.ifs!.find((f) => f.name === 'Fa0/6')!.vlan).toBeUndefined()
    expect(S.ifs!.filter((f) => /^g.*0\/1$/i.test(f.name!))).toMatchObject([{ id: 'long', vlan: '10' }])
    expect(d.els.find((e) => e.t === 'rect')!.lb).toBe('VLAN 10 COMPTA\n192.168.10.0/24')
    expect(diffConf(d, kind, c).lines).toEqual([])
  })
})

const FR = `
Configuration IP de Windows

   Nom de l'h\u201cte . . . . . . . . . . : PC-COMPTA
   Suffixe DNS principal . . . . . . :
   Type de noeud. . . . . . . . . .  : Hybride

Carte Ethernet Ethernet :

   Suffixe DNS propre \u2026 la connexion. . . : lan
   Description. . . . . . . . . . . . . . : Intel(R) Ethernet Connection
   Adresse physique . . . . . . . . . . . : 00-15-5D-01-02-03
   DHCP activ\u201a. . . . . . . . . . . . . . : Oui
   Configuration automatique activ\u201ae. . . : Oui
   Adresse IPv6 de liaison locale. . . . .: fe80::1%5(pr\u201af\u201ar\u201a)
   Adresse IPv4. . . . . . . . . . . . . .: 192.168.10.57(pr\u201af\u201ar\u201a)
   Masque de sous-r\u201aseau. . . . . . . . . : 255.255.255.0
   Bail obtenu. . . . . . . . . . . . . . : lundi 5 janvier 2026 08:00:00
   Passerelle par d\u201afaut. . . . . . . . . : fe80::ff%5
                                       192.168.10.254
   Serveur DHCP . . . . . . . . . . . . . : 192.168.10.1
   Serveurs DNS. . .  . . . . . . . . . . : 192.168.10.1
                                       9.9.9.9
   NetBIOS sur Tcpip. . . . . . . . . . . : Activ\u201a

Carte r\u201aseau sans fil Wi-Fi :

   Statut du m\u201adia. . . . . . . . . . . . : M\u201adia d\u201aconnect\u201a
   Adresse physique . . . . . . . . . . . : AA-BB-CC-DD-EE-FF
`
const EN = `Windows IP Configuration

   Host Name . . . . . . . . . . . . : SRV-AD

Ethernet adapter Ethernet0:

   Description . . . . . . . . . . . : vmxnet3
   Physical Address. . . . . . . . . : 00-50-56-00-00-01
   DHCP Enabled. . . . . . . . . . . : No
   IPv4 Address. . . . . . . . . . . : 10.0.0.5(Preferred)
   Subnet Mask . . . . . . . . . . . : 255.255.0.0
   Default Gateway . . . . . . . . . : 10.0.0.1
   DNS Servers . . . . . . . . . . . : ::1
                                       127.0.0.1

Ethernet adapter Backup:

   Physical Address. . . . . . . . . : 00-50-56-00-00-02
   DHCP Enabled. . . . . . . . . . . : No
   IPv4 Address. . . . . . . . . . . : 10.99.0.5(Preferred)
   Subnet Mask . . . . . . . . . . . : 255.255.255.0
   Default Gateway . . . . . . . . . :

Ethernet adapter VMware Network Adapter VMnet8:

   Description . . . . . . . . . . . : VMware Virtual Ethernet Adapter for VMnet8
   IPv4 Address. . . . . . . . . . . : 192.168.217.1(Preferred)
   Subnet Mask . . . . . . . . . . . : 255.255.255.0

Tunnel adapter isatap.lan:

   Media State . . . . . . . . . . . : Media disconnected`
describe('ipconfig /all collé', () => {
  it('français, accents abîmés : carte, DHCP, passerelle et DNS sur plusieurs lignes', () => {
    expect(readConf(FR)).toMatchObject({ name: 'PC-COMPTA', kind: 'pc', gw: '192.168.10.254', skipped: ['Wi-Fi'], ifs: [{ ip: '192.168.10.57', mask: '/24', dhcp: '1', dns: '192.168.10.1,9.9.9.9', mac: '00-15-5D-01-02-03' }] })
  })
  it('anglais, deux cartes, cartes virtuelles laissées de côté', () => {
    expect(readConf(EN)).toMatchObject({ name: 'SRV-AD', kind: 'server', gw: '10.0.0.1', skipped: ['VMware Network Adapter VMnet8', 'isatap.lan'], ifs: [{ name: 'Ethernet0', ip: '10.0.0.5', mask: '/16', dns: '127.0.0.1' }, { name: 'Backup', ip: '10.99.0.5' }] })
  })
  it('met à jour la machine sans toucher au reste, puis ne trouve plus d’écart', () => {
    const d = make('vlan 10 Compta 192.168.10.0/24\nPC-COMPTA 192.168.10.20/24 os "Windows 11" > SW1 vlan 10'), id = node(d, 'PC-COMPTA').ifs![0].id, c = readConf(FR)!
    expect(diffConf(d, kind, c).lines).toHaveLength(2)
    expect(applyConf(d, kind, c).added).toBe(false)
    expect(node(d, 'PC-COMPTA')).toMatchObject({ p: { os: 'Windows 11', gw: '192.168.10.254' }, ifs: [{ id, ip: '192.168.10.57', dhcp: '1' }] })
    expect(node(d, 'PC-COMPTA').ifs).toHaveLength(1)
    expect(diffConf(d, kind, c).lines).toEqual([])
    const e = make('vlan 10 Compta 192.168.10.0/24')
    expect(applyConf(e, kind, readConf(FR)!)).toMatchObject({ added: true, node: { zn: e.els[0].id } })
  })
  it('sans nom de machine : pas d’équipement anonyme', () => {
    expect(readConf(EN.replace(/^.*Host Name.*$/m, ''))?.name).toBe('')
    expect(defaultTarget({ t: 'stamp', k: 'ap' })).toBe('cisco')
  })
})
