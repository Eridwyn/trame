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
import { blurPlan } from '../secret/plan'
import { zonesOf, type Zone } from '../secret/zones'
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

/** Image, dessin, vidéo, contenu importé : Retour arrière ou Suppr à côté le sélectionne au lieu de l'effacer. */
export const keptMedia = (n: PMNode) => (n.type.isBlock && n.type.isAtom && n.type.name !== 'horizontalRule') || n.type.name === 'imageRow'
/** Un bloc qu'une frappe ne doit pas remplacer quand il est sélectionné : ceux-là, et ceux qui en contiennent d'autres (tableau, liste, bloc dépliant…). */
export const keptBlock = (n: PMNode) => n.type.isBlock && !n.type.isTextblock && n.type.name !== 'horizontalRule'

/** Première place sous le bloc sélectionné où ce type de bloc est permis (image d'une rangée : sous la rangée). */
export function roomAfter(selection: Selection, type: NodeType): ResolvedPos {
  let $at = selection.$to
  while ($at.depth && !$at.parent.canReplaceWith($at.index(), $at.index(), type)) $at = $at.doc.resolve($at.after())
  // un schéma et son tableau d'adressage ne se séparent pas : on écrit sous le tableau
  const plan = selection instanceof NodeSelection && selection.node.type.name === 'drawing' ? planAt($at.doc, $at.pos) : null
  return plan ? $at.doc.resolve(plan.end) : $at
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

export type Placer = ((src: string, plan: string | null) => Promise<void>) & { twin?: Twin; /** zones floutées de l'image de départ */ zones?: Zone[] }

/** Retient le dessin (ou la photo) qu'on ouvre ; la fonction rendue met le résultat à sa place. */
export function drawingPlacer(editor: Editor, livePos: () => number | undefined, opened: PMNode): Placer {
  const orig = String(opened.attrs.src || '')
  const start = drawingsIn(editor.state.doc), at0 = livePos()
  const mine = start.findIndex((f) => (at0 == null ? f.src === orig : f.pos === at0))
  const near = mine < 0 ? ['', ''] : around(editor.state.doc, start[mine].pos)
  const twins = start.filter((f) => f.src === orig), twin: Twin = { nth: Math.max(0, twins.indexOf(start[mine])), of: Math.max(1, twins.length) }

  /** le dessin trouvé a lui aussi changé, ailleurs */
  let theirs = false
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
        if (doc.nodeAt(f.pos)?.type.name === opened.type.name && !start.some((q) => form(q.src) === form(f.src)) && beside(f, false)) { theirs = true; return f.pos }
      }
    }
    // un jumeau ajouté ou retiré ailleurs : seul celui qui a les mêmes voisins est sûrement le nôtre
    const sure = same.filter((f) => beside(f, true))
    return sure.length === 1 ? sure[0].pos : null
  }

  const find = async (): Promise<number | null> => {
    theirs = false
    const now = drawingsIn(editor.state.doc)
    if (now.length === start.length && now.every((f, i) => f.src === start[i].src)) return locate((s) => s)
    // une note relue de la base a ses images sorties dans le magasin de fichiers : comparer les formes enregistrées
    const forms = new Map<string, string>()
    for (const s of new Set([orig, ...start.map((f) => f.src), ...now.map((f) => f.src)])) forms.set(s, await storedForm(s).catch(() => s))
    return locate((s) => forms.get(s) ?? s)
  }
  const place: Placer = async (src, plan) => {
    let at = await find()
    // le sien ne disparaît pas sans rien dire : gardé dans « Versions » d'abord, puis remplacé. Pas pu le garder : rien n'est remplacé
    const over = theirs && at != null
    if (over) try { await ctx.keepVersion('Conflit : schéma changé ailleurs pendant que tu le modifiais'); at = await find() } catch (e) { console.warn('Trame : version pas gardée', e); at = null }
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
    // ouvert par « Modifier », ou note rechargée entre-temps : le curseur est peut-être ailleurs, on revient à ce dessin
    editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, at)))
    if (plan) insertPlanAfter(editor, at, plan)
    else if (blurPlan(editor, at, src)) ctx.toast('Le tableau d’adressage, dessous, est flouté aux mêmes endroits.')
    if (over && node) ctx.toast('Ce schéma avait aussi été changé ailleurs pendant que tu le modifiais. C’est le tien qui est gardé ; l’autre est dans 🕘 Versions.', 15000)
  }
  place.twin = twin
  if (opened.type.name === 'image') place.zones = zonesOf(opened.attrs.cls)
  return place
}
