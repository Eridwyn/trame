import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { FONTS, FONT_IDS, SPAN_SIZES } from '../src/ui/fonts'
import { safeCssValue } from '../src/sanitize'

const css = readFileSync('src/styles.css', 'utf8')

describe('polices du texte', () => {
  it('chaque police a sa règle data-font dans styles.css, avec les mêmes familles', () => {
    for (const [id, , stack] of FONTS) expect(css).toContain(`[data-font="${id}"]{font-family:${stack}}`)
  })
  it('les tailles d’un passage sont relatives et passent la liste blanche CSS', () => {
    for (const [, size] of SPAN_SIZES) if (size) { expect(size).toMatch(/em$/); expect(safeCssValue('font-size', size)).toBe(true) }
  })
  it('noms de police connus seulement', () => {
    expect(FONT_IDS.has('livre')).toBe(true)
    expect(FONT_IDS.has('Comic Sans MS')).toBe(false)
  })
})
