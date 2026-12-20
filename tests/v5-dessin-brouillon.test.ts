/**
 * Audit 0.3.8 v5 (données C1) : la copie de secours d'un dessin pas encore « Terminé » reste sur l'appareil
 * (jamais synchronisée ni mise dans une sauvegarde), et le cadre du dessin ne peut ni la lire ni l'écrire.
 */
import { describe, it, expect } from 'vitest'
import { isLocalOnly } from '../src/store/vault-files'
import { inkMeta } from '../src/drawing/bridge'
import { INK_DRAFT, INK_ICONS, INK_LIB } from '../src/drawing/ink-prefs'

describe('copie de secours du dessin', () => {
  it('propre à l’appareil, contrairement aux réglages du dessin', () => {
    expect(INK_DRAFT).toBe('ink:brouillon')
    expect(isLocalOnly(INK_DRAFT)).toBe(true)
    expect(isLocalOnly(INK_ICONS)).toBe(false)
    expect(isLocalOnly(INK_LIB)).toBe(false)
  })
  it('refusée au cadre du dessin', async () => {
    await expect(inkMeta({ op: 'get', k: 'brouillon' })).rejects.toThrow('réglage inconnu')
    await expect(inkMeta({ op: 'set', k: 'brouillon', v: [] })).rejects.toThrow('réglage inconnu')
  })
})
