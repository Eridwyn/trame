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
