/**
 * Plier / déplier, façon Notion :
 * - un titre (H1-H4 au premier niveau de la note) plie tout ce qui suit jusqu'au titre suivant de même niveau ou plus haut ;
 * - le « bloc dépliant » : une première ligne toujours visible, le reste caché ou montré ;
 * - les images et dessins (attribut `folded`, voir views.ts) : réduits à une ligne, et pas chargés tant qu'ils sont pliés.
 * Ce qui est plié est enregistré dans la note (attributs) ; le masquage, lui, n'est qu'un affichage (décorations) :
 * le PDF, l'impression et les pages partagées montrent tout.
 */
import { Extension, Node, type Editor } from '@tiptap/core'
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state'
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view'
import type { Node as PMNode } from '@tiptap/pm/model'
import type { NodeViewRenderer } from '@tiptap/core'

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    trameFold: {
      /** Met les blocs sélectionnés dans un bloc dépliant (ou sort du bloc dépliant où l'on est). */
      toggleFoldBlock: () => ReturnType
      /** Plie (true) tous les titres et blocs dépliants de la note, ou déplie (false) tout, images et dessins compris. */
      foldAll: (folded: boolean) => ReturnType
    }
  }
}

// ---------------------------------------------------------------- titres
/** Attribut « plié » des titres (enregistré dans la note ; data-folded dans le HTML). */
export const FoldAttrs = Extension.create({
  name: 'foldAttrs',
  addGlobalAttributes: () => [{
    types: ['heading'],
    attributes: {
      folded: {
        default: false,
        parseHTML: (el) => el.hasAttribute('data-folded'),
        renderHTML: (a) => (a.folded ? { 'data-folded': '' } : {}),
      },
    },
  }],
})

interface Fold { heading: number; level: number; from: number; to: number }

/** Les parties cachées par les titres pliés : pour chaque titre plié, l'étendue des blocs qu'il cache. */
export function foldRanges(doc: PMNode): Fold[] {
  const out: Fold[] = []
  let cur: Fold | null = null
  doc.forEach((node, pos) => {
    const level = node.type.name === 'heading' ? Number(node.attrs.level) || 1 : 0
    if (cur && level && level <= cur.level) { if (cur.to > cur.from) out.push(cur); cur = null }
    if (cur) { cur.to = pos + node.nodeSize; return }
    if (level && node.attrs.folded) cur = { heading: pos, level, from: pos + node.nodeSize, to: pos + node.nodeSize }
  })
  if (cur && (cur as Fold).to > (cur as Fold).from) out.push(cur)
  return out
}

/** Déplie ce qui cache la position `pos` (titres pliés, blocs dépliants fermés). Rend la transaction, ou null s'il n'y a rien à faire. */
export function revealTr(state: EditorState, pos: number): Transaction | null {
  const tr = state.tr
  let changed = false
  for (const f of foldRanges(state.doc)) {
    if (pos >= f.from && pos < f.to) { tr.setNodeAttribute(f.heading, 'folded', false); changed = true }
  }
  // blocs dépliants fermés autour de pos (sauf si pos est sur leur première ligne, toujours visible)
  const $p = state.doc.resolve(Math.min(pos, state.doc.content.size))
  for (let d = $p.depth; d > 0; d--) {
    const n = $p.node(d)
    if (n.type.name !== 'foldBlock' || n.attrs.open) continue
    const first = $p.start(d) + (n.firstChild?.nodeSize ?? 0)
    if (pos >= first) { tr.setNodeAttribute($p.before(d), 'open', true); changed = true }
  }
  return changed ? tr.setMeta('addToHistory', false) : null
}

/** Montre la position `pos` si elle est dans une partie pliée (sommaire, recherche…). */
export function reveal(editor: Editor, pos: number) {
  const tr = revealTr(editor.state, pos)
  if (tr) editor.view.dispatch(tr)
}

const foldKey = new PluginKey<DecorationSet>('trame-fold')

function decorate(doc: PMNode): DecorationSet {
  const decos: Decoration[] = []
  const hidden = foldRanges(doc)
  let k = 0
  doc.forEach((node, pos) => {
    while (k < hidden.length && hidden[k].to <= pos) k++
    const inside = k < hidden.length && pos >= hidden[k].from
    if (inside) { decos.push(Decoration.node(pos, pos + node.nodeSize, { class: 'fold-hidden' })); return }
    if (node.type.name !== 'heading' || !node.textContent.trim()) return
    const folded = !!node.attrs.folded
    decos.push(Decoration.widget(pos + 1, (view, getPos) => foldButton(view, getPos, folded), { side: -1, key: 'fold' + (folded ? '1' : '0'), ignoreSelection: true }))
  })
  return DecorationSet.create(doc, decos)
}

function foldButton(view: EditorView, getPos: () => number | undefined, folded: boolean) {
  const b = document.createElement('button')
  b.type = 'button'
  b.className = 'fold-btn' + (folded ? ' folded' : '')
  b.contentEditable = 'false'
  // la flèche est dessinée en CSS (::before) : le texte du titre dans la page reste exactement le titre
  b.title = folded ? 'Déplier cette partie' : 'Plier cette partie (cacher jusqu’au titre suivant)'
  b.setAttribute('aria-label', b.title)
  b.setAttribute('aria-expanded', String(!folded))
  b.addEventListener('mousedown', (e) => { e.preventDefault(); e.stopPropagation() })
  b.addEventListener('click', (e) => {
    e.preventDefault(); e.stopPropagation()
    const p = getPos()
    if (p == null) return
    const pos = p - 1
    const node = view.state.doc.nodeAt(pos)
    if (node?.type.name !== 'heading') return
    let tr = view.state.tr.setNodeAttribute(pos, 'folded', !node.attrs.folded)
    // le curseur était dans la partie qu'on cache : il revient sur le titre
    const f = foldRanges(tr.doc).find((r) => r.heading === pos)
    const sel = tr.selection
    if (f && sel.from >= f.from && sel.from < f.to) tr = tr.setSelection(TextSelection.create(tr.doc, pos + node.nodeSize - 1))
    view.dispatch(tr)
  })
  return b
}

/** Affichage du pliage dans l'éditeur principal : flèches des titres, parties cachées, dépliage si le curseur y entre. */
export const FoldView = Extension.create({
  name: 'foldView',
  addCommands() {
    return {
      foldAll: (folded) => ({ tr, state, dispatch }) => {
        state.doc.descendants((node, pos) => {
          const t = node.type.name
          if (t === 'heading' && !!node.attrs.folded !== folded && (!folded || node.textContent.trim())) tr.setNodeAttribute(pos, 'folded', folded)
          else if (t === 'foldBlock' && node.attrs.open === folded) tr.setNodeAttribute(pos, 'open', !folded)
          else if (!folded && (t === 'image' || t === 'drawing') && node.attrs.folded) tr.setNodeAttribute(pos, 'folded', false)
          return t !== 'heading' && !node.isTextblock
        })
        if (folded) {
          // le curseur ne doit pas rester dans une partie cachée
          const f = foldRanges(tr.doc).find((r) => tr.selection.from >= r.from && tr.selection.from < r.to)
          if (f) tr.setSelection(TextSelection.create(tr.doc, f.from - 1))
        }
        if (dispatch) dispatch(tr)
        return tr.docChanged
      },
    }
  },
  addProseMirrorPlugins() {
    return [new Plugin<DecorationSet>({
      key: foldKey,
      state: {
        init: (_c, state) => decorate(state.doc),
        apply: (tr, set) => (tr.docChanged ? decorate(tr.doc) : set),
      },
      props: { decorations: (state) => foldKey.getState(state) },
      // le curseur arrive dans une partie cachée (flèches, recherche, lien…) : on la déplie plutôt que d'écrire à l'aveugle
      appendTransaction: (trs, _old, state) => {
        if (!trs.some((t) => t.selectionSet) || trs.some((t) => t.getMeta(foldKey))) return null
        const tr = revealTr(state, state.selection.from)
        return tr ? tr.setMeta(foldKey, true) : null
      },
    })]
  },
})

// ---------------------------------------------------------------- bloc dépliant
/** Bloc dépliant : la première ligne reste visible, le reste se cache. */
export const FoldBlock = Node.create({
  name: 'foldBlock',
  group: 'block',
  content: 'paragraph block*',
  defining: true,
  addAttributes: () => ({
    open: {
      default: true,
      parseHTML: (el) => !el.hasAttribute('data-closed'),
      renderHTML: (a) => (a.open ? {} : { 'data-closed': '' }),
    },
  }),
  parseHTML: () => [{ tag: 'div.tr-toggle' }],
  renderHTML: ({ HTMLAttributes }) => ['div', { ...HTMLAttributes, class: 'tr-toggle' }, 0],
  addNodeView: () => foldBlockView,
  addCommands() {
    return {
      toggleFoldBlock: () => ({ state, tr, dispatch }) => {
        const { $from, $to } = state.selection
        // déjà dans un bloc dépliant : on en sort (son contenu reprend sa place)
        for (let d = $from.depth; d > 0; d--) {
          if ($from.node(d).type.name !== 'foldBlock') continue
          if (dispatch) dispatch(tr.replaceWith($from.before(d), $from.after(d), $from.node(d).content).scrollIntoView())
          return true
        }
        const range = $from.blockRange($to)
        if (!range) return false
        const { schema } = state
        const blocks: PMNode[] = []
        for (let i = range.startIndex; i < range.endIndex; i++) blocks.push(range.parent.child(i))
        // la première ligne doit être un paragraphe : sinon on en ajoute une, à remplir
        if (blocks[0]?.type.name !== 'paragraph') blocks.unshift(schema.nodes.paragraph.create())
        if (blocks.length === 1) blocks.push(schema.nodes.paragraph.create())
        const node = state.schema.nodes.foldBlock.createChecked({ open: true }, blocks)
        if (!dispatch) return true
        tr.replaceWith(range.start, range.end, node)
        tr.setSelection(TextSelection.create(tr.doc, range.start + 2 + blocks[0].content.size))
        dispatch(tr.scrollIntoView())
        return true
      },
    }
  },
})

const foldBlockView: NodeViewRenderer = (p) => {
  let node = p.node as PMNode
  const dom = document.createElement('div')
  dom.className = 'tr-toggle'
  const btn = document.createElement('button')
  btn.type = 'button'
  btn.className = 'tr-toggle-btn'
  btn.contentEditable = 'false'
  const content = document.createElement('div')
  content.className = 'tr-toggle-c'
  dom.append(btn, content)
  const paint = () => {
    const open = !!node.attrs.open
    dom.toggleAttribute('data-closed', !open)
    btn.textContent = open ? '▾' : '▸'
    btn.title = open ? 'Replier le bloc' : 'Déplier le bloc'
    btn.setAttribute('aria-label', btn.title)
    btn.setAttribute('aria-expanded', String(open))
  }
  paint()
  btn.addEventListener('mousedown', (e) => e.preventDefault())
  btn.addEventListener('click', (e) => {
    e.preventDefault()
    const pos = typeof p.getPos === 'function' ? p.getPos() : undefined
    if (pos == null) return
    const { state, dispatch } = p.editor.view
    let tr = state.tr.setNodeAttribute(pos, 'open', !node.attrs.open)
    // on cache le contenu où se trouvait le curseur : il remonte sur la première ligne
    const first = pos + 1 + (node.firstChild?.nodeSize ?? 0)
    if (node.attrs.open && tr.selection.from > first && tr.selection.from < pos + node.nodeSize) tr = tr.setSelection(TextSelection.create(tr.doc, first - 1))
    dispatch(tr)
  })
  return {
    dom,
    contentDOM: content,
    update: (n) => { if (n.type !== node.type) return false; node = n as PMNode; paint(); return true },
    stopEvent: (e) => e.target === btn,
    ignoreMutation: (m) => m.type === 'attributes' && (m.target === dom || m.target === btn) || btn.contains(m.target as globalThis.Node),
  }
}
