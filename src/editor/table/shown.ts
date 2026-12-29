/** Un tableau montré en fiches ou en graphique cache ses cases : l'endroit où cette valeur se voit à la place. */
export function shownPlace<T extends Element>(el: T | null | undefined): Element | null {
  const wrap = el?.closest('.tr-away'), cell = el?.closest('td,th') as HTMLTableCellElement | null | undefined
  if (!el || !wrap) return el ?? null
  const view = wrap.nextElementSibling, row = (cell?.parentElement as HTMLTableRowElement | null)?.rowIndex
  return (cell && view?.querySelector(`[data-at="${row}.${cell.cellIndex}"]`)) || view || el
}
/** la montre un instant, puis plus rien */
export function flash(el: Element | null) {
  if (!el?.closest('.tr-view')) return
  el.classList.add('tv-found')
  setTimeout(() => el.classList.remove('tv-found'), 2500)
}
