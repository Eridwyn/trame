import { describe, it, expect } from 'vitest'
import { Editor } from '@tiptap/core'
import { schemaExtensions, taskCheckboxLabel } from '../src/editor/schema'
import { dockMin, DOCK_MIN } from '../src/ui/toc'
import { cutPlan, fitTables, LEAST } from '../src/ui/tablefit'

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
    expect(cutPlan([200, 150, 90], 0)).toEqual([])
    expect(cutPlan([200, 150, 90], -30)).toEqual([])
  })
  it('un petit dépassement est pris à la seule colonne la plus large', () => {
    expect(cutPlan([200, 150, 90], 30)).toEqual([170])
  })
  it('plus gros : les plus larges sont ramenées à une même largeur, les étroites restent entières', () => {
    // 200 + 150 = 350, moins 110 → 2 colonnes de 120 (la 3e, 90, n'est pas touchée)
    expect(cutPlan([200, 150, 90], 110)).toEqual([120, 120])
  })
  it('jamais sous la largeur minimale lisible', () => {
    expect(cutPlan([200, 150, 90], 1000)).toEqual([LEAST, LEAST, LEAST])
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

describe('cases des tâches', () => {
  it('nom en français pour les lecteurs d’écran', () => {
    expect(taskCheckboxLabel({ textContent: 'Réviser le trunk' }, false)).toBe('Tâche à faire : Réviser le trunk')
    expect(taskCheckboxLabel({ textContent: '  ' }, true)).toBe('Tâche faite : tâche vide')
    const ed = new Editor({ extensions: schemaExtensions(), content: '<ul data-type="taskList"><li data-type="taskItem" data-checked="true"><p>Sauvegarde</p></li></ul>' })
    expect(ed.view.dom.querySelector('input[type=checkbox]')?.getAttribute('aria-label')).toBe('Tâche faite : Sauvegarde')
    ed.destroy()
  })
})
