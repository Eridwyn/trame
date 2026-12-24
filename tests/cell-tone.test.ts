import { describe, it, expect } from 'vitest'
import { cellTone } from '../src/editor/cell-tone'
import { CELL_COLORS } from '../src/ui/toolbar'

describe('texte d’une case colorée', () => {
  it('toutes les couleurs proposées sont claires : texte foncé dans les deux thèmes', () => {
    for (const c of CELL_COLORS) expect(cellTone(c)).toBe('clair')
  })
  it('hexadécimal, court, rgb() et couleur foncée choisie à la main', () => {
    expect(cellTone('#1e3a8a')).toBe('fonce')
    expect(cellTone('#000')).toBe('fonce')
    expect(cellTone('rgb(254, 243, 199)')).toBe('clair')
    expect(cellTone('rgb(20 30 60 / 90%)')).toBe('fonce')
  })
  it('transparente ou illisible : le thème garde la main', () => {
    expect(cellTone('rgba(0, 0, 0, 0.1)')).toBeNull()
    expect(cellTone('var(--x)')).toBeNull()
  })
})
