/**
 * Audit 0.3.8 v6 (données M3) : une copie de secours de dessin retient le dessin d'origine sous la forme de l'éditeur
 * (images intégrées) ; la note relue de la base a ses images sorties dans le magasin de fichiers. storedForm ramène
 * les deux à la même écriture, sans rien écrire : « Le remettre dans la note » retrouve le dessin à remplacer.
 */
import 'fake-indexeddb/auto'
import { describe, it, expect } from 'vitest'
import * as assets from '../src/store/assets'
import { encodeSvg, externalizeDoc, storedForm } from '../src/store/externalize'

function png(seed: number, size = 6000): string {
  const b = new Uint8Array(size)
  for (let i = 0; i < size; i++) b[i] = (i * 31 + seed * 7) & 255
  return assets.bytesToDataUrl('image/png', b.buffer)
}
const svg = (bg: string, txt = 'R1') => encodeSvg(`<svg xmlns='http://www.w3.org/2000/svg' width='100' height='50'><image href='${bg}' x='0' y='0' width='100' height='50'/><text x="5" y="20">${txt}</text></svg>`)

describe('storedForm', () => {
  it('dessin à image intégrée : même forme que celle enregistrée dans la note', async () => {
    const src = svg(png(1))
    const sink = new Map()
    const doc = await externalizeDoc({ type: 'doc', content: [{ type: 'drawing', attrs: { src } }] }, sink)
    const saved = doc.content![0].attrs!.src as string
    expect(saved).not.toBe(src)
    expect(await storedForm(src)).toBe(saved)
    expect(await storedForm(saved)).toBe(saved)
    expect(sink.size).toBe(1)
  })
  it('photo annotée (image) : même forme que celle enregistrée', async () => {
    const src = png(2)
    const doc = await externalizeDoc({ type: 'doc', content: [{ type: 'image', attrs: { src } }] }, new Map())
    expect(await storedForm(src)).toBe(doc.content![0].attrs!.src)
  })
  it('deux dessins différents restent différents', async () => {
    expect(await storedForm(svg(png(3), 'A'))).not.toBe(await storedForm(svg(png(3), 'B')))
    expect(await storedForm('asset:abc')).toBe('asset:abc')
  })
})
