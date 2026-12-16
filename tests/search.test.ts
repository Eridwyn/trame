import { describe, it, expect, afterEach } from 'vitest'
import { Editor, type JSONContent } from '@tiptap/core'
import { schemaExtensions } from '../src/editor/schema'
import { FindHighlight, findState, setFind, replaceAll, replaceCurrent, goTo } from '../src/editor/find'
import { Search, parse, snippet } from '../src/ui/search'
import type { Note } from '../src/model'

const p = (...t: string[]): JSONContent => ({ type: 'paragraph', content: t.map((x) => ({ type: 'text', text: x })) })
const hd = (t: string): JSONContent => ({ type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: t }] })
let k = 0
const note = (title: string, folder: string, content: JSONContent[], extra: Partial<Note> = {}): Note =>
  ({ id: 'n' + ++k, title, folder, doc: { type: 'doc', content }, created: 0, updated: Date.now() - 400 * 864e5, ...extra } as Note)

const NOTES = [
  note('Configurer un VLAN Cisco', 'Réseau', [p('Sur le switch : vlan 10, interface fa0/1.'), p('#cisco #switch')]),
  note('Serveur DHCP Windows', 'Windows', [hd('Étendue'), p('Plage 192.168.10.50 à 192.168.10.200, passerelle 192.168.10.254.')]),
  note('Notes diverses', 'Général', [p('On parle du vlan de gestion en passant.')]),
  note('Réseaux et sous-réseaux', 'Réseau', [p('Le masque définit le réseau.')], { updated: Date.now() }),
  note('Ancienne note VLAN', 'Réseau', [p('à jeter')], { trashed: Date.now() }),
]

const s = new Search()
s.sync(NOTES)
const ids = (q: string) => (s.run(q)?.hits ?? []).map((h) => NOTES.find((n) => n.id === h.id)!.title)

describe('recherche dans les notes', () => {
  it('titre avant le texte, accents et majuscules ignorés', () => {
    expect(ids('vlan')[0]).toBe('Configurer un VLAN Cisco')
    expect(ids('vlan')).toContain('Notes diverses')
  })
  it('tolère une faute de frappe et le début de mot', () => {
    expect(ids('serveyr')).toContain('Serveur DHCP Windows')
    expect(ids('passer')).toContain('Serveur DHCP Windows')
  })
  it('pluriels : « réseaux » trouve « réseau »', () => {
    expect(ids('réseaux')).toContain('Réseaux et sous-réseaux')
  })
  it('adresse IP entière', () => {
    expect(ids('192.168.10.254')).toEqual(['Serveur DHCP Windows'])
  })
  it('"phrase exacte" et -mot', () => {
    expect(ids('"vlan de gestion"')).toEqual(['Notes diverses'])
    expect(ids('vlan -cisco')).not.toContain('Configurer un VLAN Cisco')
    expect(ids('vlan -cisco')).toContain('Notes diverses')
  })
  it('tag:, #tag, dossier:, titre:', () => {
    expect(ids('tag:cisco').filter((t) => t !== 'Ancienne note VLAN')).toEqual(['Configurer un VLAN Cisco'])
    expect(ids('#switch')).toEqual(['Configurer un VLAN Cisco'])
    expect(ids('dossier:windows')).toEqual(['Serveur DHCP Windows'])
    expect(ids('vlan dossier:general')).toEqual(['Notes diverses'])
    expect(ids('titre:vlan vlan').filter((t) => t !== 'Ancienne note VLAN')).toEqual(['Configurer un VLAN Cisco'])
  })
  it('les intitulés comptent', () => {
    expect(ids('etendue')).toEqual(['Serveur DHCP Windows'])
  })
  it('la corbeille est marquée à part', () => {
    const h = s.run('vlan')!.hits
    expect(h.find((x) => x.trashed)).toBeTruthy()
    expect(s.query('vlan').some((x) => NOTES.find((n) => n.id === x.id)!.trashed)).toBe(false)
  })
  it('aucun résultat avec tous les mots : résultats approchants', () => {
    const r = s.run('dhcp gestion')!
    expect(r.approx).toBe(true)
    expect(r.hits.length).toBeGreaterThan(1)
  })
  it('analyse de la syntaxe', () => {
    expect(parse('"a b" -c -"d e" tag:x dossier:y titre:z w')).toMatchObject({ phrases: ['a b'], not: ['c'], notPh: ['d e'], tags: ['x'], dirs: ['y'], titles: ['z'], words: ['w'] })
  })
  it('extrait avec mots surlignés', () => {
    const parts = snippet('Sur le switch : vlan 10, interface fa0/1.', s.marks('VLAN'))
    expect(parts.filter(([, on]) => on).map(([t]) => t)).toEqual(['vlan'])
  })
  it('extrait dans une longue note : bon passage, accents gardés, sans plier tout le texte', () => {
    const long = 'Préambule général sur l’équipe. '.repeat(300) + 'Le Réseau du siège passe par le pare-feu. ' + 'Suite œuvre très longue. '.repeat(300)
    const parts = snippet(long, { terms: ['reseau'], phrases: [] })
    expect(parts.filter(([, on]) => on).map(([t]) => t)).toEqual(['Réseau'])
    expect(parts[0][0]).toBe('…')
    expect(parts[parts.length - 1][0].endsWith('…')).toBe(true)
    // pas de faux départ au milieu d'un mot (« préséance » ne compte pas pour « seance »)
    const p2 = snippet('préséance '.repeat(200) + 'une séance de test', { terms: ['seance'], phrases: [] })
    expect(p2.filter(([, on]) => on).map(([t]) => t)).toEqual(['séance'])
  })
})

// ------------------------------------------------------------------ dans la note
const open: Editor[] = []
afterEach(() => { open.splice(0).forEach((e) => e.destroy()) })
const make = (html: string) => { const e = new Editor({ extensions: [...schemaExtensions(), FindHighlight], content: html }); open.push(e); return e }

describe('chercher / remplacer dans la note', () => {
  it('trouve sans tenir compte des accents ni des majuscules', () => {
    const e = make('<p>Réseau, reseau, RÉSEAU</p><table><tbody><tr><td><p>réseau local</p></td></tr></tbody></table>')
    setFind(e, { kind: 'text', text: 'reseau' })
    expect(findState(e)!.matches.length).toBe(4)
    setFind(e, { kind: 'text', text: 'Réseau', exact: true })
    expect(findState(e)!.matches.length).toBe(1)
  })
  it('mot entier', () => {
    const e = make('<p>vlan vlans vlan10 vlan</p>')
    setFind(e, { kind: 'text', text: 'vlan', word: true })
    expect(findState(e)!.matches.length).toBe(2)
  })
  it('remplace un par un sans boucler sur le même endroit', () => {
    const e = make('<p>a b a</p>')
    setFind(e, { kind: 'text', text: 'a' })
    goTo(e, 0)
    replaceCurrent(e, 'ab')
    expect(e.getText()).toBe('ab b a')
    expect(findState(e)!.current).toBe(1) // le « a » de « ab » est sauté
    replaceCurrent(e, 'ab')
    expect(e.getText()).toBe('ab b ab')
  })
  it('tout remplacer garde la mise en forme et s’annule d’un coup', () => {
    const e = make('<p><strong>Cisco</strong> et cisco</p>')
    setFind(e, { kind: 'text', text: 'cisco' })
    expect(replaceAll(e, 'Juniper')).toBe(2)
    expect(e.getHTML()).toContain('<strong>Juniper</strong>')
    expect(e.getText()).toBe('Juniper et Juniper')
    e.commands.undo()
    expect(e.getText()).toBe('Cisco et cisco')
  })
  it('surligne les mots d’une recherche (début de mot, sans accents)', () => {
    const e = make('<p>Les réseaux et le réseau, pas « prérése ».</p>')
    setFind(e, { kind: 'marks', marks: { terms: ['reseau'], phrases: [] } })
    expect(findState(e)!.matches.length).toBe(2)
  })
})
