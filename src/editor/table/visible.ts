/**
 * Une note telle qu'on la donne à lire : sans les lignes qu'un filtre cache. Retirées du DOCUMENT, avant toute
 * fabrication : ni le texte, ni les images, ni les titres du sommaire, ni les liens de ces lignes ne partent.
 */
import { getSchema, type JSONContent } from '@tiptap/core'
import type { Schema } from '@tiptap/pm/model'
import { schemaExtensions } from '../schema'
import { hiddenOf, optionsOf } from './edit'
import { gridFrom } from './model'
import { writeOptions } from './options'

let schema: Schema | null = null
const made = new WeakMap<JSONContent, JSONContent>()

function cut(n: JSONContent): JSONContent {
  let out = n
  if (n.type === 'table' && /(^|\s)cache\./.test(String(n.attrs?.cls ?? ''))) {
    const table = (schema ??= getSchema(schemaExtensions())).nodeFromJSON(n), off = hiddenOf(table), o = optionsOf(table)
    if (off.some(Boolean)) {
      const g = gridFrom(table), used = g.cells.map((r, i) => (i || !g.header) && r.some((c) => c?.text.trim())), count = used.filter(Boolean).length
      o.seen = [used.filter((u, i) => u && !off[i]).length, count]
    }
    o.hidden.clear()
    out = { ...n, attrs: { ...n.attrs, cls: writeOptions(o) }, content: n.content?.filter((_, i) => !off[i]) }
  }
  if (!out.content) return out
  const content = out.content.map(cut)
  return content.some((c, i) => c !== out.content![i]) ? { ...out, content } : out
}
export function visibleDoc(doc: JSONContent): JSONContent {
  let v = made.get(doc)
  if (!v) { v = cut(doc); made.set(doc, v); made.set(v, v) }
  return v
}
