/**
 * Les trois présentations de la barre d'écriture, avec les mêmes boutons (on les déplace, on ne les refait pas) :
 * - ordinateur, légère (par défaut) : elle apparaît au-dessus du texte sélectionné ; une ligne fixe garde annuler, ＋ et les outils ;
 * - ordinateur, complète (Réglages > Apparence) : tout, en haut, comme avant ;
 * - téléphone : une rangée en bas, sous le pouce ; ＋ ouvre tout le reste, avec les noms.
 */
import type { Editor } from '@tiptap/core'
import { NodeSelection } from '@tiptap/pm/state'
import { h } from './dom'
import { ic } from '../icons/icon'
import { greet } from '../icons/thread'
import { isPhone, phoneQuery } from './phone'

/** `light`, `phone` : première ligne ; `quick` : ligne fixe ; `insert` : menu « / » ; `only-insert` : seulement là en barre légère. */
export type Zone = 'light' | 'phone' | 'quick' | 'insert' | 'only-insert' | 'sep'
export interface Part { el: HTMLElement; zone: Zone[] }
export type BarMode = 'legere' | 'complete'
export const BAR_MODES: [BarMode, string, string][] = [
  ['legere', 'Légère', 'Elle apparaît quand tu sélectionnes du texte'],
  ['complete', 'Complète', 'Tous les boutons, toujours en haut'],
]
const KEY = 'trame-barre'
export const savedBar = (): BarMode => { try { return localStorage.getItem(KEY) === 'complete' ? 'complete' : 'legere' } catch { return 'legere' } }
let changed = () => {}
export function saveBar(m: BarMode) {
  try { localStorage.setItem(KEY, m) } catch { /* plein : le choix vaut jusqu'à la fermeture */ }
  chosen = m
  changed()
}
let chosen: BarMode | null = null
let guided = false
/** Pendant un guide pas à pas : barre complète, pour que chaque bouton montré soit à l'écran. */
export function fullBarForGuide(on: boolean) { if (guided !== on) { guided = on; changed() } }

export function wireBar(root: HTMLElement, editor: Editor, row: HTMLElement, ctxRow: HTMLElement, parts: Part[], openInsert: (by: HTMLElement) => void) {
  const rest = h('div', { class: 'tb-row tb-more' })
  const main = h('div', { class: 'tb-main' }, row, rest)
  const quick = h('div', { class: 'tb-quick' }), store = h('div', { hidden: true })
  const button = (name: 'plus' | 'more', title: string) => {
    const b = h('button', { type: 'button', innerHTML: ic(name), title })
    b.setAttribute('aria-label', title)
    b.addEventListener('mousedown', (e) => e.preventDefault())
    return b
  }
  const plus = button('plus', 'Insérer : tableau, image, schéma, encadré… (ou tape / dans la note)')
  const more = button('more', 'Le reste de la mise en forme')
  root.prepend(main); root.append(store); ctxRow.append(quick)
  let mode: 'light' | 'full' | 'phone' = 'full', closed = '', forced = false, pressing = false
  const listeners: (() => void)[] = []

  const openRest = (on: boolean) => {
    rest.classList.toggle('open', on)
    for (const b of [plus, more]) b.setAttribute('aria-expanded', String(on))
    if (mode === 'light' && on) place()
  }
  plus.onclick = () => { if (mode === 'phone') openRest(!rest.classList.contains('open')); else openInsert(plus) }
  more.onclick = () => openRest(!rest.classList.contains('open'))
  // téléphone : un bouton de la grille fait son travail et la referme (une palette : une fois la couleur choisie) ; toucher la note aussi
  const done = () => { if (mode === 'phone' && !rest.querySelector('.pal.open,.aa-menu.open')) openRest(false) }
  rest.addEventListener('click', (e) => {
    if (mode === 'phone' && (e.target as Element).closest('button') && !(e.target as Element).closest('.tb-pal,.tb-aa')) openRest(false)
  })
  // un choix de palette se fait à l'appui (et la palette disparaît) : on referme au relâcher
  rest.addEventListener('mousedown', (e) => { if ((e.target as Element).closest('.pal button')) addEventListener('mouseup', () => setTimeout(done), { once: true }) })
  rest.addEventListener('change', (e) => { if (mode === 'phone' && (e.target as Element).matches('.tb-more>select')) openRest(false) })
  document.addEventListener('pointerdown', (e) => { if (mode === 'phone' && !main.contains(e.target as Node)) openRest(false) }, true)

  const arrange = () => {
    mode = isPhone() ? 'phone' : guided || (chosen ?? savedBar()) === 'complete' ? 'full' : 'light'
    root.classList.toggle('guided', guided)
    root.dataset.bar = document.documentElement.dataset.bar = mode
    openRest(false); main.classList.remove('show')
    const is = (p: Part, z: Zone) => p.zone.includes(z), els = (l: Part[]) => l.map((p) => p.el)
    if (mode === 'full') { row.replaceChildren(...els(parts)); rest.replaceChildren(); quick.replaceChildren(); store.replaceChildren(); more.remove(); plus.remove() } else {
      const first: Zone = mode === 'phone' ? 'phone' : 'light', isFirst = (p: Part) => !is(p, 'sep') && (is(p, first) || (guided && mode === 'phone')), others = parts.filter((p) => !is(p, 'sep') && !isFirst(p))
      row.replaceChildren(...(mode === 'phone' && !guided ? [plus] : []), ...els(parts.filter(isFirst)), ...(mode === 'light' ? [more] : []))
      const side = mode === 'light' ? others.filter((p) => is(p, 'quick')) : [], away = mode === 'light' ? others.filter((p) => is(p, 'only-insert')) : []
      quick.replaceChildren(...(mode === 'light' ? [plus] : []), ...els(side))
      store.replaceChildren(...els([...away, ...parts.filter((p) => is(p, 'sep'))]))
      const left = others.filter((p) => !side.includes(p) && !away.includes(p)), low = (p: Part) => (p.el.tagName === 'SELECT' ? 0 : is(p, 'insert') ? 1 : 2)
      rest.replaceChildren(...els(mode === 'phone' ? left.sort((a, b) => low(a) - low(b)) : left)) // ＋ : ce qu'on insère d'abord
    }
    for (const f of listeners) f()
    place()
  }

  /** Barre légère : juste au-dessus de la sélection, dessous s'il n'y a pas la place ; jamais sur le texte choisi. */
  const place = () => {
    if (mode !== 'light') return
    const { selection: s, doc } = editor.state, inBar = main.contains(document.activeElement), sel = s.from + '-' + s.to
    if (closed && closed !== sel) closed = ''
    const text = !s.empty && !(s instanceof NodeSelection) && !s.$from.parent.type.spec.code && s.ranges.some((r) => doc.textBetween(r.$from.pos, r.$to.pos, ' ').trim() !== '')
    const show = editor.isEditable && !pressing && !closed && (text || forced) && (inBar || editor.view.hasFocus()) && !document.querySelector('.overlay')
    const zone = document.getElementById('scroll')?.getBoundingClientRect()
    if (!show || !zone) { hide(); return }
    // cases d'un tableau : autour du rectangle choisi, jamais dessus
    const cells = '$anchorCell' in s ? [...editor.view.dom.querySelectorAll('.selectedCell')].map((c) => c.getBoundingClientRect()).filter((r) => r.width) : []
    const around = (f: 'left' | 'top' | 'right' | 'bottom') => Math[f === 'left' || f === 'top' ? 'min' : 'max'](...cells.map((r) => r[f]))
    const a = cells.length ? { left: around('left'), top: around('top') } : editor.view.coordsAtPos(s.from, 1), b = cells.length ? { right: around('right'), top: around('top'), bottom: around('bottom') } : editor.view.coordsAtPos(s.to, -1)
    if (b.bottom < zone.top || a.top > zone.bottom) { main.classList.remove('show'); return } // défilée hors de l'écran : elle revient avec la sélection
    const fresh = !main.classList.contains('show')
    main.classList.add('show')
    const w = main.offsetWidth, H = main.offsetHeight, middle = Math.abs(a.top - b.top) < 4 ? (a.left + b.right) / 2 : a.left + w / 2
    const above = a.top - H - 8, below = b.bottom + 8
    const y = above >= zone.top + 4 ? above : below + H <= innerHeight - 4 ? below : zone.top + 4
    main.style.left = Math.round(Math.max(zone.left + 4, Math.min(middle - w / 2, zone.right - w - 8))) + 'px'
    main.style.top = Math.round(y) + 'px'
    if (fresh) greet(row) // une fois à sa place : le fil se pose dessus
  }
  const hide = () => { if (main.classList.contains('show')) { main.classList.remove('show'); openRest(false) } forced = false }
  const later = () => { if (mode === 'light') requestAnimationFrame(place) }

  editor.view.dom.addEventListener('pointerdown', (e) => { if (e.pointerType === 'mouse') { pressing = true; forced = false; later() } })
  for (const t of ['pointerup', 'pointercancel'] as const) document.addEventListener(t, () => { if (pressing) { pressing = false; later() } }, true)
  editor.on('focus', later); editor.on('blur', later)
  main.addEventListener('focusout', later)
  document.getElementById('scroll')?.addEventListener('scroll', later, { passive: true })
  addEventListener('resize', later)
  document.addEventListener('keydown', (e) => {
    if (mode === 'phone' && e.key === 'Escape') openRest(false)
    if (mode !== 'light') return
    if (e.key === 'Escape' && main.classList.contains('show') && !main.querySelector('.pal.open')) {
      const s = editor.state.selection
      closed = s.from + '-' + s.to; hide()
      e.preventDefault(); e.stopPropagation()
      editor.commands.focus()
    } else if (e.key === 'F10' && e.altKey && editor.isEditable) { // au clavier : la barre, même sans sélection
      e.preventDefault()
      forced = true; closed = ''; place()
      row.querySelector<HTMLElement>('select,button:not(:disabled)')?.focus()
    }
  }, true)
  // clavier du téléphone (iPhone : la page ne rétrécit pas toute seule) : la rangée reste au-dessus
  const v = window.visualViewport
  v?.addEventListener('resize', () => { document.documentElement.style.setProperty('--kb', (mode === 'phone' && v.scale === 1 ? Math.max(0, Math.round(innerHeight - v.height)) : 0) + 'px') })

  changed = arrange
  phoneQuery?.addEventListener?.('change', arrange)
  arrange()
  // jamais tout de suite : pendant un changement de focus, on ne sait pas encore où il va
  return { place: later, onArrange: (f: () => void) => { listeners.push(f) } }
}
