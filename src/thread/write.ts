/** Le fil : écrire aux endroits cochés, note par note, avec une version gardée avant, et de quoi tout défaire d'un coup. */
import type { App } from '../ui/app'
import { dialog, toast } from '../ui/dom'
import { changeDoc, changeOpen, redraw, srcIn, srcOpen, type Edit, type Redrawn } from './change'
import { plural } from './watch'

let lastUndo: (() => Promise<void>) | null = null
export const canUndoThread = () => !!lastUndo
export const undoThread = () => void lastUndo?.()

const byNote = (L: Edit[]) => { const m = new Map<string, Edit[]>(); for (const e of L) m.set(e.note, [...(m.get(e.note) ?? []), e]); return m }

/** note par note ; ce qui a changé depuis n'est pas touché. Rend de quoi revenir en arrière */
async function write(app: App, edits: Edit[]): Promise<{ undo: Edit[]; missed: number; away: string[] }> {
  const undo: Edit[] = [], away: string[] = [], drawn = new Map<string, Redrawn[]>(), open = (id: string) => app.current?.id === id && !app.atHome && !app.newer
  let missed = 0
  app.commitEditor()
  // les schémas d'abord : l'outil les redessine un par un, puis tout s'écrit d'un coup
  if (edits.some((e) => e.ink)) {
    const { rewriteInk } = await import('../drawing/bridge')
    for (const [id, L] of byNote(edits)) { const n = app.store.get(id); if (n && L.some((e) => e.ink)) drawn.set(id, await redraw(open(id) ? srcOpen(app.editor) : srcIn(n.doc), L, rewriteInk)) }
    app.commitEditor()
  }
  for (const [id, L] of byNote(edits)) {
    const n = app.store.get(id)
    if (!n || n.trashed) { missed += L.length; continue }
    if (app.windows?.has(id)) { missed += L.length; away.push(n.title || 'Sans titre'); continue }
    if (open(id)) {
      const r = changeOpen(app.editor, L, drawn.get(id))
      app.commitEditor()
      undo.push(...r.undo); missed += r.missed
      continue
    }
    const r = changeDoc(n.doc, L, drawn.get(id))
    if (r.undo.length) app.store.update(id, { doc: r.doc })
    undo.push(...r.undo); missed += r.missed
  }
  app.renderSide()
  return { undo, missed, away }
}
const notesOf = (L: Edit[], app: App) => new Set(L.map((e) => e.note).filter((id) => id !== app.current?.id)).size

export async function writeAll(app: App, edits: Edit[]): Promise<boolean> {
  // une version de chaque note, avant : même des jours après, on peut revenir
  try { for (const id of byNote(edits).keys()) if (app.store.get(id)) await app.store.snapshot(id, 'Avant « changer partout »') } catch (e) {
    await dialog({ title: 'Rien n’a été changé', body: 'Trame n’a pas pu garder une copie des notes avant : ' + (e instanceof Error ? e.message : String(e)), ok: 'D’accord', cancel: false })
    return false
  }
  const { undo, missed, away } = await write(app, edits), k = undo.filter((e) => !e.side).length, others = notesOf(undo, app)
  const left = away.length ? ` « ${away[0]} » est ouverte dans une autre fenêtre : rien n’y a changé.` : missed ? ` ${plural(missed, 'endroit avait', 'endroits avaient')} changé entre-temps : laissé${missed > 1 ? 's' : ''} tel${missed > 1 ? 's' : ''} quel${missed > 1 ? 's' : ''}.` : ''
  if (!k) { toast('Rien n’a été changé.' + left, 8000); return false }
  const back = async () => {
    if (lastUndo !== back) return
    lastUndo = null
    if (!app.roomToWrite()) return
    const r = await write(app, undo)
    toast(r.missed ? `${plural(r.undo.filter((e) => !e.side).length, 'endroit remis', 'endroits remis')} comme avant. ${plural(r.missed, 'autre a', 'autres ont')} changé depuis : regarde les versions de la note.` : 'Tout est revenu comme avant.', r.missed ? 9000 : 4000)
  }
  lastUndo = back
  toast(`${plural(k, 'endroit mis à jour', 'endroits mis à jour')}${others ? `, dans ${plural(others, 'autre note', 'autres notes')}` : ''}.${left}`, 12000, { label: 'Tout annuler', run: () => void back(), anywhere: true })
  return true
}
