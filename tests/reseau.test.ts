import { describe, it, expect } from 'vitest'
import { parseIp, calcNet, i2ip, splitEqual, vlsm, parseNeeds, ip2i } from '../src/tools/reseau'

describe('outils réseau', () => {
  it('calcul IP /26', () => {
    const r = parseIp('192.168.1.10/26')
    if ('err' in r) throw new Error(r.err)
    const c = calcNet(r.ipN, r.p)
    expect([i2ip(c.net), i2ip(c.bc), i2ip(c.first), i2ip(c.last), c.hosts]).toEqual(['192.168.1.0', '192.168.1.63', '192.168.1.1', '192.168.1.62', 62])
  })
  it('masque écrit en clair et masque invalide', () => {
    expect(parseIp('10.0.0.5 255.255.255.0')).toMatchObject({ p: 24 })
    expect(parseIp('10.0.0.5 255.0.255.0')).toHaveProperty('err')
  })
  it('découpage en 4', () => {
    const r = splitEqual(ip2i('192.168.1.0'), 24, 4, 's')
    if ('err' in r) throw new Error(r.err)
    expect(r.rows.map((x) => x.net)).toEqual(['192.168.1.0/26', '192.168.1.64/26', '192.168.1.128/26', '192.168.1.192/26'])
  })
  it('VLSM : du plus grand au plus petit, alignés, sans chevauchement', () => {
    const r = vlsm(ip2i('192.168.10.0'), 24, parseNeeds('Admin 50, Compta 20\nWAN 2; Wifi 100'))
    if ('err' in r) throw new Error(r.err)
    expect(r.rows.map((x) => [x.name, x.net])).toEqual([
      ['Wifi', '192.168.10.0/25'], ['Admin', '192.168.10.128/26'], ['Compta', '192.168.10.192/27'], ['WAN', '192.168.10.224/30'],
    ])
    expect(r.free).toBe(28)
  })
  it('VLSM : trop de besoins', () => {
    expect(vlsm(ip2i('192.168.10.0'), 24, parseNeeds('A 200, B 100'))).toHaveProperty('err')
  })
})
