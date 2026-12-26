/**
 * Mise en place d'un dessin dans la note au « Terminer ». La note a pu changer pendant que le dessin était ouvert
 * (synchro, autre fenêtre) : le dessin est retrouvé par son contenu de départ, jamais par sa seule position, et il
 * n'est jamais abandonné sans rien dire.
 */
import type { Editor } from '@tiptap/core'
import type { Node as PMNode } from '@tiptap/pm/model'
import { GapCursor } from '@tiptap/pm/gapcursor'
import { NodeSelection, Selection, TextSelection } from '@tiptap/pm/state'
import { storedForm } from '../store/externalize'
import { ctx } from './context'
import { insertPlanAfter, planAt } from './plan'

interface Found { pos: number; src: string }

function drawingsIn(doc: PMNode): Found[] {
  const out: Found[] = []
  doc.descendants((n, pos) => {
    if ((n.type.name === 'drawing' || n.type.name === 'image') && typeof n.attrs.src === 'string') out.push({ pos, src: n.attrs.src })
    return true
  })
  return out
}
const nearest = (l: Found[], pos: number) => l.reduce<Found | null>((a, b) => (a && Math.abs(a.pos - pos) <= Math.abs(b.pos - pos) ? a : b), null)

/** Ce dessin est-il dans le document ? */
export const hasDrawing = (doc: PMNode, src: string) => drawingsIn(doc).some((f) => f.src === src)

/** Nouveau dessin à l'endroit du curseur, puis son tableau d'adressage dessous. */
export function insertNewDrawing(editor: Editor, src: string, plan: string | null) {
  const { selection } = editor.state
  // un bloc sélectionné (image, autre dessin) n'est pas remplacé : une note rechargée par la synchro sélectionne toute
  // seule son premier bloc. Un tableau d'adressage reste collé à son schéma : le nouveau va après
  if (selection instanceof NodeSelection) editor.chain().insertContentAt(planAt(editor.state.doc, selection.to)?.end ?? selection.to, { type: 'drawing', attrs: { src } }).focus().run()
  else editor.chain().focus().insertDrawing(src).run()
  if (!plan) return
  // le dessin qui vient d'être inséré est sélectionné : insérer le tableau « au curseur » le remplacerait
  const at = nearest(drawingsIn(editor.state.doc).filter((f) => f.src === src), editor.state.selection.from)
  if (at) insertPlanAfter(editor, at.pos, plan)
}

/**
 * Outil refermé : le dessin ne reste pas sélectionné, sinon la prochaine lettre tapée le remplacerait. Le curseur va
 * dessous. `add` : une ligne vide est ajoutée s'il n'y en a pas pour écrire (jamais quand on a fermé sans rien changer).
 */
export function leaveDrawing(editor: Editor, add: boolean) {
  const { state } = editor, { selection, doc } = state
  if (!(selection instanceof NodeSelection) || (selection.node.type.name !== 'drawing' && selection.node.type.name !== 'image')) return
  // image d'une rangée : on écrit sous la rangée
  let $at = selection.$to
  while ($at.depth && !$at.parent.canReplaceWith($at.index(), $at.index(), state.schema.nodes.paragraph)) $at = doc.resolve($at.after())
  // un schéma et son tableau d'adressage ne se séparent pas : on écrit sous le tableau
  const plan = selection.node.type.name === 'drawing' ? planAt(doc, $at.pos) : null
  if (plan) $at = doc.resolve(plan.end)
  const at = $at.pos, tr = state.tr
  if ($at.nodeAfter?.type.name === 'paragraph') tr.setSelection(TextSelection.create(doc, at + 1))
  else if (add) tr.insert(at, state.schema.nodes.paragraph.create()).setSelection(TextSelection.create(tr.doc, at + 1))
  else {
    const gap = $at.nodeAfter?.isTextblock ? null : new GapCursor($at)
    tr.setSelection(gap ?? Selection.near($at, 1))
  }
  editor.view.dispatch(tr)
}

/** rang du dessin ouvert parmi ceux qui lui sont identiques dans la note (copie « avant / après »), et leur nombre */
export interface Twin { nth: number; of: number }
/** Lequel de ces dessins identiques est celui qu'on avait ouvert ? Rien si on ne peut pas en être sûr. */
export const twinOf = <T>(same: T[], t?: Partial<Twin> | null): T | undefined => (same.length === (t?.of ?? 1) ? same[t?.nth ?? 0] : undefined)

/** Ce qui touche le dessin, avant et après : pour reconnaître sa place quand son contenu a changé ailleurs. */
function around(doc: PMNode, pos: number): [string, string] {
  const r = doc.resolve(pos), id = (n: PMNode | null | undefined) => (n ? (n.isAtom ? '' : n.textContent.trim()) : '')
  let a = '', b = ''
  for (let i = r.index() - 1; i >= 0 && !a; i--) a = id(r.parent.child(i))
  for (let i = r.index() + 1; i < r.parent.childCount && !b; i++) b = id(r.parent.child(i))
  return [a, b]
}

export type Placer = ((src: string, plan: string | null) => Promise<void>) & { twin?: Twin }

/** Retient le dessin (ou la photo) qu'on ouvre ; la fonction rendue met le résultat à sa place. */
export function drawingPlacer(editor: Editor, livePos: () => number | undefined, opened: PMNode): Placer {
  const orig = String(opened.attrs.src || '')
  const start = drawingsIn(editor.state.doc), at0 = livePos()
  const mine = start.findIndex((f) => (at0 == null ? f.src === orig : f.pos === at0))
  const near = mine < 0 ? ['', ''] : around(editor.state.doc, start[mine].pos)
  const twins = start.filter((f) => f.src === orig), twin: Twin = { nth: Math.max(0, twins.indexOf(start[mine])), of: Math.max(1, twins.length) }

  /** null : le dessin de départ n'est plus dans la note, ou on ne sait pas dire lequel c'est */
  const locate = (form: (s: string) => string): number | null => {
    const { doc } = editor.state, now = drawingsIn(doc), src0 = form(orig)
    // identiques aussi nombreux qu'au départ : le nôtre garde son rang
    const was = start.filter((f) => form(f.src) === src0), same = now.filter((f) => form(f.src) === src0)
    const it = twinOf(same, mine < 0 ? twin : { nth: was.indexOf(start[mine]), of: was.length })
    if (it) return it.pos
    const beside = (f: Found, both: boolean) => { const [a, b] = around(doc, f.pos), x = a === near[0], y = b === near[1]; return both ? x && y && !!(a || b) : (x && y) || (x && !!a) || (y && !!b) }
    // un seul dessin a changé, et c'est le nôtre, à la même place : modifié ailleurs, le dernier qui termine gagne
    if (mine >= 0 && now.length === start.length) {
      const diff = now.flatMap((f, i) => (form(f.src) === form(start[i].src) ? [] : [i]))
      if (diff.length === 1) {
        if (diff[0] !== mine) return now[mine].pos
        const f = now[mine]
        if (doc.nodeAt(f.pos)?.type.name === opened.type.name && !start.some((q) => form(q.src) === form(f.src)) && beside(f, false)) return f.pos
      }
    }
    // un jumeau ajouté ou retiré ailleurs : seul celui qui a les mêmes voisins est sûrement le nôtre
    const sure = same.filter((f) => beside(f, true))
    return sure.length === 1 ? sure[0].pos : null
  }

  const place: Placer = async (src, plan) => {
    let at: number | null
    const now = drawingsIn(editor.state.doc)
    if (now.length === start.length && now.every((f, i) => f.src === start[i].src)) at = locate((s) => s)
    else {
      // une note relue de la base a ses images sorties dans le magasin de fichiers : comparer les formes enregistrées
      const forms = new Map<string, string>()
      for (const s of new Set([orig, ...start.map((f) => f.src), ...now.map((f) => f.src)])) forms.set(s, await storedForm(s).catch(() => s))
      at = locate((s) => forms.get(s) ?? s)
    }
    const { state } = editor
    const node = at == null ? null : state.doc.nodeAt(at)
    // une image annotée devient un dessin (même comportement que l'ancien carnet) ; légende, largeur… gardées
    const { caption, width, align, alt } = (node ?? opened).attrs
    const made = node?.type.name === 'drawing'
      ? node.type.create({ ...node.attrs, src })
      : state.schema.nodes.drawing.create({ src, caption, width, align, alt })
    if (at == null || !node) {
      at = state.doc.content.size
      editor.view.dispatch(state.tr.insert(at, made))
      ctx.toast('La note a changé pendant que ce dessin était ouvert : ta version est ajoutée à la fin, rien n’est remplacé')
    } else if (node.type.name === 'drawing') editor.view.dispatch(state.tr.setNodeMarkup(at, undefined, made.attrs))
    else editor.view.dispatch(state.tr.replaceWith(at, at + node.nodeSize, made))
    if (plan) insertPlanAfter(editor, at, plan)
  }
  place.twin = twin
  return place
}
