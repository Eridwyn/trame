/** « N à vérifier », sous un tableau de réseau : la liste des points, avec la correction en un geste. */
import type { Editor } from '@tiptap/core'
import { TextSelection } from '@tiptap/pm/state'
import { closeHistory } from '@tiptap/pm/history'
import { h } from '../../ui/dom'
import { ctx } from '../context'
import { optionsOf, writeCell, hiddenOf } from './edit'
import { rolesOf } from './dress'
import { cellPos, gridFrom, shownGrid, type Spot } from './model'
import { checksOf, type Check } from './network'

export const checksIn = (s: Spot) => { const g = shownGrid(s.table), o = optionsOf(s.table); return o.modern ? checksOf(g, rolesOf(g, o), hiddenOf(s.table)) : [] }
export const checkLabel = (n: number) => `${n} à vérifier`

let shut: (() => void) | null = null
export function openChecks(editor: Editor, s: Spot, by: Element) {
  const again = by.getAttribute('aria-expanded') === 'true'
  shut?.()
  if (again) return
  const box = h('div', { class: 'tr-checks' })
  box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', 'Points à vérifier')
  by.setAttribute('aria-expanded', 'true')
  const now = (): Spot | null => { const table = editor.state.doc.nodeAt(s.pos); return table?.type.name === 'table' ? { table, pos: s.pos } : null }
  const caret = (c: Check) => {
    const t = now()
    if (!t || t.table !== s.table) return
    const at = cellPos(t, c.row, c.col), { tr } = editor.state
    editor.view.dispatch(tr.setSelection(TextSelection.near(tr.doc.resolve(at + 1), 1)).scrollIntoView())
    editor.view.focus()
  }
  const repair = (c: Check) => {
    const t = now()
    if (!t || t.table !== s.table || !editor.isEditable) { shut?.(); return }
    const at = cellPos(t, c.row, c.col), old = gridFrom(t.table).cells[c.row][c.col]?.text ?? ''
    editor.view.dispatch(writeCell(closeHistory(editor.state.tr), at, c.fix!.value))
    shut?.()
    ctx.toast('Corrigé.', 5000, { label: 'Annuler', anywhere: true, run: () => { editor.commands.undo() } })
    ctx.valueChanged?.(at, old)
  }
  for (const c of checksIn(s)) {
    const text = h('button', { type: 'button', class: 'tr-point', title: 'Aller à la case', onclick: () => { shut?.(); caret(c) } }, h('b', { textContent: c.title }), h('span', { textContent: c.text }))
    box.append(h('div', { class: 'tr-check-row' }, text, ...(c.fix ? [h('button', { type: 'button', class: 'btn small', textContent: c.fix.label, onclick: () => repair(c) })] : [])))
  }
  document.body.append(box)
  const place = () => {
    const q = by.getBoundingClientRect(), w = box.offsetWidth, hh = box.offsetHeight
    box.style.left = `${Math.max(8, Math.min(q.left, innerWidth - w - 8))}px`
    box.style.top = `${q.bottom + 6 + hh < innerHeight ? q.bottom + 6 : Math.max(8, q.top - hh - 6)}px`
  }
  place()
  const out = (e: Event) => { const t = e.target as Node | null; if (!box.contains(t) && !(t instanceof Element && by.contains(t))) shut?.() }
  const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); shut?.(); editor.view.focus() } }
  const scroll = (e: Event) => { if (!box.contains(e.target as Node)) shut?.() }
  document.addEventListener('pointerdown', out, true); document.addEventListener('keydown', key, true); addEventListener('scroll', scroll, true)
  shut = () => {
    shut = null
    by.setAttribute('aria-expanded', 'false')
    document.removeEventListener('pointerdown', out, true); document.removeEventListener('keydown', key, true); removeEventListener('scroll', scroll, true)
    box.remove()
  }
  box.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true })
}
