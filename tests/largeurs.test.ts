import { describe, it, expect } from 'vitest'
import { Editor } from '@tiptap/core'
import { schemaExtensions, taskCheckboxLabel } from '../src/editor/schema'
import { dockMin, DOCK_MIN } from '../src/ui/toc'
import { cutPlan, fitTables, tablesIn, LEAST } from '../src/ui/tablefit'

describe('sommaire et « Largeur du texte »', () => {
  it('Confort : le sommaire reste à côté dès 1 080 px', () => {
    expect(dockMin(undefined)).toBe(DOCK_MIN)
    expect(dockMin('confort')).toBe(DOCK_MIN)
  })
  it('Large et Pleine : il faut la place des 1 240 px de texte en plus du sommaire, sinon il passe dans le bouton', () => {
    expect(dockMin('large')).toBe(1240 + 258)
    expect(dockMin('plein')).toBe(dockMin('large'))
    expect(dockMin('large')).toBeGreaterThan(1440 - 300) // portable 1440 px avec la barre latérale : bouton 📑
  })
})

describe('tableaux : mots coupés seulement s’ils ne tiennent pas', () => {
  it('rien ne dépasse : aucune colonne coupée', () => {
    expect(cutPlan([200, 150, 90], 0)).toEqual([null, null, null])
    expect(cutPlan([200, 150, 90], -30)).toEqual([null, null, null])
  })
  it('un petit dépassement est pris à la seule colonne la plus large', () => {
    expect(cutPlan([200, 150, 90], 30)).toEqual([170, null, null])
  })
  it('plus gros : les plus larges sont ramenées à une même largeur, les étroites restent entières', () => {
    // 200 + 150 = 350, moins 110 → 2 colonnes de 120 (la 3e, 90, n'est pas touchée)
    expect(cutPlan([200, 150, 90], 110)).toEqual([120, 120, null])
  })
  it('jamais sous la largeur minimale lisible', () => {
    expect(cutPlan([200, 150, 90], 224)).toEqual([LEAST, LEAST, LEAST])
  })
  it('audit 0.3.8 : jamais sous le mot le plus long de la colonne (IP, interface)', () => {
    // la colonne la plus large contient « GigabitEthernet0/1 » (150 px) : elle garde 150, la suivante cède le reste
    expect(cutPlan([200, 160, 90], 110, [150, 80, 40])).toEqual([150, 100, null])
    // impossible de tenir sans couper un mot : rien à couper, le tableau défilera
    expect(cutPlan([200, 160, 90], 1000, [150, 120, 40])).toBeNull()
    // une colonne déjà à la largeur de son mot n'est pas touchée
    expect(cutPlan([200, 160], 60, [200, 0])).toEqual([null, 100])
  })
  it('audit 0.3.8 : nombre de lectures de largeur borné par tableau, sans alterner lectures et écritures', () => {
    const one = '<div class="tableWrapper"><table><tbody><tr><td>a</td><td>b</td></tr></tbody></table></div>'
    document.body.innerHTML = one.repeat(30)
    const log: string[] = []
    for (const t of document.querySelectorAll('table')) {
      Object.defineProperty(t, 'offsetWidth', { get: () => { log.push('r'); return 300 } })
      Object.defineProperty(t.parentElement!, 'clientWidth', { get: () => { log.push('r'); return 500 } })
      t.classList.add('cut-1')
    }
    const tokens = Object.getPrototypeOf(document.body.classList) as DOMTokenList
    const remove = tokens.remove
    tokens.remove = function (this: DOMTokenList, ...a: string[]) { log.push('w'); return remove.apply(this, a) }
    try {
      fitTables(document.body)
      // toutes les écritures d'abord, puis seulement des lectures (les tableaux tiennent : rien à réécrire)
      expect(log.join('')).toMatch(/^w{30}r{60}$/)
    } finally { tokens.remove = remove }
  })
  it('les classes vont sur <table> et partent quand le tableau tient de nouveau', () => {
    document.body.innerHTML = '<div class="tableWrapper"><table><tbody><tr><td>a</td><td>b</td></tr></tbody></table></div>'
    const box = document.querySelector('.tableWrapper') as HTMLElement
    const table = document.querySelector('table') as HTMLTableElement
    const cells = [...table.rows[0].cells]
    let boxW = 300
    Object.defineProperty(box, 'clientWidth', { get: () => boxW })
    // le tableau garde la largeur de ses colonnes, sauf celles autorisées à couper (leur minimum)
    const widthOf = (i: number) => (table.classList.contains('cut-' + (i + 1)) ? parseInt(table.style.getPropertyValue('--cut-' + (i + 1))) : [260, 100][i])
    cells.forEach((c, i) => Object.defineProperty(c, 'offsetWidth', { get: () => widthOf(i) }))
    Object.defineProperty(table, 'offsetWidth', { get: () => widthOf(0) + widthOf(1) })
    fitTables(document.body)
    expect([...table.classList]).toEqual(['cut-1'])
    expect(table.style.getPropertyValue('--cut-1')).toBe('198px')
    boxW = 500
    fitTables(document.body)
    expect(table.classList.length).toBe(0)
  })
})

describe('tableaux : remesure seulement quand un tableau change (audit 0.3.8)', () => {
  const html = '<p>avant</p><table><tbody><tr><td><p>a</p></td></tr></tbody></table><p>entre</p><table><tbody><tr><td><p>b</p></td></tr></tbody></table><p>après</p>'
  const tablesAt = (e: Editor) => { const l: number[] = []; e.state.doc.descendants((n, p) => { if (n.type.name === 'table') l.push(p) }); return l }
  const textPos = (e: Editor, t: string) => { let at = -1; e.state.doc.descendants((n, p) => { if (n.isText && n.text === t) at = p }); return at }
  it('frappe hors des tableaux : rien ; dans une cellule : ce tableau seul ; nouveau tableau : lui', () => {
    const e = new Editor({ extensions: schemaExtensions(), content: html })
    try {
      expect(tablesIn(e.state.tr.insertText('x', 2))).toEqual([])
      const [t1, t2] = tablesAt(e)
      expect(tablesIn(e.state.tr.insertText('x', textPos(e, 'b') + 1))).toEqual([t2])
      // texte tapé avant le 1er tableau : il bouge, mais n'est pas touché ; le 1er l'est, à sa nouvelle place
      const tr = e.state.tr.insertText('yy', 2).insertText('z', textPos(e, 'a') + 3)
      expect(tablesIn(tr)).toEqual([t1 + 2])
      expect(tablesIn(e.state.tr.setSelection(e.state.selection))).toEqual([])
    } finally { e.destroy() }
  })
})

describe('cases des tâches', () => {
  it('nom en français pour les lecteurs d’écran', () => {
    expect(taskCheckboxLabel({ textContent: 'Réviser le trunk' }, false)).toBe('Tâche à faire : Réviser le trunk')
    expect(taskCheckboxLabel({ textContent: '  ' }, true)).toBe('Tâche faite : tâche vide')
    const ed = new Editor({ extensions: schemaExtensions(), content: '<ul data-type="taskList"><li data-type="taskItem" data-checked="true"><p>Sauvegarde</p></li></ul>' })
    expect(ed.view.dom.querySelector('input[type=checkbox]')?.getAttribute('aria-label')).toBe('Tâche faite : Sauvegarde')
    ed.destroy()
  })
})
