/**
 * Lire un commentaire (💬) sans souris : au doigt, ou d'un clic quand la note est en lecture, il s'ouvre dans une
 * petite bulle sous le passage. À la souris, le survol suffit toujours ; un clic y place le curseur comme avant.
 */
import type { Editor } from '@tiptap/core'
import { h } from './dom'

let current: (() => void) | null = null
export function closeComment() { current?.() }

export function wireComments(editor: Editor, edit: () => unknown) {
  editor.view.dom.addEventListener('click', (e) => {
    const mark = (e.target as HTMLElement).closest?.<HTMLElement>('.cmt')
    if (!mark || (e.target as HTMLElement).closest('a')) return
    const touch = (e as PointerEvent).pointerType === 'touch' || (e as PointerEvent).pointerType === 'pen'
    if (!touch && editor.isEditable) return
    show(mark, editor.isEditable ? edit : null)
  })
}

function show(mark: HTMLElement, edit: (() => unknown) | null) {
  closeComment()
  const text = mark.getAttribute('data-comment') || ''
  const x = h('button', { type: 'button', class: 'cmt-x', textContent: '×' })
  x.setAttribute('aria-label', 'Fermer le commentaire')
  const pop = h('div', { class: 'cmt-pop' }, h('p', { textContent: text }), x)
  pop.setAttribute('role', 'status')
  if (edit) {
    const b = h('button', { type: 'button', class: 'btn small', textContent: 'Modifier' })
    b.onclick = () => { close(); void edit() }
    pop.append(b)
  }
  const place = () => {
    const r = mark.getBoundingClientRect()
    if (!mark.isConnected || r.bottom < 0 || r.top > innerHeight) { close(); return }
    const w = pop.offsetWidth, hh = pop.offsetHeight
    pop.style.left = Math.max(8, Math.min(r.left, innerWidth - w - 8)) + 'px'
    pop.style.top = (r.bottom + hh + 14 > innerHeight && r.top - hh - 8 > 0 ? r.top - hh - 8 : r.bottom + 8) + 'px'
  }
  const outside = (e: Event) => { if (!pop.contains(e.target as Node)) close() }
  const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); close() } }
  function close() {
    pop.remove()
    current = null
    removeEventListener('scroll', place, true); removeEventListener('resize', place)
    document.removeEventListener('pointerdown', outside, true); document.removeEventListener('keydown', key, true)
  }
  current = close
  x.onclick = close
  document.body.append(pop)
  place()
  addEventListener('scroll', place, true); addEventListener('resize', place)
  document.addEventListener('pointerdown', outside, true); document.addEventListener('keydown', key, true)
}
