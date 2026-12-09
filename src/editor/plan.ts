import type { Editor } from '@tiptap/core'

/** Plan d'adressage produit par le dessin : inséré sous le dessin, en remplaçant l'ancien s'il y en a un. */
export function insertPlanAfter(editor: Editor, drawingPos: number, html: string) {
  const doc = editor.state.doc
  const node = doc.nodeAt(drawingPos)
  if (!node) return
  const at = drawingPos + node.nodeSize
  let end = at
  const n1 = doc.nodeAt(at)
  if (n1?.type.name === 'heading' && /Plan d.adressage/.test(n1.textContent)) {
    const n2 = doc.nodeAt(at + n1.nodeSize)
    if (n2?.type.name === 'table' && n2.attrs.cls === 'inkplan') end = at + n1.nodeSize + n2.nodeSize
  } else if (n1?.type.name === 'table' && n1.attrs.cls === 'inkplan') end = at + n1.nodeSize
  editor.chain().insertContentAt({ from: at, to: end }, html).run()
}
