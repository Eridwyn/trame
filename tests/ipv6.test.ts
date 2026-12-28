import { describe, it, expect } from 'vitest'
import { ip62n, shortIp6, longIp6, parseIp6, calcNet6, countTxt, ip6Type, macOf, ptrOf, split6 } from '../src/tools/ipv6'
import { parseIp } from '../src/tools/reseau'

const n = (s: string) => { const r = ip62n(s); if (r === null) throw new Error(s); return r }

describe('calcul IPv6', () => {
  it('abrège selon la RFC 5952', () => {
    for (const [long, short] of [
      ['2001:0DB8:0000:0000:0000:0000:0000:0001', '2001:db8::1'],
      ['2001:db8:0:0:1:0:0:1', '2001:db8::1:0:0:1'], // à égalité, la première suite
      ['2001:0:0:1:0:0:0:1', '2001:0:0:1::1'], // la plus longue
      ['2001:db8:0:1:1:1:1:1', '2001:db8:0:1:1:1:1:1'], // jamais pour un seul groupe
      ['0:0:0:0:0:0:0:0', '::'], ['0:0:0:0:0:0:0:1', '::1'], ['fe80:0:0:0:0:0:0:0', 'fe80::'],
      ['::ffff:192.168.1.10', '::ffff:192.168.1.10'], ['1:2:3:4:5:6:7::', '1:2:3:4:5:6:7:0'],
    ]) expect(shortIp6(n(long))).toBe(short)
  })
  it('développe', () => {
    expect(longIp6(n('2001:db8::1'))).toBe('2001:0db8:0000:0000:0000:0000:0000:0001')
    expect(longIp6(n('64:ff9b::192.0.2.33'))).toBe('0064:ff9b:0000:0000:0000:0000:c000:0221')
  })
  it('refuse ce qui n’est pas une adresse', () => {
    for (const s of ['', ':', ':::', '1::2::3', '2001:db8', '1:2:3:4:5:6:7:8:9', '1:2:3:4::5:6:7:8', '12345::', 'g::', ':1:2:3:4:5:6:7', '::1:', '::1.2.3.256', '1.2.3.4']) expect(ip62n(s), s).toBeNull()
    expect(parseIp6('2001:db8::/129')).toHaveProperty('err')
    expect(parseIp6('<img src=x>')).toEqual({ err: 'Adresse IPv6 invalide.' })
    expect(parseIp6('192.168.1.1/24')).toMatchObject({ err: expect.stringContaining('IPv4') })
    expect(parseIp('2001:db8::1/64')).toMatchObject({ err: expect.stringContaining('IPv6') })
  })
  it('lit le préfixe, la zone, et prend /64 sans préfixe', () => {
    expect(parseIp6(' FE80::1%eth0/10 ')).toMatchObject({ ip: n('fe80::1'), p: 10, note: '' })
    expect(parseIp6('fe80::1')).toMatchObject({ p: 64, note: expect.stringContaining('/64') })
  })
  it('réseau, dernière adresse et nombre', () => {
    const c = calcNet6(n('2001:db8:acad:12::10'), 48)
    expect([shortIp6(c.net), shortIp6(c.last)]).toEqual(['2001:db8:acad::', '2001:db8:acad:ffff:ffff:ffff:ffff:ffff'])
    expect(calcNet6(n('::1'), 128)).toEqual({ net: 1n, last: 1n, count: 1n })
    expect(calcNet6(n('ffff::'), 0)).toEqual({ net: 0n, last: (1n << 128n) - 1n, count: 1n << 128n })
    expect(countTxt(1n << 64n)).toBe('2⁶⁴ (≈ 1,8 × 10¹⁹)')
    expect(countTxt(65536n).replace(/\s/g, ' ')).toBe('65 536')
  })
  it('type', () => {
    for (const [a, t] of [['::1', 'Bouclage'], ['::', 'Non spécifiée'], ['fe80::1', 'Lien local'], ['fd12::1', 'Locale unique'], ['2a01:e0a::1', 'Globale'], ['2001:db8::1', 'Documentation'],
      ['2001:4860:4860::8888', 'Globale'], ['ff02::1', 'Multicast (ff00::/8), portée : ce lien'], ['::ffff:10.0.0.1', 'IPv4'], ['4000::', 'Réservée']]) expect(ip6Type(n(a)), a).toContain(t)
  })
  it('adresse MAC et DNS inverse', () => {
    expect(macOf(n('fe80::21a:2bff:fe3c:4d5e'))).toBe('00:1a:2b:3c:4d:5e')
    expect(macOf(n('2001:db8::1'))).toBeNull()
    expect(ptrOf(n('2001:db8::567:89ab'))).toBe('b.a.9.8.7.6.5.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.8.b.d.0.1.0.0.2.ip6.arpa')
  })
  it('découpe par taille ou par nombre', () => {
    const r = split6(n('2001:db8:acad::'), 48, 64, 'p')
    if ('err' in r) throw new Error(r.err)
    expect([r.count, r.rows.length, r.rows[1], r.rows[255].net]).toEqual([65536n, 256, { n: 2, net: '2001:db8:acad:1::/64', last: '2001:db8:acad:1:ffff:ffff:ffff:ffff' }, '2001:db8:acad:ff::/64'])
    const s = split6(n('2001:db8:acad::'), 48, 5, 's')
    expect(s).toMatchObject({ np: 51, count: 8n })
    expect('rows' in s && s.rows[7].net).toBe('2001:db8:acad:e000::/51')
    expect(split6(0n, 64, 64, 'p')).toMatchObject({ count: 1n })
    for (const bad of [split6(0n, 64, 48, 'p'), split6(0n, 64, 129, 'p'), split6(0n, 127, 4, 's'), split6(0n, 64, NaN, 'p'), split6(0n, 64, 0, 's')]) expect(bad).toHaveProperty('err')
  })
})
