/**
 * Le bloc « Sommaire » d'une note (0.3.12) : les titres H1 à H3, numérotés (1, 1.1, 1.1.1…) et cliquables.
 * La note n'enregistre que sa PLACE : la liste est toujours refaite à partir des titres, dans l'éditeur comme dans
 * le PDF, la page web et les liens partagés. Elle ne peut donc jamais être en retard sur la note.
 */
import { Node, type NodeViewRenderer } from '@tiptap/core'
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'
import { ctx } from './context'
import { reveal } from './fold'
import { depths, flashHeading, headingEl, headings } from './toc'

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    sommaire: {
      /** Pose le sommaire à l'endroit du curseur, sans jamais couper une phrase. */
      insertSommaire: () => ReturnType
    }
  }
}

/** Numéros d'un plan : profondeurs 0, 1, 1, 0 → « 1 », « 1.1 », « 1.2 », « 2 ». */
export function numbers(d: number[]): string[] {
  const count: number[] = []
  return d.map((depth) => {
    count.length = depth + 1
    for (let i = 0; i <= depth; i++) count[i] ??= i === depth ? 0 : 1
    count[depth]++
    return count.join('.')
  })
}

const span = (box: HTMLElement, cls: string) => { const s = box.ownerDocument.createElement('span'); s.className = cls; return s }

export interface Line { level: number; text: string; href: string }

/** Remplit le bloc : le titre « Sommaire », puis une ligne cliquable par titre de la note. */
export function fillSommaire(box: HTMLElement, lines: Line[]): HTMLAnchorElement[] {
  const d = box.ownerDocument
  const make = (tag: string, cls: string, text: string) => { const e = d.createElement(tag); e.className = cls; e.textContent = text; return e }
  const deep = depths(lines.map((l) => ({ pos: 0, ...l })))
  const num = numbers(deep)
  const links = lines.map((l, i) => {
    const a = d.createElement('a')
    a.className = `som-a som-${deep[i] + 1}`
    a.setAttribute('href', l.href)
    // l'espace sépare le numéro du titre quand on copie le texte ou qu'un lecteur d'écran le lit
    a.append(make('span', 'som-n', num[i]), ' ', l.text)
    return a
  })
  box.replaceChildren(make('div', 'som-t', 'Sommaire'), ...links)
  return links
}

/**
 * Sommaires d'une note en HTML (PDF, page web, lien partagé) : chaque titre reçoit une ancre, chaque ligne y mène.
 * `prefix` rend les ancres uniques quand la page contient plusieurs notes. À appeler avant d'ouvrir les blocs
 * « HTML brut » : leurs titres ne sont pas ceux de la note.
 */
export function exportSommaire(root: HTMLElement, prefix: string) {
  const boxes = root.querySelectorAll<HTMLElement>('div.sommaire')
  if (!boxes.length) return
  const lines: Line[] = []
  for (const h of root.querySelectorAll<HTMLElement>('h1,h2,h3')) {
    const copy = h.cloneNode(true) as HTMLElement
    for (const br of copy.querySelectorAll('br')) br.replaceWith(' ')
    const text = (copy.textContent ?? '').replace(/\s+/g, ' ').trim()
    if (!text) continue
    h.id = `${prefix}-t${lines.length + 1}`
    lines.push({ level: Number(h.tagName[1]), text, href: '#' + h.id })
  }
  for (const box of boxes) {
    // points de conduite et numéro de page : remplis et visibles seulement au moment d'imprimer (share/pages.ts)
    if (lines.length) for (const a of fillSommaire(box, lines)) a.append(span(box, 'som-d'), span(box, 'som-p'))
    else box.remove()
  }
}

/** Les sommaires affichés dans chaque éditeur, à redessiner quand la note change. */
const shown = new WeakMap<EditorView, Set<() => void>>()

const sommaireView: NodeViewRenderer = ({ editor, view }) => {
  const dom = document.createElement('div')
  dom.className = 'sommaire'
  dom.contentEditable = 'false'
  let last = ''
  const go = (i: number) => {
    const it = headings(view.state.doc)[i]
    if (!it) return
    // la note ouverte : même trajet que le panneau Sommaire (suivi des images qui se chargent, titre gardé allumé)
    if (ctx.isMainEditor(editor) && ctx.goToHeading(i)) return
    reveal(editor, it.pos)
    headingEl(editor, it.pos)?.scrollIntoView({ block: 'start' })
    flashHeading(editor, it.pos)
  }
  const paint = () => {
    const items = headings(view.state.doc)
    const key = JSON.stringify(items.map((x) => [x.level, x.text]))
    if (key === last) return
    last = key
    fillSommaire(dom, items.map((x) => ({ level: x.level, text: x.text, href: '#' }))).forEach((a, i) => {
      a.draggable = false // c'est le bloc entier qui se déplace
      a.title = 'Aller à ce titre'
      a.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); go(i) })
    })
    const head = dom.firstElementChild as HTMLElement
    if (editor.isEditable) head.title = 'Se met à jour tout seul. Clique ici pour sélectionner le bloc, glisse-le pour le déplacer, Suppr pour l’enlever.'
    if (!items.length) {
      const p = document.createElement('div')
      p.className = 'som-vide'
      p.textContent = 'Les titres de la note apparaîtront ici.'
      dom.append(p)
    }
  }
  paint()
  let set = shown.get(view)
  if (!set) shown.set(view, (set = new Set()))
  set.add(paint)
  return {
    dom,
    update: (n) => n.type.name === 'sommaire',
    // un clic sur une ligne va au titre ; ailleurs, l'éditeur sélectionne le bloc
    stopEvent: (e) => !e.type.startsWith('drag') && !!(e.target as Element).closest?.('a'),
    ignoreMutation: () => true,
    destroy: () => { set.delete(paint) },
  }
}

export const Sommaire = Node.create({
  name: 'sommaire',
  group: 'block',
  atom: true,
  draggable: true,
  parseHTML: () => [{ tag: 'div.sommaire', priority: 70 }],
  renderHTML: () => ['div', { class: 'sommaire' }],
  addNodeView: () => sommaireView,
  addCommands() {
    return {
      insertSommaire: () => ({ state, tr, dispatch }) => {
        const node = state.schema.nodes.sommaire.create()
        const { $from } = state.selection
        for (let d = $from.depth; d > 0; d--) {
          const parent = $from.node(d - 1), i = $from.index(d - 1)
          const block = $from.node(d)
          const empty = block.type.name === 'paragraph' && !block.content.size
          // au tout début d'un bloc : juste avant ; sinon juste après (la phrase n'est pas coupée)
          const before = !empty && $from.pos === $from.start(d)
          const at = empty || before ? $from.before(d) : $from.after(d)
          const fits = empty ? parent.canReplaceWith(i, i + 1, node.type) : parent.canReplaceWith(before ? i : i + 1, before ? i : i + 1, node.type)
          if (!fits) continue
          if (!dispatch) return true
          if (empty) tr.replaceWith(at, at + block.nodeSize, node)
          else tr.insert(at, node)
          // on peut continuer à écrire dessous
          const after = at + node.nodeSize
          const next = tr.doc.resolve(after).nodeAfter
          if (!next) tr.insert(after, state.schema.nodes.paragraph.create())
          if (!next || next.isTextblock) tr.setSelection(TextSelection.create(tr.doc, after + 1))
          dispatch(tr.scrollIntoView())
          return true
        }
        // rien de tel (une image sélectionnée…) : juste après la sélection
        const at = state.selection.$to.pos
        if (!state.doc.resolve(at).parent.type.contentMatch.matchType(node.type)) return false
        if (dispatch) dispatch(tr.insert(at, node).scrollIntoView())
        return true
      },
    }
  },
  addProseMirrorPlugins: () => [new Plugin({
    key: new PluginKey('trame-sommaire'),
    view: () => {
      let timer: ReturnType<typeof setTimeout> | null = null
      return {
        update: (view, prev) => {
          if (view.state.doc === prev.doc || !shown.get(view)?.size || timer) return
          // petit délai : la frappe n'attend pas
          timer = setTimeout(() => { timer = null; shown.get(view)?.forEach((f) => f()) }, 120)
        },
        destroy: () => { if (timer) clearTimeout(timer) },
      }
    },
  })],
})
