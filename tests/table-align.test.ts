import { describe, it, expect, afterEach } from 'vitest'
import { Editor } from '@tiptap/core'
import { CellSelection } from '@tiptap/pm/tables'
import { schemaExtensions } from '../src/editor/schema'
import { alignCells, cellsAlign } from '../src/editor/table-align'

// éditeurs détruits après chaque test : sinon leurs minuteries tournent après la fin de l'environnement DOM (« document is not defined »)
const open: Editor[] = []
afterEach(() => { open.splice(0).forEach((e) => e.destroy()) })
const make = () => { const e = new Editor({ extensions: schemaExtensions(), content: '<table><tbody><tr><th><p>A</p></th><th><p>B</p></th></tr><tr><td><p>1</p><p>1bis</p></td><td><p>2</p></td></tr></tbody></table>' }); open.push(e); return e }
const aligns = (e: Editor) => { const out: (string | null)[] = []; e.state.doc.descendants((n) => { if (n.type.name === 'paragraph') out.push(n.attrs.textAlign) }); return out.slice(0, 5) } // + paragraphe final ajouté après le tableau

describe('alignement horizontal dans les tableaux', () => {
  it('cellule du curseur : tous ses paragraphes', () => {
    const e = make()
    let pos = 0; e.state.doc.descendants((n, p) => { if (n.isText && n.text === '1') pos = p })
    e.commands.setTextSelection(pos)
    alignCells(e, 'center')
    expect(aligns(e)).toEqual([null, null, 'center', 'center', null])
    expect(cellsAlign(e)).toBe('center')
  })
  it('plusieurs cellules sélectionnées, puis retour à gauche', () => {
    const e = make()
    const cells: number[] = []; e.state.doc.descendants((n, p) => { if (n.type.name === 'tableCell' || n.type.name === 'tableHeader') cells.push(p) })
    e.view.dispatch(e.state.tr.setSelection(CellSelection.create(e.state.doc, cells[0], cells[3])))
    alignCells(e, 'right')
    expect(aligns(e)).toEqual(['right', 'right', 'right', 'right', 'right'])
    e.view.dispatch(e.state.tr.setSelection(CellSelection.create(e.state.doc, cells[0], cells[3])))
    alignCells(e, null)
    expect(aligns(e)).toEqual([null, null, null, null, null])
  })
})

describe('tableau centré dans la page (0.3.10)', () => {
  it('le bouton pose data-align="center" sur le tableau, gardé dans le HTML (PDF, partage) et relu', () => {
    const e = make()
    let pos = 0; e.state.doc.descendants((n, p) => { if (n.isText && n.text === '2') pos = p })
    e.commands.setTextSelection(pos)
    e.chain().updateAttributes('table', { align: 'center' }).run()
    expect(e.getAttributes('table').align).toBe('center')
    expect(e.view.dom.querySelector('table')!.getAttribute('data-align')).toBe('center')
    const html = e.getHTML()
    expect(html).toContain('data-align="center"')
    const e2 = new Editor({ extensions: schemaExtensions(), content: html }); open.push(e2)
    let t: string | null = null; e2.state.doc.descendants((n) => { if (n.type.name === 'table') t = n.attrs.align })
    expect(t).toBe('center')
    e.chain().updateAttributes('table', { align: null }).run()
    expect(e.getHTML()).not.toContain('data-align')
  })
})
