/** Onglet « Texte en tableau » des Outils réseau : des notes prises à la volée deviennent un tableau. */
import { h } from '../ui/dom'
import { dressTables } from '../editor/table/export'
import { readAny, readHtml } from '../editor/table/rough'

const EXAMPLE = `salle B204, tout est sur sw-b204
pc1 192.168.10.11/24 gi0/1 vlan 10 poste formateur
pc2 192.168.10.12/24 gi0/2 vlan 10
pc3 192.168.10.13/24 gi0/3 v10 écran HS
imp-b204 gi0/12 v20 192.168.20.50/24`
let text = ''
export const setText = (x: string) => { text = x }

export function textTab(k: { body: HTMLElement; out: HTMLElement; result(r: { title: string; html: string } | null): void }) {
  const show = () => {
    const r = text.trim() ? readAny(text) : null
    k.result(r ? { title: '', html: readHtml(r) } : null)
    if (!r) { k.out.replaceChildren(h('p', { class: 'muted', textContent: text.trim() ? 'Pas encore de quoi faire un tableau : il faut au moins deux lignes avec un nom et une adresse, un port ou un VLAN.' : 'Le tableau apparaît ici pendant que tu écris.' })); return }
    const rest = [...r.before, ...r.after], n = r.rows.length - 1, view = h('div', { class: 'editor' })
    view.innerHTML = readHtml({ rows: r.rows, before: [], after: [] })
    dressTables(view)
    k.out.replaceChildren(h('p', { class: 'muted', textContent: `${n} ligne${n > 1 ? 's' : ''}, ${r.rows[0].length} colonnes.${rest.length ? (rest.length > 1 ? ` ${rest.length} lignes resteront en texte.` : ` « ${rest[0]} » restera en texte.`) : ''}` }), view)
  }
  return {
    show,
    build() {
      const area = h('textarea', { class: 'dlg-in', rows: 6, spellcheck: false, placeholder: 'Une machine par ligne, dans le désordre si tu veux.' })
      area.value = text
      area.setAttribute('aria-label', 'Texte à ranger en tableau')
      area.oninput = () => { text = area.value; show() }
      const demo = h('button', { type: 'button', class: 'btn small', textContent: 'Mettre un exemple', onclick: () => { text = area.value = EXAMPLE; show(); area.focus() } })
      k.body.append(area, h('div', {}, demo))
      show()
      area.focus()
    },
  }
}
