import { describe, expect, it } from 'vitest'
import { getSchema, type JSONContent } from '@tiptap/core'
import { schemaExtensions } from '../src/editor/schema'
import { docText } from '../src/editor/text'
import { followKeys, publicClass, readOptions, writeOptions } from '../src/editor/table/options'
import { blurredColumns } from '../src/editor/table/dress'
import { gridFrom, shownGrid } from '../src/editor/table/model'
import { BAR, isSecretTitle } from '../src/secret/words'
import { maskDoc, markCells } from '../src/secret/mask'
import { withZones, zonesOf } from '../src/secret/zones'
import { mergeBlur } from '../src/secret/gate'
import { spotsOf } from '../src/secret/spots'
import { cleanForShare, linksOf } from '../src/share/collect'
import { noteBody } from '../src/share/render'
import { HIDDEN_IMAGE } from '../src/secret/redact'
import { applyHunks, diff, legend, parseAnswer, slimNodes, toHtml, type Objs } from '../src/ai/markers'
import { placesIn, motifOf } from '../src/thread/find'
import { changeDoc } from '../src/thread/change'
import type { Note } from '../src/model'

const schema = getSchema(schemaExtensions())
const t = (text: string, ...marks: string[]): JSONContent => ({ type: 'text', text, ...(marks.length ? { marks: marks.map((type) => (type === 'secret' ? { type, attrs: { ref: null } } : { type })) } : {}) })
const p = (...c: (string | JSONContent)[]): JSONContent => ({ type: 'paragraph', content: c.map((x) => (typeof x === 'string' ? t(x) : x)) })
const doc = (...content: JSONContent[]): JSONContent => ({ type: 'doc', content })
const table = (rows: (string | JSONContent)[][], cls = 'tr2'): JSONContent => ({ type: 'table', attrs: { cls }, content: rows.map((r, i) => ({ type: 'tableRow', content: r.map((c) => ({ type: i ? 'tableCell' : 'tableHeader', content: [typeof c === 'string' ? (c ? p(c) : { type: 'paragraph' }) : c] })) })) })
const ACCESS = [['Équipement', 'Compte', 'Mot de passe'], ['SW-01', 'admin', 'Zx9!k'], ['SW-02', 'root', '']]
const note = (d: JSONContent): Note => ({ id: 'A', title: 'Accès', folder: 'Général', doc: d, created: 1, updated: 2 }) as Note
const nodeOf = (x: JSONContent) => schema.nodeFromJSON(x)

describe('titres reconnus', () => {
  it('floute ce qui contient un secret, pas ce qui en parle', () => {
    for (const x of ['Mot de passe', 'MDP', 'Mots de passe', 'Password', 'mdp admin', 'Code PIN', 'Clé Wi-Fi', 'Clé WPA2', 'Clé API', 'Passphrase', 'PSK']) expect(isSecretTitle(x), x).toBe(true)
    for (const x of ['Date du mot de passe', 'Mot de passe changé ?', 'Gestionnaire de mots de passe', 'Clé', 'Clé USB', 'Code postal', 'Pin', 'PIN 1', 'Passage', 'Compte', 'Code', '']) expect(isSecretTitle(x), x).toBe(false)
  })
})

describe('colonnes floutées', () => {
  const off = (x: JSONContent) => { const n = nodeOf(x); return blurredColumns(gridFrom(n), readOptions(n.attrs.cls)) }
  it('toute seule dans un nouveau tableau, jamais dans un ancien', () => {
    expect(off(table(ACCESS))).toEqual([false, false, true])
    expect(off(table(ACCESS, ''))).toEqual([false, false, false])
    expect(off(table(ACCESS, 'tr2 clair.mot%20de%20passe'))).toEqual([false, false, false])
    expect(off(table(ACCESS, 'tr2 flou.compte'))).toEqual([false, true, true])
  })
  it('un réglage qu’on ne retrouve plus : tout reste flouté', () => {
    expect(off(table([['A', 'B'], ['1', '2']], 'tr2 flou.disparu'))).toEqual([true, true])
  })
  it('le réglage suit sa colonne, et ne part pas dans une page', () => {
    const o = readOptions('tr2 flou.compte clair.mot%20de%20passe')
    expect(followKeys(o, ['compte', 'mot de passe'], (c) => ['login', 'mot de passe'][c])).toBe(true)
    expect(writeOptions(o)).toContain('flou.login')
    expect(publicClass('tr2 flou.compte clair.x')).not.toMatch(/flou|clair/)
  })
  it('la grille montrée n’a pas la valeur, la vraie l’a', () => {
    const n = nodeOf(table(ACCESS))
    expect(shownGrid(n).cells[1][2]!.text).toBe(BAR)
    expect(shownGrid(n).cells[2][2]!.text).toBe('')
    expect(gridFrom(n).cells[1][2]!.text).toBe('Zx9!k')
  })
})

describe('retiré de tout ce qui sort', () => {
  const link: JSONContent = { type: 'noteLink', attrs: { id: 'Z', title: 'Coffre-fort' }, marks: [{ type: 'secret', attrs: { ref: null } }] }
  const all = doc(p('Accès : ', t('hunter', 'secret'), t('2-gras', 'bold', 'secret'), ' fin ', link), table(ACCESS), { type: 'codeBlock', attrs: { language: 'cisco' }, content: [t('enable secret '), t('Cisco123', 'secret')] },
    { type: 'image', attrs: { src: 'data:image/png;base64,AAAA', cls: 'pdfpg flou-100-100-200-50', text: 'texte lu dans la page' } }, { type: 'heading', attrs: { level: 1 }, content: [t('Clé '), t('K3Y', 'secret')] })
  const SECRETS = ['hunter', '2-gras', 'Coffre-fort', 'Zx9!k', 'Cisco123', 'texte lu', 'K3Y']
  const none = (s: string) => { for (const x of SECRETS) expect(s, x).not.toContain(x) }
  it('la note reste entière, sa copie n’a plus rien', () => {
    nodeOf(all).check()
    none(JSON.stringify(maskDoc(all)))
    for (const x of SECRETS) expect(JSON.stringify(all)).toContain(x)
    expect(maskDoc(maskDoc(all))).toBe(maskDoc(all))
    const clear = doc(p('rien'))
    expect(maskDoc(clear)).toBe(clear)
    expect(maskDoc(all).content![0].content!.filter((n) => n.text === BAR).length).toBe(2)
  })
  it('recherche, partage, page, liens entre notes', () => {
    none(docText(all))
    expect(docText(all)).toContain('SW-01')
    none(JSON.stringify(cleanForShare(note(all))))
    expect(linksOf(all)).toEqual([])
    const html = noteBody(all, new Set(['Z']), 'A')
    none(html)
    expect(html).toContain(BAR)
    expect(html).not.toContain('AAAA')
    expect(noteBody(doc(all.content![3]), new Set())).toContain(HIDDEN_IMAGE.slice(0, 24))
  })
  it('un filtre posé sur la colonne n’emporte pas ses valeurs', () => {
    const o = readOptions('tr2')
    o.hidden.set('mot de passe', ['Zx9!k'])
    const out = JSON.stringify(cleanForShare(note(doc(table(ACCESS, writeOptions(o)!)))))
    expect(out).not.toMatch(/cache\.|Zx9/)
    expect(out).not.toContain('SW-01')
  })
  it('à l’IA : un numéro à la place, et le vrai texte revient', () => {
    const objs: Objs = { list: [] }, marked = markCells(all), slim = slimNodes(marked.doc.content, objs), sent = toHtml(slim) + legend(objs)
    none(sent)
    expect(sent).toContain('[secret:1]')
    const answer = parseAnswer(toHtml(slim).replace('fin', 'terminé'))
    const out = applyHunks(all.content!, diff(slim, answer, objs), true)
    expect(JSON.stringify(out)).toContain('terminé')
    for (const x of ['hunter', '2-gras', 'Coffre-fort']) expect(JSON.stringify(out[0])).toContain(x)
    expect(out[0].content!.find((n) => n.text === 'hunter')!.marks).toEqual([{ type: 'secret', attrs: { ref: null } }])
    nodeOf(doc(...out)).check()
  })
  it('oublié par l’IA : remis, toujours flouté', () => {
    const objs: Objs = { list: [] }, one = doc(p('Code : ', t('4242', 'secret'))), slim = slimNodes(one.content, objs)
    const out = applyHunks(one.content!, diff(slim, parseAnswer('<p>Le code est noté.</p>'), objs), true)
    expect(out).toHaveLength(2)
    expect(out[1].content![0]).toMatchObject({ text: '4242', marks: [{ type: 'secret' }] })
  })
  it('le fil ne montre ni ne suit une donnée floutée', () => {
    const m = motifOf('ip', '10.0.0.5', false)!, o = { note: 'X', path: [0, 1, 1], me: '', isKey: false, others: [] }
    expect(placesIn(note(doc(p('voir ', t('10.0.0.5', 'secret')))), m, o)).toHaveLength(0)
    const row = placesIn(note(doc(table([['Adresse', 'Mdp'], ['10.0.0.5', 'Zx9!k']]))), m, o)
    expect(row).toHaveLength(1)
    expect(JSON.stringify(row)).not.toContain('Zx9')
    const two = placesIn(note(doc(p(t('abc', 'secret'), ' 10.0.0.5'))), m, o)
    expect(two[0].at).toBe(4)
  })
  it('le fil, à la demande : un endroit flouté est signalé sans être écrit dans ce qui se montre, et le reste flouté une fois changé', () => {
    const m = motifOf('ip', '10.0.0.5', false)!, o = { note: 'X', path: [0], me: '', isKey: false, others: [] }
    const seen = (L: ReturnType<typeof placesIn>) => JSON.stringify(L.map(({ line, who, why, title }) => ({ line, who, why, title })))
    const d = doc(p('PC-10 voir ', t('10.0.0.5', 'secret'), ' ici'), table([['Nom', 'Mdp'], ['SRV-1', '10.0.0.5']]), p('à moitié 10.0', t('.0.5', 'secret'), '.'))
    const L = placesIn(note(d), m, o, true)
    expect(L.map((x) => x.secret)).toEqual([true, true, true])
    expect(seen(L)).not.toMatch(/10\.0|0\.5/)
    expect(L[1].line).toMatch(/^SRV-1 · /)
    const r = changeDoc(d, L.map((x) => ({ note: 'N', path: x.path, at: x.at, size: x.size, block: x.block, text: '10.0.9.9' })))
    expect(r.missed).toBe(0)
    expect(placesIn(note(r.doc), motifOf('ip', '10.0.9.9', false)!, o)).toHaveLength(0)
    expect(placesIn(note(r.doc), motifOf('ip', '10.0.9.9', false)!, o, true)).toHaveLength(3)
    expect(r.doc.content![0].content).toEqual(p('PC-10 voir ', t('10.0.9.9', 'secret'), ' ici').content)
  })
})

describe('dans l’éditeur', () => {
  it('les passages voisins ne font qu’un, une case floutée compte entière', () => {
    const d = nodeOf(doc(p('a', t('b', 'secret'), t('c', 'bold', 'secret'), 'd'), table(ACCESS)))
    const s = spotsOf(d)
    expect(s.map((x) => [d.textBetween(x.from, x.to), x.cell])).toEqual([['bc', false], ['Zx9!k', true]])
  })
  it('un ancien Trame ne connaît pas la marque : il ne peut pas la perdre', () => {
    const old = getSchema(schemaExtensions().filter((e) => e.name !== 'secret' && e.name !== 'codeBlock'))
    expect(() => old.nodeFromJSON(doc(p(t('x', 'secret'))))).toThrow()
  })
  it('le code en ligne garde ses règles : le flou seulement', () => {
    const { code, bold, secret, comment } = schema.marks
    expect(code.excludes(bold) && code.excludes(comment) && code.excludes(code)).toBe(true)
    expect(code.excludes(secret)).toBe(false)
  })
})

describe('zones d’image et réglage', () => {
  it('écrites dans la classe, à côté des autres mots', () => {
    const z = [{ x: 10, y: 20, w: 300, h: 40 }]
    expect(withZones('pdfpg flou-1-1-1-1', z)).toBe('pdfpg flou-10-20-300-40')
    expect(zonesOf('pdfpg flou-10-20-300-40')).toEqual(z)
    expect(withZones('flou-1-1-1-1', [])).toBeNull()
    expect(zonesOf('flou-abîmé')).toEqual([{ x: 0, y: 0, w: 1000, h: 1000 }])
    expect(zonesOf('flou')).toEqual([])
  })
  it('le choix le plus récent gagne', () => {
    expect(mergeBlur({ ask: true, t: 2 }, { ask: false, t: 1 }).ask).toBe(true)
    expect(mergeBlur({ ask: true, t: 2 }, { ask: false, t: 3 }).ask).toBe(false)
    expect(mergeBlur(undefined, { ask: true, t: 0 }).ask).toBe(true)
  })
})
