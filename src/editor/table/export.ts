/** Habit des tableaux dans une page partagée, un PDF ou un aperçu : le même calcul que dans la note (dress.ts), posé sur du HTML inerte. */
import { dress, gridOf, type CellDress, type Dress } from './dress'
import { footDom, hasFoot } from './foot'
import { publicClass, readOptions } from './options'

const wrap = (d: Document, cls: string, nodes: Node[]) => { const s = d.createElement('span'); s.className = cls; s.append(...nodes); return s }
function dressCellDom(cell: HTMLElement, x: CellDress) {
  const p = cell.firstElementChild as HTMLElement | null, d = cell.ownerDocument
  cell.classList.add(...x.cls)
  if (!p || !(x.text.length || Object.keys(x.data).length || x.soft)) return
  if (x.text.length || Object.keys(x.data).length) p.classList.add('tr-t', ...x.text)
  for (const [k, v] of Object.entries(x.data)) p.setAttribute(k, v)
  if (x.hide) p.append(wrap(d, 'tr-raw', [...p.childNodes]))
  // masque d'une adresse : seulement si le texte est d'un seul tenant
  const t = p.firstChild
  if (x.soft && p.childNodes.length === 1 && t instanceof (d.defaultView?.Text ?? Text)) { const end = t.splitText(x.soft[0]); p.append(wrap(d, 'tr-soft', [end])) }
}
const cellText = (c: HTMLElement) => [...c.children].map((p) => { const k = p.cloneNode(true) as HTMLElement; for (const b of k.querySelectorAll('br')) b.replaceWith('\n'); return k.textContent }).join('\n')

export function dressTables(box: HTMLElement) {
  for (const t of box.querySelectorAll<HTMLTableElement>('table[class]')) {
    const cls = t.className
    if (!readOptions(cls).modern) continue
    const rows = [...t.rows].filter((r) => r.closest('table') === t)
    const g = gridOf(rows.map((r) => [...r.cells].map((c) => ({ text: cellText(c), head: c.tagName === 'TH', rows: c.rowSpan || 1, cols: c.colSpan || 1, plain: c.childElementCount === 1 && c.firstElementChild!.tagName === 'P' && !c.querySelector('br,img,a.notelink') }))))
    const x: Dress = dress(g, cls)
    // jamais les valeurs masquées par un filtre dans un fichier donné à quelqu'un d'autre : ni dans la classe, ni dans les lignes
    t.className = publicClass(cls)
    rows.forEach((r, i) => { if (x.off[i]) r.remove(); else [...r.cells].forEach((c, k) => { const s = x.cells[i][k]; if (s) dressCellDom(c, s) }) })
    // ligne de titres : répétée en haut de chaque page du PDF
    if (g.header && ![...rows[0].cells].some((c) => c.rowSpan > 1)) { const head = t.ownerDocument.createElement('thead'); head.append(rows[0]); t.tBodies[0].before(head) }
    if (hasFoot(x.foot)) (t.closest('.tableWrapper') ?? t).after(footDom(t.ownerDocument, x.foot))
  }
}
