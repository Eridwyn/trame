/**
 * Barre latérale au clavier : dossiers (arbre) et notes (liste) deviennent des éléments focusables.
 * Un seul élément tabulable par liste (roving tabindex) ; flèches pour se déplacer, Entrée / Espace
 * pour ouvrir, Maj+F10 ou la touche Menu pour le menu contextuel (renommer, supprimer…).
 *
 * Tout passe par le DOM rendu (classes .active, boutons existants) : les éléments sont décorés
 * après chaque rendu de la liste, sans toucher au code qui les fabrique.
 */
import { popMenu } from './dom'

const isFolder = (e: Element) => e.classList.contains('folder')
const level = (d: HTMLElement) => d.classList.contains('folder') ? Math.max(0, Math.round(((parseFloat(d.style.paddingLeft) || 10) - 10) / 14)) + 1 : 1
/** clé stable d'un dossier (le chemin complet est dans title) ou d'une note (son titre) */
const keyOf = (d: HTMLElement) => isFolder(d) ? (d.title || d.querySelector('.fname')?.textContent || '') : (d.querySelector('.t')?.textContent || '')

function decorate(box: HTMLElement, role: 'treeitem' | 'option') {
  const items = [...box.querySelectorAll<HTMLElement>(role === 'treeitem' ? '.folder' : '.note-item')]
  let tab: HTMLElement | null = null
  for (const d of items) {
    if (d.getAttribute('role') !== role) {
      d.setAttribute('role', role)
      // les petits boutons internes restent à la souris : au clavier, le menu contextuel les remplace
      for (const b of d.querySelectorAll<HTMLElement>('button')) { b.tabIndex = -1; b.setAttribute('aria-hidden', 'true') }
      if (role === 'treeitem') {
        d.setAttribute('aria-level', String(level(d)))
        const tw = d.querySelector('.ftwist:not(.none)')
        if (tw) d.setAttribute('aria-expanded', String(tw.textContent === '▾'))
      }
    }
    const on = d.classList.contains('active')
    d.setAttribute('aria-selected', String(on))
    if (on && !tab) tab = d
  }
  tab ??= items.find((d) => d.tabIndex === 0) ?? items[0] ?? null
  for (const d of items) d.tabIndex = d === tab ? 0 : -1
}

// élément qui avait le focus avant un nouveau rendu de la liste (pour le lui rendre)
let had: { box: HTMLElement; key: string } | null = null

/** Un dossier change de chemin (renommé, déplacé) : le focus mémorisé suit son nouveau nom. */
export function rekeyFocus(rename: (key: string) => string) {
  if (had && had.box.id === 'folders') had = { box: had.box, key: rename(had.key) }
}

export function wireSideKeys() {
  const fBox = document.getElementById('folders')!, nBox = document.getElementById('notes')!
  fBox.setAttribute('role', 'tree'); fBox.setAttribute('aria-label', 'Dossiers')
  nBox.setAttribute('role', 'listbox'); nBox.setAttribute('aria-labelledby', 'listTitle')
  const boxes = [fBox, nBox]
  had = null
  for (const box of boxes) {
    const role = box === fBox ? 'treeitem' : 'option'
    new MutationObserver(() => {
      decorate(box, role)
      if (!had || had.box !== box) return
      const a = document.activeElement
      if (a && a !== document.body && a.isConnected) return
      const items = [...box.querySelectorAll<HTMLElement>(`[role=${role}]`)]
      const back = items.find((d) => keyOf(d) === had!.key) ?? items.find((d) => d.classList.contains('active'))
      back?.focus({ preventScroll: false })
    }).observe(box, { childList: true, subtree: true })
    box.addEventListener('focusin', (e) => {
      const it = (e.target as HTMLElement).closest<HTMLElement>(`[role=${role}]`)
      if (!it) return
      had = { box, key: keyOf(it) }
      // l'élément focalisé devient le seul tabulable de la liste
      for (const d of box.querySelectorAll<HTMLElement>(`[role=${role}]`)) d.tabIndex = d === it ? 0 : -1
    })
    box.addEventListener('focusout', (e) => {
      const to = e.relatedTarget as Node | null
      if (to && !box.contains(to) && had?.box === box) had = null
    })
    box.addEventListener('keydown', (e) => onKey(e, box, role))
  }
  // un clic ailleurs : on ne reprend plus le focus au prochain rendu
  document.addEventListener('pointerdown', (e) => { if (had && !had.box.contains(e.target as Node)) had = null }, true)
}

function onKey(e: KeyboardEvent, box: HTMLElement, role: string) {
  const it = (e.target as HTMLElement).closest<HTMLElement>(`[role=${role}]`)
  if (!it || e.target !== it || e.altKey || e.ctrlKey || e.metaKey) return
  const items = [...box.querySelectorAll<HTMLElement>(`[role=${role}]:not([aria-disabled=true])`)].filter((d) => d.offsetParent !== null)
  const i = items.indexOf(it)
  const go = (d: HTMLElement | undefined) => { if (d) { e.preventDefault(); d.focus(); d.scrollIntoView({ block: 'nearest' }) } }
  const menu = (e.key === 'F10' && e.shiftKey) || e.key === 'ContextMenu'
  if (e.shiftKey && !menu) return
  switch (e.key) {
    case 'ArrowDown': return go(items[i + 1])
    case 'ArrowUp': return go(items[i - 1])
    case 'Home': return go(items[0])
    case 'End': return go(items[items.length - 1])
    case 'Enter': case ' ': e.preventDefault(); it.click(); return
  }
  if (role === 'treeitem' && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
    const exp = it.getAttribute('aria-expanded')
    const tw = it.querySelector<HTMLElement>('.ftwist:not(.none)')
    if (e.key === 'ArrowRight') { if (exp === 'false') { e.preventDefault(); tw?.click() } else if (exp === 'true') go(items[i + 1]) }
    else if (exp === 'true') { e.preventDefault(); tw?.click() }
    else { const lv = level(it); go(items.slice(0, i).reverse().find((d) => level(d) < lv)) }
    return
  }
  if (!menu) return
  e.preventDefault()
  const r = it.getBoundingClientRect()
  if (role === 'treeitem') {
    // même menu qu'au clic droit (dossiers modifiables seulement)
    it.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 24, clientY: r.bottom }))
    return
  }
  const restore = it.querySelector<HTMLButtonElement>('button')
  popMenu(r.left + 24, r.bottom, [
    { label: '↗ Ouvrir', act: () => it.click() },
    restore ? { label: '↺ Restaurer', act: () => restore.click() } : null,
  ])
}
