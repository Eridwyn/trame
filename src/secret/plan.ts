/**
 * Le tableau d'adressage déjà posé sous un schéma suit le flou du schéma : une adresse qu'on vient de cacher ne reste pas
 * lisible deux lignes plus bas. Il ne fait qu'ajouter du flou : retirer celui d'une case reste un geste à part.
 */
import type { Editor } from '@tiptap/core'
import type { Node as PMNode } from '@tiptap/pm/model'
import { masked } from '../drawing/net/blur'
import { planRows, planSecrets, PLAN_COLS, PLAN_EQ, type PlanRow } from '../drawing/net/plan'
import { below, planAt } from '../editor/plan'
import { dataOf } from '../drawing/net/read'
import { inkBlurred } from './ink'

const same = (s: unknown) => String(s ?? '').replace(/\s+/g, ' ').trim().toLowerCase()
/** floute sous le dessin en `pos` ce que ce dessin floute ; rend le nombre de cases */
export function blurPlan(editor: Editor, pos: number, src: string): number {
  if (!inkBlurred(src)) return 0
  const { doc, schema } = editor.state, plan = planAt(doc, below(doc, pos)), data = plan && dataOf(src, true)
  if (!plan || !data) return 0
  const kind = () => '', real = planRows(data, kind), shown = planRows(masked(data), kind), hid = planSecrets(real, shown)
  // une valeur écrite chez cet équipement ; ou assez à elle pour être reconnue sur n'importe quelle ligne
  const own = new Set<string>(), any = new Set<string>()
  real.forEach((r, i) => { for (const k of hid[i]) { const v = same(r[k as keyof PlanRow]); if (r.eq) own.add(`${same(r.eq)}\n${k}\n${v}`); if (v.length > 3) any.add(`${k}\n${v}`) } })
  for (const r of shown) for (const [k] of PLAN_COLS) any.delete(`${k}\n${same(r[k])}`)
  const keys = plan.table.firstChild ? titles(plan.table.firstChild) : [], tr = editor.state.tr, mark = schema.marks.secret.create()
  let eq = '', left = 0, n = 0
  plan.table.forEach((row, at, i) => {
    if (!i) return
    // les cases d'un équipement sont fusionnées sur toutes ses lignes : les suivantes commencent plus loin
    const full = left <= 0
    if (full) { eq = same(row.firstChild?.textContent); left = Number(row.firstChild?.attrs.rowspan) || 1 }
    left--
    const cols = full ? keys : keys.filter((k) => !MERGED.has(k))
    row.forEach((cell, off, c) => {
      const k = cols[c], v = same(cell.textContent)
      if (!k || !v || !(own.has(`${eq}\n${k}\n${v}`) || any.has(`${k}\n${v}`))) return
      const from = plan.end - plan.table.nodeSize + 1 + at + 1 + off + 1, to = from + cell.content.size
      if (doc.rangeHasMark(from, to, schema.marks.secret)) return
      tr.addMark(from, to, mark); n++
    })
  })
  if (n) editor.view.dispatch(tr)
  return n
}
const MERGED = new Set<string>(PLAN_EQ)
const titles = (row: PMNode) => { const out: string[] = []; row.forEach((c) => out.push(PLAN_COLS.find(([, t]) => same(t) === same(c.textContent))?.[0] ?? '')); return out }
