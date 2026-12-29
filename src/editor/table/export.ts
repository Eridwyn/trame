/** Habit des tableaux dans une page partagée, un PDF ou un aperçu : le même calcul que dans la note (dress.ts), posé sur du HTML inerte. */
import { dress, gridOf, type CellDress, type Dress } from './dress'
import { footDom, hasFoot } from './foot'
import { publicClass, readOptions } from './options'
import { keepsTable, viewOf } from './shapes'
import { drawView, isNetView, netReady } from './view'

const wrap = (d: Document, cls: string, nodes: Node[]) => { const s = d.createElement('span'); s.className = cls; s.append(...nodes); return s }
function dressCellDom(cell: HTMLElement, x: CellDress) {
  const p = cell.firstElementChild as HTMLElement | null, d = cell.ownerDocument
  cell.classList.add(...x.cls)
  if (!p || !(x.text.length || Object.keys(x.data).length || x.soft)) return
  if (x.text.length || Object.keys(x.data).length) p.classList.add('tr-t', ...x.text)
  for (const [k, v] of Object.entries(x.data)) p.setAttribute(k, v)
  // la valeur montrée est du vrai texte : on peut la copier depuis la page, un lecteur d'écran la lit
  if (x.hide && x.data['data-alt']) {
    p.removeAttribute('data-alt')
    const w = d.createTreeWalker(p, 4), L: Text[] = []
    while (w.nextNode()) L.push(w.currentNode as Text)
    L.forEach((t, i) => { t.data = i ? '' : x.data['data-alt'] })
  } else if (x.hide) p.append(wrap(d, 'tr-src', [...p.childNodes]))
  // masque d'une adresse : seulement si le texte est d'un seul tenant
  const t = p.firstChild
  if (x.soft && p.childNodes.length === 1 && t instanceof (d.defaultView?.Text ?? Text)) { const end = t.splitText(x.soft[0]); p.append(wrap(d, 'tr-soft', [end])) }
}
const cellText = (c: HTMLElement) => [...c.children].map((p) => { const k = p.cloneNode(true) as HTMLElement; for (const b of k.querySelectorAll('br')) b.replaceWith('\n'); return k.textContent }).join('\n')

export function dressTables(box: HTMLElement) {
  for (const t of box.querySelectorAll<HTMLTableElement>('table[class]')) {
    // tableau d'un bloc HTML repris d'ailleurs : ce n'est pas un tableau de Trame
    if (t.closest('.raw')) continue
    const cls = t.className
    // jamais les valeurs masquées par un filtre dans un fichier donné à quelqu'un d'autre
    t.className = publicClass(cls)
    if (!readOptions(cls).modern) continue
    const rows = [...t.rows].filter((r) => r.closest('table') === t)
    const g = gridOf(rows.map((r) => [...r.cells].map((c) => ({ text: cellText(c), head: c.tagName === 'TH', rows: c.rowSpan || 1, cols: c.colSpan || 1, plain: c.childElementCount === 1 && c.firstElementChild!.tagName === 'P' && !c.querySelector('br,img,a.notelink') }))))
    const x: Dress = dress(g, cls), seen = { g, d: x, o: readOptions(cls) }, wanted = viewOf(seen), view = isNetView(wanted) && !netReady() ? null : wanted, place = t.closest('.tableWrapper') ?? t
    if (view) {
      // montré en fiches, en graphique… : la même forme que dans la note, à la place du tableau
      const drawn = drawView(view, { s: seen, doc: t.ownerDocument, width: 680, live: false, rich: (r, c) => [...rows[g.cells[r][c]!.row].cells[g.cells[r][c]!.index].childNodes] })
      if (keepsTable(view)) place.after(drawn)
      else {
        place.replaceWith(drawn)
        if (hasFoot(x.foot)) drawn.after(footDom(t.ownerDocument, x.foot))
        continue
      }
    }
    rows.forEach((r, i) => { if (x.off[i]) r.remove(); else [...r.cells].forEach((c, k) => { const s = x.cells[i][k]; if (s) dressCellDom(c, s) }) })
    // ligne de titres : répétée en haut de chaque page du PDF
    if (g.header && ![...rows[0].cells].some((c) => c.rowSpan > 1)) { const head = t.ownerDocument.createElement('thead'); head.append(rows[0]); t.prepend(head) }
    if (hasFoot(x.foot)) place.after(footDom(t.ownerDocument, x.foot))
  }
}
