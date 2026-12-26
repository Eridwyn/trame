import { Editor, type JSONContent } from '@tiptap/core'
import { GapCursor } from '@tiptap/pm/gapcursor'
import { EditorState, NodeSelection, Selection, TextSelection } from '@tiptap/pm/state'
import type { Node as PMNode, Schema } from '@tiptap/pm/model'
import { Placeholder } from '@tiptap/extensions'
import { schemaExtensions } from './schema'
import { NoteLinkSuggest } from './notelink-suggest'
import { FindHighlight } from './find'
import { TocFlash } from './toc'
import { FoldView } from './fold'
import { FreshCaret } from './caret'
import { MarkdownExtras } from './markdown'
import * as assets from '../store/assets'
import { ctx } from './context'
import { importPdfLegacy } from '../drawing/bridge'
import { prepareHtml } from '../migration/legacy'
import type { Asset } from '../store/assets'
import { smallerLossless } from './lossless'

export function createEditor(el: HTMLElement, onChange: () => void): Editor {
  const editor = new Editor({
    element: el,
    extensions: [
      ...schemaExtensions(),
      Placeholder.configure({ placeholder: 'Commence à écrire… « # » titre, « - » liste, « [] » tâche, « ``` » code, « [[ » lien vers une note, F1 pour tous les raccourcis' }),
      NoteLinkSuggest,
      FindHighlight,
      MarkdownExtras,
      TocFlash,
      FoldView,
      FreshCaret,
    ],
    content: { type: 'doc', content: [{ type: 'paragraph' }] },
    editorProps: {
      attributes: { class: 'editor', spellcheck: 'true', lang: 'fr', 'aria-label': 'Contenu de la note' },
      handlePaste: (_view, e) => insertFiles(editor, [...(e.clipboardData?.files ?? [])]),
      handleDrop: (view, e) => {
        const files = [...((e as DragEvent).dataTransfer?.files ?? [])]
        if (!files.length) return false
        const pos = view.posAtCoords({ left: e.clientX, top: e.clientY })
        if (pos) editor.commands.setTextSelection(pos.pos)
        return insertFiles(editor, files)
      },
    },
    onUpdate: ({ transaction }) => { if (!transaction.getMeta('trame-load')) onChange() },
  })
  return editor
}

/** Images / vidéos / PDF collés ou glissés : stockés à part, insérés dans la note. */
function insertFiles(editor: Editor, files: File[], attachOnly = false): boolean {
  const ok = files.filter((f) => /^(image|video)\//.test(f.type) || f.type === 'application/pdf')
  if (!ok.length) return false
  void (async () => {
    for (const f of ok) {
      try {
        if (f.type === 'application/pdf' && !attachOnly) { await importPdf(editor, f); continue }
        // capture PNG : en WebP sans perte (vérifié pixel par pixel) quand c'est plus léger
        const ref = await assets.fromFile(f.type === 'image/png' ? await smallerLossless(f) : f)
        if (f.type.startsWith('image/')) editor.chain().focus().insertImage({ src: ref, alt: f.name }).run()
        else if (f.type.startsWith('video/')) editor.chain().focus().insertContent({ type: 'video', attrs: { src: ref } }).run()
        else editor.chain().focus().insertContent({ type: 'pdfAttachment', attrs: { href: ref, name: f.name, size: Math.round(f.size / 1024) + ' Ko' } }).run()
        continue
      } catch (e) {
        ctx.toast('Impossible d’ajouter ' + f.name + ' : ' + (e instanceof Error ? e.message : e))
      }
    }
  })()
  return true
}

/** Appelés après le chargement d'une note dans un éditeur (le chargement ne déclenche pas « update »). */
export const onDocLoaded = new Set<(editor: Editor) => void>()

/**
 * Charge une note dans l'éditeur. Rend `false` si le document contient ce que cette version de Trame ne
 * connaît pas (bloc ou mise en forme d'une version plus récente) : Tiptap le remplacerait sinon par un
 * document VIDE. On affiche alors une copie lisible (blocs inconnus remplacés par un message), et c'est à
 * l'appelant de laisser la note en lecture seule : la copie ne doit jamais être enregistrée.
 */
export function loadDoc(editor: Editor, doc: JSONContent, stay = false): boolean {
  // une légende garde le curseur : le même cadre sert à l'image de l'autre note, qui prendrait cette légende
  const cap = document.activeElement
  if (cap instanceof HTMLElement && cap.classList.contains('tr-cap') && editor.view.dom.contains(cap)) cap.blur()
  const before = editor.state
  const ok = canRead(editor.schema, doc)
  const shown = ok ? doc : readableCopy(editor.schema, doc)
  editor.chain().setMeta('trame-load', true).setMeta('addToHistory', false).setContent(shown, { emitUpdate: false }).run()
  // historique d'annulation neuf pour chaque note : Ctrl+Z ne doit jamais ramener le contenu d'une autre note
  const { state } = editor.view
  editor.view.updateState(EditorState.create({ doc: state.doc, plugins: state.plugins, selection: stay ? sameSpot(before, state.doc) : Selection.atStart(state.doc) }))
  for (const f of onDocLoaded) f(editor)
  return ok
}

/**
 * La même note, rechargée après une synchro : le curseur reste où on écrivait. Jamais sur un bloc qu'on n'a pas choisi :
 * hors de l'écran, la touche d'effacement suivante le supprimerait.
 */
function sameSpot({ doc: old, selection }: EditorState, doc: PMNode): Selection {
  const start = old.content.findDiffStart(doc.content), end = old.content.findDiffEnd(doc.content)
  let pos = selection.from
  if (start != null && end && pos > start) pos = pos >= end.a ? pos + end.b - end.a : start
  pos = Math.max(0, Math.min(pos, doc.content.size))
  if (selection instanceof NodeSelection && doc.nodeAt(pos)?.eq(selection.node)) return NodeSelection.create(doc, pos)
  const $pos = doc.resolve(pos)
  if ($pos.parent.isTextblock) return TextSelection.create(doc, pos)
  return Selection.findFrom($pos, 1, true) ?? Selection.findFrom($pos, -1, true) ?? new GapCursor(doc.resolve(doc.content.size))
}

/** Ce document est-il lisible tel quel par ce schéma (aucun bloc, aucune mise en forme inconnus) ? */
export function canRead(schema: Schema, doc: JSONContent): boolean {
  try { schema.nodeFromJSON(doc).check(); return true } catch { return false }
}

const unknownBlock = (type: string): JSONContent => ({ type: 'paragraph', content: [{ type: 'text', text: `[Bloc « ${type} » d’une version plus récente de Trame : non affiché]` }] })

/** Copie AFFICHABLE d'un document illisible : blocs inconnus remplacés par un message, mises en forme inconnues retirées. */
export function readableCopy(schema: Schema, doc: JSONContent): JSONContent {
  const walk = (n: JSONContent, inText = false): JSONContent => {
    if (n.type && n.type !== 'doc' && !schema.nodes[n.type]) return inText ? { type: 'text', text: `[${n.type}]` } : unknownBlock(n.type)
    const out: JSONContent = { ...n }
    if (n.marks) out.marks = n.marks.filter((m) => !!schema.marks[m.type])
    const textblock = !!n.type && !!schema.nodes[n.type]?.isTextblock
    if (n.content) out.content = n.content.map((c) => walk(c, textblock))
    return out
  }
  const copy = walk(doc)
  if (canRead(schema, copy)) return copy
  return { type: 'doc', content: [unknownBlock('?')] }
}

export async function pickFiles(accept: string, multiple = true): Promise<File[]> {
  return new Promise((res) => {
    const i = document.createElement('input')
    i.type = 'file'; i.accept = accept; i.multiple = multiple
    i.onchange = () => res([...(i.files ?? [])])
    i.click()
  })
}

export { insertFiles }

/** PDF : pages en images annotables, texte, ou pièce jointe (outil de l'ancien carnet), puis insertion dans la note. */
export async function importPdf(editor: Editor, file: File) {
  const { selection } = editor.state, at = selection instanceof NodeSelection ? selection.to : selection.from // sous l'image sélectionnée
  const html = await importPdfLegacy(file)
  if (!html) return
  const map = new Map<string, Asset>()
  const body = await prepareHtml(html, map)
  for (const a of map.values()) await assets.save(a)
  editor.chain().focus().setTextSelection(Math.min(at, editor.state.doc.content.size)).insertContent(body.innerHTML).run()
}
