import { describe, it, expect } from 'vitest'
import type { JSONContent } from '@tiptap/core'
import { slimNodes, toHtml, parseAnswer, restore, diff, applyHunks, legend, type Objs } from '../src/ai/markers'

const p = (t: string): JSONContent => ({ type: 'paragraph', content: [{ type: 'text', text: t }] })
const img = (n: number): JSONContent => ({ type: 'image', attrs: { src: 'asset:img' + n, alt: 'capture ' + n } })
const DOC: JSONContent[] = [
  { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Installer le serveur' }] },
  p('Première étape : brancher le cable.'),
  img(1),
  p('Deuxième étape : configurer IP.'),
  { type: 'paragraph', content: [{ type: 'text', text: 'Voir ' }, { type: 'noteLink', attrs: { id: 'n42', title: 'Adressage' } }, { type: 'text', text: ' pour le plan.' }] },
  img(2),
  p('Fin.'),
]

const prep = () => { const objs: Objs = { list: [] }; const slim = slimNodes(DOC, objs); return { objs, slim, html: toHtml(slim) } }

describe('IA : les objets ne sont jamais envoyés ni perdus', () => {
  it('marqueurs dans le HTML envoyé, légende lisible', () => {
    const { html, objs } = prep()
    expect(html).toContain('[img:1]')
    expect(html).toContain('[lien:2]')
    expect(html).toContain('[img:3]')
    expect(html).not.toContain('asset:')
    expect(legend(objs)).toContain('[lien:2] = lien vers la note « Adressage »')
  })
  it('les marqueurs redeviennent les objets d’origine', () => {
    const { objs } = prep()
    const used = new Set<number>()
    const out = restore(parseAnswer('<p>Texte [img:1] suite</p><p>[img:3]</p><p>voir [lien:2]</p>'), objs, used)
    expect(out.map((n) => n.type)).toEqual(['paragraph', 'image', 'paragraph', 'image', 'paragraph'])
    expect(out[1].attrs!.src).toBe('asset:img1')
    expect(out[4].content!.some((c) => c.type === 'noteLink' && c.attrs!.id === 'n42')).toBe(true)
    expect([...used].sort()).toEqual([1, 2, 3])
  })
  it('réponse identique : aucun changement', () => {
    const { objs, slim, html } = prep()
    expect(diff(slim, parseAnswer(html), objs)).toEqual([])
  })
  it('un seul paragraphe corrigé : un seul changement, le reste intact', () => {
    const { objs, slim, html } = prep()
    const h = diff(slim, parseAnswer(html.replace('brancher le cable', 'brancher le câble')), objs)
    expect(h.length).toBe(1)
    expect(h[0].old).toEqual([1])
    const res = applyHunks(DOC, h, true)
    expect(res.length).toBe(DOC.length)
    expect(res[2]).toBe(DOC[2]) // l'image n'a pas bougé (même objet)
    expect(JSON.stringify(res[1])).toContain('câble')
  })
  it('image oubliée par l’IA : remise à la fin du passage (si coché)', () => {
    const { objs, slim } = prep()
    const ans = parseAnswer('<h2>Installer le serveur</h2><p>Première étape : brancher le cable.</p><p>Deuxième étape : configurer l’adresse IP.</p><p>Voir [lien:2] pour le plan.</p><p>[img:3]</p><p>Fin.</p>')
    const h = diff(slim, ans, objs)
    expect(h.length).toBe(1)
    expect(h[0].lost.length).toBe(1)
    const kept = applyHunks(DOC, h, true)
    expect(kept.filter((n) => n.type === 'image').length).toBe(2)
    const dropped = applyHunks(DOC, h, false)
    expect(dropped.filter((n) => n.type === 'image').length).toBe(1)
  })
  it('changement décoché : rien ne bouge', () => {
    const { objs, slim, html } = prep()
    const h = diff(slim, parseAnswer(html.replace('Fin.', 'Fin du tuto.') + '<p>Ajout.</p>'), objs)
    h.forEach((x) => { x.on = false })
    expect(applyHunks(DOC, h, true)).toEqual(DOC)
  })
  it('réponse en texte simple / Markdown', () => {
    const out = parseAnswer('## Titre\n\n- un\n- deux\n\nTexte **gras**')
    expect(out.map((n) => n.type)).toEqual(['heading', 'bulletList', 'paragraph'])
  })
})
