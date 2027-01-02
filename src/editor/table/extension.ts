/**
 * Le tableau pendant qu'on écrit : habit des cases (dress.ts), clavier, dates écrites en toutes lettres, cases à
 * cocher, collage. Les poignées et les menus sont dans ui.ts.
 */
import { Extension, type Editor } from '@tiptap/core'
import { NodeSelection, Plugin, PluginKey, Selection, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state'
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view'
import { Fragment, Slice, type Node as PMNode } from '@tiptap/pm/model'
import { addRowAfter, CellSelection, TableMap } from '@tiptap/pm/tables'
import { closeHistory } from '@tiptap/pm/history'
import { copying } from '../../secret/copy'
import { keepBlurred } from '../../secret/keep'
import { ctx } from '../context'
import { blurredColumns, dress, rolesOf, titlesOf, type Dress } from './dress'
import { hasFoot } from './foot'
import { clearSeen, crossesHidden, FILTERED, hiddenOf, moveBlock, optionsOf, writeCell } from './edit'
import { cellAround, cellPos, currentCell, gridFrom, isOwn, shownGrid, tableAround, zoneOf, type CellSpot, type Zone } from './model'
import { footNode, spotBefore, tableTools } from './ui'
import { keepsTable, shapesOf, viewOf, type Seen } from './shapes'
import { viewNode } from './view-live'
import { whileSame } from './menus'
import { fullDate, isTick, isUntick, toDate, today, writeDate } from './values'
import { hasHead, linesHtml, tableHtml } from './rough'
import { readTable, writeTabs, type Read } from './text'
import { modernPaste } from './paste'
import { freezeWidths } from './widths'
import { checksOf, nextValue, type Check } from './network'
import { columnKeys, followKeys, keyed, writeOptions } from './options'

// ---------------------------------------------------------------- habit
type Dressed = Dress & { checks: Check[] }
const dressed = new WeakMap<PMNode, { day: number; d: Dressed }>()
/** habit d'un tableau, gardé tant que le tableau et le jour ne changent pas */
export function dressOf(table: PMNode): Dressed {
  const day = today(), had = dressed.get(table)
  if (had?.day === day) return had.d
  const g = shownGrid(table), d: Dressed = { ...dress(gridFrom(table), table.attrs.cls, day), checks: [] }
  d.checks = checksOf(g, d.roles, d.off)
  for (const c of d.checks) { const x = g.cells[c.row][c.col]!, cell = d.cells[x.row][x.index]; if (!cell.cls.includes('tr-bad')) cell.cls.push('tr-bad') }
  dressed.set(table, { day, d })
  return d
}

export const seenOf = (table: PMNode): Seen => ({ g: shownGrid(table), d: dressOf(table), o: optionsOf(table) })
/** ce tableau est montré autrement (fiches, graphique…) : ses cases ne se voient pas */
export const viewIn = (table: PMNode) => (isOwn(table) && optionsOf(table).view ? viewOf(seenOf(table)) : null)

/** habit d'une rangée ; `key` : ce qui, changé, oblige à la redessiner */
const rowKeys = new WeakMap<Dress, string[]>()
function rowKey(d: Dress, r: number): string {
  let L = rowKeys.get(d)
  if (!L) rowKeys.set(d, L = [])
  return L[r] ??= JSON.stringify([d.off[r], d.cells[r]])
}
function decorateRow(d: Dress, row: PMNode, r: number, at: number, out: Decoration[]) {
  if (d.off[r]) out.push(Decoration.node(at, at + row.nodeSize, { class: 'tr-off' }))
  let c = at + 1
  row.forEach((cell, _o, i) => {
    const x = d.cells[r][i]
    if (x?.cls.length) out.push(Decoration.node(c, c + cell.nodeSize, { class: x.cls.join(' ') }))
    if (x?.text.length || (x && Object.keys(x.data).length)) out.push(Decoration.node(c + 1, c + 1 + cell.firstChild!.nodeSize, { class: ['tr-t', ...x.text].join(' '), ...x.data }))
    const start = c + 2
    if (x?.hide) out.push(Decoration.inline(start, start + cell.firstChild!.content.size, { class: 'tr-src' }))
    if (x?.soft) out.push(Decoration.inline(start + x.soft[0], start + x.soft[1], { class: 'tr-soft' }))
    c += cell.nodeSize
  })
}

interface Known { pos: number; table: PMNode; day: number }
interface TableState { deco: DecorationSet; known: Known[]; here: DecorationSet; all: DecorationSet; /** case où l'on vient d'écrire */ typed: number | null }
export const tableKey = new PluginKey<TableState>('trame-tables')

/** une forme se redessine dès que le contenu du tableau, ses réglages ou le jour changent */
const versions = new WeakMap<PMNode, number>()
let version = 0
const viewKey = (n: PMNode, day: number) => { if (!versions.has(n)) versions.set(n, ++version); return `vue ${versions.get(n)} ${day}` }

/** ne refait que les rangées qui ont changé : écrire dans une longue note ne relit pas les autres tableaux */
function dressAll(doc: PMNode, old: DecorationSet, before: Known[], editor: Editor): { deco: DecorationSet; known: Known[] } {
  const drop: Decoration[] = [], add: Decoration[] = [], known: Known[] = [], left = new Map(before.map((k) => [k.pos, k])), day = today()
  doc.descendants((n, pos) => {
    if (n.type.name !== 'table') return !n.isTextblock
    if (!optionsOf(n).modern || !isOwn(n)) return false
    const had = left.get(pos), end = pos + n.nodeSize, d = dressOf(n)
    known.push({ pos, table: n, day })
    left.delete(pos)
    if (had?.table === n && had.day === day) return false
    const view = viewIn(n), was = had && had.table.childCount === n.childCount && had.table.sameMarkup(n) && viewIn(had.table) === view ? dressOf(had.table) : null
    if (!was) { drop.push(...old.find(pos, end).filter((x) => x.from >= pos && x.to <= end)); add.push(Decoration.node(pos, end, { class: keepsTable(view) ? 'tr-modern' : 'tr-modern tr-away' })) }
    let at = pos + 1
    n.forEach((row, _o, r) => {
      const to = at + row.nodeSize
      if (!was || had!.table.child(r) !== row || rowKey(was, r) !== rowKey(d, r)) {
        if (was) drop.push(...old.find(at, to).filter((x) => x.from >= at && x.to <= to))
        decorateRow(d, row, r, at, add)
      }
      at = to
    })
    const f = d.foot
    if (was) drop.push(...old.find(end, end, (s) => s.foot === true))
    const seen = seenOf(n), shapes = shapesOf(seen), still = { foot: true, ignoreSelection: true, stopEvent: () => true }
    if (view) add.push(Decoration.widget(end, () => viewNode(editor, seen, view, (box) => { const spot = spotBefore(editor, box); return spot && { spot, seen: seenOf(spot.table) } }), { ...still, side: -2, key: viewKey(n, day) }))
    if (hasFoot(f) || d.checks.length || shapes.length) add.push(Decoration.widget(end, () => footNode(f, editor, d.checks.length, seen), { ...still, side: -1, key: JSON.stringify([d.checks.length, f.total, f.progress, f.filtered && [f.shown, f.count], pos, view, shapes]) }))
    return false
  })
  // un tableau parti ou revenu à l'ancien aspect
  for (const k of left.values()) { const now = doc.nodeAt(k.pos); if (now?.type.name === 'table') drop.push(...old.find(k.pos, k.pos + now.nodeSize).filter((x) => x.from >= k.pos)) }
  const set = drop.length ? old.remove(drop) : old
  return { deco: add.length ? set.add(doc, add) : set, known }
}
const both = (doc: PMNode, deco: DecorationSet, here: DecorationSet) => (here === DecorationSet.empty ? deco : deco.add(doc, here.find()))

/** la valeur suivante, en gris dans la case vide où est le curseur : Tab, ou un second toucher, l'écrit */
const proposed = (c: CellSpot): string | null => { if (!isOwn(c.table) || !optionsOf(c.table).modern) return null; const d = dressOf(c.table); return nextValue(shownGrid(c.table), d.roles, d.off, c.row, c.col) }
function takeNext(view: EditorView): boolean {
  const c = view.state.selection.empty ? currentCell(view.state) : null, next = c && proposed(c)
  if (!next) return false
  view.dispatch(writeCell(closeHistory(view.state.tr), c.at, next))
  return true
}

/** la case où est le curseur montre ce qui est VRAIMENT écrit */
function hereDeco(state: EditorState): DecorationSet {
  if (!(state.selection instanceof TextSelection)) return DecorationSet.empty
  const c = currentCell(state)
  if (!c || !optionsOf(c.table).modern) return DecorationSet.empty
  const cell = state.doc.nodeAt(c.at)!, $c = state.doc.resolve(c.at), next = state.selection.empty ? proposed(c) : null
  return DecorationSet.create(state.doc, [
    ...(next ? [Decoration.node(c.at, c.at + cell.nodeSize, { class: 'tr-next' }), Decoration.node(c.at + 1, c.at + 1 + cell.firstChild!.nodeSize, { 'data-next': next })] : []),
    Decoration.node(c.at, c.at + cell.nodeSize, { class: 'tr-here' }),
    Decoration.node($c.before(), $c.after(), { class: 'tr-here-row' }),
  ])
}

const roleAt = (c: CellSpot | null) => (c && optionsOf(c.table).modern && isOwn(c.table) ? rolesOf(gridFrom(c.table), optionsOf(c.table))[c.col] : null)
const isTitle = (c: CellSpot) => c.row === 0 && gridFrom(c.table).header

/** « vendredi » ou « 14/1 » écrits dans une colonne de dates deviennent une date complète : demain, « demain » voudrait dire autre chose */
function settleDate(state: EditorState, at: number): Transaction | null {
  const cell = state.doc.nodeAt(at)
  if (!cell || !/^table(Cell|Header)$/.test(cell.type.name)) return null
  const c = cellAround(state.doc.resolve(at + 1))
  if (!c || isTitle(c) || roleAt(c) !== 'date') return null
  const x = gridFrom(c.table).cells[c.row][c.col], text = x?.text.trim() ?? '', day = toDate(text)
  // une image à côté du texte serait perdue ; Ctrl+Z rend ce qu'on avait écrit
  return !x?.plain || day === null || fullDate(text) !== null ? null : closeHistory(writeCell(state.tr, at, writeDate(day)))
}

// ---------------------------------------------------------------- clavier
const visibleBelow = (c: CellSpot, dir: 1 | -1): number | null => {
  const off = hiddenOf(c.table), g = gridFrom(c.table), own = g.cells[c.row][c.col]
  for (let r = c.row + dir; r >= 0 && r < g.height; r += dir) if (!off[r] && g.cells[r][c.col] !== own) return r
  return null
}
function goTo(view: EditorView, c: { table: PMNode; pos: number }, row: number, col: number, all = false) {
  const at = cellPos(c, row, col), cell = view.state.doc.nodeAt(at)!, $end = view.state.doc.resolve(at + cell.nodeSize - 1)
  const end = TextSelection.near($end, -1)
  view.dispatch(view.state.tr.setSelection(all ? TextSelection.between(TextSelection.near(view.state.doc.resolve(at + 1), 1).$from, end.$to) : end).scrollIntoView())
}
/** Entrée : la case du dessous ; sur la dernière ligne, une ligne de plus ; sur une dernière ligne vide, on sort du tableau */
function enter(view: EditorView): boolean {
  const c = currentCell(view.state)
  if (!c || !isOwn(c.table)) return false
  const { $from } = view.state.selection
  // dans une liste, un bloc de code, un encadré… de la case, Entrée garde son effet habituel
  if (!/^table(Cell|Header)$/.test($from.node(-1)?.type.name ?? '') || $from.parent.type.spec.code) return false
  const row = visibleBelow(c, 1)
  if (row !== null) { goTo(view, c, row, c.col); return true }
  const g = gridFrom(c.table), last = g.cells[c.row]
  if (g.height > 2 && last.every((x) => x && !x.text.trim() && x.plain && x.rows === 1 && x.row === c.row)) {
    const tr = view.state.tr, start = view.state.doc.resolve(c.at).before(), end = c.pos + c.table.nodeSize
    if (view.state.doc.nodeAt(end)?.type.name !== 'paragraph') tr.insert(end, view.state.schema.nodes.paragraph.create())
    tr.delete(start, start + c.table.child(c.row).nodeSize)
    view.dispatch(tr.setSelection(TextSelection.near(tr.doc.resolve(tr.mapping.map(end) + 1), 1)).scrollIntoView())
    return true
  }
  rowBelow(view, c, c.col)
  return true
}
/** une ligne de plus sous la case, et le curseur dedans (des lignes qu'un filtre cache peuvent suivre : on n'y va jamais) */
function rowBelow(view: EditorView, c: CellSpot, col: number) {
  const row = c.row + gridFrom(c.table).cells[c.row][c.col]!.rows
  addRowAfter(view.state, view.dispatch)
  goTo(view, { table: view.state.doc.nodeAt(c.pos)!, pos: c.pos }, row, col)
}
/** Maj+Entrée : une nouvelle ligne DANS la case (un paragraphe : « - » peut y commencer une liste) */
function newLine(editor: Editor): boolean {
  const c = currentCell(editor.state)
  if (!c || !isOwn(c.table) || editor.state.selection.$from.parent.type.spec.code) return false
  return editor.commands.splitBlock()
}

function toggleTick(view: EditorView, at: number): boolean {
  const c = cellAround(view.state.doc.resolve(at + 1))
  if (!c || isTitle(c) || roleAt(c) !== 'fait') return false
  const x = gridFrom(c.table).cells[c.row][c.col], v = x?.text ?? ''
  // une photo (« Reçu ») dans la case : on écrit à côté, on ne coche pas par-dessus
  if (!x?.plain || (!isTick(v) && !isUntick(v))) return false
  view.dispatch(writeCell(closeHistory(view.state.tr), c.at, isTick(v) ? '' : 'x'))
  return true
}

function onKey(editor: Editor, view: EditorView, e: KeyboardEvent): boolean {
  if (!view.editable || e.isComposing || view.composing) return false
  const { state } = view, mod = e.ctrlKey || e.metaKey, cells = state.selection instanceof CellSelection
  if (!tableAround(state.selection.$from) && !cells) return false
  if (e.key === 'Enter' && !mod && !e.altKey) return cells ? false : e.shiftKey ? newLine(editor) : enter(view)
  if (e.key === 'Tab' && !e.shiftKey && !mod && !e.altKey && !cells && takeNext(view)) return onKey(editor, view, e)
  const z = zoneOf(state), dir = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[e.key]
  if (!z || !isOwn(z.table)) return false
  // Alt+Maj+flèches : déplacer la ligne ou la colonne
  if (dir && e.altKey && e.shiftKey && !mod) {
    const rows = dir[0] !== 0, [a, b] = rows ? [z.r0, z.r1] : [z.c0, z.c1], d = dir[0] || dir[1], inside = currentCell(state)
    const tr = moveBlock(state.tr, z, rows, a, b, d < 0 ? a - 1 : b + 2)
    if (tr) {
      if (inside && !cells) { const t = tr.doc.nodeAt(z.pos)!; tr.setSelection(TextSelection.near(tr.doc.resolve(cellPos({ table: t, pos: z.pos }, inside.row + dir[0], inside.col + dir[1]) + 1), 1)) }
      view.dispatch(closeHistory(tr).scrollIntoView())
    }
    return true
  }
  const c = currentCell(state)
  if (!cells && c && (e.key === ' ' || e.key === 'x') && !mod && !e.altKey && roleAt(c) === 'fait' && !isTitle(c)) return toggleTick(view, c.at)
  // lignes masquées par un filtre : on ne passe pas dedans, on ne les efface pas
  if (!hiddenOf(z.table).some(Boolean)) return false
  if (c && !cells && !e.shiftKey && !mod && !e.altKey && (e.key === 'ArrowDown' || e.key === 'ArrowUp') && view.endOfTextblock(e.key === 'ArrowDown' ? 'down' : 'up')) {
    const row = visibleBelow(c, e.key === 'ArrowDown' ? 1 : -1)
    if (row !== null) { goTo(view, c, row, c.col); return true }
  }
  if (c && !cells && !mod && !e.altKey && !e.shiftKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight') && view.endOfTextblock(e.key === 'ArrowLeft' ? 'left' : 'right')) {
    const right = e.key === 'ArrowRight', x = gridFrom(c.table).cells[c.row][c.col]!
    if (right ? c.col + x.cols >= gridFrom(c.table).width : c.col === 0) { const row = visibleBelow(c, right ? 1 : -1); if (row !== null) goTo(view, c, row, right ? 0 : gridFrom(c.table).width - 1); return row !== null }
  }
  if (c && e.key === 'Tab' && !mod && !e.altKey) {
    const g = gridFrom(c.table), col = c.col + (e.shiftKey ? -1 : g.cells[c.row][c.col]!.cols)
    if (col >= 0 && col < g.width) return false
    const row = visibleBelow(c, e.shiftKey ? -1 : 1)
    if (row === null) { if (e.shiftKey) return false; rowBelow(view, c, 0); return true }
    goTo(view, c, row, e.shiftKey ? g.width - 1 : 0, true)
    return true
  }
  if (cells && crossesHidden(z)) {
    if (e.key === 'Delete' || e.key === 'Backspace') { view.dispatch(closeHistory(clearSeen(state.tr, z))); return true }
    if (e.key.length === 1 && !mod) { ctx.toast(FILTERED); return true }
  }
  return false
}

// ---------------------------------------------------------------- copier, coller
/** cases choisies → texte pour Excel, sans les lignes masquées */
function copyText(state: EditorState): string | null {
  const z = state.selection instanceof CellSelection ? zoneOf(state) : null
  if (!z) return null
  const g = copying.raw ? gridFrom(z.table) : shownGrid(z.table), off = hiddenOf(z.table), out: string[][] = []
  for (let r = z.r0; r <= z.r1; r++) {
    if (off[r]) continue
    const line: string[] = []
    for (let c = z.c0; c <= z.c1; c++) { const x = g.cells[r][c]; line.push(x && x.row === r && g.cells[r][c - 1] !== x ? x.text : '') }
    out.push(line)
  }
  return writeTabs(out)
}
/** le même morceau de note, sans les lignes que les filtres cachent */
function withoutHidden(f: Fragment): Fragment {
  const L: PMNode[] = []
  let changed = false
  f.forEach((n) => {
    if (n.isTextblock || !n.childCount) { L.push(n); return }
    let inner = withoutHidden(n.content), attrs = n.attrs
    if (n.type.name === 'table') {
      const off = hiddenOf(n), o = optionsOf(n)
      if (off.some(Boolean)) { const kept: PMNode[] = []; inner.forEach((r, _o, i) => { if (!off[i]) kept.push(r) }); inner = Fragment.from(kept) }
      if (o.hidden.size) { o.hidden.clear(); attrs = { ...attrs, cls: writeOptions(o) } }
    }
    if (inner === n.content && attrs === n.attrs) L.push(n); else { changed = true; L.push(n.type.create(attrs, inner, n.marks)) }
  })
  return changed ? Fragment.from(L) : f
}
/** met dans le presse-papiers les cases choisies QUI SE VOIENT, avec leurs images, listes et liens */
function copySeen(view: EditorView, z: Zone, e: ClipboardEvent) {
  const off = hiddenOf(z.table), g = gridFrom(z.table), rows: PMNode[] = [], o = optionsOf(z.table)
  for (let r = z.r0; r <= z.r1; r++) if (!off[r]) rows.push(z.table.child(r).copy(Fragment.from(g.cells[r].slice(z.c0, z.c1 + 1).filter((x, i, L) => x && x.row === r && L[i - 1] !== x).map((x) => z.table.child(r).child(x!.index)))))
  o.hidden.clear()
  const text = copyText(view.state) ?? '', { dom } = view.serializeForClipboard(new Slice(Fragment.from(z.table.type.create({ ...z.table.attrs, cls: writeOptions(o) }, rows)), 0, 0))
  e.clipboardData?.clearData()
  e.clipboardData?.setData('text/html', dom.innerHTML)
  e.clipboardData?.setData('text/plain', text)
}
/** un tableau en texte (tableur, console, CSV, Markdown) devient un vrai tableau ; Ctrl+Maj+V le laisse en texte */
function onPaste(editor: Editor, view: EditorView, e: ClipboardEvent): boolean {
  const data = e.clipboardData, text = data?.getData('text/plain') ?? '', html = data?.getData('text/html') ?? ''
  if (!data || !view.editable || (view as unknown as { input: { shiftKey: boolean } }).input.shiftKey || view.state.selection.$from.parent.type.spec.code) return false
  const z = zoneOf(view.state), has = /<table[\s>]/i.test(html), read: Read | null = !text || has ? null : readTable(text, !!z), g = read?.rows
  // des cases choisies par-dessus des lignes cachées : même un seul mot serait écrit dans toutes
  if (z && ((view.state.selection instanceof CellSelection && crossesHidden(z)) || (hiddenOf(z.table).some(Boolean) && ((g && g.length > 1) || has)))) { ctx.toast(FILTERED); return true }
  // du texte avec sa mise en forme (page web, traitement de texte) reste du texte, sauf s'il vient d'un tableur
  if (!read || !g || (html && !text.includes('\t'))) return false
  const undo = (label: string) => ctx.toast(label, 8000, whileSame(editor, { label: 'Garder en texte', run: () => { editor.commands.undo(); editor.view.pasteText(text) } }))
  const inside = !!z
  view.dispatch(closeHistory(view.state.tr)) // « Garder en texte » n'annule que le collage
  view.pasteHTML(linesHtml(read.before) + tableHtml(g, !inside && hasHead(g)) + linesHtml(read.after))
  if (!inside) undo(`Collé en tableau : ${g.length} lignes.`)
  return true
}

/** réglages (type choisi, filtre) : ils suivent leur colonne quand son titre change, ou qu'une colonne arrive ou part à côté */
function keepTitles(trs: readonly Transaction[], old: EditorState, state: EditorState): Transaction | null {
  if (!trs.some((t) => t.docChanged) || trs.some((t) => t.getMeta('trame-load') || t.getMeta('history$'))) return null
  const map = (p: number) => { let at = p; for (const t of trs) { const r = t.mapping.mapResult(at, 1); if (r.deletedAfter) return null; at = r.pos } return at }
  let tr: Transaction | null = null
  for (const { pos, table } of tableKey.getState(old)?.known ?? []) {
    const o = optionsOf(table), blurred = blurredColumns(gridFrom(table), o), to = keyed(o) || blurred.some(Boolean) ? map(pos) : null, now = to === null ? null : state.doc.nodeAt(to)
    if (!now || now === table || now.type !== table.type || now.attrs.cls !== table.attrs.cls) continue
    const m = TableMap.get(table), n = TableMap.get(now), was = columnKeys(titlesOf(gridFrom(table))), is = columnKeys(titlesOf(gridFrom(now)))
    if (was.join('\n') === is.join('\n')) continue
    const place = was.map((_, c) => { const at = map(pos + 1 + m.map[c]), i = at === null ? -1 : n.map.indexOf(at - to! - 1); return i < 0 || i >= n.width ? null : is[i] })
    // rangée de titres remplacée en entier (tri, déplacement) : ces gestes s'en sont déjà occupés
    if (place.every((p) => p === null)) continue
    let changed = followKeys(o, was, (c) => place[c])
    // « Mot de passe » devient « Accès » : ce qui était flouté le reste
    const g = gridFrom(now), still = blurredColumns(g, o)
    blurred.forEach((b, c) => { const k = place[c], at = k === null ? -1 : is.indexOf(k); if (b && at >= 0 && !still[at] && g.cells.some((r, i) => i > 0 && (r[at]?.text.trim() || r[at]?.plain === false))) { o.clear.delete(k!); o.blur.add(k!); changed = true } })
    if (changed) tr = (tr ?? state.tr).setNodeMarkup(to!, undefined, { ...now.attrs, cls: writeOptions(o) })
  }
  return tr
}

/** un tableau montré en fiches ou en graphique garde ses cases cachées : le curseur passe à côté, il n'y entre jamais */
function stepOut(old: EditorState, state: EditorState): Transaction | null {
  const { selection: sel } = state, whole = sel instanceof NodeSelection && sel.node.type.name === 'table' ? { table: sel.node, pos: sel.from } : null
  const t = whole ?? tableAround(sel.$from), end = t && t.pos + t.table.nodeSize
  if (!t || !end || sel.to > end || keepsTable(viewIn(t.table))) return null
  const back = old.selection.from >= end, near = (dir: 1 | -1) => Selection.findFrom(state.doc.resolve(dir > 0 ? end : t.pos), dir, true)
  const to = near(back ? -1 : 1) ?? near(back ? 1 : -1)
  if (to) return state.tr.setSelection(to)
  const tr = state.tr.insert(end, state.schema.nodes.paragraph.create())
  return tr.setSelection(TextSelection.create(tr.doc, end + 1))
}

export const TrameTables = Extension.create({
  name: 'trameTables',
  addProseMirrorPlugins() {
    const editor = this.editor
    /** couper ou déplacer : tout part, lignes cachées comprises, sinon elles seraient perdues */
    let whole = false, trimmed = false
    /** case où était déjà le curseur quand le doigt s'est posé */
    let held: number | null = null
    return [new Plugin<TableState>({
      key: tableKey,
      state: {
        init: (_c, state) => { const { deco, known } = dressAll(state.doc, DecorationSet.empty, [], editor), here = hereDeco(state); return { deco, known, here, all: both(state.doc, deco, here), typed: null } },
        apply(tr, prev, old, state) {
          if (!tr.docChanged && !tr.selectionSet && tr.getMeta(tableKey) !== 'settled') return prev
          const moved = tr.docChanged || tr.selectionSet
          let typed = prev.typed === null ? null : tr.mapping.mapResult(prev.typed)
          if (typed?.deleted) typed = null
          let at = typed?.pos ?? null
          if (tr.docChanged) {
            if (tr.getMeta('trame-load') || tr.getMeta('history$')) at = null
            else if (!tr.getMeta('appendedTransaction')) {
              // seulement si on a écrit DANS la case : cocher ailleurs ne transforme pas un vieux « lundi »
              const a = currentCell(old), b = currentCell(state)
              if (a && b && tr.mapping.map(a.at) === b.at && !old.doc.nodeAt(a.at)!.content.eq(state.doc.nodeAt(b.at)!.content)) at = b.at
            }
          }
          if (tr.getMeta(tableKey) === 'settled') at = null
          const next = tr.docChanged ? dressAll(state.doc, prev.deco.map(tr.mapping, tr.doc), prev.known.map((k) => ({ ...k, pos: tr.mapping.map(k.pos, -1) })), editor) : prev
          const here = moved ? hereDeco(state) : prev.here
          return { deco: next.deco, known: next.known, here, all: both(state.doc, next.deco, here), typed: at }
        },
      },
      appendTransaction(trs, old, state) {
        const keys = keepBlurred(trs, tableKey.getState(old)?.known ?? [], state, keepTitles(trs, old, state)) ?? stepOut(old, state)
        if (keys) return keys
        const at = tableKey.getState(state)?.typed ?? null
        if (at === null || currentCell(state)?.at === at) return null
        return (settleDate(state, at) ?? state.tr).setMeta(tableKey, 'settled')
      },
      props: {
        decorations: (state) => tableKey.getState(state)!.all,
        handleKeyDown: (view, e) => onKey(editor, view, e),
        handlePaste: (view, e) => onPaste(editor, view, e),
        transformPastedHTML: modernPaste,
        transformCopied: (slice) => { trimmed = false; if (whole) return slice; const f = withoutHidden(slice.content); trimmed = f !== slice.content; return f === slice.content ? slice : new Slice(f, slice.openStart, slice.openEnd) },
        // sans ce texte-là, l'éditeur relirait la note entière, lignes cachées comprises
        clipboardTextSerializer: (slice, view) => copyText(view.state) ?? (trimmed ? slice.content.textBetween(0, slice.content.size, '\n', (n) => (n.type.name === 'hardBreak' ? '\n' : '')) : ''),
        // clavier d'un téléphone : il écrit et efface sans passer par les touches
        handleTextInput: (view) => { if (!(view.state.selection instanceof CellSelection) || !crossesHidden(zoneOf(view.state))) return false; ctx.toast(FILTERED); return true },
        handleDOMEvents: {
          beforeinput: (view, e) => {
            const z = view.state.selection instanceof CellSelection ? zoneOf(view.state) : null
            if (!z || !crossesHidden(z)) return false
            e.preventDefault()
            if (/^delete/.test(e.inputType) && view.editable) view.dispatch(closeHistory(clearSeen(view.state.tr, z))); else ctx.toast(FILTERED)
            return true
          },
          pointerdown: (view, e) => { held = e.pointerType !== 'mouse' && view.editable && view.hasFocus() ? currentCell(view.state)?.at ?? null : null; return false },
          click: (view, e) => {
            const cell = held !== null && view.nodeDOM(held), at = held
            held = null
            if (!(cell instanceof HTMLElement) || !cell.contains(e.target as Node) || currentCell(view.state)?.at !== at || !takeNext(view)) return false
            // la case du dessous, si elle est vide : toucher encore continue la suite
            const c = currentCell(view.state)!, row = visibleBelow(c, 1)
            if (row !== null && !gridFrom(c.table).cells[row][c.col]?.text.trim()) goTo(view, c, row, c.col)
            return true
          },
          mousedown: (view, e) => {
            freezeWidths(view)
            const p = view.editable && e.button === 0 && (e.target as Element | null)?.closest?.<HTMLElement>('.tr-box')
            if (!p) return false
            // la case à cocher est dessinée en tête du paragraphe : on coche là, on écrit à côté
            const q = p.getBoundingClientRect(), size = matchMedia('(pointer:coarse)').matches ? 44 : 30, mid = q.left + 11
            const centered = getComputedStyle(p).textAlign === 'center' ? q.width / 2 - 11 : 0
            if (Math.abs(e.clientX - mid - centered) > size / 2) return false
            e.preventDefault()
            return toggleTick(view, cellAround(view.state.doc.resolve(view.posAtDOM(p, 0)))?.at ?? 0)
          },
          cut: (view, e) => {
            const z = view.state.selection instanceof CellSelection ? zoneOf(view.state) : null
            whole = true; queueMicrotask(() => { whole = false })
            if (!z || !crossesHidden(z)) return false
            e.preventDefault()
            copySeen(view, z, e)
            if (view.editable) view.dispatch(closeHistory(clearSeen(view.state.tr, z)))
            return true
          },
          copy: (view, e) => {
            const z = view.state.selection instanceof CellSelection ? zoneOf(view.state) : null
            if (!z || !crossesHidden(z)) return false
            e.preventDefault()
            copySeen(view, z, e)
            return true
          },
          dragstart: () => { whole = true; queueMicrotask(() => { whole = false }); return false },
          blur: (view) => {
            const at = tableKey.getState(view.state)?.typed ?? null, tr = at === null || view.composing || !view.editable ? null : settleDate(view.state, at)
            if (tr) view.dispatch(tr.setMeta(tableKey, 'settled'))
            return false
          },
        },
      },
      view: (view) => tableTools(editor, view),
    })]
  },
})
