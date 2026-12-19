import { describe, it, expect } from 'vitest'
import { LIMITS, Window } from '../rdv/src/limit'

describe('limite de débit du point de rendez-vous (audit 0.3.8)', () => {
  it('bloque au-delà du maximum et repasse après la minute', () => {
    let t = 0
    const w = new Window<string>(3, 60_000, () => t)
    expect([w.hit('a'), w.hit('a'), w.hit('a'), w.hit('a')]).toEqual([true, true, true, false])
    expect(w.hit('b')).toBe(true) // une autre adresse n'est pas gênée
    t = 60_001
    expect(w.hit('a')).toBe(true)
  })
  it('chiffres : stricts mais au-dessus d’un usage normal', () => {
    expect(LIMITS.reader).toBe(60)
    expect(LIMITS.host).toBe(10)
  })
  it('oublie une connexion fermée', () => {
    const w = new Window<object>(1)
    const s = {}
    w.hit(s); w.forget(s)
    expect(w.size).toBe(0)
  })
})

describe('plafond du jour', () => {
  it('compte dans la journée et repart à 1 le lendemain', async () => {
    const { countDay } = await import('../rdv/src/limit')
    const t = Date.parse('2026-12-19T10:00:00Z')
    const a = countDay(undefined, t)
    const b = countDay(a, t + 3600_000)
    expect([a.n, b.n]).toEqual([1, 2])
    expect(countDay(b, Date.parse('2026-12-20T00:00:01Z')).n).toBe(1)
    expect(LIMITS.day).toBe(500)
  })
})

describe('clé de limite par adresse', () => {
  it('IPv6 ramenée au /64, IPv4 telle quelle', async () => {
    const { ipKey } = await import('../rdv/src/limit')
    expect(ipKey('81.1.2.3')).toBe('81.1.2.3')
    expect(ipKey('2a01:e0a:12:3400:1:2:3:4')).toBe('2a01:e0a:12:3400::/64')
    expect(ipKey('2a01:e0a:12:3400::99')).toBe(ipKey('2a01:e0a:12:3400:ffff::1'))
    expect(ipKey('2a01:0e0a:0012::1')).toBe('2a01:e0a:12:0::/64')
  })
  it('le compteur du jour reçoit les paquets', async () => {
    const { countDay } = await import('../rdv/src/limit')
    const t = Date.parse('2026-12-19T10:00:00Z')
    expect(countDay({ day: '2026-12-19', n: 30 }, t, 25).n).toBe(55)
  })
})
