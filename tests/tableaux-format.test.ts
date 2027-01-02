// Une note faite avec le nouveau tableau, ouverte puis enregistrée par une ancienne version de Trame (0.3.21) : tout ce
// qu'il sait tient dans la classe du tableau, que ces versions gardent telle quelle. Leur schéma est refait ici : un
// attribut de plus, dans le tableau, la ligne ou la case, serait perdu.
import { expect, test } from 'vitest'
import { generateHTML, generateJSON, getSchema } from '@tiptap/core'
import { schemaExtensions } from '../src/editor/schema'
import { canRead } from '../src/editor/editor'
import { publicClass, readOptions, writeOptions } from '../src/editor/table/options'

const cell = (t: string, type = 'tableCell') => ({ type, content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }] })
const doc = (cls: string) => ({ type: 'doc', content: [{ type: 'table', attrs: { cls }, content: [{ type: 'tableRow', content: [cell('Coût', 'tableHeader')] }, { type: 'tableRow', content: [cell('12 €')] }] }] })
/** les seuls attributs que connaît la 0.3.21 : s'il en faut un nouveau, un ancien Trame l'effacera */
const KNOWN = { table: ['align', 'cls'], tableRow: [] as string[], tableCell: ['align', 'background', 'colspan', 'colwidth', 'nowrap', 'rowspan', 'valign'], tableHeader: ['align', 'background', 'colspan', 'colwidth', 'nowrap', 'rowspan', 'valign'] }

test('aucun nouvel attribut : une ancienne version de Trame les effacerait', () => {
  const s = getSchema(schemaExtensions())
  for (const [name, attrs] of Object.entries(KNOWN)) expect(Object.keys(s.nodes[name].spec.attrs ?? {}).sort(), name).toEqual(attrs)
})

test('les réglages traversent l’enregistrement, le HTML et le retour', () => {
  const o = readOptions('tr2')
  o.roles.set('cout. (€ ttc)', 'prix'); o.roles.set('etat', 'texte'); o.hidden.set('site', ['Lyon', '', 'Évry « nord »']); o.total = 'avg'
  const cls = writeOptions(o)!, d = doc(cls), s = getSchema(schemaExtensions())
  expect(cls.split(' ').every((w) => /^[\w.%~-]+$/.test(w)), cls).toBe(true)
  expect(canRead(s, d)).toBe(true)
  expect(s.nodeFromJSON(d).toJSON().content[0].attrs.cls).toBe(cls)
  expect(generateJSON(generateHTML(d, schemaExtensions()), schemaExtensions()).content[0].attrs.cls).toBe(cls)
  expect(readOptions(cls)).toEqual(o)
})

test('mots inconnus gardés, mots abîmés sans danger, rien de masqué ne sort de la note', () => {
  expect(writeOptions(readOptions('inkplan plus-tard.x tr2'))).toBe('inkplan plus-tard.x tr2')
  expect(readOptions('tr2 cache.site.!!! cache.site.eyJ4IjoxfQ is-inconnu.x').hidden.size).toBe(0)
  expect(readOptions(null).modern).toBe(false)
  const o = readOptions('tr2 autre'); o.hidden.set('client', ['Secret'])
  expect(publicClass(writeOptions(o)!)).toBe('autre tr2')
})
