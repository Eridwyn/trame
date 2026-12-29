/** ▦ : on choisit la taille du tableau en passant sur un petit quadrillage. */
import type { Editor } from '@tiptap/core'
import { TextSelection } from '@tiptap/pm/state'
import { h } from '../../ui/dom'

const SIDE = 8
export function newTable(editor: Editor, rows: number, cols: number) {
  const before = editor.state.doc
  editor.chain().focus().insertTable({ rows, cols, withHeaderRow: rows > 1 }).updateAttributes('table', { cls: 'tr2' }).run()
  if (editor.state.doc.eq(before) || !editor.isActive('table')) return
  // un tableau en fin de note : il reste une ligne dessous pour continuer à écrire
  const { state } = editor, $f = state.selection.$from
  let d = $f.depth
  while (d > 0 && $f.node(d).type.name !== 'table') d--
  const end = $f.after(d)
  if (d === 1 && !state.doc.nodeAt(end)) { const tr = state.tr.insert(end, state.schema.nodes.paragraph.create()); editor.view.dispatch(tr.setSelection(TextSelection.create(tr.doc, state.selection.from))) }
}

export function sizePicker(by: HTMLElement, done: (rows: number, cols: number) => void) {
  const open = document.querySelector('.tr-size')
  if (open) { open.remove(); return }
  const say = h('p', {}), grid = h('div', {}), box = h('div', { class: 'tr-size' }, say, grid), cells: HTMLButtonElement[] = []
  box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', 'Taille du tableau')
  const show = (i: number) => {
    const r = Math.floor(i / SIDE), c = i % SIDE
    say.textContent = `${r + 1} ligne${r ? 's' : ''} × ${c + 1} colonne${c ? 's' : ''}`
    cells.forEach((b, k) => b.classList.toggle('on', Math.floor(k / SIDE) <= r && k % SIDE <= c))
  }
  const close = (back = false) => { box.remove(); removeEventListener('pointerdown', out, true); if (back) by.focus() }
  const out = (e: Event) => { if (!box.contains(e.target as Node) && !by.contains(e.target as Node)) close() }
  const under = (e: PointerEvent) => cells.indexOf(document.elementFromPoint(e.clientX, e.clientY) as HTMLButtonElement)
  for (let i = 0; i < SIDE * SIDE; i++) {
    const b = h('button', { type: 'button', tabIndex: -1 })
    b.setAttribute('aria-label', `${Math.floor(i / SIDE) + 1} lignes, ${(i % SIDE) + 1} colonnes`)
    b.addEventListener('focus', () => show(i))
    b.onclick = () => { close(); done(Math.floor(i / SIDE) + 1, (i % SIDE) + 1) }
    cells.push(b)
  }
  grid.append(...cells)
  grid.addEventListener('pointermove', (e) => { const i = under(e); if (i >= 0) show(i) })
  box.addEventListener('keydown', (e) => {
    const i = cells.indexOf(document.activeElement as HTMLButtonElement), d = { ArrowUp: -SIDE, ArrowDown: SIDE, ArrowLeft: i % SIDE ? -1 : 0, ArrowRight: i % SIDE < SIDE - 1 ? 1 : 0 }[e.key]
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(true) } else if (d !== undefined) { e.preventDefault(); cells[i + d]?.focus() }
  })
  document.body.append(box)
  show(2 * SIDE + 2) // écrit la taille d'abord : la hauteur de la fenêtre en dépend
  const q = by.getBoundingClientRect()
  box.style.left = `${Math.max(6, Math.min(q.left, innerWidth - box.offsetWidth - 6))}px`
  box.style.top = `${Math.max(6, Math.min(q.bottom + 4, innerHeight - box.offsetHeight - 6))}px`
  addEventListener('pointerdown', out, true)
  // 3 × 3 déjà choisi : Entrée suffit
  cells[2 * SIDE + 2].focus()
}
