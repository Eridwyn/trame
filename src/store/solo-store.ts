/**
 * Notes d'une fenêtre séparée (0.3.12). Elle lit la base comme les autres, mais n'y écrit jamais une note : ses
 * modifications partent à la fenêtre principale (seule à écrire, voir windows.ts), qui confirme une fois
 * enregistré. Tant que ce n'est pas confirmé, la note reste « à enregistrer » ici et l'envoi est retenté.
 */
import { GONE, NoteStore, stampOf, type SaveMsg } from './notes'
import type { Note } from '../model'

export interface MainLink {
  save(m: SaveMsg): Promise<Note>
  call<T = unknown>(op: string, ...args: unknown[]): Promise<T>
}

const RETRY = 3000

export class SoloStore extends NoteStore {
  /** Chaque note telle que la base l'avait (les documents sont partagés, jamais modifiés sur place). */
  private base = new Map<string, Note>()
  private retry: ReturnType<typeof setTimeout> | undefined
  constructor(private link: MainLink) { super() }

  protected see(n: Note) { super.see(n); this.base.set(n.id, { ...n }) }
  /** Le journal de secours appartient à la fenêtre principale. */
  protected async replayJournal() {}
  async writeJournal() { return !this.dirty.size }
  writeJournalNow() { return !this.dirty.size }

  private message(n: Note): SaveMsg {
    const b = this.base.get(n.id)
    if (!b) return { id: n.id, full: { ...n } }
    const patch: Record<string, unknown> = {}
    for (const k of new Set([...Object.keys(b), ...Object.keys(n)]) as Set<keyof Note>) if (n[k] !== b[k] && k !== 'updated') patch[k] = n[k]
    return { id: n.id, patch: patch as SaveMsg['patch'], seen: stampOf(b) }
  }

  protected async writeDirty() {
    this.pendingSnaps.clear() // les versions sont photographiées par la fenêtre principale
    if (!this.dirty.size) return
    this.setState({ kind: 'saving' })
    let moved = false
    for (const id of [...this.dirty]) {
      const n = this.notes.get(id)
      if (!n) { this.dirty.delete(id); continue }
      const sent = { ...n }, rev = this.rev.get(id)
      let kept: Note
      try {
        try { kept = await this.link.save(this.message(n)) } catch (e) {
          // supprimée pour de bon là-bas pendant qu'on écrivait ici : renvoyée en entier, rien n'est perdu
          if ((e as Error)?.message !== GONE) throw e
          kept = await this.link.save({ id, full: sent })
        }
      } catch (e) { this.failed.set(id, e instanceof Error ? e.message : String(e)); continue }
      this.failed.delete(id)
      // ce qui n'a pas bougé ici pendant l'envoi suit la version rangée ; la frappe faite entre-temps reste
      const cur = n as unknown as Record<string, unknown>, was = sent as unknown as Record<string, unknown>, now = kept as unknown as Record<string, unknown>
      if (kept.folder !== n.folder || kept.trashed !== n.trashed || kept.pinned !== n.pinned) moved = true
      for (const k of new Set([...Object.keys(now), ...Object.keys(was)])) if (cur[k] === was[k]) cur[k] = now[k]
      n.updated = Math.max(n.updated, kept.updated)
      this.see(kept)
      this.writes++
      if (this.rev.get(id) === rev) this.dirty.delete(id)
    }
    if (moved) this.emit()
    clearTimeout(this.retry)
    if (this.failed.size) this.retry = setTimeout(() => void this.flush(), RETRY)
    this.setState(this.failed.size ? this.errorState() : { kind: 'saved' })
  }

  async purge(id: string) {
    await this.flush()
    await this.link.call('purge', id)
    this.notes.delete(id); this.dirty.delete(id); this.failed.delete(id)
    this.emit()
  }

  async setFolders(f: string[]) {
    const gone = this.folders.filter((x) => !f.includes(x)), added = f.filter((x) => !this.folders.includes(x))
    this.folders = await this.link.call<string[]>('folders', added, gone)
    this.emit()
  }

  async snapshot(noteId: string, why: string) {
    await this.flush()
    await this.link.call('snapshot', noteId, why)
  }
}
