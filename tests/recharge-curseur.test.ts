/** Note rechargée par la synchro : le curseur reste où on écrivait, et aucun bloc ne se retrouve sélectionné tout seul. */
import { describe, it, expect, afterEach } from 'vitest'
import { Editor, type JSONContent } from '@tiptap/core'
import { NodeSelection } from '@tiptap/pm/state'
import { schemaExtensions } from '../src/editor/schema'
import { loadDoc } from '../src/editor/editor'

const P = (t = ''): JSONContent => ({ type: 'paragraph', ...(t ? { content: [{ type: 'text', text: t }] } : {}) })
const D = (t = 'a'): JSONContent => ({ type: 'drawing', attrs: { src: 'data:image/svg+xml,' + t } })
const note = (...content: JSONContent[]): JSONContent => ({ type: 'doc', content })
let editor: Editor
const make = (...content: JSONContent[]) => (editor = new Editor({ element: document.body.appendChild(document.createElement('div')), extensions: schemaExtensions(), content: note(...content) }))
afterEach(() => { editor.destroy(); document.body.innerHTML = '' })
/** le curseur juste après ce texte */
const after = (text: string) => editor.state.doc.descendants((n, pos) => { if (n.isText && n.text!.includes(text)) editor.commands.setTextSelection(pos + n.text!.indexOf(text) + text.length) })
const where = () => { const { $from, empty } = editor.state.selection; return empty && $from.parent.isTextblock ? $from.parent.textContent.slice(0, $from.parentOffset) + '§' + $from.parent.textContent.slice($from.parentOffset) : editor.state.selection.constructor.name }

describe('curseur après une recharge de la note', () => {
  it.each([
    ['texte ajouté avant', [D(), P('un plus long'), P('Fin')], 'Fi§n'],
    ['bloc ajouté avant', [D(), D('b'), P('un'), P('Fin')], 'Fi§n'],
    ['bloc retiré avant', [P('un'), P('Fin')], 'Fi§n'],
    ['texte ajouté après', [D(), P('un'), P('Fin'), P('encore')], 'Fi§n'],
  ])('%s : il reste au même mot', (_, content, veut) => {
    make(D(), P('un'), P('Fin')); after('Fi')
    loadDoc(editor, note(...content), true)
    expect(where()).toBe(veut)
  })
  it('sa ligne retirée ailleurs : le schéma du haut n’est pas sélectionné', () => {
    make(D(), P('un'), P('Fin')); after('Fi')
    loadDoc(editor, note(D(), P('un')), true)
    expect(editor.state.selection).not.toBeInstanceOf(NodeSelection)
  })
  it('plus aucun texte : le schéma n’est pas sélectionné', () => {
    make(D(), P('Fin')); after('Fi')
    loadDoc(editor, note(D()), true)
    expect(editor.state.selection).not.toBeInstanceOf(NodeSelection)
  })
  it('un schéma choisi par la personne reste choisi s’il n’a pas changé, sinon non', () => {
    make(P('un'), D(), P('Fin'))
    editor.commands.setNodeSelection(4)
    loadDoc(editor, note(P('un deux'), D(), P('Fin')), true)
    expect((editor.state.selection as NodeSelection).node?.type.name).toBe('drawing')
    loadDoc(editor, note(P('un deux'), D('b'), P('Fin')), true)
    expect(editor.state.selection).not.toBeInstanceOf(NodeSelection)
  })
})
