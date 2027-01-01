/**
 * Un dessin « Terminé » n'est jamais perdu : tableau d'adressage ajouté à un schéma neuf (il remplaçait le schéma), et
 * note changée par la synchro pendant que le dessin était ouvert (il était jeté sans rien dire).
 */
import { describe, it, expect, afterEach } from 'vitest'
import { Editor, type JSONContent } from '@tiptap/core'
import { schemaExtensions } from '../src/editor/schema'
import { loadDoc } from '../src/editor/editor'
import { ctx } from '../src/editor/context'
import { insertNewDrawing, leaveDrawing, twinOf } from '../src/editor/place-drawing'
import { storedForm } from '../src/store/externalize'

const svg = (t: string) => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg"><text>${t}</text></svg>`)
const PLAN = '<h3>Plan d’adressage</h3><table class="inkplan"><tbody><tr><th>Nom</th></tr><tr><td>PC-01</td></tr></tbody></table>'
const para = (t: string): JSONContent => ({ type: 'paragraph', content: [{ type: 'text', text: t }] })
const drawing = (t: string, attrs = {}): JSONContent => ({ type: 'drawing', attrs: { src: svg(t), ...attrs } })
const note = (...content: JSONContent[]): JSONContent => ({ type: 'doc', content })

const saved = { ...ctx }
let editor: Editor
let said: string[] = []
const make = (content: JSONContent) => {
  said = []
  ctx.toast = (m) => { said.push(m) }
  editor = new Editor({ element: document.body.appendChild(document.createElement('div')), extensions: schemaExtensions(), content })
  return editor
}
afterEach(() => { editor.destroy(); Object.assign(ctx, saved); document.body.innerHTML = '' })

/** la note, bloc par bloc : un dessin par son texte */
const shape = () => {
  const out: string[] = []
  editor.state.doc.descendants((n) => {
    if (n.type.name === 'drawing') out.push('dessin:' + (/<text>(.*?)<\/text>/.exec(decodeURIComponent(n.attrs.src))?.[1] ?? '?'))
    else if (n.type.name === 'image') out.push('image')
    else if (n.type.name === 'table') { out.push('table'); return false } else if (n.isTextblock && n.content.size) out.push(n.textContent)
    return true
  })
  return out
}
/** double-clic sur le n-ième dessin ou image : rend « Terminer » */
const open = (i = 0) => {
  let finish: (src: string, plan: string | null) => void | Promise<void> = () => {}
  ctx.editDrawing = (_s, done) => { finish = done }
  editor.view.dom.querySelectorAll('.tr-media > img')[i].dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
  return (t: string, plan: string | null = null) => finish(svg(t), plan)
}

describe('schéma neuf avec son tableau d’adressage', () => {
  it('le schéma reste, le tableau vient dessous', () => {
    make(note(para('avant')))
    editor.commands.setTextSelection(editor.state.doc.content.size)
    insertNewDrawing(editor, svg('neuf'), PLAN)
    expect(shape()).toEqual(['avant', 'dessin:neuf', 'Plan d’adressage', 'table'])
  })
  it('au milieu du texte, dans un encadré, dans une rangée d’images : rien n’est perdu', () => {
    make(note(para('un'), { type: 'callout', attrs: { kind: 'info' }, content: [para('deux')] }, { type: 'imageRow', content: [{ type: 'image', attrs: { src: 'data:image/png;base64,AA' } }] }, para('trois')))
    editor.commands.setTextSelection(2)
    insertNewDrawing(editor, svg('a'), PLAN)
    let at = 0
    editor.state.doc.descendants((n, pos) => { if (n.isText && n.text === 'deux') at = pos + 4 })
    editor.commands.setTextSelection(at)
    insertNewDrawing(editor, svg('b'), PLAN)
    editor.state.doc.descendants((n, pos) => { if (n.type.name === 'image') at = pos })
    editor.commands.setNodeSelection(at)
    insertNewDrawing(editor, svg('c'), PLAN)
    const s = shape()
    for (const x of ['dessin:a', 'dessin:b', 'dessin:c', 'image', 'deux', 'trois']) expect(s).toContain(x)
    expect(s.filter((x) => x === 'table').length).toBe(3)
    expect(() => editor.state.doc.check()).not.toThrow()
  })
  it('note rechargée par la synchro, qui commence par un dessin : il n’est pas remplacé', () => {
    make(note(para('x')))
    loadDoc(editor, note(drawing('ancien')))
    insertNewDrawing(editor, svg('neuf'), PLAN)
    expect(shape()).toEqual(['dessin:ancien', 'dessin:neuf', 'Plan d’adressage', 'table'])
  })
})

describe('note changée par la synchro pendant que le dessin est ouvert', () => {
  it('paragraphe ajouté avant : le dessin est remis à sa place, avec son tableau', async () => {
    make(note(para('intro'), drawing('v1', { caption: 'Légende', width: '50%' }), para('fin')))
    const finish = open()
    loadDoc(editor, note(para('ajout'), para('intro'), drawing('v1', { caption: 'Légende', width: '50%' }), para('fin')))
    await finish('v2', PLAN)
    expect(shape()).toEqual(['ajout', 'intro', 'dessin:v2', 'Plan d’adressage', 'table', 'fin'])
    expect(JSON.stringify(editor.getJSON())).toContain('"caption":"Légende"')
    expect(said).toEqual([])
  })
  it('ligne vide ajoutée avant, ligne vide après : le bloc est recréé, le dessin garde sa place', async () => {
    const blank: JSONContent = { type: 'paragraph' }
    make(note(para('intro'), drawing('v1'), blank))
    const block = editor.view.dom.querySelector('.tr-drawing')
    const finish = open()
    loadDoc(editor, note(para('intro'), blank, drawing('v1'), blank))
    expect(editor.view.dom.querySelector('.tr-drawing')).not.toBe(block) // c'est ce cas qui perdait le dessin
    await finish('v2')
    expect(shape()).toEqual(['intro', 'dessin:v2'])
  })
  it('paragraphe retiré avant : pareil', async () => {
    make(note(para('un'), para('deux'), drawing('v1')))
    const finish = open()
    loadDoc(editor, note(para('deux'), drawing('v1')))
    await finish('v2')
    expect(shape()).toEqual(['deux', 'dessin:v2'])
  })
  it('dessin supprimé ailleurs : ajouté à la fin, et c’est dit', async () => {
    make(note(para('intro'), drawing('v1')))
    const finish = open()
    loadDoc(editor, note(para('intro'), para('suite')))
    await finish('v2')
    expect(shape()).toEqual(['intro', 'suite', 'dessin:v2'])
    expect(said.join()).toMatch(/ajoutée à la fin/)
  })
  it('dessin supprimé, un autre dessin prend sa place : l’autre n’est pas écrasé', async () => {
    make(note(drawing('v1'), drawing('autre')))
    const finish = open(0)
    loadDoc(editor, note(drawing('autre')))
    await finish('v2')
    expect(shape()).toEqual(['dessin:autre', 'dessin:v2'])
  })
  it('un autre dessin ajouté avant : c’est le bon qui est remplacé', async () => {
    make(note(drawing('v1'), para('fin')))
    const finish = open()
    loadDoc(editor, note(drawing('venu'), drawing('v1'), para('fin')))
    await finish('v2')
    expect(shape()).toEqual(['dessin:venu', 'dessin:v2', 'fin'])
  })
  it('même dessin modifié ailleurs : le dernier qui termine gagne, mais c’est dit, et l’autre est gardé avant', async () => {
    make(note(para('intro'), drawing('v1')))
    const finish = open(), kept: string[] = []
    ctx.keepVersion = async (why) => { kept.push(why + ' | ' + shape().join()) }
    loadDoc(editor, note(para('intro'), drawing('vB')))
    await finish('vA')
    expect(shape()).toEqual(['intro', 'dessin:vA'])
    expect(kept).toEqual(['Conflit : schéma changé ailleurs pendant que tu le modifiais | intro,dessin:vB'])
    expect(said.join()).toMatch(/aussi été changé ailleurs.*Versions/)
  })
  it('garder l’autre dessin échoue : le nôtre va à la fin, rien n’est écrasé', async () => {
    make(note(para('intro'), drawing('v1')))
    const finish = open()
    ctx.keepVersion = async () => { throw new Error('plein') }
    loadDoc(editor, note(para('intro'), drawing('vB')))
    await finish('vA')
    expect(shape()).toEqual(['intro', 'dessin:vB', 'dessin:vA'])
    expect(said.join()).toMatch(/rien n’est remplacé/)
  })
  it('deux schémas identiques : seul celui qui était ouvert est remplacé ; dans le doute, ajout à la fin', async () => {
    const D = drawing, P = para, two = [P('avant'), D('v1'), P('après'), D('v1')]
    const run = async (before: JSONContent[], i: number, after: JSONContent[]) => { make(note(...before)); const f = open(i); loadDoc(editor, note(...after)); await f('MOI'); const s = shape(); editor.destroy(); return s }
    // rien de changé, ou un texte ajouté ou retiré avant
    expect(await run(two, 1, two)).toEqual(['avant', 'dessin:v1', 'après', 'dessin:MOI'])
    expect(await run(two, 1, [P('ajout un peu plus long'), ...two])).toEqual(['ajout un peu plus long', 'avant', 'dessin:v1', 'après', 'dessin:MOI'])
    expect(await run(two, 0, [P('a'), P('b'), ...two])).toEqual(['a', 'b', 'avant', 'dessin:MOI', 'après', 'dessin:v1'])
    // le nôtre modifié ailleurs : le dernier qui termine gagne ; l'autre modifié ailleurs : il reste
    expect(await run(two, 1, [P('avant'), D('v1'), P('après'), D('vB')])).toEqual(['avant', 'dessin:v1', 'après', 'dessin:MOI'])
    expect(await run(two, 1, [P('avant'), D('vB'), P('après'), D('v1')])).toEqual(['avant', 'dessin:vB', 'après', 'dessin:MOI'])
    expect(said).toEqual([])
    // le nôtre supprimé ailleurs : l'autre n'est pas écrasé
    expect(await run(two, 1, [P('avant'), D('v1'), P('après')])).toEqual(['avant', 'dessin:v1', 'après', 'dessin:MOI'])
    expect(said.join()).toMatch(/ajoutée à la fin/)
  })
  it('un schéma neuf arrivé d’ailleurs n’est jamais écrasé', async () => {
    const D = drawing, P = para
    make(note(P('i'), D('v1'), P('f'))); let f = open()
    loadDoc(editor, note(P('i'), D('neuf'), D('vB'), P('f'))); await f('MOI')
    expect(shape()).toEqual(['i', 'dessin:neuf', 'dessin:vB', 'f', 'dessin:MOI'])
    editor.destroy()
    make(note(D('a'), D('b'))); f = open()
    loadDoc(editor, note(D('bB'))); await f('MOI')
    expect(shape()).toEqual(['dessin:bB', 'dessin:MOI'])
    editor.destroy()
    // le nôtre supprimé, un autre ajouté plus loin
    make(note(P('i'), D('v1'), P('f'), P('g'))); f = open()
    loadDoc(editor, note(P('i'), P('f'), P('g'), D('neuf'))); await f('MOI')
    expect(shape()).toEqual(['i', 'f', 'g', 'dessin:neuf', 'dessin:MOI'])
  })
  it('copie de secours : reprise à son rang parmi les identiques, sinon nulle part', () => {
    expect(twinOf(['a'], {})).toBe('a')
    expect(twinOf(['a', 'b'], { nth: 1, of: 2 })).toBe('b')
    expect(twinOf(['a', 'b'], {})).toBeUndefined()
    expect(twinOf(['a'], { nth: 1, of: 2 })).toBeUndefined()
  })
  it('photo annotée, relue avec son image sortie du texte : elle devient le dessin, sans doublon', async () => {
    const photo = 'data:image/png;base64,' + btoa('\x89PNG' + 'x'.repeat(4000))
    const out = await storedForm(photo)
    expect(out).toMatch(/^asset:/)
    make(note(para('intro'), { type: 'image', attrs: { src: photo, caption: 'Ma photo' } }))
    const finish = open()
    loadDoc(editor, note(para('ajout'), para('intro'), { type: 'image', attrs: { src: out, caption: 'Ma photo' } }))
    await finish('annotée')
    expect(shape()).toEqual(['ajout', 'intro', 'dessin:annotée'])
    expect(JSON.stringify(editor.getJSON())).toContain('"caption":"Ma photo"')
  })
})

describe('le tableau d’adressage reste celui de son schéma', () => {
  const PLAN2 = PLAN.replace('PC-01', 'SRV-9'), names = () => { const L: string[] = []; editor.state.doc.descendants((n) => { if (n.type.name === 'tableCell') L.push(n.textContent) }); return L }
  it('un second schéma se pose après le tableau du premier, et garde les deux tableaux', async () => {
    make(note(drawing('un')))
    await open()('un', PLAN)
    editor.commands.setNodeSelection(0)
    insertNewDrawing(editor, svg('deux'), PLAN2)
    expect(shape()).toEqual(['dessin:un', 'Plan d’adressage', 'table', 'dessin:deux', 'Plan d’adressage', 'table'])
    expect(names()).toEqual(['PC-01', 'SRV-9'])
  })
  it('le tableau d’un autre schéma n’est pas remplacé', async () => {
    make(note(drawing('un'), para('fin')))
    await open()('un', PLAN2)
    await open()('un', PLAN)
    expect(names()).toEqual(['PC-01', 'SRV-9'])
  })
  it('refait, le tableau remplace l’ancien, et on écrit dessous, pas dans sa dernière case', async () => {
    make(note(drawing('un'), para('fin')))
    await open()('un', PLAN)
    await open()('un', PLAN)
    expect(shape()).toEqual(['dessin:un', 'Plan d’adressage', 'table', 'fin'])
    expect(said.join()).toMatch(/Ctrl\+Z/)
    editor.commands.insertContent('après ')
    expect(names()).toEqual(['PC-01'])
    expect(editor.state.doc.lastChild!.textContent).toMatch(/après/)
  })
  it('un tableau où l’on a posé un dessin est gardé', async () => {
    make(note(drawing('un'), { type: 'table', attrs: { cls: 'inkplan' }, content: [{ type: 'tableRow', content: [{ type: 'tableCell', content: [para('PC-01'), drawing('dans la case')] }] }] } as JSONContent))
    await open()('un', PLAN)
    expect(shape().filter((x) => x === 'table').length).toBe(2)
    expect(editor.getHTML()).toContain('case')
  })
  it('un titre complété à la main est gardé quand le tableau est refait', async () => {
    make(note(drawing('un'), para('fin')))
    await open()('un', PLAN)
    let at = 0
    editor.state.doc.descendants((n, p) => { if (n.type.name === 'heading') at = p + n.nodeSize - 1 })
    editor.view.dispatch(editor.state.tr.insertText(', site B', at))
    await open()('un', PLAN)
    expect(shape()).toEqual(['dessin:un', 'Plan d’adressage, site B', 'table', 'fin'])
  })
  it('Ctrl+Z rend l’ancien tableau sans défaire le schéma', async () => {
    make(note(drawing('un'), para('fin')))
    await open()('un', PLAN)
    await open()('deux', PLAN.replace('</tbody>', '<tr><td>PC-02</td></tr></tbody>'))
    expect(names()).toEqual(['PC-01', 'PC-02'])
    editor.commands.undo()
    expect(names()).toEqual(['PC-01'])
    expect(shape()[0]).toBe('dessin:deux')
  })
  it('copie « avant / après » : le tableau de l’original n’est pas remplacé par celui de la copie', async () => {
    make(note(drawing('PC-01'), drawing('PC-01 après'), { type: 'table', attrs: { cls: 'inkplan' }, content: [{ type: 'tableRow', content: [{ type: 'tableCell', content: [para('PC-01')] }, { type: 'tableCell', content: [para('à la main')] }] }] } as JSONContent, para('fin')))
    await open(1)('PC-01 après', PLAN)
    expect(shape().filter((x) => x === 'table').length).toBe(2)
    expect(names()).toContain('à la main')
    await open(1)('PC-01 après', PLAN)
    expect(shape().filter((x) => x === 'table').length).toBe(2)
  })
  it('schémas côte à côte : le tableau vient sous la rangée, qui reste entière', async () => {
    make(note({ type: 'imageRow', content: [drawing('un'), drawing('deux')] }, para('fin')))
    await open()('un', PLAN)
    expect(shape()).toEqual(['dessin:un', 'dessin:deux', 'Plan d’adressage', 'table', 'fin'])
  })
})

describe('écrire juste après avoir refermé le dessin (la frappe le remplaçait)', () => {
  /** comme une lettre tapée : remplace la sélection */
  const type = (t: string) => editor.view.dispatch(editor.state.tr.insertText(t))
  const select = (name: string) => {
    let at = -1
    editor.state.doc.descendants((n, pos) => { if (at < 0 && n.type.name === name) at = pos })
    editor.commands.setNodeSelection(at)
  }
  const image: JSONContent = { type: 'image', attrs: { src: 'data:image/png;base64,AA' } }

  it('dessin neuf : le texte vient dessous', () => {
    make(note(para('avant')))
    editor.commands.setTextSelection(editor.state.doc.content.size)
    insertNewDrawing(editor, svg('neuf'), null)
    leaveDrawing(editor, true)
    type('suite')
    expect(shape()).toEqual(['avant', 'dessin:neuf', 'suite'])
  })
  it('suivi d’un titre, d’un autre dessin, ou dans une rangée d’images : le texte a sa ligne dessous', () => {
    const title: JSONContent = { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Titre' }] }
    make(note(drawing('v1'), title)); select('drawing'); leaveDrawing(editor, true); type('suite')
    expect(shape()).toEqual(['dessin:v1', 'suite', 'Titre'])
    editor.destroy()
    make(note(drawing('v1'), drawing('v2'))); select('drawing'); leaveDrawing(editor, true); type('suite')
    expect(shape()).toEqual(['dessin:v1', 'suite', 'dessin:v2'])
    editor.destroy()
    make(note({ type: 'imageRow', content: [drawing('v1'), image] }, para('fin'))); select('drawing'); leaveDrawing(editor, true); type('suite ')
    expect(shape()).toEqual(['dessin:v1', 'image', 'suite fin'])
  })
  it('refermé sans rien changer : la note n’est pas modifiée, et la frappe ne remplace rien', () => {
    for (const next of [[], [drawing('v2')], [para('fin')], [{ type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Titre' }] }]] as JSONContent[][]) {
      make(note(drawing('v1'), ...next)); select('drawing')
      const before = editor.state.doc
      leaveDrawing(editor, false)
      expect(editor.state.doc.eq(before)).toBe(true)
      type('x')
      expect(shape()[0]).toBe('dessin:v1')
      expect(shape().filter((q) => q.startsWith('dessin:')).length).toBe(before.childCount - (next[0] && next[0].type !== 'drawing' ? 1 : 0) - (before.lastChild!.type.name === 'paragraph' && !before.lastChild!.content.size ? 1 : 0))
      editor.destroy()
    }
    make(note(para('fin')))
  })
  it('suivi de son tableau d’adressage : on écrit sous le tableau, le schéma ne s’en sépare pas', () => {
    for (const add of [true, false]) {
      make(note(drawing('un'), para('fin'))); select('drawing')
      insertNewDrawing(editor, svg('PC-01'), PLAN)
      let at = -1
      editor.state.doc.descendants((n, pos) => { if (n.type.name === 'drawing') at = pos })
      editor.commands.setNodeSelection(at); leaveDrawing(editor, add); type('suite')
      const S = shape()
      expect(S.slice(1, 4)).toEqual(['dessin:PC-01', 'Plan d’adressage', 'table'])
      expect(S[4]).toMatch(/suite/)
      if (add) editor.destroy()
    }
  })
})
