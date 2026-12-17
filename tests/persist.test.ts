import { describe as d, it, expect } from 'vitest'
import { describe, fmtBytes, nearFull } from '../src/store/persist'

d('stockage du navigateur', () => {
  it('formate les tailles', () => {
    expect(fmtBytes(500)).toBe('1 Ko')
    expect(fmtBytes(3_400_000)).toBe('3,4 Mo')
    expect(fmtBytes(250_000_000)).toBe('250 Mo')
    expect(fmtBytes(120e9)).toBe('120,0 Go')
  })
  it('protégé et peu rempli : pas d’alerte', () => {
    const r = describe({ persisted: true, usage: 4e6, quota: 100e9 }, false)
    expect(r.warn).toBe(false)
    expect(r.text).toContain('Protégé')
    expect(r.text).toContain('(moins de 1 %)')
  })
  it('non protégé sans synchro : alerte et conseil', () => {
    const r = describe({ persisted: false, usage: 4e6, quota: 100e9 }, false)
    expect(r.warn).toBe(true)
    expect(r.text).toContain('seule copie')
  })
  it('non protégé avec synchro : informatif seulement', () => {
    const r = describe({ persisted: false, usage: 4e6, quota: 100e9 }, true)
    expect(r.warn).toBe(false)
    expect(r.text).not.toContain('seule copie')
  })
  it('presque plein : alerte même avec synchro', () => {
    const i = { persisted: true, usage: 92, quota: 100 }
    expect(nearFull({ persisted: true, usage: 85, quota: 100 })).toBe(false)
    expect(nearFull(i)).toBe(true)
    expect(describe(i, true).warn).toBe(true)
  })
  it('navigateur sans API : rien d’inventé', () => {
    const r = describe({ persisted: null, usage: null, quota: null }, false)
    expect(r.text).toBe('')
    expect(r.warn).toBe(false)
  })
})
