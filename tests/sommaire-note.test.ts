import { afterEach, describe, expect, it } from 'vitest'
import { Editor, generateJSON, getSchema, type JSONContent } from '@tiptap/core'
import { schemaExtensions } from '../src/editor/schema'
import { numbers } from '../src/editor/sommaire'
import { canRead, readableCopy } from '../src/editor/editor'
import { buildPage, noteBody } from '../src/share/render'
import { cleanPage } from '../src/sanitize'
import { slimNodes, restore, parseAnswer, toHtml, type Objs } from '../src/ai/markers'
import type { Note } from '../src/model'

const open: Editor[] = []
afterEach(() => { open.splice(0).forEach((e) => e.destroy()) })
const make = (html: string) => { const e = new Editor({ extensions: schemaExtensions(), content: html }); open.push(e); return e }
const types = (e: Editor) => e.getJSON().content!.map((n) => n.type)
const dom = (html: string) => new DOMParser().parseFromString(html, 'text/html')
const lines = (root: ParentNode) => [...root.querySelectorAll('.som-a')].map((a) => a.textContent)
const PLAN = '<div class="sommaire"></div><h1>Un</h1><h2>Deux</h2><h3>Trois</h3><h2>Quatre</h2><h4>Détail</h4><h1>Cinq</h1>'
const doc = (html: string) => generateJSON(html, schemaExtensions()) as JSONContent

describe('bloc « Sommaire » dans la note', () => {
  it('numérote les titres selon leur place', () => {
    expect(numbers([0, 1, 1, 2, 2, 1, 0, 1])).toEqual(['1', '1.1', '1.2', '1.2.1', '1.2.2', '1.3', '2', '2.1'])
    expect(numbers([])).toEqual([])
  })

  it('affiche les titres et suit leurs changements', async () => {
    const e = make(PLAN)
    expect(lines(e.view.dom)).toEqual(['1 Un', '1.1 Deux', '1.1.1 Trois', '1.2 Quatre', '2 Cinq'])
    e.commands.insertContentAt(e.state.doc.content.size, '<h2>Six</h2>')
    await new Promise((r) => setTimeout(r, 200))
    expect(lines(e.view.dom).at(-1)).toBe('2.1 Six')
  })

  it('n’enregistre que sa place dans la note, jamais la liste', () => {
    const e = make(PLAN)
    expect(e.getJSON().content![0]).toEqual({ type: 'sommaire' })
    expect(generateJSON(e.getHTML(), schemaExtensions()).content[0]).toEqual({ type: 'sommaire' })
    // un sommaire déjà rempli (page exportée recollée) redevient un seul bloc, sans doubler les lignes
    expect(doc('<div class="sommaire"><div>Sommaire</div><a href="#x">1 Un</a></div><p>x</p>').content!.map((n) => n.type)).toEqual(['sommaire', 'paragraph'])
  })

  it('se pose sans couper une phrase', () => {
    const e = make('<p>une phrase entière</p><p></p><ul><li><p>puce</p></li></ul>')
    e.chain().setTextSelection(5).insertSommaire().run()
    expect(types(e)).toEqual(['paragraph', 'sommaire', 'paragraph', 'bulletList', 'paragraph'])
    expect(e.state.doc.child(0).textContent).toBe('une phrase entière')
    // ligne vide : remplacée
    const f = make('<p>a</p><p></p><p>b</p>')
    f.chain().setTextSelection(4).insertSommaire().run()
    expect(types(f)).toEqual(['paragraph', 'sommaire', 'paragraph'])
    // début de bloc : juste avant ; fin de note : une ligne pour continuer
    const g = make('<h1>Titre</h1>')
    g.chain().setTextSelection(1).insertSommaire().run()
    expect(types(g).slice(0, 2)).toEqual(['sommaire', 'heading'])
    const h = make('<p>fin</p>')
    h.chain().setTextSelection(4).insertSommaire().insertContent('suite').run()
    expect(types(h)).toEqual(['paragraph', 'sommaire', 'paragraph'])
    expect(h.getText()).toContain('suite')
  })

  it('dans le PDF et les partages : chaque ligne mène au bon titre', () => {
    const d = dom(noteBody(doc(PLAN), new Set(), 'abc'))
    const links = [...d.querySelectorAll('.som-a')]
    expect(lines(d)).toEqual(['1 Un', '1.1 Deux', '1.1.1 Trois', '1.2 Quatre', '2 Cinq'])
    expect(links.map((a) => d.querySelector(a.getAttribute('href')!)?.textContent)).toEqual(['Un', 'Deux', 'Trois', 'Quatre', 'Cinq'])
    // liens internes : ils restent dans la page
    expect(links.every((a) => !a.hasAttribute('target'))).toBe(true)
  })

  it('page de plusieurs notes : ancres uniques, gardées par le nettoyage du lecteur', () => {
    const n = (id: string): Note => ({ id, title: id, folder: 'F', created: 1, updated: 1, doc: doc(PLAN) }) as Note
    const d = dom(cleanPage(buildPage([n('a1'), n('b2')], { title: 'T' })))
    const ids = [...d.querySelectorAll('[id]')].map((x) => x.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const s of d.querySelectorAll('section')) for (const a of s.querySelectorAll('.som-a')) expect(s.querySelector(a.getAttribute('href')!)).toBeTruthy()
    expect(d.querySelectorAll('.som-a').length).toBe(10)
  })

  it('sans sommaire, la page partagée ne change pas ; sans titre, le bloc disparaît', () => {
    expect(noteBody(doc('<h1>Un</h1>'), new Set(), 'a')).toBe('<h1>Un</h1>')
    expect(noteBody(doc('<div class="sommaire"></div><p>x</p>'), new Set(), 'a')).toBe('<p>x</p>')
  })

  it('un titre piégé reste du texte', () => {
    const d = dom(noteBody({ type: 'doc', content: [{ type: 'sommaire' }, { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: '<img src=x onerror=alert(1)>' }] }] }, new Set(), 'a'))
    expect(d.querySelector('img')).toBeNull()
    expect(lines(d)).toEqual(['1 <img src=x onerror=alert(1)>'])
  })

  it('l’assistant IA le garde à sa place', () => {
    const objs: Objs = { list: [] }
    const slim = slimNodes(doc(PLAN).content, objs)
    expect(toHtml(slim)).toContain('[obj:1]')
    expect(restore(parseAnswer('<p>[obj:1]</p><h1>Un</h1>'), objs, new Set()).map((x) => x.type)).toEqual(['sommaire', 'heading'])
  })

  it('une version de Trame qui ne le connaît pas garde la note en lecture seule, sans rien perdre', () => {
    const old = getSchema(schemaExtensions().filter((x) => x.name !== 'sommaire'))
    const d = doc(PLAN)
    expect(canRead(old, d)).toBe(false)
    expect(readableCopy(old, d).content!.length).toBe(d.content!.length)
  })
})
