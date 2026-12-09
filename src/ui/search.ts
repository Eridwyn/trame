import MiniSearch from 'minisearch'
import type { Note } from '../model'
import { docText, drawingText } from '../editor/text'
import { fold } from './dom'

interface Row { id: string; title: string; folder: string; text: string }

/** Recherche tolérante (fautes de frappe, accents, début de mot), classée : titre > dossier > texte. */
export class Search {
  private ms = this.make()
  private texts = new Map<string, string>()
  private stamp = new Map<string, number>()

  private make() {
    return new MiniSearch<Row>({
      fields: ['title', 'folder', 'text'],
      storeFields: [],
      processTerm: (t) => fold(t),
      searchOptions: { boost: { title: 4, folder: 1.5 }, prefix: true, fuzzy: (t: string) => (t.length <= 3 ? 0 : t.length <= 7 ? 1 : 2), combineWith: 'AND' },
    })
  }

  sync(notes: Note[]) {
    const seen = new Set<string>()
    for (const n of notes) {
      seen.add(n.id)
      if (this.stamp.get(n.id) === n.updated && this.ms.has(n.id)) continue
      const text = docText(n.doc) + ' ' + drawingText(n.doc)
      this.texts.set(n.id, text)
      const row = { id: n.id, title: n.title, folder: n.folder, text }
      if (this.ms.has(n.id)) this.ms.replace(row)
      else this.ms.add(row)
      this.stamp.set(n.id, n.updated)
    }
    for (const id of [...this.stamp.keys()]) if (!seen.has(id)) { this.ms.discard(id); this.stamp.delete(id); this.texts.delete(id) }
  }

  text(id: string) { return this.texts.get(id) ?? '' }

  query(q: string): { id: string; terms: string[] }[] {
    if (!q.trim()) return []
    return this.ms.search(q).map((r) => ({ id: r.id as string, terms: r.terms }))
  }
}
