/**
 * Menu « Aa » de la barre : taille et police du passage sélectionné (ou de ce qu'on va taper).
 * Enregistré dans la note (marque textStyle : font-size relatif en em, data-font pour la police).
 * Même fonctionnement que les palettes de couleurs : la sélection du texte est gardée, Échap referme.
 */
import type { Editor } from '@tiptap/core'
import { h } from './dom'
import { FONTS, SPAN_SIZES, fontStack } from './fonts'
import { ic } from '../icons/icon'
import { openThemes } from './apparence'

export function textMenu(editor: Editor): HTMLElement {
  const wrap = h('span', { class: 'tb-pal tb-aa' })
  const main = h('button', { type: 'button', innerHTML: ic('fonts'), title: 'Taille et police du texte sélectionné' })
  main.setAttribute('aria-label', 'Taille et police du texte sélectionné')
  main.setAttribute('aria-haspopup', 'true')
  main.setAttribute('aria-expanded', 'false')
  const menu = h('div', { class: 'pal aa-menu' })
  menu.setAttribute('role', 'menu')
  menu.setAttribute('aria-label', 'Taille et police')
  const isOpen = () => menu.classList.contains('open')

  const chain = () => editor.chain().focus()
  const setSize = (size: string | null) => (size ? chain().setFontSize(size).run() : chain().unsetFontSize().run())
  const setFont = (font: string | null) => chain().setMark('textStyle', { font }).removeEmptyTextStyle().run()

  const item = (label: string, on: boolean, run: () => unknown, style?: Partial<CSSStyleDeclaration>) => {
    const b = h('button', { type: 'button', class: 'aa-i' + (on ? ' on' : ''), textContent: label })
    b.setAttribute('role', 'menuitemradio')
    b.setAttribute('aria-checked', String(on))
    if (style) Object.assign(b.style, style)
    // souris : avant que le bouton ne prenne le focus (sélection gardée) ; clavier : au clic
    b.onmousedown = (e) => { e.preventDefault(); run(); close() }
    b.onclick = (e) => { if (e.detail === 0) { run(); close(true) } }
    return b
  }
  const fill = () => {
    const a = editor.getAttributes('textStyle') as { fontSize?: string | null; font?: string | null }
    const sizes = h('div', { class: 'aa-row' })
    for (const [label, size] of SPAN_SIZES) sizes.append(item(label, (a.fontSize ?? null) === size, () => setSize(size), { fontSize: size ? `calc(13px * ${parseFloat(size)})` : '13px' }))
    const fonts = h('div', { class: 'aa-col' })
    for (const [id, label] of FONTS) {
      const v = id === 'base' ? null : id
      fonts.append(item(id === 'base' ? 'Police de la note' : label, (a.font ?? null) === v, () => setFont(v), { fontFamily: id === 'base' ? 'inherit' : fontStack(id) }))
    }
    const all = h('button', { type: 'button', class: 'aa-all', textContent: 'Taille et police de toutes les notes…' })
    all.onmousedown = (e) => e.preventDefault()
    all.onclick = () => { close(); openThemes() }
    menu.replaceChildren(h('div', { class: 'aa-t', textContent: 'Taille' }), sizes, h('div', { class: 'aa-t', textContent: 'Police' }), fonts, all)
  }
  const place = () => {
    const r = main.getBoundingClientRect()
    const w = menu.offsetWidth, hh = menu.offsetHeight
    menu.style.left = Math.max(4, Math.min(r.left, innerWidth - w - 4)) + 'px'
    menu.style.top = (r.bottom + hh + 4 > innerHeight && r.top - hh - 4 > 0 ? r.top - hh - 4 : r.bottom + 4) + 'px'
  }
  const onMove = () => { if (isOpen()) place() }
  const open = () => {
    fill()
    menu.classList.add('open')
    main.setAttribute('aria-expanded', 'true')
    place()
    addEventListener('resize', onMove); addEventListener('scroll', onMove, true)
  }
  function close(focus = false) {
    if (!isOpen()) return
    menu.classList.remove('open')
    main.setAttribute('aria-expanded', 'false')
    removeEventListener('resize', onMove); removeEventListener('scroll', onMove, true)
    if (focus) main.focus()
  }
  main.onmousedown = (e) => e.preventDefault() // garde la sélection du texte
  main.onclick = () => { if (isOpen()) close(); else open() }
  main.onkeydown = (e) => {
    if (e.key === 'ArrowDown' && !isOpen()) { e.preventDefault(); open(); (menu.querySelector('.aa-i.on') as HTMLElement | null ?? menu.querySelector('button'))?.focus() }
    if (e.key === 'Escape' && isOpen()) { e.preventDefault(); e.stopPropagation(); close() }
  }
  menu.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(true); return }
    const items = [...menu.querySelectorAll<HTMLElement>('button')]
    const i = items.indexOf(document.activeElement as HTMLElement)
    const d = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0
    if (d && i >= 0) { e.preventDefault(); items[(i + d + items.length) % items.length].focus() }
  })
  wrap.addEventListener('focusout', (e) => { if (!wrap.contains(e.relatedTarget as Node | null) && e.relatedTarget) close() })
  document.addEventListener('mousedown', (e) => { if (!wrap.contains(e.target as Node)) close() })
  wrap.append(main, menu)
  return wrap
}
