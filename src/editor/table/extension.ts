/**
 * Le tableau pendant qu'on écrit : habit des cases (dress.ts), clavier, dates écrites en toutes lettres, cases à
 * cocher, collage. Les poignées et les menus sont dans ui.ts.
 */
import { Extension, type Editor } from '@tiptap/core'
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state'
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view'
import type { Node as PMNode } from '@tiptap/pm/model'
import { addRowAfter, CellSelection, columnResizingPluginKey, TableMap } from '@tiptap/pm/tables'
import { closeHistory } from '@tiptap/pm/history'
import { ctx } from '../context'
import { dress, rolesOf, type Dress } from './dress'
import { hasFoot } from './foot'
import { clearSeen, crossesHidden, FILTERED, hiddenOf, moveBlock, optionsOf, writeCell } from './edit'
import { cellAround, cellPos, currentCell, gridFrom, isOwn, tableAround, zoneOf, type CellSpot } from './model'
import { footNode, tableTools } from './ui'
import { fullDate, isTick, isUntick, toDate, today, writeDate } from './values'
import { readTable, writeTabs } from './text'
import { modernPaste } from './paste'

// ---------------------------------------------------------------- habit
const dressed = new WeakMap<PMNode, { day: number; d: Dress }>()
/** habit d'un tableau, gardé tant que le tableau et le jour ne changent pas */
export function dressOf(table: PMNode): Dress {
  const day = today(), had = dressed.get(table)
  if (had?.day === day) return had.d
  const d = dress(gridFrom(table), table.attrs.cls, day)
  dressed.set(table, { day, d })
  return d
}

function decorate(table: PMNode, pos: number): Decoration[] {
  const d = dressOf(table), out = [Decoration.node(pos, pos + table.nodeSize, { class: 'tr-modern' }, { table })]
  let at = pos + 1
  table.forEach((row, _o, r) => {
    if (d.off[r]) out.push(Decoration.node(at, at + row.nodeSize, { class: 'tr-off' }))
    let c = at + 1
    row.forEach((cell, _o2, i) => {
      const x = d.cells[r][i]
      if (x?.cls.length) out.push(Decoration.node(c, c + cell.nodeSize, { class: x.cls.join(' ') }))
      if (x?.text.length || (x && Object.keys(x.data).length)) out.push(Decoration.node(c + 1, c + 1 + cell.firstChild!.nodeSize, { class: ['tr-t', ...x.text].join(' '), ...x.data }))
      const start = c + 2
      if (x?.hide) out.push(Decoration.inline(start, start + cell.firstChild!.content.size, { class: 'tr-raw' }))
      if (x?.soft) out.push(Decoration.inline(start + x.soft[0], start + x.soft[1], { class: 'tr-soft' }))
      c += cell.nodeSize
    })
    at += row.nodeSize
  })
  return out
}

interface TableState { deco: DecorationSet; here: DecorationSet; /** case où l'on vient d'écrire */ typed: number | null }
export const tableKey = new PluginKey<TableState>('trame-tables')

/** ne refait que les tableaux qui ont changé : écrire dans une longue note ne relit pas les autres */
function dressAll(doc: PMNode, old: DecorationSet, editor: Editor): DecorationSet {
  let set = old
  const drop: Decoration[] = [], add: Decoration[] = []
  doc.descendants((n, pos) => {
    if (n.type.name !== 'table') return !n.isTextblock
    const end = pos + n.nodeSize, modern = optionsOf(n).modern && isOwn(n)
    const known = set.find(pos, end, (s) => s.table !== undefined).find((x) => x.from === pos && x.to === end)
    if (modern && known?.spec.table === n && known.spec.day === today()) return false
    drop.push(...set.find(pos, end).filter((x) => x.from >= pos && x.to <= end))
    if (!modern) return false
    const L = decorate(n, pos)
    L[0].spec.day = today()
    const f = dressOf(n).foot, key = JSON.stringify([f.total, f.progress, f.filtered && [f.shown, f.count], pos])
    if (hasFoot(f)) L.push(Decoration.widget(end, () => footNode(f, editor), { side: -1, key, ignoreSelection: true, stopEvent: () => true }))
    add.push(...L)
    return false
  })
  if (drop.length) set = set.remove(drop)
  return add.length ? set.add(doc, add) : set
}

/** la case où est le curseur montre ce qui est VRAIMENT écrit */
function hereDeco(state: EditorState): DecorationSet {
  if (!(state.selection instanceof TextSelection)) return DecorationSet.empty
  const c = currentCell(state)
  if (!c || !optionsOf(c.table).modern) return DecorationSet.empty
  const cell = state.doc.nodeAt(c.at)!, $c = state.doc.resolve(c.at)
  return DecorationSet.create(state.doc, [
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
  const text = gridFrom(c.table).cells[c.row][c.col]?.text.trim() ?? '', day = toDate(text)
  return day === null || fullDate(text) !== null ? null : writeCell(state.tr, at, writeDate(day))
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
    tr.delete(start, start + c.table.child(c.table.childCount - 1).nodeSize)
    view.dispatch(tr.setSelection(TextSelection.near(tr.doc.resolve(tr.mapping.map(end) + 1), 1)).scrollIntoView())
    return true
  }
  addRowAfter(view.state, view.dispatch)
  const table = view.state.doc.nodeAt(c.pos)!
  goTo(view, { table, pos: c.pos }, TableMap.get(table).height - 1, c.col)
  return true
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
  const v = gridFrom(c.table).cells[c.row][c.col]?.text ?? ''
  if (!isTick(v) && !isUntick(v)) return false
  view.dispatch(writeCell(closeHistory(view.state.tr), c.at, isTick(v) ? '' : 'x'))
  return true
}

function onKey(editor: Editor, view: EditorView, e: KeyboardEvent): boolean {
  if (!view.editable || e.isComposing || view.composing) return false
  const { state } = view, mod = e.ctrlKey || e.metaKey, cells = state.selection instanceof CellSelection
  if (!tableAround(state.selection.$from) && !cells) return false
  if (e.key === 'Enter' && !mod && !e.altKey) return cells ? false : e.shiftKey ? newLine(editor) : enter(view)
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
  if (c && e.key === 'Tab' && !mod && !e.altKey) {
    const g = gridFrom(c.table), col = c.col + (e.shiftKey ? -1 : g.cells[c.row][c.col]!.cols)
    if (col >= 0 && col < g.width) return false
    const row = visibleBelow(c, e.shiftKey ? -1 : 1)
    if (row === null) return false
    goTo(view, c, row, e.shiftKey ? g.width - 1 : 0, true)
    return true
  }
  if (cells && crossesHidden(z) && !mod) {
    if (e.key === 'Delete' || e.key === 'Backspace') { view.dispatch(clearSeen(state.tr, z)); return true }
    if (e.key.length === 1) { ctx.toast(FILTERED); return true }
  }
  return false
}

// ---------------------------------------------------------------- copier, coller
/** cases choisies → texte pour Excel, sans les lignes masquées */
function copyText(state: EditorState): string | null {
  const z = state.selection instanceof CellSelection ? zoneOf(state) : null
  if (!z) return null
  const g = gridFrom(z.table), off = hiddenOf(z.table), out: string[][] = []
  for (let r = z.r0; r <= z.r1; r++) {
    if (off[r]) continue
    const line: string[] = []
    for (let c = z.c0; c <= z.c1; c++) { const x = g.cells[r][c]; line.push(x && x.row === r && g.cells[r][c - 1] !== x ? x.text : '') }
    out.push(line)
  }
  return writeTabs(out)
}
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
const htmlTable = (g: string[][], head: boolean) => `<table class="tr2"><tbody>${g.map((r, i) => `<tr>${r.map((c) => { const t = head && !i ? 'th' : 'td'; return `<${t}>${c.split('\n').map((l) => `<p>${esc(l)}</p>`).join('')}</${t}>` }).join('')}</tr>`).join('')}</tbody></table>`

/** un tableau en texte (tableur, console, CSV, Markdown) devient un vrai tableau ; Ctrl+Maj+V le laisse en texte */
function onPaste(editor: Editor, view: EditorView, e: ClipboardEvent): boolean {
  const data = e.clipboardData, text = data?.getData('text/plain') ?? '', html = data?.getData('text/html') ?? ''
  if (!data || !view.editable || (view as unknown as { input: { shiftKey: boolean } }).input.shiftKey || view.state.selection.$from.parent.type.spec.code) return false
  const z = zoneOf(view.state), has = /<table[\s>]/i.test(html), g = !text || has ? null : readTable(text)
  if (z && hiddenOf(z.table).some(Boolean) && ((g && g.length > 1) || has)) { ctx.toast(FILTERED); return true }
  // du texte avec sa mise en forme (page web, traitement de texte) reste du texte, sauf s'il vient d'un tableur
  if (!g || (html && !text.includes('\t'))) return false
  const undo = (label: string) => ctx.toast(label, 8000, { label: 'Garder en texte', run: () => { editor.commands.undo(); editor.view.pasteText(text) } })
  const inside = !!z
  view.dispatch(closeHistory(view.state.tr)) // « Garder en texte » n'annule que le collage
  view.pasteHTML(htmlTable(g, !inside && g[0].every((c) => c.trim() && !/^[\d\s.,€%-]+$/.test(c))))
  if (!inside) undo(`Collé en tableau : ${g.length} lignes.`)
  return true
}

// ---------------------------------------------------------------- largeur d'une colonne
/** au premier geste, chaque colonne garde la largeur qu'elle a : tirer un trait ne bouge plus les autres */
function freezeWidths(view: EditorView) {
  const s = columnResizingPluginKey.getState(view.state) as { activeHandle: number } | undefined
  if (!s || s.activeHandle < 0) return
  const c = cellAround(view.state.doc.resolve(s.activeHandle + 1)), box = c && view.nodeDOM(c.pos)
  if (!c || !(box instanceof HTMLElement) || !isOwn(c.table)) return
  const table = box.querySelector('table'), g = gridFrom(c.table), m = TableMap.get(c.table), widths: number[] = []
  if (!table) return
  for (let r = 0; r < g.height; r++) for (let i = 0; i < g.width; i++) {
    const cell = g.cells[r][i]
    if (cell && cell.cols === 1 && !widths[i]) widths[i] = Math.round((table.rows[cell.row]?.cells[cell.index] as HTMLElement | undefined)?.getBoundingClientRect().width ?? 0)
  }
  if (Array.from(widths, (w) => w || 0).filter(Boolean).length < g.width) return
  const tr = view.state.tr
  const seen = new Set<number>()
  m.map.forEach((off, i) => {
    if (seen.has(off)) return
    seen.add(off)
    const cell = c.table.nodeAt(off)!, col = i % m.width, colwidth = Array.from({ length: cell.attrs.colspan as number }, (_, k) => (cell.attrs.colwidth as number[] | null)?.[k] || widths[col + k])
    if (JSON.stringify(cell.attrs.colwidth) !== JSON.stringify(colwidth)) tr.setNodeMarkup(c.pos + 1 + off, undefined, { ...cell.attrs, colwidth })
  })
  if (tr.docChanged) view.dispatch(tr)
}

export const TrameTables = Extension.create({
  name: 'trameTables',
  addProseMirrorPlugins() {
    const editor = this.editor
    return [new Plugin<TableState>({
      key: tableKey,
      state: {
        init: (_c, state) => ({ deco: dressAll(state.doc, DecorationSet.empty, editor), here: hereDeco(state), typed: null }),
        apply(tr, prev, _old, state) {
          const moved = tr.docChanged || tr.selectionSet
          let typed = prev.typed === null ? null : tr.mapping.mapResult(prev.typed)
          if (typed?.deleted) typed = null
          let at = typed?.pos ?? null
          if (tr.docChanged) {
            if (tr.getMeta('trame-load') || tr.getMeta('history$')) at = null
            else if (!tr.getMeta('appendedTransaction')) at = currentCell(state)?.at ?? at
          }
          if (tr.getMeta(tableKey) === 'settled') at = null
          return { deco: tr.docChanged ? dressAll(state.doc, prev.deco.map(tr.mapping, tr.doc), editor) : prev.deco, here: moved ? hereDeco(state) : prev.here, typed: at }
        },
      },
      appendTransaction(_trs, _old, state) {
        const at = tableKey.getState(state)?.typed ?? null
        if (at === null || currentCell(state)?.at === at) return null
        return (settleDate(state, at) ?? state.tr).setMeta(tableKey, 'settled')
      },
      props: {
        decorations(state) { const s = tableKey.getState(state)!; return s.here === DecorationSet.empty ? s.deco : s.deco.add(state.doc, s.here.find()) },
        handleKeyDown: (view, e) => onKey(editor, view, e),
        handlePaste: (view, e) => onPaste(editor, view, e),
        transformPastedHTML: modernPaste,
        clipboardTextSerializer: (_slice, view) => copyText(view.state) ?? '',
        handleDOMEvents: {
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
            if (!z || !crossesHidden(z)) return false
            e.preventDefault()
            e.clipboardData?.setData('text/plain', copyText(view.state) ?? '')
            view.dispatch(clearSeen(view.state.tr, z))
            return true
          },
          copy: (view, e) => {
            if (!(view.state.selection instanceof CellSelection) || !crossesHidden(zoneOf(view.state))) return false
            e.preventDefault()
            e.clipboardData?.setData('text/plain', copyText(view.state) ?? '')
            return true
          },
          blur: (view) => {
            const at = tableKey.getState(view.state)?.typed ?? null, tr = at === null || view.composing ? null : settleDate(view.state, at)
            if (tr) view.dispatch(tr.setMeta(tableKey, 'settled'))
            return false
          },
        },
      },
      view: (view) => tableTools(editor, view),
    })]
  },
})
