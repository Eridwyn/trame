/** Insérer sans quitter le texte : « / » en début de ligne ou après une espace, ou le bouton ＋ de la barre. */
import type { Editor } from '@tiptap/core'
import { PluginKey } from '@tiptap/pm/state'
import Suggestion from '@tiptap/suggestion'
import { h } from './dom'
import { dress, ic } from '../icons/icon'
import type { IconName } from '../icons/drawings'
import { isOn, type ModuleId } from '../modules/modules'

export interface Insert { ic: IconName; name: string; words: string; mod?: ModuleId; run: (by: HTMLElement) => void }

const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
/** Chaque mot commence par ce qu'on a tapé. Un chemin (/etc, /var…) ne trouve rien : le menu ne s'ouvre pas. */
export function findInserts(all: Insert[], query: string): Insert[] {
  const q = fold(query), on = all.filter((i) => !i.mod || isOn(i.mod))
  if (!q) return on
  const rank = (i: Insert) => (fold(i.name).startsWith(q) ? 0 : fold(i.name + ' ' + i.words).split(/[^a-z0-9]+/).some((w) => w.startsWith(q)) ? 1 : 2)
  return on.map((i) => [rank(i), i] as const).filter(([r]) => r < 2).sort((a, b) => a[0] - b[0]).map(([, i]) => i)
}

function list(items: Insert[], at: number, pick: (i: Insert) => void) {
  return items.map((it, k) => {
    const b = h('button', { type: 'button', class: 'sg-item ins-item' + (k === at ? ' on' : ''), innerHTML: ic(it.ic) }, it.name)
    b.setAttribute('role', 'menuitem')
    b.onmousedown = (e) => e.preventDefault()
    b.onclick = () => pick(it)
    return b
  })
}
function under(box: HTMLElement, r: DOMRect) {
  // sous le curseur, quitte à défiler dans la liste : au-dessus, elle cacherait ce qu'on vient d'écrire
  const room = innerHeight - r.bottom - 12
  box.style.maxHeight = room >= 170 ? Math.min(300, room) + 'px' : ''
  const H = box.offsetHeight
  box.style.left = Math.max(6, Math.min(r.left, innerWidth - box.offsetWidth - 6)) + 'px'
  box.style.top = Math.max(6, r.bottom + 6 + H > innerHeight && r.top - H - 6 > 0 ? r.top - H - 6 : r.bottom + 6) + 'px'
}

/** Bouton ＋ : le même menu, sous le bouton. */
export function insertMenu(by: HTMLElement, editor: Editor, all: Insert[]) {
  const open = document.querySelector('.ins-menu')
  if (open) { open.remove(); return }
  const box = h('div', { class: 'sg-box ins-menu' })
  const close = () => { box.remove(); removeEventListener('pointerdown', out, true) }
  const out = (e: Event) => { if (!box.contains(e.target as Node) && !by.contains(e.target as Node)) close() }
  box.setAttribute('role', 'menu'); box.setAttribute('aria-label', 'Insérer')
  box.append(...list(findInserts(all, ''), -1, (it) => { close(); editor.commands.focus(); it.run(by) }))
  box.addEventListener('keydown', (e) => {
    const items = [...box.children] as HTMLElement[], i = items.indexOf(document.activeElement as HTMLElement), d = { ArrowDown: 1, ArrowUp: -1 }[e.key]
    if (d) { e.preventDefault(); items[(i + d + items.length) % items.length].focus() }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); by.focus() }
    if (e.key === 'Tab') close()
  })
  document.body.append(box)
  under(box, by.getBoundingClientRect())
  dress(box)
  ;(box.firstElementChild as HTMLElement | null)?.focus()
  addEventListener('pointerdown', out, true)
}

const KEY = new PluginKey('slashInsert')
/** « / » dans la note. Entrée ne choisit que si on a tapé un mot ou utilisé les flèches : « cd / » puis Entrée reste « cd / », « dir /s » aussi. */
export function wireSlash(editor: Editor, all: Insert[]) {
  const plugin = Suggestion<Insert, Insert>({
    editor, pluginKey: KEY, char: '/',
    items: ({ query }) => findInserts(all, query),
    allow: ({ state, range }) => {
      const $p = state.doc.resolve(range.from)
      return !$p.parent.type.spec.code && !$p.marks().some((m) => m.type.name === 'code')
    },
    shouldShow: ({ query }) => findInserts(all, query).length > 0,
    command: ({ editor: ed, range, props }) => {
      ed.chain().focus().deleteRange(range).run()
      // ce qui s'ouvre (taille du tableau…) se place au curseur
      const r = ed.view.coordsAtPos(ed.state.selection.from)
      const spot = h('i', { class: 'ins-spot' })
      Object.assign(spot.style, { left: r.left + 'px', top: r.top + 'px', height: r.bottom - r.top + 'px' })
      document.body.append(spot)
      props.run(spot)
      setTimeout(() => spot.remove(), 1000)
    },
    render: () => {
      let box: HTMLElement | null = null, items: Insert[] = [], at = -1, pick: (i: Insert) => void = () => {}, rect: (() => DOMRect | null) | null | undefined
      const paint = () => {
        if (!box) return
        box.replaceChildren(...list(items, at, pick))
        dress(box)
        const r = rect?.()
        if (r) under(box, r)
        ;(box.children[at] as HTMLElement | undefined)?.scrollIntoView({ block: 'nearest' })
      }
      const close = () => { box?.remove(); box = null }
      const update = (p: { items: Insert[]; query: string; command: (i: Insert) => void; range: { from: number }; clientRect?: (() => DOMRect | null) | null }) => {
        // « gpupdate /f », « dir /s » puis Entrée : une lettre après du texte est une option de commande, pas un choix
        items = p.items; at = p.query.length > (editor.state.doc.resolve(p.range.from).parentOffset ? 1 : 0) ? 0 : -1; pick = (i) => p.command(i); rect = p.clientRect
        paint()
      }
      return {
        onStart: (p) => {
          close()
          box = h('div', { class: 'sg-box' }); box.setAttribute('role', 'menu'); box.setAttribute('aria-label', 'Insérer')
          document.body.append(box)
          update(p)
        },
        onUpdate: update,
        onKeyDown: ({ event }) => {
          if (!box || !items.length) return false
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { const n = items.length; at = event.key === 'ArrowDown' ? (at + 1) % n : (Math.max(at, 0) - 1 + n) % n; paint(); return true }
          if ((event.key === 'Enter' || event.key === 'Tab') && at >= 0) { pick(items[at]); return true }
          if (event.key === 'Escape') { close(); return true }
          return false
        },
        onExit: close,
      }
    },
  })
  editor.registerPlugin(plugin, (mine, others) => [mine, ...others])
}
