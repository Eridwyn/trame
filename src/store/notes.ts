/**
 * Les notes en mémoire + leur enregistrement.
 *
 * Garanties anti-perte (chacune a son test dans tests/store.test.ts) :
 *  1. Une modification n'est marquée « enregistrée » que lorsque IndexedDB a confirmé l'écriture.
 *  2. Si l'écriture échoue, la note reste « sale » en mémoire, l'erreur est affichée, et elle n'est
 *     JAMAIS écrasée par une copie plus ancienne relue depuis la base.
 *  3. Avant la première modification d'une note (puis toutes les 5 min), une version est photographiée.
 *  4. À la fermeture de l'onglet, ce qui n'a pas pu être écrit part dans un journal de secours
 *     (localStorage), rejoué au prochain démarrage. Coffre ouvert, ce journal est chiffré.
 *  5. Le texte écrit ne contient jamais de gros fichier : images, vidéos, PDF et fonds de dessins
 *     partent dans le magasin de fichiers DANS LA MÊME TRANSACTION que la note (jamais de référence
 *     vers un fichier non écrit).
 */
import type { JSONContent } from '@tiptap/core'
import * as db from './db'
import { EMPTY_DOC, uid, type Note, type Version } from '../model'
import { externalizeDoc, type Sink } from './externalize'
import { LOG_KEY, record, type FolderLog } from './folder-log'

export type SaveState = { kind: 'idle' | 'saving' | 'saved' } | { kind: 'error'; message: string; ids: string[] }

const SAVE_DELAY = 600
const SNAP_EVERY = 5 * 60_000
const JOURNAL_KEY = 'trame-journal'
const JOURNAL_ENC = 'trame-journal-enc'

/** Chiffre le journal de secours (fourni par le coffre une fois ouvert). */
export interface TextCrypt { sealText(s: string): Promise<string>; openText(s: string): Promise<string> }

type Listener = () => void

export class NoteStore {
  notes = new Map<string, Note>()
  folders: string[] = []
  state: SaveState = { kind: 'idle' }
  crypt: TextCrypt | null = null

  private dirty = new Set<string>()
  /** compteur de modifications par note (plus fiable que l'heure : deux frappes peuvent tomber la même milliseconde) */
  private rev = new Map<string, number>()
  private failed = new Map<string, string>()
  private timer: ReturnType<typeof setTimeout> | null = null
  private writing: Promise<void> = Promise.resolve()
  private lastSnap = new Map<string, number>()
  /**
   * `updated` de chaque note telle que la base la contenait au dernier chargement / enregistrement d'ici.
   * Si la base a changé entre-temps (la synchro a apporté une version d'un autre appareil pendant qu'on
   * tapait), cette version est versée dans l'historique avant d'être recouverte : jamais perdue.
   */
  private known = new Map<string, number>()
  private listeners = new Set<Listener>()
  private stateListeners = new Set<Listener>()

  onChange(f: Listener) { this.listeners.add(f); return () => this.listeners.delete(f) }
  onState(f: Listener) { this.stateListeners.add(f); return () => this.stateListeners.delete(f) }
  private emit() { this.listeners.forEach((f) => f()) }
  private setState(s: SaveState) { this.state = s; this.stateListeners.forEach((f) => f()) }

  async load() {
    const all = await db.getAll<Note>('notes')
    const fresh = new Map(all.map((n) => [n.id, n]))
    // garantie 2 : une note non enregistrée garde sa version mémoire
    for (const id of this.dirty) { const m = this.notes.get(id); if (m) fresh.set(id, m) }
    for (const n of all) if (!this.dirty.has(n.id)) this.known.set(n.id, n.updated)
    this.notes = fresh
    this.folders = (await db.get<string[]>('meta', 'folders')) ?? ['Général']
    await this.replayJournal()
    this.emit()
  }

  /**
   * Relit SEULEMENT ces notes (après une synchro, au lieu de tout recharger). Mêmes garanties que load() :
   * une note sale garde sa version mémoire. Une note absente de la base (supprimée ailleurs) quitte la
   * mémoire. `''` : les dossiers (et réglages) ont changé → liste des dossiers relue.
   */
  async reload(ids: Iterable<string>) {
    const want = new Set(ids)
    let changed = false
    if (want.delete('')) {
      this.folders = (await db.get<string[]>('meta', 'folders')) ?? ['Général']
      changed = true
    }
    for (const id of want) {
      if (this.dirty.has(id)) continue // garantie 2
      const n = await db.get<Note>('notes', id)
      if (this.dirty.has(id)) continue // modifiée pendant la lecture
      if (n) { this.notes.set(id, n); this.known.set(id, n.updated) }
      else { this.notes.delete(id); this.known.delete(id) }
      changed = true
    }
    if (changed) this.emit()
  }

  get active(): Note[] { return [...this.notes.values()].filter((n) => !n.trashed) }
  get trash(): Note[] { return [...this.notes.values()].filter((n) => n.trashed) }
  get(id: string) { return this.notes.get(id) }
  isDirty(id?: string) { return id ? this.dirty.has(id) : this.dirty.size > 0 }

  /** Crée la note tout de suite en mémoire (utilisable immédiatement) ; l'écriture suit. */
  create(folder: string, title = '', doc: JSONContent = EMPTY_DOC): Note {
    const now = Date.now()
    const n: Note = { id: uid(), title, folder, doc, created: now, updated: now, pinned: false }
    this.notes.set(n.id, n)
    this.dirty.add(n.id)
    this.emit()
    void this.flush()
    return n
  }

  /** Modifie une note en mémoire et programme son enregistrement. */
  update(id: string, patch: Partial<Omit<Note, 'id'>>) {
    const n = this.notes.get(id)
    if (!n) return
    const last = this.lastSnap.get(id)
    if (last === undefined || Date.now() - last > SNAP_EVERY) {
      // garantie 3 : photo de l'état AVANT cette modification
      this.lastSnap.set(id, Date.now())
      this.pendingSnaps.set(id, { noteId: id, t: Date.now(), title: n.title, doc: n.doc, why: 'Avant modification' })
    }
    // l'heure d'une note ne recule jamais (horloge en retard ici, version venue d'un appareil en avance) :
    // une modification faite après avoir vu une version est toujours « plus récente » qu'elle
    Object.assign(n, patch, { updated: Math.max(Date.now(), n.updated + 1) })
    this.rev.set(id, (this.rev.get(id) ?? 0) + 1)
    this.dirty.add(id)
    this.schedule()
    if ('title' in patch || 'folder' in patch || 'pinned' in patch || 'trashed' in patch) this.emit()
  }

  private pendingSnaps = new Map<string, Version>()

  private schedule() {
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => void this.flush(), SAVE_DELAY)
  }

  /** Écrit tout ce qui est en attente. Résout quand c'est confirmé ; ne rejette jamais (l'état dit l'erreur). */
  flush(): Promise<void> {
    if (this.timer) { clearTimeout(this.timer); this.timer = null }
    this.writing = this.writing.then(() => this.writeDirty())
    return this.writing
  }

  private async writeDirty() {
    if (!this.dirty.size && !this.pendingSnaps.size) return
    const ids = [...this.dirty]
    const snaps = [...this.pendingSnaps.values()].filter((v) => !isEmptyDoc(v.doc) || v.title)
    // copie figée de ce qu'on écrit : si l'utilisateur tape pendant l'écriture, la note restera sale
    const copies = ids.map((id) => structuredClone(this.notes.get(id))).filter(Boolean) as Note[]
    const stamp = new Map(copies.map((c) => [c.id, this.rev.get(c.id) ?? 0]))
    this.setState({ kind: 'saving' })
    try {
      // garantie 5 : fichiers intégrés → magasin de fichiers, écrits avec la note
      const sink: Sink = new Map()
      for (const c of copies) c.doc = await externalizeDoc(c.doc, sink)
      for (const v of snaps) v.doc = await externalizeDoc(v.doc, sink)
      // une version arrivée d'ailleurs pendant la frappe (base changée depuis notre dernière lecture) → historique
      for (const c of copies) {
        const k = this.known.get(c.id)
        if (k === undefined) continue
        const there = await db.get<Note>('notes', c.id).catch(() => undefined)
        if (there && there.updated !== k && JSON.stringify(there.doc) !== JSON.stringify(c.doc)) {
          snaps.push({ noteId: c.id, t: there.updated === c.updated ? there.updated - 1 : there.updated, title: there.title, doc: there.doc, why: 'Modifiée sur un autre appareil pendant que tu tapais' })
        }
      }
      await db.putMany([
        ...[...sink.values()].map((a) => ({ store: 'assets' as const, value: a })),
        ...copies.map((n) => ({ store: 'notes' as const, value: n })),
        ...snaps.map((v) => ({ store: 'versions' as const, value: v })),
      ])
      // la mémoire suit la version allégée, si rien n'a bougé pendant l'écriture
      for (const c of copies) {
        const m = this.notes.get(c.id)
        if (m && (this.rev.get(c.id) ?? 0) === stamp.get(c.id) && m.doc !== c.doc) m.doc = c.doc
      }
      snaps.forEach((v) => this.pendingSnaps.delete(v.noteId))
      for (const c of copies) {
        this.known.set(c.id, c.updated)
        this.failed.delete(c.id)
        if ((this.rev.get(c.id) ?? 0) === stamp.get(c.id)) this.dirty.delete(c.id)
      }
      await this.clearJournal(copies.map((c) => c.id))
      if (snaps.length) void this.prune(snaps.map((s) => s.noteId))
      this.setState(this.failed.size ? this.errorState() : { kind: 'saved' })
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      ids.forEach((id) => this.failed.set(id, msg))
      await this.writeJournal()
      this.setState(this.errorState())
    }
  }

  private errorState(): SaveState {
    return { kind: 'error', message: [...this.failed.values()][0] ?? 'Erreur', ids: [...this.failed.keys()] }
  }

  // ---------- journal de secours (garantie 4) ----------
  private async readJournal(): Promise<Record<string, Note>> {
    const j: Record<string, Note> = {}
    try { Object.assign(j, JSON.parse(localStorage.getItem(JOURNAL_KEY) || '{}')) } catch { /* illisible */ }
    const enc = localStorage.getItem(JOURNAL_ENC)
    if (enc && this.crypt) {
      try { Object.assign(j, JSON.parse(await this.crypt.openText(enc))) } catch { /* autre coffre ou abîmé : on le laisse */ }
    }
    return j
  }
  private async saveJournal(j: Record<string, Note>) {
    if (!this.crypt) {
      if (Object.keys(j).length) localStorage.setItem(JOURNAL_KEY, JSON.stringify(j))
      else localStorage.removeItem(JOURNAL_KEY)
      return
    }
    // coffre ouvert : jamais de texte en clair dans localStorage
    if (Object.keys(j).length) localStorage.setItem(JOURNAL_ENC, await this.crypt.sealText(JSON.stringify(j)))
    else localStorage.removeItem(JOURNAL_ENC)
    localStorage.removeItem(JOURNAL_KEY)
  }
  /** Rend une promesse : coffre ouvert, le chiffrement est asynchrone. */
  async writeJournal(): Promise<boolean> {
    if (!this.dirty.size) return true
    try {
      const j = await this.readJournal()
      for (const id of this.dirty) { const n = this.notes.get(id); if (n) j[id] = n }
      await this.saveJournal(j)
      return true
    } catch { return false /* localStorage plein : l'alerte d'erreur reste affichée */ }
  }
  private async clearJournal(ids: string[]) {
    try {
      if (!localStorage.getItem(JOURNAL_KEY) && !localStorage.getItem(JOURNAL_ENC)) return
      const j = await this.readJournal()
      ids.forEach((id) => delete j[id])
      await this.saveJournal(j)
    } catch { /* rien */ }
  }
  private async replayJournal() {
    const j = await this.readJournal()
    let k = 0
    for (const n of Object.values(j)) {
      const cur = this.notes.get(n.id)
      if (!cur || n.updated >= cur.updated) { this.notes.set(n.id, n); this.dirty.add(n.id); k++ }
      else if (JSON.stringify(n.doc) !== JSON.stringify(cur.doc) || n.title !== cur.title) {
        // journal plus ancien que la base : rien n'est jeté, il rejoint l'historique de la note
        await db.put('versions', { noteId: n.id, t: n.updated, title: n.title, doc: n.doc, why: 'Journal de secours (plus ancien que la note)' } satisfies Version).catch(() => {})
      }
    }
    if (k) await this.flush()
    else await this.saveJournal({}).catch(() => {})
  }

  /** Suppression définitive (depuis la corbeille) : la note et ses versions. */
  async purge(id: string) {
    await this.flush()
    const vs = await this.versions(id)
    await db.del('versions', vs.map((v) => [v.noteId, v.t]))
    await db.del('notes', [id])
    this.notes.delete(id)
    this.dirty.delete(id)
    this.emit()
  }

  // ---------- dossiers ----------
  /**
   * Nouvelle liste de dossiers. Seul ce qui change par rapport à la liste affichée est appliqué à
   * celle de la base (qu'une synchro a pu mettre à jour entre-temps), et noté dans le journal des
   * dossiers : un dossier supprimé ici ne revient pas d'un autre appareil.
   */
  async setFolders(f: string[]) {
    const shown = this.folders
    const [stored, log] = await Promise.all([db.get<string[]>('meta', 'folders'), db.get<FolderLog>('meta', LOG_KEY)])
    const gone = new Set(shown.filter((x) => !f.includes(x)))
    const added = f.filter((x) => !shown.includes(x))
    const base = stored ?? shown
    const next = [...new Set([...base.filter((x) => !gone.has(x)), ...added])]
    // garde l'ordre voulu ici, puis ce qui est arrivé d'ailleurs entre-temps
    const result = [...f.filter((x) => next.includes(x)), ...next.filter((x) => !f.includes(x))]
    await db.putMany([
      { store: 'meta', value: result, key: 'folders' },
      { store: 'meta', value: record(log ?? {}, shown, f), key: LOG_KEY },
    ])
    this.folders = result
    this.emit()
  }

  // ---------- versions ----------
  async versions(noteId: string): Promise<Version[]> {
    const v = await db.getAllByIndex<Version>('versions', 'byNote', noteId)
    return v.sort((a, b) => b.t - a.t)
  }

  async snapshot(noteId: string, why: string) {
    const n = this.notes.get(noteId)
    if (!n) return
    await this.flush()
    const sink: Sink = new Map()
    const doc = await externalizeDoc(n.doc, sink)
    await db.putMany([
      ...[...sink.values()].map((a) => ({ store: 'assets' as const, value: a })),
      { store: 'versions', value: { noteId, t: Date.now(), title: n.title, doc, why } satisfies Version },
    ])
  }

  async restore(v: Version) {
    await this.snapshot(v.noteId, 'Avant restauration')
    this.update(v.noteId, { title: v.title, doc: structuredClone(v.doc) })
    this.lastSnap.set(v.noteId, Date.now())
    await this.flush()
    this.emit()
  }

  /**
   * On garde les 30 dernières versions + la dernière de chaque jour pendant 90 jours ; les versions
   * « de sauvetage » (conflit, restauration, sauvegarde, journal) pendant un an, quel que soit leur nombre.
   */
  private async prune(ids: string[]) {
    for (const id of new Set(ids)) {
      const list = await this.versions(id)
      const keep = new Set(list.slice(0, 30))
      for (const v of list) if (isRescue(v) && Date.now() - v.t < 365 * 864e5) keep.add(v)
      const days = new Map<string, Version>()
      for (const v of [...list].reverse()) if (Date.now() - v.t < 90 * 864e5) days.set(new Date(v.t).toDateString(), v)
      days.forEach((v) => keep.add(v))
      const drop = list.filter((v) => !keep.has(v)).map((v) => [v.noteId, v.t])
      if (drop.length) await db.del('versions', drop).catch(() => {})
    }
  }

  // ---------- import en masse (migration) ----------
  async importMany(notes: Note[], versions: Version[], folders: string[], assets: unknown[] = []) {
    const sink: Sink = new Map()
    notes = await Promise.all(notes.map(async (n) => ({ ...n, doc: await externalizeDoc(n.doc, sink) })))
    versions = await Promise.all(versions.map(async (v) => ({ ...v, doc: await externalizeDoc(v.doc, sink) })))
    assets = [...assets, ...sink.values()]
    const items = [
      ...assets.map((a) => ({ store: 'assets' as const, value: a })),
      ...notes.map((n) => ({ store: 'notes' as const, value: n })),
      ...versions.map((v) => ({ store: 'versions' as const, value: v })),
      { store: 'meta' as const, value: folders, key: 'folders' },
    ]
    for (let i = 0; i < items.length; i += 200) await db.putMany(items.slice(i, i + 200))
    await this.load()
  }
}

export function isEmptyDoc(d: JSONContent | undefined): boolean {
  if (!d || !d.content || !d.content.length) return true
  return d.content.length === 1 && d.content[0].type === 'paragraph' && !d.content[0].content?.length
}

/** Version créée pour SAUVER un contenu (jamais purgée avant un an). */
export function isRescue(v: Version): boolean {
  return /^(Conflit|Copie en conflit|Avant restauration|Depuis une sauvegarde|Modifiée sur un autre appareil|Journal de secours)/.test(v.why ?? '')
}
