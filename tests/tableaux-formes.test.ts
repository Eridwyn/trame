// @vitest-environment happy-dom
/** Les autres formes d'un tableau : quand elles sont proposées, ce qu'elles calculent, et ce qui part au PDF. */
import { describe, expect, it } from 'vitest'
import { dress, gridOf } from '../src/editor/table/dress'
import { dressTables } from '../src/editor/table/export'
import { publicClass, readOptions, writeOptions } from '../src/editor/table/options'
import { chartOf, measures, parentColumn, ratioOf, shapesOf, viewOf, type Seen } from '../src/editor/table/shapes'
import { cleanPage } from '../src/sanitize'

const seen = (rows: string[][], cls = 'tr2'): Seen => {
  const g = gridOf(rows.map((r, i) => r.map((text) => ({ text, head: !i, rows: 1, cols: 1, plain: true }))))
  return { g, d: dress(g, cls), o: readOptions(cls) }
}
const names = (s: Seen) => shapesOf(s).map((x) => x.view)
const LAMPS = [['Projecteur', 'Prix', 'Luminosité'], ['A', '400', '4000 lumens'], ['B', '500', '4000 lumens'], ['C', '300', '2400 lumens']]
const page = (rows: string[][], cls: string) => {
  const box = document.createElement('div')
  box.innerHTML = `<div class="tableWrapper"><table class="${cls}"><tbody>${rows.map((r, i) => `<tr>${r.map((c) => (i ? `<td><p>${c}</p></td>` : `<th><p>${c}</p></th>`)).join('')}</tr>`).join('')}</tbody></table></div>`
  dressTables(box)
  return box
}

describe('formes : proposées seulement quand elles servent', () => {
  it('petit tableau de texte, ancien tableau : aucune ; réseau : son schéma', () => {
    expect(names(seen([['Pays', 'Capitale'], ['France', 'Paris'], ['Italie', 'Rome']]))).toEqual([])
    expect(names(seen([['Tâche', 'Qui', 'État'], ['a', 'Léa', 'Fait'], ['b', 'Tom', 'À faire']], ''))).toEqual([])
    expect(names(seen([['Équipement', 'Adresse IP', 'Notes'], ['PC-1', '10.0.0.1', ''], ['PC-2', '10.0.0.2', '']]))).toEqual(['deux', 'sch'])
  })
  it('code postal, numéro, téléphone : pas des mesures', () => {
    expect(measures(seen([['Ville', 'Code postal', 'Tél'], ['A', '75000', '12'], ['B', '69000', '13'], ['C', '13000', '14']]))).toEqual([])
    expect(measures(seen([['Ville', 'Habitants'], ['A', '12 h'], ['B', '13 km'], ['C', '14']]))).toEqual([])
  })
  it('une forme qui ne convient plus laisse voir le tableau', () => {
    const rows = [['Tâche', 'Qui', 'État'], ['a', 'Léa', 'Fait'], ['b', 'Tom', 'À faire']]
    expect(viewOf(seen(rows, 'tr2 vue-etat'))).toBe('etat')
    expect(viewOf(seen(rows.map((r) => r.slice(0, 2)), 'tr2 vue-etat'))).toBeNull()
  })
})
describe('graphique', () => {
  it('prix et luminosité : croisé, avec le meilleur rapport', () => {
    const s = seen(LAMPS), c = chartOf(s)
    expect(c?.kind).toBe('xy')
    const r = ratioOf(s)!
    expect([r.best, r.text(10)]).toEqual([[1], '10 lumens par euro'])
  })
  it('note sans unité : phrase lisible', () => {
    const r = ratioOf(seen([['Hôtel', 'Prix', 'Note'], ['A', '100', '8'], ['B', '100', '9'], ['C', '200', '9,5']]))!
    expect(r.text(0.09).replace(/\u00a0/g, ' ')).toBe('11,11 € le point')
  })
  it('deux colonnes dont on ne sait pas le sens : des barres ; le choix à la main l’emporte', () => {
    const rows = [['Site', 'Postes', 'Imprimantes'], ['A', '12', '2'], ['B', '30', '4'], ['C', '8', '1']]
    expect(chartOf(seen(rows))?.kind).toBe('bar')
    expect(chartOf(seen(rows, 'tr2 vue-gr graph.xy.imprimantes.postes'))).toMatchObject({ kind: 'xy', x: 2, y: 1 })
  })
})
it('organigramme : jamais de boucle', () => {
  expect(parentColumn(seen([['Nom', 'Sous'], ['A', ''], ['B', 'A'], ['C', 'B']]))).toBe(1)
  expect(parentColumn(seen([['Nom', 'Sous'], ['A', ''], ['B', 'C'], ['C', 'B']]))).toBe(-1)
})
it('réglages : gardés en mots de la classe, retirés d’une page partagée', () => {
  const cls = 'tr2 vue-gr graph.xy.prix.note vue-futur'
  expect(new Set(writeOptions(readOptions(cls))!.split(' '))).toEqual(new Set(cls.split(' ')))
  expect(publicClass(cls)).toBe('tr2')
})
describe('PDF et page partagée', () => {
  it('le graphique part en image, et survit au nettoyage d’un lien partagé', () => {
    const box = page(LAMPS, 'tr2 vue-gr')
    expect(box.querySelector('table')).toBeNull()
    const clean = cleanPage(`<body>${box.innerHTML}</body>`)
    expect(clean).toContain('data:image/svg+xml')
    expect(clean).toContain('Meilleur rapport')
    expect(clean).toContain('4000 lumens'.slice(4).trim())
  })
  it('les barres gardent leur longueur', () => {
    const clean = cleanPage(`<body>${page(LAMPS, 'tr2 vue-gr graph.bar').innerHTML}</body>`)
    expect(clean.split('<body>')[1].match(/width:\s*[\d.]+%/g)?.length).toBe(6)
  })
  it('calendrier : aucun mois n’est oublié', () => {
    const rows = [['Quoi', 'Date', 'Lieu'], ['a', '03/01/2027', 'x'], ['b', '08/06/2027', 'x'], ['c', '08/09/2028', 'x'], ['d', '08/10/2028', 'x'], ['e', '', 'x']]
    expect(page(rows, 'tr2 vue-cal').querySelectorAll('.tv-event').length).toBe(5)
    expect(page(rows.slice(0, 3), 'tr2 vue-cal').querySelectorAll('.tv-month').length).toBe(2)
  })
  it('fiches et états : tout le texte est là', () => {
    const rows = [['Tâche', 'Qui', 'État', 'Notes'], ['Câbles', 'Léa', 'Fait', 'baie 2'], ['Switch', 'Tom', '', 'VLAN 10']]
    for (const v of ['fic', 'etat']) { const t = page(rows, `tr2 vue-${v}`).textContent!; for (const w of ['Câbles', 'Léa', 'Fait', 'baie 2', 'Switch', 'Tom', 'VLAN 10']) expect(t).toContain(w) }
  })
})
