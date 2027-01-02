// Une ligne cachée par un filtre ne part jamais chez quelqu'un d'autre : ni son texte, ni ses images, ni ses titres, ni ses liens.
import { describe, expect, test } from 'vitest'
import type { JSONContent } from '@tiptap/core'
import { noteBody } from '../src/share/render'
import { backlinks, collect } from '../src/share/collect'
import { visibleDoc } from '../src/editor/table/visible'
import { publicClass, readOptions, writeOptions } from '../src/editor/table/options'
import type { Note } from '../src/model'

const T = (text: string): JSONContent => ({ type: 'text', text })
const P = (...c: JSONContent[]): JSONContent => ({ type: 'paragraph', content: c })
const cell = (c: JSONContent[], type = 'tableCell'): JSONContent => ({ type, content: c })
const cls = (off: string[], key = 'site') => { const o = readOptions('tr2'); o.hidden.set(key, off); return writeOptions(o)! }
const table = (hidden: JSONContent[], off: string[]): JSONContent => ({ type: 'doc', content: [{ type: 'sommaire' }, { type: 'table', attrs: { cls: cls(off) }, content: [
  { type: 'tableRow', content: [cell([P(T('Client'))], 'tableHeader'), cell([P(T('Site'))], 'tableHeader')] },
  { type: 'tableRow', content: [cell([P(T('visible'))]), cell([P(T('Metz'))])] },
  { type: 'tableRow', content: [cell([P(T('SECRET'))]), cell(hidden)] },
] }] })
const item = (t: string) => ({ type: 'listItem', content: [P(T(t))] })

describe('lignes cachées', () => {
  const kinds: [string, JSONContent[], string][] = [
    ['texte', [P(T('Lyon'))], 'Lyon'], ['deux paragraphes', [P(T('Lyon')), P(T('Paris'))], 'Lyon\nParis'],
    ['puces', [{ type: 'bulletList', content: [item('Lyon'), item('Paris')] }], 'Lyon\nParis'], ['titre', [{ type: 'heading', attrs: { level: 2 }, content: [T('Lyon')] }], 'Lyon'],
    ['tâches', [{ type: 'taskList', content: [{ type: 'taskItem', attrs: { checked: false }, content: [P(T('Lyon'))] }] }], 'Lyon'], ['citation', [{ type: 'blockquote', content: [P(T('Lyon'))] }], 'Lyon'],
  ]
  test.each(kinds)('%s : absentes de la page, et comptées', (_n, content, value) => {
    const html = noteBody(table(content, [value]), new Set())
    expect(html).toContain('visible')
    expect(html).not.toMatch(/SECRET|Lyon|cache\./)
    expect(html).toContain('1 ligne sur 2')
  })
  test('ses liens ne comptent pas', () => {
    const doc = table([P(T('Lyon'), { type: 'noteLink', attrs: { id: 'x', title: 'Client X' } })], ['LyonClient X'])
    const notes = [{ id: 'a', title: 'A', doc }, { id: 'x', title: 'X', doc: { type: 'doc', content: [P(T('…'))] } }] as unknown as Note[]
    expect(JSON.stringify(visibleDoc(doc))).not.toContain('Client X')
    expect(backlinks(notes).size).toBe(0)
    expect(collect(new Map(notes.map((n) => [n.id, n])), ['a'], 1).map((n) => n.id)).toEqual(['a'])
  })
  test('la note elle-même n’est pas touchée', () => { const d = table([P(T('Lyon'))], ['Lyon']), was = JSON.stringify(d); visibleDoc(d); expect(JSON.stringify(d)).toBe(was) })
  test('aucune classe ne trahit une valeur, même à l’ancien aspect ou abîmée', () => {
    expect([publicClass(cls(['Secret']).replace('tr2', '').trim()), publicClass('cache.a.b.SECRET inkplan'), publicClass('tr2 vu.1.2')]).toEqual(['', 'inkplan', 'tr2'])
  })
})

test('un bloc HTML repris d’ailleurs, tout en titres, ne fait pas échouer la page', () => {
  const doc = { type: 'doc', content: [{ type: 'rawHtml', attrs: { html: '<table class="tr2"><thead><tr><th>A</th></tr><tr><th>B</th></tr></thead></table>' } }] }
  expect(noteBody(doc, new Set())).toContain('B')
})
