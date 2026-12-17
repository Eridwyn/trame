import { describe, it, expect } from 'vitest'
import { detect, toTemplate, isMask, isWildcard } from '../src/modules/detect'
import { parseVars, fill } from '../src/modules/commandes'

const cisco = `hostname SW-CORE
vlan 20
 name COMPTA
interface GigabitEthernet0/1
 switchport access vlan 20
 description vers PC 192.168.20.10
!
interface vlan 20
 ip address 192.168.20.1 255.255.255.0
ip default-gateway 192.168.20.254
ip route 0.0.0.0 0.0.0.0 192.168.20.254
access-list 10 permit 192.168.20.0 0.0.0.255
line vty 0 4
 exec-timeout 20`

describe('bloc de code → commande', () => {
  it('repère IP, masque, passerelle, interface, VLAN, hôte', () => {
    const c = detect(cisco)
    const by = (k: string) => c.filter((x) => x.kind === k).map((x) => x.value)
    expect(by('hôte')).toEqual(['SW-CORE'])
    expect(by('vlan')).toEqual(['20'])
    expect(c.find((x) => x.kind === 'vlan')!.spans).toHaveLength(3)
    expect(by('interface')).toEqual(['GigabitEthernet0/1'])
    expect(by('masque')).toEqual(['255.255.255.0', '0.0.0.0'])
    expect(by('wildcard')).toEqual(['0.0.0.255'])
    expect(by('passerelle')).toEqual(['192.168.20.254'])
    expect(by('ip')).toEqual(['192.168.20.10', '192.168.20.1', '0.0.0.0', '192.168.20.0'])
    expect(c.find((x) => x.value === '192.168.20.1')!.name).toBe('ip2')
  })
  it('remplace aux bons endroits seulement et redonne le texte avec les valeurs d’origine', () => {
    const c = detect(cisco).filter((x) => ['vlan', 'hôte', 'passerelle'].includes(x.kind))
    const body = toTemplate(cisco, c)
    expect(body).toContain('hostname {hôte=SW-CORE}')
    expect(body).toContain('switchport access vlan {vlan}')
    expect(body).toContain('exec-timeout 20') // pas un VLAN
    const vars = parseVars(body)
    const values = Object.fromEntries(vars.map((v) => [v.name, v.def]))
    expect(fill(body, values)).toBe(cisco)
  })
  it('garde les accolades du code (PowerShell)', () => {
    const ps = 'Get-NetIPAddress | Where-Object { $_.IPAddress -eq "10.0.0.5" }\nTest-Connection -ComputerName SRV-AD01 -Port 3389'
    const c = detect(ps)
    expect(c.map((x) => [x.kind, x.value])).toEqual([['ip', '10.0.0.5'], ['hôte', 'SRV-AD01'], ['port', '3389']])
    const body = toTemplate(ps, c, false)
    expect(body).toBe('Get-NetIPAddress | Where-Object {{ $_.IPAddress -eq "{ip}" }}\nTest-Connection -ComputerName {hôte} -Port {port}')
    expect(fill(body, { ip: '10.0.0.5', hôte: 'SRV-AD01', port: '3389' })).toBe(ps)
  })
  it('Linux, Windows et adresses voisines', () => {
    const c = detect('ip addr add 10.0.0.1/24 dev ens33\nping 10.0.0.10\nnetsh interface ipv4 set dnsservers name="Ethernet" static 1.1.1.1 primary')
    expect(c.map((x) => x.value)).toEqual(['10.0.0.1', 'ens33', '10.0.0.10', '1.1.1.1'])
    expect(c.find((x) => x.value === '1.1.1.1')!.kind).toBe('dns')
    expect(detect('version 1.2.3.4.5')).toEqual([])
  })
  it('masques', () => {
    expect(isMask('255.255.255.0')).toBe(true)
    expect(isMask('255.255.0.255')).toBe(false)
    expect(isWildcard('0.0.0.255')).toBe(true)
    expect(isWildcard('0.0.0.0')).toBe(false)
  })
})

describe('gros blocs', () => {
  it('une très longue ligne ne fige pas', async () => {
    const { detect, MAX_FOUND } = await import('../src/modules/detect')
    const t0 = performance.now()
    const r = detect('1.2.3.4 '.repeat(25000) + '\n' + 'ping srv-' .repeat(5000))
    expect(performance.now() - t0).toBeLessThan(1500)
    expect(r.reduce((n, c) => n + c.spans.length, 0)).toBeLessThanOrEqual(MAX_FOUND)
  })
})

describe('« ip route 0.0.0.0 0.0.0.0 » (audit 0.3.0, M8)', () => {
  it('réseau et masque deviennent deux variables distinctes', () => {
    const text = 'ip route 0.0.0.0 0.0.0.0 192.168.1.254'
    const c = detect(text)
    expect(c.map((x) => [x.value, x.kind, x.spans.length])).toEqual([['0.0.0.0', 'ip', 1], ['0.0.0.0', 'masque', 1], ['192.168.1.254', 'passerelle', 1]])
    const body = toTemplate(text, c)
    expect(body).toBe('ip route {ip=0.0.0.0} {masque=0.0.0.0} {passerelle=192.168.1.254}')
    expect(fill(body, { ip: '10.0.0.0', masque: '255.0.0.0', passerelle: '192.168.1.254' })).toBe('ip route 10.0.0.0 255.0.0.0 192.168.1.254')
  })
  it('dans une ACL, le 0.0.0.0 qui suit une adresse est un masque inverse', () => {
    const c = detect('access-list 10 permit 10.0.0.5 0.0.0.0')
    expect(c.map((x) => x.kind)).toEqual(['ip', 'wildcard'])
  })
})

describe('« ⚡ En commande » : erreur → focus sur le champ fautif', () => {
  it('nom de variable invalide : la fenêtre se rouvre sur ce nom', async () => {
    const { openCodeToCommand } = await import('../src/modules/ui')
    document.body.replaceChildren()
    const done = openCodeToCommand('ip route 0.0.0.0 0.0.0.0 192.168.1.254')
    await new Promise((r) => setTimeout(r, 0))
    const names = [...document.querySelectorAll<HTMLInputElement>('.c2c-name')]
    expect(names.map((n) => n.value)).toEqual(['ip', 'masque', 'passerelle'])
    names[1].value = '1masque'; names[1].dispatchEvent(new Event('input'))
    document.querySelector<HTMLButtonElement>('.dlg-btns .btn.primary')!.click()
    await new Promise((r) => setTimeout(r, 0))
    expect(document.querySelector('.lock-msg')!.textContent).toContain('1masque')
    expect(document.activeElement).toBe(names[1])
    // nom de la commande vide : focus sur le nom
    names[1].value = 'masque'; names[1].dispatchEvent(new Event('input'))
    const nm = document.querySelector<HTMLInputElement>('input[aria-label="Nom de la commande"]')!
    nm.value = ''
    document.querySelector<HTMLButtonElement>('.dlg-btns .btn.primary')!.click()
    await new Promise((r) => setTimeout(r, 0))
    expect(document.activeElement).toBe(nm)
    ;[...document.querySelectorAll<HTMLButtonElement>('.dlg-btns .btn')].find((b) => !b.classList.contains('primary'))!.click()
    await done
  })
})
