import { describe, it, expect, afterEach } from 'vitest'
import { Editor } from '@tiptap/core'
import { schemaExtensions } from '../src/editor/schema'
import { headings, depths, headingEl } from '../src/editor/toc'

const open: Editor[] = []
afterEach(() => { open.splice(0).forEach((e) => e.destroy()) })
const make = (html: string) => { const e = new Editor({ extensions: schemaExtensions(), content: html }); open.push(e); return e }

describe('sommaire de la note', () => {
  it('liste les titres H1 à H3 dans l’ordre, sans les vides ni les H4', () => {
    const e = make('<h1>Réseau</h1><p>texte</p><h2>VLAN  10</h2><h3>Ports</h3><h4>Détail</h4><h2></h2><h1>Linux</h1>')
    expect(headings(e.state.doc).map((x) => [x.level, x.text])).toEqual([[1, 'Réseau'], [2, 'VLAN 10'], [3, 'Ports'], [1, 'Linux']])
  })
  it('trouve aussi les titres dans les tableaux et les citations', () => {
    const e = make('<blockquote><h2>Cité</h2></blockquote><table><tbody><tr><td><h3>Dans un tableau</h3></td></tr></tbody></table>')
    expect(headings(e.state.doc).map((x) => x.text)).toEqual(['Cité', 'Dans un tableau'])
  })
  it('range les titres en arbre, même quand un niveau manque', () => {
    const items = [1, 3, 2, 3, 1, 2].map((level, i) => ({ pos: i, level, text: 't' + i }))
    expect(depths(items)).toEqual([0, 1, 1, 2, 0, 1])
    expect(depths([{ pos: 0, level: 2, text: 'a' }, { pos: 1, level: 3, text: 'b' }, { pos: 2, level: 1, text: 'c' }])).toEqual([0, 1, 0])
  })
  it('retrouve l’élément affiché de chaque titre', () => {
    const e = make('<p>intro</p><h2>Section</h2>')
    const [it] = headings(e.state.doc)
    expect(headingEl(e, it.pos)?.tagName).toBe('H2')
  })
})
