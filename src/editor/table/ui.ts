/**
 * Poignées d'un tableau, posées PAR-DESSUS la note (rien n'est ajouté au document) : une par ligne et par colonne,
 * à tirer pour déplacer, à toucher pour le menu ; + au bout ; coin pour continuer une suite. À la souris elles
 * suivent la case survolée, au doigt la case où est le curseur.
 */
import type { Editor } from '@tiptap/core'
import type { EditorView } from '@tiptap/pm/view'
import { CellSelection } from '@tiptap/pm/tables'
import { h } from '../../ui/dom'
import type { Dress } from './dress'
import { followPointer } from './drag'
import { checkLabel, openChecks } from './checks-ui'
import { footDom } from './foot'
import { apply, canPick, choose, fill, fresh, insertLine, lineMenu, pickMenu, roleOf, showAll, titleMenu, totalMenu, under } from './menus'
import { shapesOf, viewOf, type Seen } from './shapes'
import { shapeSwitch } from './view-live'
import { seenOf } from './extension'
import { moveBlock, pick, planFill, hiddenOf } from './edit'
import { cellAround, currentCell, gridFrom, isOwn, shownGrid, zoneOf, type CellSpot, type Spot, type Zone } from './model'

const DOTS = '<svg viewBox="0 0 12 16" aria-hidden="true"><path d="M3 3h2v2H3zM7 3h2v2H7zM3 7h2v2H3zM7 7h2v2H7zM3 11h2v2H3zM7 11h2v2H7z"/></svg>'
const PLUS = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M7 3h2v4h4v2H9v4H7V9H3V7h4z"/></svg>'
const DOWN = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 6 8 10.5 12.5 6l-1.2-1.2L8 8.1 4.7 4.8z"/></svg>'

/** le tableau dont cette ligne, ou cette forme, dépend */
export function spotBefore(editor: Editor, box: Element): Spot | null {
  let e: Element | null = box
  while (e && !e.matches('.tableWrapper')) e = e.previousElementSibling
  const cell = e?.querySelector('td,th'), c = cell && cellAround(editor.state.doc.resolve(editor.view.posAtDOM(cell, 0)))
  return c ? { table: c.table, pos: c.pos } : null
}
/** ligne sous le tableau, avec ses boutons dans la note modifiable */
export function footNode(f: Dress['foot'], editor: Editor, checks: number, seen: Seen): HTMLElement {
  const box = footDom(document, f), shapes = shapesOf(seen)
  box.contentEditable = 'false'
  const here = () => spotBefore(editor, box)
  const act = (el: Element | null, title: string, run: (s: Spot, el: Element) => void) => {
    if (!el) return
    const b = h('button', { type: 'button', class: el.className, title, onclick: () => { const s = here(); if (s && editor.isEditable) run(s, b) } }, ...el.childNodes)
    b.addEventListener('mousedown', (e) => e.preventDefault())
    el.replaceWith(b)
  }
  act(box.querySelector('.tr-sum'), 'Changer ce calcul', (s, b) => totalMenu(editor, s, b))
  if (checks) {
    const n = document.createElement('span')
    n.className = 'tr-check'; n.textContent = checkLabel(checks)
    box.prepend(n)
    act(n, 'Voir ce qui ne va pas', (s, b) => openChecks(editor, s, b))
  }
  const count = box.querySelector('.tr-seen')
  if (count) {
    const all = document.createElement('span')
    all.className = 'tr-all'; all.textContent = 'Tout afficher'
    count.after(all)
    act(all, 'Retirer le filtre', (s) => showAll(editor, s))
  }
  if (shapes.length) box.prepend(shapeSwitch(editor, box, () => { const s = here(); return s && { spot: s, seen: seenOf(s.table) } }, shapes, viewOf(seen)))
  return box
}

interface Place { spot: CellSpot; table: HTMLTableElement; cell: HTMLElement }

const put = (b: HTMLElement, x: number, y: number, w: number, hh: number) => { b.hidden = false; b.style.left = `${x}px`; b.style.top = `${y}px`; b.style.width = `${w}px`; b.style.height = `${hh}px` }
/** étiquette qui suit le pointeur */
const putTag = (el: HTMLElement, x: number, y: number) => { el.hidden = false; el.style.left = `${Math.min(x, innerWidth - el.offsetWidth - 8)}px`; el.style.top = `${Math.min(y, innerHeight - el.offsetHeight - 8)}px` }
const domCell = (table: HTMLTableElement, s: Spot, r: number, c: number) => { const x = gridFrom(s.table).cells[r]?.[c]; return x ? (table.rows[x.row]?.cells[x.index] as HTMLElement | undefined) ?? null : null }
/** bords d'une colonne, d'après une ligne où elle n'est pas fusionnée */
const columnBox = (table: HTMLTableElement, s: Spot, c: number): DOMRect | null => {
  const g = gridFrom(s.table), off = hiddenOf(s.table)
  for (let r = 0; r < g.height; r++) if (!off[r] && g.cells[r][c]?.cols === 1) return domCell(table, s, r, c)?.getBoundingClientRect() ?? null
  return null
}
type Follow = (e: PointerEvent, move: (x: number, y: number) => void, end: (done: boolean) => void) => void
interface Corner { editor: Editor; view: EditorView; corner: HTMLElement; tools: HTMLElement[]; zone: HTMLElement; tag: HTMLElement; follow: Follow }

/** le coin de la sélection. À la souris : continue la suite ; au doigt : agrandit la sélection (on ne peut pas glisser sur les cases) */
function wireCorner(k: Corner) {
  const { editor, view, corner, tools, zone, tag, follow } = k
  corner.addEventListener('pointerdown', (e) => {
    const z = zoneOf(view.state), box = z && (view.nodeDOM(z.pos) as HTMLElement | null), table = box?.querySelector('table')
    if (e.button || !z || !table) return
    e.preventDefault()
    const grow = e.pointerType !== 'mouse', g = gridFrom(z.table), first = domCell(table, z, z.r0, z.c0)
    let to: [number, number] | null = null
    const at = (x: number, y: number): [number, number] => {
      const off = hiddenOf(z.table)
      let r = z.r1, c = z.c1
      for (let i = 0; i < g.height; i++) { if (off[i]) continue; const q = table.rows[i].getBoundingClientRect(); if (y >= q.top) r = i }
      for (let i = 0; i < g.width; i++) { const q = columnBox(table, z, i); if (q && x >= q.left) c = i }
      return [r, c]
    }
    if (!grow) for (const t of tools) t.hidden = true
    follow(e, (x, y) => {
      const [r, c] = at(x, y - (grow ? 8 : 0))
      if (grow) { const now = zoneOf(view.state); if (now?.table === z.table && (now.r1 !== r || now.c1 !== c) && r >= z.r0 && c >= z.c0) { view.dispatch(pick(view.state.tr, z.pos, z.r0, z.c0, r, c)); const d = domCell(table, z, r, c)?.getBoundingClientRect(); if (d) { corner.style.left = `${d.right - 12}px`; corner.style.top = `${d.bottom - 12}px` } } return }
      document.body.classList.add('tr-dragging')
      const dr = Math.max(r - z.r1, z.r0 - r, 0), dc = Math.max(c - z.c1, z.c0 - c, 0)
      to = !dr && !dc ? null : dr >= dc ? [r, z.c1] : [z.r1, c]
      zone.hidden = tag.hidden = !to
      if (!to || !first) return
      const a = domCell(table, z, Math.min(z.r0, to[0]), Math.min(z.c0, to[1]))?.getBoundingClientRect(), b = domCell(table, z, Math.max(z.r1, to[0]), Math.max(z.c1, to[1]))?.getBoundingClientRect()
      if (a && b) put(zone, a.left, a.top, b.right - a.left, b.bottom - a.top)
      const f = planFill(z, to[0], to[1]), last = f.cells.find((k) => k.row === to![0] && k.col === to![1])
      tag.textContent = last ? (last.from ? shownGrid(z.table).cells[last.from[0]][last.from[1]]?.text ?? '' : last.text) || 'Réseau plein' : ''
      if (tag.textContent) putTag(tag, x + 14, y + 12); else tag.hidden = true
    }, (done) => {
      if (!done) return
      if (!grow) { if (to && fresh(editor, z)) fill(editor, z, to[0], to[1]); return }
      // au doigt, tirer le coin vers le bas sur des cases vides les remplit, comme à la souris
      const now = zoneOf(view.state)
      if (!now || now.table !== z.table || now.r1 <= z.r1 || now.c0 !== z.c0 || now.c1 !== z.c1) return
      for (let r = z.r1 + 1; r <= now.r1; r++) for (let c = z.c0; c <= z.c1; c++) if (g.cells[r][c]?.text.trim() || !g.cells[r][c]?.plain) return
      fill(editor, z, now.r1, z.c1)
    })
  })
  corner.addEventListener('dblclick', () => { const z = zoneOf(view.state); if (z && z.r1 < gridFrom(z.table).height - 1) fill(editor, z, gridFrom(z.table).height - 1, z.c1) })
}

export function tableTools(editor: Editor, view: EditorView) {
  const button = (cls: string, title: string, svg: string) => { const b = h('button', { type: 'button', class: `tr-tool ${cls}`, title, innerHTML: svg, tabIndex: -1, hidden: true }); b.setAttribute('aria-label', title); b.addEventListener('mousedown', (e) => e.preventDefault()); return b }
  const rowGrip = button('tr-row', 'Ligne : tirer pour déplacer, cliquer pour le menu', DOTS), colGrip = button('tr-col', 'Colonne : tirer pour déplacer, cliquer pour le menu', DOTS)
  const addRow = button('tr-add', 'Ajouter une ligne', PLUS), addCol = button('tr-add', 'Ajouter une colonne', PLUS)
  const title = button('tr-title', 'Trier, filtrer, type de la colonne', DOWN), values = button('tr-values', 'Choisir une valeur', DOWN), corner = button('tr-corner', 'Tirer pour continuer la suite', '')
  const line = h('div', { class: 'tr-line', hidden: true }), zone = h('div', { class: 'tr-zone', hidden: true }), tag = h('div', { class: 'tr-tag', hidden: true })
  const tools = [rowGrip, colGrip, addRow, addCol, title, values, corner], layer = h('div', { class: 'tr-layer' }, ...tools, line, zone, tag)
  let hover: HTMLElement | null = null, touch = false, dragging = false, frame = 0, hooked = false

  const scroller = () => view.dom.closest('.scroll') ?? document.documentElement
  const placeOf = (cell: HTMLElement | null): Place | null => {
    if (!cell?.isConnected || !view.dom.contains(cell)) return null
    try {
      const spot = cellAround(view.state.doc.resolve(view.posAtDOM(cell, 0))), table = cell.closest('table')
      return spot && table && isOwn(spot.table) ? { spot, table, cell } : null
    } catch { return null } // le tableau est en train d'être redessiné : on repassera à la prochaine image
  }
  const current = (): Place | null => { const c = currentCell(view.state), dom = c && view.nodeDOM(c.at); return dom instanceof HTMLElement ? placeOf(dom) : null }

  function layout() {
    frame = 0
    if (dragging) return
    for (const t of tools) t.hidden = true
    if (!view.editable || view.isDestroyed || document.querySelector('.overlay')) return
    const area = scroller().getBoundingClientRect(), p = touch ? (view.hasFocus() || view.state.selection instanceof CellSelection ? current() : null) : placeOf(hover)
    const inside = (x: number, y: number) => x > area.left - 2 && x < area.right - 4 && y > area.top - 2 && y < area.bottom
    if (p) {
      const wrap = p.table.parentElement!.getBoundingClientRect(), t = p.table.getBoundingClientRect(), c = p.cell.getBoundingClientRect(), g = gridFrom(p.spot.table), size = touch ? 28 : 18
      const left = Math.max(t.left, wrap.left), right = Math.min(t.right, wrap.right), bottom = Math.min(t.bottom, wrap.bottom), mid = Math.max(left, Math.min((Math.max(c.left, left) + Math.min(c.right, right)) / 2, right))
      const y = c.top + c.height / 2
      if (inside(left, y)) put(rowGrip, Math.max(area.left + 1, left - size - 3), y - 14, size, 28)
      if (inside(mid, t.top)) put(colGrip, mid - 16, t.top - size - 2, 32, size)
      if (inside(left, bottom) && !(touch && p.spot.row < g.height - 1)) put(addRow, left, bottom + 2, right - left, touch ? 24 : 14)
      if (inside(right, t.top) && right + 4 < area.right - 14 && !(touch && p.spot.col < g.width - 1)) put(addCol, right + 2, t.top, touch ? 24 : 14, bottom - t.top)
      const h1 = touch ? 34 : 24, x = Math.min(c.right, right)
      if (g.header && p.spot.row === 0 && inside(x, c.top)) put(title, x - h1 - 3, c.top + (Math.min(c.height, 40) - h1) / 2, h1, h1)
      else if (canPick(roleOf(p.spot, p.spot.col)) && g.cells[p.spot.row][p.spot.col]?.plain && inside(x, c.top)) put(values, x - h1 - 3, c.top + (Math.min(c.height, 40) - h1) / 2, h1, h1)
    }
    const z = view.hasFocus() || view.state.selection instanceof CellSelection ? zoneOf(view.state) : null
    // au doigt, le rond du coin couvrirait la flèche d'un titre : on ne continue pas une suite depuis les titres
    if (z && isOwn(z.table) && !(touch && z.r1 === 0 && gridFrom(z.table).header)) {
      const box = view.nodeDOM(z.pos), table = box instanceof HTMLElement ? box.querySelector('table') : null, end = table && domCell(table, z, z.r1, z.c1)
      if (table && end) { const e = end.getBoundingClientRect(), w = table.parentElement!.getBoundingClientRect(), s = touch ? 22 : 11; if (e.width && inside(e.right, e.bottom) && e.right <= w.right + 4 && e.right > w.left) put(corner, e.right - s / 2 - 1, e.bottom - s / 2 - 1, s, s) }
    }
    if (tools.some((t) => !t.hidden) && !layer.isConnected) document.body.append(layer)
  }
  const soon = () => { frame ||= requestAnimationFrame(layout) }

  /** la souris reste « dans » le tableau tant qu'elle est sur une poignée ou juste à côté */
  const onMove = (e: PointerEvent) => {
    if (dragging) return
    touch = e.pointerType !== 'mouse'
    if (touch || e.buttons) return
    const el = e.target as Element | null
    if (el && layer.contains(el)) return
    const cell = el?.closest?.<HTMLElement>('td,th') ?? null
    if (cell && view.dom.contains(cell)) { if (hover !== cell) { hover = cell; soon() } return }
    if (!hover) return
    const q = hover.closest('table')?.getBoundingClientRect()
    if (!q || e.clientX < q.left - 30 || e.clientX > q.right + 30 || e.clientY < q.top - 30 || e.clientY > q.bottom + 30) { hover = null; soon() }
  }
  const onDown = (e: PointerEvent) => { touch = e.pointerType !== 'mouse'; if (!layer.contains(e.target as Node)) soon() }

  const follow: Follow = (e, move, end) => {
    dragging = true
    const from = touch ? current()?.cell : hover
    followPointer(e, scroller(), from && view.dom.contains(from) ? from.closest('.tableWrapper') : null, move, (done) => {
      document.body.classList.remove('tr-dragging')
      line.hidden = zone.hidden = tag.hidden = true
      dragging = false
      end(done); soon()
    })
  }

  function grab(e: PointerEvent, row: boolean) {
    openAt = null
    if (e.button) return
    e.preventDefault()
    const p = touch ? current() : placeOf(hover)
    if (!p) return
    const g = gridFrom(p.spot.table), i = row ? p.spot.row : p.spot.col, had = zoneOf(view.state), full = !!had && had.pos === p.spot.pos && view.state.selection instanceof CellSelection && (row ? had.c0 === 0 && had.c1 === g.width - 1 && i >= had.r0 && i <= had.r1 : had.r0 === 0 && had.r1 === g.height - 1 && i >= had.c0 && i <= had.c1)
    const cell = g.cells[p.spot.row][p.spot.col]!
    // tout le tableau est choisi : il n'y a nulle part où le déplacer, on prend la ligne (ou la colonne) seule
    const every = !!had && (row ? had.r1 - had.r0 + 1 >= g.height - (g.header ? 1 : 0) : had.c1 - had.c0 + 1 >= g.width)
    if (!full || every) choose(editor, p.spot, row ? i : 0, row ? 0 : i, row ? i + cell.rows - 1 : g.height - 1, row ? g.width - 1 : i + cell.cols - 1)
    const z = zoneOf(view.state)
    if (!z) return
    const [a, b] = row ? [z.r0, z.r1] : [z.c0, z.c1], x0 = e.clientX, y0 = e.clientY, grip = row ? rowGrip : colGrip
    let to: number | null = null, on = false
    follow(e, (x, y) => {
      if (!on && Math.hypot(x - x0, y - y0) < 6) return
      if (!on) { on = true; document.body.classList.add('tr-dragging'); for (const t of tools) t.hidden = t !== grip; tag.textContent = b > a ? `${b - a + 1} ${row ? 'lignes' : 'colonnes'}` : (row ? shownGrid(z.table).cells[a].find((c) => c?.text.trim())?.text : g.cells[0][a]?.text)?.trim().slice(0, 40) || (row ? 'Ligne vide' : 'Colonne') }
      putTag(tag, x + 14, y + 12)
      const box = view.nodeDOM(z.pos) as HTMLElement | null, table = box?.querySelector('table')
      if (!box || !table) return
      const w = box.getBoundingClientRect(), t = table.getBoundingClientRect(), off = hiddenOf(z.table)
      if (row) {
        let edge = t.bottom
        to = g.height
        for (let r = g.header ? 1 : 0; r < g.height; r++) { if (off[r]) continue; const q = table.rows[r].getBoundingClientRect(); if (y < (q.top + q.bottom) / 2) { to = r; edge = q.top; break } }
        put(line, Math.max(t.left, w.left), edge - 2, Math.min(t.right, w.right) - Math.max(t.left, w.left), 4)
      } else {
        let edge = t.right
        to = g.width
        for (let c = 0; c < g.width; c++) { const d = columnBox(table, z, c); if (d && x < (d.left + d.right) / 2) { to = c; edge = d.left; break } }
        put(line, Math.max(w.left, Math.min(edge, w.right)) - 2, t.top, 4, t.height)
      }
    }, (done) => {
      if (!on) { if (done) openAt = { z, row }; return }
      if (done && fresh(editor, z) && to !== null && (to < a || to > b + 1)) apply(editor, moveBlock(view.state.tr, z, row, a, b, to))
      view.focus()
    })
  }
  // le menu s'ouvre au « click », jamais avant : ouvert sous le doigt, il recevrait ce même click et lancerait une action
  let openAt: { z: Zone; row: boolean } | null = null
  for (const grip of [rowGrip, colGrip]) grip.addEventListener('click', () => { const o = openAt; openAt = null; if (o && fresh(editor, o.z)) lineMenu(editor, o.z, o.row, under(grip)) })
  rowGrip.addEventListener('pointerdown', (e) => grab(e, true))
  colGrip.addEventListener('pointerdown', (e) => grab(e, false))
  const tap = (b: HTMLElement, run: (p: Place) => void) => b.addEventListener('click', () => { const p = touch ? current() : placeOf(hover); if (p) run(p) })
  tap(addRow, (p) => insertLine(editor, p.spot, true, gridFrom(p.spot.table).height))
  tap(addCol, (p) => insertLine(editor, p.spot, false, gridFrom(p.spot.table).width))
  tap(title, (p) => titleMenu(editor, p.spot, p.spot.col, under(title)))
  tap(values, (p) => pickMenu(editor, p.spot, p.spot.row, p.spot.col, values))

  wireCorner({ editor, view, corner, tools, zone, tag, follow })

  /** l'écoute de toute la page ne commence que s'il y a un tableau dans la note */
  const hook = (on: boolean) => {
    if (on === hooked) return
    hooked = on
    const f = on ? addEventListener : removeEventListener
    f('pointermove', onMove as EventListener, { passive: true } as never); f('pointerdown', onDown as EventListener, true); f('scroll', soon, true); f('resize', soon)
    if (!on) { hover = null; layer.remove() }
  }
  const hasTable = () => { let yes = false; view.state.doc.forEach((n) => { if (!yes && !n.isTextblock) { if (n.type.name === 'table') yes = true; else n.descendants((x) => { if (x.type.name === 'table') yes = true; return !yes && !x.isTextblock }) } }); return yes }
  hook(hasTable())
  return {
    update: (_v: EditorView, before: { doc: unknown; selection: unknown }) => { if (before.doc !== view.state.doc) hook(hasTable()); if (hooked && (before.doc !== view.state.doc || before.selection !== view.state.selection)) soon() },
    destroy: () => { cancelAnimationFrame(frame); hook(false) },
  }
}
