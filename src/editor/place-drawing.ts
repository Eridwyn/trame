/**
 * Mise en place d'un dessin dans la note au « Terminer ». La note a pu changer pendant que le dessin était ouvert
 * (synchro, autre fenêtre) : le dessin est retrouvé par son contenu de départ, jamais par sa seule position, et il
 * n'est jamais abandonné sans rien dire.
 */
import type { Editor } from '@tiptap/core'
import type { Node as PMNode, NodeType, ResolvedPos } from '@tiptap/pm/model'
import { GapCursor } from '@tiptap/pm/gapcursor'
import { NodeSelection, Selection, TextSelection } from '@tiptap/pm/state'
import { storedForm } from '../store/externalize'
import { ctx } from './context'
import { insertPlanAfter } from './plan'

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
  // un bloc sélectionné (image, autre dessin) n'est pas remplacé (voir keep-media.ts) : une note rechargée par la
  // synchro sélectionne toute seule son premier bloc
  editor.chain().focus().insertDrawing(src).run()
  if (!plan) return
  // le dessin qui vient d'être inséré est sélectionné : insérer le tableau « au curseur » le remplacerait
  const at = nearest(drawingsIn(editor.state.doc).filter((f) => f.src === src), editor.state.selection.from)
  if (at) insertPlanAfter(editor, at.pos, plan)
}

/** Image, dessin, vidéo, contenu importé : Retour arrière ou Suppr à côté le sélectionne au lieu de l'effacer. */
export const keptMedia = (n: PMNode) => (n.type.isBlock && n.type.isAtom && n.type.name !== 'horizontalRule') || n.type.name === 'imageRow'
/** Un bloc qu'une frappe ne doit pas remplacer quand il est sélectionné : ceux-là, et ceux qui en contiennent d'autres (tableau, liste, bloc dépliant…). */
export const keptBlock = (n: PMNode) => n.type.isBlock && !n.type.isTextblock && n.type.name !== 'horizontalRule'

/** Première place sous le bloc sélectionné où ce type de bloc est permis (image d'une rangée : sous la rangée). */
export function roomAfter(selection: Selection, type: NodeType): ResolvedPos {
  let $at = selection.$to
  while ($at.depth && !$at.parent.canReplaceWith($at.index(), $at.index(), type)) $at = $at.doc.resolve($at.after())
  return $at
}

/**
 * Le bloc ne reste pas sélectionné, sinon la prochaine lettre tapée le remplacerait : le curseur va dessous.
 * `add` : une ligne vide est ajoutée s'il n'y en a pas pour écrire (jamais quand on a fermé l'outil sans rien changer).
 * `own` : toujours sur sa propre ligne, pas au début du texte qui suit. Rend faux si aucun bloc n'était sélectionné.
 */
export function leaveDrawing(editor: Editor, add: boolean, own = false): boolean {
  const { state } = editor, { selection, doc } = state
  if (!(selection instanceof NodeSelection) || !keptBlock(selection.node)) return false
  const $at = roomAfter(selection, state.schema.nodes.paragraph), at = $at.pos, next = $at.nodeAfter, tr = state.tr
  if (next?.type.name === 'paragraph' && !(own && next.content.size)) tr.setSelection(TextSelection.create(doc, at + 1))
  else if (add) tr.insert(at, state.schema.nodes.paragraph.create()).setSelection(TextSelection.create(tr.doc, at + 1))
  else tr.setSelection(next?.isTextblock ? Selection.near($at, 1) : new GapCursor($at))
  editor.view.dispatch(tr)
  return true
}

/** Retient le dessin (ou la photo) qu'on ouvre ; la fonction rendue met le résultat à sa place. */
export function drawingPlacer(editor: Editor, livePos: () => number | undefined, opened: PMNode) {
  const orig = String(opened.attrs.src || '')
  const startPos = livePos() ?? 0
  const startSrcs = new Set(drawingsIn(editor.state.doc).map((f) => f.src))

  /** null : le dessin de départ n'est plus dans la note */
  const locate = (forms?: Map<string, string>): number | null => {
    const { doc } = editor.state
    const pos = livePos()
    const here = pos == null ? null : doc.nodeAt(pos)
    if (pos != null && here?.attrs.src === orig) return pos
    const form = (s: string) => forms?.get(s) ?? s
    const same = nearest(drawingsIn(doc).filter((f) => form(f.src) === form(orig)), pos ?? startPos)
    if (same) return same.pos
    // même bloc, contenu changé ailleurs : le dernier qui termine gagne, comme avant. Mais si ce contenu était déjà dans
    // la note à l'ouverture, c'est un AUTRE dessin, venu à cette place : on n'y touche pas.
    const known = [...startSrcs].map(form)
    if (forms && pos != null && here?.type.name === opened.type.name && !known.includes(form(String(here.attrs.src || '')))) return pos
    return null
  }

  return async (src: string, plan: string | null) => {
    let at = locate()
    if (at == null) {
      // une note relue de la base a ses images sorties dans le magasin de fichiers : comparer les formes enregistrées
      const forms = new Map<string, string>()
      for (const s of new Set([orig, ...startSrcs, ...drawingsIn(editor.state.doc).map((f) => f.src)])) forms.set(s, await storedForm(s).catch(() => s))
      at = locate(forms)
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
      ctx.toast('Ce dessin a été retiré ou remplacé dans la note entre-temps : ta version est ajoutée à la fin')
    } else if (node.type.name === 'drawing') editor.view.dispatch(state.tr.setNodeMarkup(at, undefined, made.attrs))
    else editor.view.dispatch(state.tr.replaceWith(at, at + node.nodeSize, made))
    // ouvert par « Modifier », ou note rechargée entre-temps : le curseur est peut-être ailleurs, on revient à ce dessin
    editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, at)))
    if (plan) insertPlanAfter(editor, at, plan)
  }
}
