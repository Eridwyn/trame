/**
 * Le fil hors des tableaux : une valeur changée dans une phrase, une commande, ou par l'outil schéma. Rien ne s'ouvre
 * tout seul : une étiquette sous la valeur propose de la changer aussi ailleurs, quand la main s'arrête.
 */
import type { JSONContent } from '@tiptap/core'
import type { Transaction } from '@tiptap/pm/state'
import type { App } from '../ui/app'
import { ctx } from '../editor/context'
import { maskBits } from '../drawing/net/ip'
import { dataOf } from '../drawing/net/read'
import { renumbered } from '../drawing/net/rewrite'
import { pathOf } from './change'
import { blockText, changedToken, drawnText, HOLE, motifOf, rawText, replacement, textOrigin, tokenAt } from './find'
import type { Places } from '../projets/scope'
import { aloof, findNet, findPlaces, findSwaps, moveFor, plural, worth, type Shown, type Start } from './watch'

interface Pill { shown(): Shown | null; show(x: Shown, label: string): void; hide(): void; place(): void; later(wait: number, f: (alive: () => boolean) => Promise<void>): void; /** dans une case d'un tableau : le fil des tableaux s'en occupe */ inCell(): boolean }
export function followText(app: App, on: Pill) {
  const ed = app.editor
  /** le bloc où l'on écrit, tel qu'il était : `cand` est la valeur en train d'y changer */
  let line: { pos: number; text: string; row: number; cand: ReturnType<typeof changedToken> } | null = null
  /** une valeur vient de changer : proposée dès que la main s'arrête, et encore après, tant qu'on reste par là */
  let due: { old: string; now: string; /** valeur d'où part ce changement-ci (la personne y revient) */ base: string; from: number; to: number; block: number; find(alive: () => boolean): Promise<{ start: Start; places: Places; now: string } | null>; still(): boolean } | null = null
  const spot = () => {
    const { $from, $to } = ed.state.selection
    if (!ed.isEditable || !$from.parent.isTextblock || !$from.sameParent($to) || on.inCell()) return null
    const json = $from.parent.toJSON() as JSONContent, text = rawText(json)
    return { pos: $from.start(), text, shown: blockText(json), at: $from.parentOffset, row: text.slice(0, $from.parentOffset).split('\n').length, one: $from.pos === $to.pos }
  }
  const propose = (wait: number) => {
    const d = due
    on.later(wait, async (alive) => {
        if (!d || due !== d || !d.still() || document.body.classList.contains('fil-open')) return
        const r = await d.find(alive)
        if (!alive() || due !== d) return
        const k = r?.places.filter((p) => !p.fixed).length
        if (!r || !worth(r.places) || (!k && r.places.length && !r.places.veiled)) { due = null; return }
        on.show({ start: r.start, places: r.places, at: d.from, now: r.now, ...(d.to > d.from ? { to: d.to } : {}) }, k ? `Changer aussi ailleurs (${k})` : aloof(r.places))
    })
  }
  /** la valeur écrite dans ce bloc est finie : vivait-elle ailleurs ? */
  const settle = (l: NonNullable<typeof line>) => {
    const c = l.cand, note = app.current?.id
    if (!c || !note || l.pos > ed.state.doc.content.size) return
    // on revient sur une valeur qu'on vient de changer : elle part toujours de la toute première
    const from = l.pos + c.at, old = due && due.from === from && (due.now === c.old || due.base === c.old) ? due.old : c.old
    if (old === c.now) { due = null; return }
    const shown = blockText(ed.state.doc.resolve(l.pos).parent.toJSON() as JSONContent), hidden = shown.slice(c.at, c.at + c.now.length).includes(HOLE)
    const o = textOrigin(note, pathOf(ed.state.doc, l.pos - 1), shown.slice(0, c.at) + old + shown.slice(c.at + c.now.length), { at: c.at, text: old, role: c.role })
    if (!o) return
    if (hidden) o.origin.me = ''
    const start: Start = { ...o, text: old, ...(hidden ? { hidden } : {}) }, x = { from, to: from + c.now.length, block: l.pos }
    if (replacement(o.motif, old, c.now) === null && !moveFor(start, c.now)?.whole) return
    due = { ...x, old, now: c.now, base: c.old,
      still: () => due !== null && due.to <= ed.state.doc.content.size && ed.state.doc.textBetween(due.from, due.to) === c.now,
      find: async (alive) => {
        // au moment de chercher : le bloc a pu bouger depuis
        const at = due!.from, $p = ed.state.doc.resolve(at), s: Start = { ...start, origin: { ...start.origin, path: pathOf(ed.state.doc, $p.before()), at: $p.parentOffset } }, move = moveFor(s, c.now)
        if (move?.whole) { const r = await findNet(app, s, move, [c.now.split('/')[0]], alive); return r && { start: s, places: r.places, now: c.now } }
        const places = await findPlaces(app, s, alive)
        if (!worth(places)) return null
        // la nouvelle valeur est déjà connue : la phrase parle maintenant d'une autre machine, rien n'a changé d'adresse
        const other = motifOf(c.role, c.now, c.role === 'nom'), known = other && (await findPlaces(app, { ...s, motif: other }, alive))
        return known?.some((p) => !p.why || p.secret) ? null : { start: s, places, now: c.now }
      },
    }
  }
  /** le curseur posé sur une valeur, sans rien changer */
  const glance = (s: NonNullable<ReturnType<typeof spot>>) => {
    const t = tokenAt(s.text, s.at), note = app.current?.id, o = t && note ? textOrigin(note, pathOf(ed.state.doc, s.pos - 1), s.shown, t) : null
    if (!t || !o || s.shown.slice(t.at, t.at + t.text.length).includes(HOLE)) return
    on.later(260, async (alive) => {
        const start: Start = { ...o, text: t.text }, places = await findPlaces(app, start, alive)
        if (!places?.length || !alive() || document.body.classList.contains('fil-open')) return
        on.show({ start, places, at: s.pos + t.at, to: s.pos + t.at + t.text.length }, `Vit à ${plural(places.length, 'autre endroit', 'autres endroits')}`)
    })
  }
  /** hors d'une case : suivre ce qu'on écrit */
  const writing = (changed: boolean) => {
    const s = spot()
    if (line && (!s || s.pos !== line.pos || s.row !== line.row)) { const b = line.pos - 1 < ed.state.doc.content.size && line.pos > 0 ? ed.state.doc.nodeAt(line.pos - 1) : null; if (b?.isTextblock) settle(line); line = null }
    if (s) {
      if (!line) line = { pos: s.pos, text: s.text, row: s.row, cand: null }
      else {
        const c = changedToken(line.text, s.text), d = line.cand, inside = c && s.at >= c.at && s.at <= c.at + c.now.length
        if (inside) line.cand = c
        else {
          // le curseur a quitté la valeur : elle est finie, si elle est encore là entière
          if (c) line.cand = c
          else if (d && tokenAt(s.text, d.at, d.at + d.now.length)?.text !== d.now) line.cand = null
          if (line.cand) { settle(line); line = { ...line, text: s.text, cand: null } }
        }
        if (line.cand && changed) { settle(line) }
      }
    }
    if (due && changed && s && s.pos !== due.block && !(s.pos <= due.from && s.pos + s.text.length >= due.to)) due = null // on écrit ailleurs : plus la peine
    if (due && !changed && on.shown()?.now !== undefined) { on.place(); return }
    on.hide()
    if (due) propose(changed ? 1300 : 200)
    else if (!changed && s?.one) glance(s)
  }
  /** un schéma vient d'être modifié dans l'outil */
  ctx.drawingChanged = (before, after) => {
    const a = dataOf(before, true), b = dataOf(after, true), note = app.current?.id
    let at = -1
    ed.state.doc.descendants((n, p) => { if (n.type.name === 'drawing' && n.attrs.src === after) at = p; return at < 0 })
    if (!a || !b || !note || at < 0) return
    const R = renumbered(a, b, drawnText(before).join('\n'), drawnText(after).join('\n'), true), make = (path: number[]) => R.flatMap((r) => {
      const motif = motifOf(r.name ? 'nom' : 'ip', r.old, r.name)
      const now = r.to && !r.name ? `${r.now}/${maskBits(r.to)}` : r.now, start: Start | null = motif && { origin: { note, path, at: null, me: r.hid ? '' : r.name ? r.old : r.who, isKey: r.name, others: [] }, motif, text: r.old, ...(r.mask ? { bits: maskBits(r.mask) ?? undefined } : {}), ...(r.hid ? { hidden: true } : {}) }
      return start && (replacement(motif!, r.old, r.now) !== null || moveFor(start, now)) ? [{ start, now }] : []
    })
    due = { from: at, to: at, block: -1, old: '', now: '', base: '',
      still: () => due !== null && due.from < ed.state.doc.content.size && ed.state.doc.nodeAt(due.from)?.type.name === 'drawing',
      find: async (alive) => {
        const L = make(pathOf(ed.state.doc, due!.from))
        if (!L.length) return null
        const all: Start = L.length > 1 ? { ...L[0].start, swaps: L } : L[0].start, move = moveFor(all, L[0].now)
        if (move?.whole) { const r = await findNet(app, all, move, L.map((x) => x.now.split('/')[0]), alive); return r && { start: all, places: r.places, now: L[0].now } }
        if (L.length === 1) { const places = await findPlaces(app, L[0].start, alive); return places && { start: L[0].start, places, now: L[0].now } }
        const r = await findSwaps(app, all, alive)
        return r && { start: all, places: r.places, now: L[0].now }
      },
    }
    propose(300)
  }
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && due && on.shown()) { due = null; on.hide() } })

  return {
    follow: writing,
    /** l'étiquette a servi */
    drop: () => { due = null },
    /** on est passé dans un tableau */
    leave: () => { line = null },
    reset: () => { line = null; due = null },
    map(tr: Transaction) {
      if (line) { const m = tr.mapping.mapResult(line.pos, -1); line = m.deletedBefore ? null : { ...line, pos: m.pos } }
      if (due) { const from = tr.mapping.map(due.from, 1); due = { ...due, from, to: due.to > due.from ? tr.mapping.map(due.to, -1) : from, block: due.block < 0 ? -1 : tr.mapping.map(due.block, -1) } }
    },
    blur() {
      if (!line?.cand) return
      const s = spot()
      if (s && s.pos === line.pos) { settle(line); line = { ...line, text: s.text, cand: null }; propose(200) }
    },
  }
}
