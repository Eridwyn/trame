import { Editor, type JSONContent } from '@tiptap/core'
import { EditorState, Selection } from '@tiptap/pm/state'
import { Placeholder } from '@tiptap/extensions'
import { schemaExtensions } from './schema'
import { NoteLinkSuggest } from './notelink-suggest'
import { FindHighlight } from './find'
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

export function loadDoc(editor: Editor, doc: JSONContent) {
  editor.chain().setMeta('trame-load', true).setMeta('addToHistory', false).setContent(doc, { emitUpdate: false }).run()
  // historique d'annulation neuf pour chaque note : Ctrl+Z ne doit jamais ramener le contenu d'une autre note
  const { state } = editor.view
  editor.view.updateState(EditorState.create({ doc: state.doc, plugins: state.plugins, selection: Selection.atStart(state.doc) }))
  for (const f of onDocLoaded) f(editor)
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
  const at = editor.state.selection.from
  const html = await importPdfLegacy(file)
  if (!html) return
  const map = new Map<string, Asset>()
  const body = await prepareHtml(html, map)
  for (const a of map.values()) await assets.save(a)
  editor.chain().focus().setTextSelection(Math.min(at, editor.state.doc.content.size)).insertContent(body.innerHTML).run()
}
