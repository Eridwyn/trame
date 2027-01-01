import { describe, expect, it } from 'vitest'
import type { JSONContent } from '@tiptap/core'
import { hits, motifOf, placesIn, replacement, type Origin } from '../src/thread/find'
import { machines, movedIp, moveOf, netMotif, sized } from '../src/thread/net'
import { changeDoc, type Edit } from '../src/thread/change'

const p = (...t: (string | JSONContent)[]): JSONContent => ({ type: 'paragraph', content: t.map((x) => (typeof x === 'string' ? { type: 'text', text: x } : x)) })
const code = (t: string): JSONContent => ({ type: 'codeBlock', content: [{ type: 'text', text: t }] })
const doc = (...content: JSONContent[]): JSONContent => ({ type: 'doc', content })
const row = (...c: string[]): JSONContent => ({ type: 'tableRow', content: c.map((t) => ({ type: 'tableCell', content: [p(t)] })) })
const from: Origin = { note: 'A', path: [0, 1, 1], me: 'PC-10', isKey: false, others: ['SW-02'] }
const note = (d: JSONContent, title = 'Baie 2', id = 'B') => ({ id, title, doc: d })
const ip = motifOf('ip', '192.168.10.10/24', false)!
const found = (d: JSONContent, m = ip, o = from, title?: string) => placesIn(note(d, title), m, o)

describe('le fil : valeurs suivies', () => {
  it('une adresse, sans la confondre avec une autre', () => {
    expect(hits(ip, 'ping 192.168.10.10, 192.168.10.100 et 1.192.168.10.10. Voir 192.168.10.10/24.').map((h) => h.at)).toEqual([5, 60])
    expect(replacement(ip, '192.168.10.10/24', '192.168.10.12/24')).toBe('192.168.10.12')
    expect(replacement(ip, '192.168.10.10/24', '192.168.10.10/25')).toBeNull()
    expect(replacement(ip, '192.168.10.10', 'à voir')).toBeNull()
  })
  it('un prix, écrit de toutes les façons, mais pas un nombre nu', () => {
    const m = motifOf('prix', '1290', false)!
    expect(hits(m, '1 290 €, 1290€, 1290,00 euros, 1.290 €').length).toBe(4)
    expect(hits(m, '1290, 11 290 €, 1290,50 €, 1 290 européens').length).toBe(0)
    expect(replacement(m, '1290', '1350,5')).toBe('1\u00a0350,50\u00a0€')
    expect(hits(motifOf('prix', '12,50 €', false)!, '12,5 € puis 12,50€').length).toBe(2)
  })
  it('un nom de machine entier, un téléphone à espaces ou à points', () => {
    const m = motifOf('nom', 'SW-02', true)!
    expect(hits(m, 'sw-02, SW-02-bis, SW-021, srv.SW-02.lan').map((h) => h.at)).toEqual([0, 30])
    expect(hits(motifOf(null, '06 12 34 56 78', false)!, '0612345678 ou 06.12.34.56.78, pas 06123456789').length).toBe(2)
  })
  it('rien de banal', () => {
    for (const [role, v] of [['qte', '10'], ['etat', 'Fait'], ['date', '12/01/2027'], ['vlan', '10'], ['fait', 'x'], ['prix', '5'], [null, 'Pommes'], [null, 'Réunion'], ['port', 'Gi0/1'], ['qui', 'Léa'], [null, '2027'], ['ip', '127.0.0.1']] as const) expect(motifOf(role, v, true), v).toBeNull()
    expect(motifOf(null, 'Epson EB-W51', true)).not.toBeNull()
    expect(motifOf(null, 'Epson EB-W51', false)).toBeNull()
  })
})

describe('le fil : endroits', () => {
  it('texte, commande et tableau ; douteux décochés avec leur raison', () => {
    const L = found(doc(p('PC-10 répond en 192.168.10.10'), p('12/01 : 192.168.10.10 en panne'), p('SW-02 en 192.168.10.10'), p('AP-04 en 192.168.10.10'), code('ping 192.168.10.10\nssh 192.168.10.10'), { type: 'table', content: [row('PC-10', '192.168.10.10')] }))
    expect(L.map((x) => [x.kind, x.why])).toEqual([['Texte', ''], ['Texte', 'Ligne datée : peut-être à garder telle quelle.'], ['Texte', 'Cette ligne parle de SW-02.'], ['Texte', 'Cette ligne parle de AP-04.'], ['Commande', ''], ['Commande', ''], ['Tableau', '']])
    expect(L[5].line).toBe('ssh 192.168.10.10')
    expect(found(doc(p('192.168.10.10')), ip, from, '2026-12-29 · mardi 29 décembre')[0].why).toMatch(/^Note datée/)
  })
  it('un compte rendu qui commence par sa date ne se change pas à moitié', () => {
    const L = found(doc(p(''), p('12/01 : 192.168.10.10 en panne'), p('PC-10 redémarré'), code('ping 192.168.10.10')))
    expect(L.map((x) => x.why)).toEqual(['Ligne datée : peut-être à garder telle quelle.', 'Note datée : peut-être à garder telle quelle.'])
    // une date plus bas ne date pas toute la note
    expect(found(doc(p('PC-10 : 192.168.10.10'), p('12/01 : vu')))[0].why).toBe('')
  })
  it('jamais la case de départ ; schéma montré mais pas modifiable', () => {
    const d = doc({ type: 'table', content: [row('Nom', 'IP'), row('PC-10', '192.168.10.10')] }, p('192.168.10.10'))
    expect(placesIn({ id: 'A', title: '', doc: d }, ip, from).map((x) => x.path)).toEqual([[1]])
    const svg = 'data:image/svg+xml,' + encodeURIComponent('<svg><text>192.168.10.10</text><text>192.168.10.10</text></svg>')
    expect(found(doc({ type: 'drawing', attrs: { src: svg } })).map((x) => [x.kind, x.fixed])).toEqual([['Schéma', true]])
  })
})

describe('le fil : écrire et défaire', () => {
  const all = (d: JSONContent, text: string): Edit[] => found(d).map((x) => ({ note: x.note, path: x.path, at: x.at, size: x.size, block: x.block, text }))
  it('plusieurs fois dans un bloc, mise en forme et images gardées, puis retour exact', () => {
    const d = doc(p({ type: 'text', text: '192.168.10.10', marks: [{ type: 'bold' }] }, ' = ', { type: 'noteLink', attrs: { id: 'x' } }, ' 192.168.10.10 !'), code('ping 192.168.10.10'))
    const c = changeDoc(d, all(d, '10.0.0.7'))
    expect(c.missed).toBe(0)
    expect(c.doc.content![0].content).toEqual([{ type: 'text', text: '10.0.0.7', marks: [{ type: 'bold' }] }, { type: 'text', text: ' = ' }, { type: 'noteLink', attrs: { id: 'x' } }, { type: 'text', text: ' 10.0.0.7 !' }])
    expect(changeDoc(c.doc, c.undo).doc).toEqual(d)
  })
  it('un endroit réécrit entre-temps n’est pas touché', () => {
    const d = doc(p('192.168.10.10'), p('le 192.168.10.10')), E = all(d, '10.0.0.7')
    const c = changeDoc(doc(p('x'), p('le 192.168.10.10')), E)
    expect(c.missed).toBe(1)
    expect(c.doc).toEqual(doc(p('x'), p('le 10.0.0.7')))
  })
})

describe('le fil : un réseau change de taille', () => {
  const go = (a: string, b: string, text: string) => {
    const m = moveOf(a, b)!, o: Origin = { note: 'X', path: [0], at: -1, me: '', isKey: true, others: [] }
    return machines(placesIn(note(doc(p(text))), netMotif(m.from, sized(m)), o), m, 'X', new Map()).map((x) => [x.ip, x.places[0].fixed ? null : x.places[0].to])
  }
  it('réduit sur place : personne ne bouge, les masques suivent, et qui n’y tient plus est signalé', () => {
    expect(go('192.168.10.0/24', '192.168.10.0/25', '192.168.10.0/24 ; 192.168.10.10/24 ; 192.168.10.20 ; 192.168.10.200/24 ; 192.168.10.127 ; 192.168.10.64/26')).toEqual([
      ['192.168.10.0', '192.168.10.0/25'], ['192.168.10.10', '192.168.10.10/25'], ['192.168.10.127', null], ['192.168.10.200', null]])
  })
  it('le masque écrit en entier dans une commande, et son inverse', () => {
    expect(go('10.0.0.0/24', '10.0.0.0/25', 'ip address 10.0.0.1 255.255.255.0 puis network 10.0.0.0 0.0.0.255 et 10.0.0.9 255.255.255.192')).toEqual([['10.0.0.0', '10.0.0.0 0.0.0.127'], ['10.0.0.1', '10.0.0.1 255.255.255.128']])
  })
  it('agrandi : les adresses restent', () => {
    expect(go('10.0.0.128/25', '10.0.0.0/24', '10.0.0.128/25, 10.0.0.130/25, 10.0.0.255')).toEqual([['10.0.0.128', '10.0.0.0/24'], ['10.0.0.130', '10.0.0.130/24']])
  })
  it('ailleurs et plus petit : la fin est gardée, si elle y tient', () => {
    const m = moveOf('10.0.0.0/24', '10.0.5.128/25')!
    expect([movedIp(m, '10.0.0.10'), movedIp(m, '10.0.0.200'), movedIp(m, '10.0.0.255')]).toEqual(['10.0.5.138', null, '10.0.5.255'])
  })
  it('une faute de frappe ne fait pas un réseau', () => {
    for (const [a, b] of [['192.168.10.0/24', '192.168.10.0/2'], ['192.168.10.128/25', '192.168.10.128/24'], ['10.0.0.0/24', '10.0.1.5/25'], ['10.0.0.5/24', '10.0.0.6/24'], ['10.0.0.0/24', '10.0.0.0/24']]) expect(moveOf(a, b), `${a} ${b}`).toBeNull()
  })
})
