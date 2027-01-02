/**
 * Les notes en mémoire + leur enregistrement.
 *
 * Garanties anti-perte (chacune a son test dans tests/store.test.ts) :
 *  1. Une modification n'est marquée « enregistrée » que lorsque IndexedDB a confirmé l'écriture.
 *  2. Si l'écriture échoue, la note reste « sale » en mémoire, l'erreur est affichée, et elle n'est
 *     JAMAIS écrasée par une copie plus ancienne relue depuis la base.
 *  3. Avant la première modification d'une note (puis toutes les 5 min), une version est photographiée.
 *  4. À la fermeture de l'onglet, ce qui n'a pas pu être écrit part dans un journal de secours
 *     (localStorage), rejoué au prochain démarrage. Coffre ouvert, ce journal est chiffré, SANS attendre
 *     (le navigateur n'attend pas une opération asynchrone pendant la fermeture). Pas de journal à chaque
 *     frappe (trop lourd) : en dehors de la fermeture, l'enregistrement suit la frappe de près (SAVE_DELAY).
 *  6. Stockage plein (`paused`) : rien n'est tenté, tout reste en mémoire et dans le journal, et
 *     s'enregistre dès que la place revient.
 *  5. Le texte écrit ne contient jamais de gros fichier : images, vidéos, PDF et fonds de dessins
 *     partent dans le magasin de fichiers DANS LA MÊME TRANSACTION que la note (jamais de référence
 *     vers un fichier non écrit).
 */
import type { JSONContent } from '@tiptap/core'
import * as db from './db'
import { CorruptError } from '../crypto/envelope'
import { EMPTY_DOC, uid, type Note, type Version } from '../model'
import { externalizeDoc, type Sink } from './externalize'
import { LOG_KEY, record, type FolderLog } from './folder-log'
import { freeT, isRescue, versionsToDrop } from './versions'
import { addPurge } from './purges'
import { forgetTrimmed } from './trimmed'

export { isRescue }

export type SaveState = { kind: 'idle' | 'saving' | 'saved' } | { kind: 'error'; message: string; ids: string[] }

/** Délai d'enregistrement après la dernière modification (court : une fermeture brutale perd au plus ça)… */
export const SAVE_DELAY = 250
/** … et au plus tard après ce temps, même si la frappe ne s'arrête jamais. */
export const SAVE_MAX_WAIT = 1500
const SNAP_EVERY = 5 * 60_000
const JOURNAL_KEY = 'trame-journal'
const JOURNAL_ENC = 'trame-journal-enc'
/** Journal illisible ici (autre coffre, abîmé) : mis de côté sous cette clé, JAMAIS effacé. */
export const JOURNAL_ORPHAN = 'trame-journal-orphelin'
const META_FIELDS = ['folder', 'trashed', 'pinned'] as const
type Meta = Pick<Note, (typeof META_FIELDS)[number]>
/** Repris d'ailleurs seulement si rien n'y a été touché ici depuis la dernière lecture (voir `touched`). */
const TEXT_FIELDS = ['title', 'doc', 'tplFolder', 'tplTitle', 'origin', 'parts', 'imported', 'legacyId'] as const
type Taken = Partial<Meta & Pick<Note, (typeof TEXT_FIELDS)[number]>>

/** Chiffre le journal de secours (fourni par le coffre une fois ouvert). */
export interface TextCrypt {
  sealText(s: string): Promise<string>
  openText(s: string): Promise<string>
  /** Chiffrement sans attendre (fermeture de l'onglet), si disponible ; null = coffre fermé. */
  sealTextSync?(s: string): string | null
}

type Listener = () => void

/** Modification envoyée par une fenêtre séparée : les champs changés, ou la note entière si elle est nouvelle. */
export interface SaveMsg { id: string; full?: Note; patch?: Partial<Omit<Note, 'id'>>; seen?: string }
/** La note modifiée n'existe plus dans la fenêtre principale : à renvoyer en entier (jamais perdue). */
export const GONE = 'Note supprimée entre-temps'

export class NoteStore {
  notes = new Map<string, Note>()
  /** notes illisibles, laissées telles quelles dans la base (identifiants) */
  damaged: string[] = []
  folders: string[] = []
  state: SaveState = { kind: 'idle' }
  crypt: TextCrypt | null = null

  protected dirty = new Set<string>()
  /** compteur de modifications par note (plus fiable que l'heure : deux frappes peuvent tomber la même milliseconde) */
  protected rev = new Map<string, number>()
  protected failed = new Map<string, string>()
  private timer: ReturnType<typeof setTimeout> | null = null
  /** Début de la série de modifications pas encore enregistrée (attente bornée à SAVE_MAX_WAIT). */
  private waitingSince = 0
  /** Contenu actuel du journal de secours (pour le réécrire d'un coup, sans le relire, à la fermeture). */
  private journalCopy: Record<string, Note> = {}
  /** Stockage plein : aucune écriture n'est tentée (tout reste en mémoire et dans le journal). */
  paused: () => boolean = () => false
  private writing: Promise<void> = Promise.resolve()
  protected lastSnap = new Map<string, number>()
  /**
   * `updated` de chaque note telle que la base la contenait au dernier chargement / enregistrement d'ici.
   * Si la base a changé entre-temps (la synchro a apporté une version d'un autre appareil pendant qu'on
   * tapait), cette version est versée dans l'historique avant d'être recouverte : jamais perdue.
   */
  protected known = new Map<string, string>()
  /** Dossier, corbeille, épingle tels que la base les avait à ce moment-là (pour garder ceux changés ailleurs). */
  private knownMeta = new Map<string, Meta>()
  /**
   * Ce qui a été changé ici, note par note, depuis cette lecture : le reste, s'il a changé ailleurs, est repris de là-bas
   * (0.3.22 : un titre venu d'un autre appareil pendant la frappe du texte était recouvert par l'ancien). Absent : on ne sait pas.
   */
  private touched = new Map<string, Set<string>>()
  private touch(id: string, keys: string[]) { const t = this.touched.get(id) ?? new Set(); keys.forEach((k) => t.add(k)); this.touched.set(id, t) }
  /** Titre ou texte repris d'un autre appareil au moment d'enregistrer (l'interface redessine la note si elle est ouverte). */
  onTaken: ((id: string, fields: string[]) => void) | null = null
  /** Ce qu'on tapait a remplacé un texte arrivé d'un autre appareil (gardé dans la version `t`). */
  onReplaced: ((id: string, t: number) => void) | null = null
  /** Note en cours de frappe, pas encore copiée dans la mémoire (fourni par l'interface) : jamais rechargée. */
  isEditing: (id: string) => boolean = () => false
  /** Document que cette version de Trame ne sait pas lire (fourni par l'éditeur). */
  unreadable: ((doc: JSONContent) => boolean) | null = null
  /** Appelé quand un journal de secours illisible a été mis de côté (l'interface le signale). */
  onOrphan: (() => void) | null = null
  /**
   * Onglet en lecture seule (un autre onglet de Trame écrit) : ce magasin n'écrit RIEN, ni note, ni dossier,
   * ni journal de secours. Sinon il enregistrerait sa copie périmée par-dessus le travail de l'autre onglet.
   */
  readOnly = false
  /** Appelé quand une modification est refusée parce que l'onglet est en lecture seule. */
  onReadOnly: (() => void) | null = null
  private refuse(): boolean {
    if (!this.readOnly) return false
    this.onReadOnly?.()
    return true
  }
  private assertWritable() {
    if (this.refuse()) throw new Error('Lecture seule : Trame est ouverte dans un autre onglet')
  }
  /** Journal chiffré gardé prêt, pour l'écrire SANS attendre à la fermeture (le chiffrement est asynchrone). */
  private prepared: string | null = null
  private preparing = false
  private prepareAgain = false
  private listeners = new Set<Listener>()
  private stateListeners = new Set<Listener>()

  onChange(f: Listener) { this.listeners.add(f); return () => this.listeners.delete(f) }
  onState(f: Listener) { this.stateListeners.add(f); return () => this.stateListeners.delete(f) }
  protected emit() { this.listeners.forEach((f) => f()) }
  protected setState(s: SaveState) { this.state = s; this.stateListeners.forEach((f) => f()) }

  async load() {
    // 0.3.20 : une note illisible n'empêche plus d'ouvrir les autres ; elle reste telle quelle dans la base
    const { all, bad } = await db.getAllReadable<Note>('notes')
    this.damaged = bad.map(String)
    const fresh = new Map(all.map((n) => [n.id, n]))
    // garantie 2 : une note non enregistrée garde sa version mémoire, de même que la note en cours de frappe
    // (pas encore copiée dans la mémoire) : ni remplacée ni marquée « vue » ; son enregistrement verra que
    // la base a changé et versera l'autre version dans l'historique (comme reload)
    const keep = (id: string) => this.dirty.has(id) || this.isEditing(id)
    for (const [id, m] of this.notes) if (keep(id)) fresh.set(id, m)
    for (const n of all) if (!keep(n.id)) this.see(n)
    this.notes = fresh
    this.folders = (await this.readFolders()) ?? ['Général']
    // le journal de secours appartient à l'onglet qui écrit : l'onglet en lecture seule ne le rejoue pas
    if (!this.readOnly) await this.replayJournal()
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
      this.folders = (await this.readFolders()) ?? ['Général']
      changed = true
    }
    for (const id of want) {
      // garantie 2, et note en cours de frappe : elle n'est ni remplacée ni marquée « vue ». Son
      // enregistrement verra que la base a changé et versera l'autre version dans l'historique.
      if (this.dirty.has(id) || this.isEditing(id)) continue
      let n: Note | undefined
      try { n = await db.get<Note>('notes', id) } catch (e) {
        // illisible : jamais prise pour une note supprimée
        if (!(e instanceof CorruptError)) throw e
        if (!this.damaged.includes(id)) this.damaged.push(id)
        changed = true
        continue
      }
      this.damaged = this.damaged.filter((x) => x !== id)
      if (this.dirty.has(id) || this.isEditing(id)) continue // modifiée pendant la lecture
      const had = this.notes.get(id)
      // venue d'ailleurs : la prochaine modification faite ici en garde d'abord une photo, sans attendre 5 min
      if (n && had && stampOf(had) !== stampOf(n)) this.lastSnap.delete(id)
      if (n) { this.notes.set(id, n); this.see(n) }
      else { this.notes.delete(id); this.known.delete(id); this.knownMeta.delete(id) }
      changed = true
    }
    if (changed) this.emit()
  }

  /** Liste des dossiers rangée ; si elle est illisible, refaite avec les dossiers des notes. */
  private async readFolders(): Promise<string[] | undefined> {
    try { return await db.get<string[]>('meta', 'folders') } catch (e) {
      if (!(e instanceof CorruptError)) throw e
      console.warn('Trame : liste des dossiers illisible, refaite avec ceux des notes', e)
      const list = [...new Set(['Général', ...[...this.notes.values()].map((n) => n.folder)])]
      if (!this.readOnly) await db.put('meta', list, 'folders')
      return list
    }
  }

  protected see(n: Note, clean = true) {
    if (clean) this.touched.delete(n.id)
    this.known.set(n.id, stampOf(n))
    this.knownMeta.set(n.id, { folder: n.folder, trashed: n.trashed, pinned: n.pinned })
  }

  get active(): Note[] { return [...this.notes.values()].filter((n) => !n.trashed) }
  get trash(): Note[] { return [...this.notes.values()].filter((n) => n.trashed) }
  get(id: string) { return this.notes.get(id) }
  isDirty(id?: string) { return id ? this.dirty.has(id) : this.dirty.size > 0 }

  /** Crée la note tout de suite en mémoire (utilisable immédiatement) ; l'écriture suit. */
  create(folder: string, title = '', doc: JSONContent = EMPTY_DOC): Note {
    this.assertWritable()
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
    if (this.refuse()) return
    if (patch.doc && isEmptyDoc(patch.doc) && !isEmptyDoc(n.doc) && this.unreadable?.(n.doc)) {
      // garde-fou : une note venue d'une version plus récente de Trame n'est jamais remplacée par un texte vide
      console.warn('Trame : document vide refusé par-dessus une note illisible ici', id)
      patch = { ...patch }
      delete patch.doc
      if (!Object.keys(patch).length) return
    }
    // seuls les champs qui changent vraiment comptent : rien de changé = rien d'écrit (ni date, ni version,
    // ni synchro). Sinon une simple ouverture rendrait la note « plus récente » qu'une modif faite ailleurs.
    patch = unchanged(n, patch)
    if (!Object.keys(patch).length) return
    const last = this.lastSnap.get(id)
    if (last === undefined || Date.now() - last > SNAP_EVERY) {
      // garantie 3 : photo de l'état AVANT cette modification (une note encore vide n'a rien à garder)
      this.lastSnap.set(id, Date.now())
      if (!isEmptyDoc(n.doc) || n.title) this.pendingSnaps.set(id, { noteId: id, t: Date.now(), title: n.title, doc: n.doc, why: 'Avant modification' })
    }
    // l'heure d'une note ne recule jamais (horloge en retard ici, version venue d'un appareil en avance) :
    // une modification faite après avoir vu une version est toujours « plus récente » qu'elle
    Object.assign(n, patch, { updated: Math.max(Date.now(), n.updated + 1) })
    this.touch(id, Object.keys(patch))
    this.rev.set(id, (this.rev.get(id) ?? 0) + 1)
    this.dirty.add(id)
    this.schedule()
    this.prepareJournal()
    if ('title' in patch || 'folder' in patch || 'pinned' in patch || 'trashed' in patch) this.emit()
  }

  /**
   * Range des notes dans d'autres dossiers SANS les modifier : ni photo « Avant modification » (le texte ne
   * change pas), ni nouvelle date « modifiée » (l'ordre « Reprendre » reste celui du travail). `moved` change,
   * ce qui suffit à la synchro (nouvelle enveloppe, fusion partie par partie) et aux autres onglets.
   * Une seule écriture pour toutes les notes, un seul rafraîchissement. Rend les notes vraiment déplacées.
   */
  async move(moves: { id: string; folder: string; title?: string }[]): Promise<string[]> {
    if (this.refuse()) return []
    const done: string[] = []
    for (const m of moves) {
      const n = this.notes.get(m.id)
      if (!n || (n.folder === m.folder && (m.title === undefined || m.title === n.title))) continue
      if (n.folder !== m.folder) { n.folder = m.folder; this.touch(m.id, ['folder']) }
      if (m.title !== undefined && m.title !== n.title) { n.title = m.title; this.touch(m.id, ['title']) }
      n.moved = Math.max(Date.now(), (n.moved ?? 0) + 1)
      this.rev.set(m.id, (this.rev.get(m.id) ?? 0) + 1)
      this.dirty.add(m.id)
      done.push(m.id)
    }
    if (!done.length) return done
    this.prepareJournal()
    this.emit()
    await this.flush()
    return done
  }

  protected pendingSnaps = new Map<string, Version>()
  /**
   * Nombre d'écritures réellement faites dans la base (notes ou versions). La synchro ne repart qu'après
   * une vraie écriture : un enregistrement sans rien à écrire ne la relance pas.
   */
  writes = 0

  private schedule() {
    if (this.timer) clearTimeout(this.timer)
    const now = Date.now()
    if (!this.waitingSince) this.waitingSince = now
    const wait = Math.max(0, Math.min(SAVE_DELAY, this.waitingSince + SAVE_MAX_WAIT - now))
    this.timer = setTimeout(() => void this.flush(), wait)
  }

  /** Notes et versions en mémoire (pas forcément écrites) : leurs fichiers joints ne doivent pas être effacés. */
  memoryDocs(): unknown[] {
    return [...[...this.notes.values()].map((n) => n.doc), ...[...this.pendingSnaps.values()].map((v) => v.doc)]
  }

  /** Écrit tout ce qui est en attente. Résout quand c'est confirmé ; ne rejette jamais (l'état dit l'erreur). */
  flush(): Promise<void> {
    if (this.timer) { clearTimeout(this.timer); this.timer = null }
    this.waitingSince = 0
    this.writing = this.writing.then(() => this.writeDirty())
    return this.writing
  }

  protected async writeDirty() {
    if (this.readOnly) return
    // photos vides (note neuve sans titre) : rien à garder, elles ne doivent pas rester en attente
    for (const [id, v] of this.pendingSnaps) if (isEmptyDoc(v.doc) && !v.title) this.pendingSnaps.delete(id)
    if (!this.dirty.size && !this.pendingSnaps.size) return
    if (this.paused()) {
      // garantie 6 : stockage plein, on ne tente rien (l'échec serait sûr) ; le journal garde tout
      await this.writeJournal()
      this.setState({ kind: 'error', message: 'Stockage plein', ids: [...this.dirty] })
      return
    }
    const ids = [...this.dirty]
    const taken = [...this.pendingSnaps.values()]
    const snaps = [...taken]
    // copie figée de ce qu'on écrit : si l'utilisateur tape pendant l'écriture, la note restera sale
    const copies = ids.map((id) => structuredClone(this.notes.get(id))).filter(Boolean) as Note[]
    const stamp = new Map(copies.map((c) => [c.id, this.rev.get(c.id) ?? 0]))
    const touched = new Map(copies.map((c) => [c.id, new Set(this.touched.get(c.id))]))
    this.setState({ kind: 'saving' })
    try {
      // garantie 5 : fichiers intégrés → magasin de fichiers, écrits avec la note
      const sink: Sink = new Map()
      for (const c of copies) c.doc = await externalizeDoc(c.doc, sink)
      for (const v of snaps) v.doc = await externalizeDoc(v.doc, sink)
      // une version arrivée d'ailleurs pendant la frappe (base changée depuis notre dernière lecture) → historique
      const fromThere = new Map<string, Taken>(), replaced: [string, number][] = []
      for (const c of copies) {
        const k = this.known.get(c.id)
        if (k === undefined) continue
        const there = await db.get<Note>('notes', c.id).catch(() => undefined)
        if (!there || stampOf(there) === k) continue
        // la nôtre est écrite APRÈS avoir vu celle-là : toujours plus récente, même avec une horloge en
        // retard ici (sinon l'autre appareil la croit plus ancienne et les deux se renvoient leur version)
        c.updated = Math.max(c.updated, there.updated + 1)
        if (there.moved !== undefined) c.moved = Math.max(c.moved ?? 0, there.moved)
        // dossier, corbeille, épingle changés ailleurs et pas ici : on garde ceux d'ailleurs
        const base = this.knownMeta.get(c.id), meta: Taken = {}
        if (base) for (const f of META_FIELDS) if (c[f] === base[f] && there[f] !== base[f]) Object.assign(meta, { [f]: there[f] })
        const mine = touched.get(c.id)!
        if (mine.size) for (const f of TEXT_FIELDS) if (!mine.has(f) && !sameJSON(there[f], c[f])) Object.assign(meta, { [f]: there[f] })
        Object.assign(c, meta)
        fromThere.set(c.id, meta)
        if (there.title !== c.title || JSON.stringify(there.doc) !== JSON.stringify(c.doc)) {
          const t = await freeT(c.id, there.updated, snaps.filter((v) => v.noteId === c.id).map((v) => v.t))
          snaps.push({ noteId: c.id, t, saved: Date.now(), title: there.title, doc: there.doc, why: 'Modifiée sur un autre appareil pendant que tu tapais' })
          replaced.push([c.id, t])
        }
      }
      await db.putMany([
        ...[...sink.values()].map((a) => ({ store: 'assets' as const, value: a })),
        ...copies.map((n) => ({ store: 'notes' as const, value: n })),
        ...snaps.map((v) => ({ store: 'versions' as const, value: v })),
      ])
      // la mémoire suit la version allégée, si rien n'a bougé pendant l'écriture
      let metaChanged = false
      const redraw: [string, string[]][] = []
      for (const c of copies) {
        const m = this.notes.get(c.id)
        if (!m) continue
        if ((this.rev.get(c.id) ?? 0) === stamp.get(c.id) && m.doc !== c.doc) m.doc = c.doc
        if (c.updated > m.updated) m.updated = c.updated // l'heure ne recule jamais
        if (c.moved !== undefined && c.moved > (m.moved ?? 0)) m.moved = c.moved
        const meta = fromThere.get(c.id), base = this.knownMeta.get(c.id)
        for (const f of META_FIELDS) if (meta && f in meta && base && m[f] === base[f]) { Object.assign(m, { [f]: meta[f] }); metaChanged = true }
        // titre, texte : sauf s'ils viennent d'être touchés ici pendant l'écriture
        const got = TEXT_FIELDS.filter((f) => meta && f in meta && ((this.rev.get(c.id) ?? 0) === stamp.get(c.id) || !this.touched.get(c.id)?.has(f)))
        if (got.length) {
          for (const f of got) Object.assign(m, { [f]: meta![f] })
          this.lastSnap.delete(c.id) // la prochaine modification d'ici en garde d'abord une photo
          redraw.push([c.id, got]); metaChanged = true
        }
      }
      // seulement les photos écrites (une photo prise pendant l'écriture attend la suivante)
      for (const v of taken) if (this.pendingSnaps.get(v.noteId) === v) this.pendingSnaps.delete(v.noteId)
      this.writes++
      for (const c of copies) {
        this.see(c, (this.rev.get(c.id) ?? 0) === stamp.get(c.id))
        this.failed.delete(c.id)
        if ((this.rev.get(c.id) ?? 0) === stamp.get(c.id)) this.dirty.delete(c.id)
      }
      if (metaChanged) this.emit()
      for (const [id, f] of redraw) this.onTaken?.(id, f)
      for (const r of replaced) this.onReplaced?.(...r)
      // seulement ce qui est vraiment écrit : une note retapée pendant l'écriture reste dans le journal
      // (sinon, page tuée juste après, la dernière frappe serait perdue)
      await this.clearJournal(copies.map((c) => c.id).filter((id) => !this.dirty.has(id)))
      if (this.dirty.size) this.prepareJournal(); else this.prepared = null
      // ménage en arrière-plan : coffre verrouillé entre-temps, il sera refait au prochain enregistrement
      if (snaps.length) this.prune(snaps.map((s) => s.noteId)).catch((e) => console.warn('Trame : ménage de l’historique', e))
      this.setState(this.failed.size ? this.errorState() : { kind: 'saved' })
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      ids.forEach((id) => this.failed.set(id, msg))
      await this.writeJournal()
      this.setState(this.errorState())
    }
  }

  protected errorState(): SaveState {
    return { kind: 'error', message: [...this.failed.values()][0] ?? 'Erreur', ids: [...this.failed.keys()] }
  }

  // ---------- journal de secours (garantie 4) ----------
  /**
   * Lit le journal. Un journal illisible ici (venu d'un autre coffre, ou abîmé) n'est jamais réécrit ni
   * effacé : il est d'abord mis de côté sous `trame-journal-orphelin` et signalé. Si on ne peut pas le
   * mettre de côté (stockage plein), on lève une erreur : personne ne réécrit alors le journal.
   */
  private async readJournal(): Promise<Record<string, Note>> {
    const j: Record<string, Note> = {}
    const plain = localStorage.getItem(JOURNAL_KEY)
    if (plain) {
      try { Object.assign(j, JSON.parse(plain)) } catch { this.keepOrphan(JOURNAL_KEY, plain) }
    }
    const enc = localStorage.getItem(JOURNAL_ENC)
    if (enc && this.crypt) {
      let text: string | null = null
      try { text = await this.crypt.openText(enc) } catch { /* autre coffre ou abîmé : mis de côté juste après */ }
      if (text === null) this.keepOrphan(JOURNAL_ENC, enc)
      else {
        try { Object.assign(j, JSON.parse(text)) } catch { this.keepOrphan(JOURNAL_ENC, enc) }
      }
    }
    this.journalCopy = { ...j }
    return j
  }
  /** Déplace un journal illisible sous une clé à lui (jamais écrasée), puis le retire de sa clé d'origine. */
  private keepOrphan(from: string, raw: string) {
    if (localStorage.getItem(from) !== raw) return // déjà déplacé (lecture concurrente)
    let k = JOURNAL_ORPHAN
    for (let i = 2; localStorage.getItem(k) !== null && localStorage.getItem(k) !== raw; i++) k = `${JOURNAL_ORPHAN}-${i}`
    localStorage.setItem(k, raw) // lève si le stockage est plein : le journal reste alors où il est
    localStorage.removeItem(from)
    console.warn('Trame : journal de secours illisible mis de côté sous', k)
    this.onOrphan?.()
  }
  /** Clés des journaux illisibles mis de côté. */
  orphanJournals(): string[] {
    const out: string[] = []
    for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k?.startsWith(JOURNAL_ORPHAN)) out.push(k) }
    return out.sort()
  }
  private async saveJournal(j: Record<string, Note>) {
    this.journalCopy = { ...j }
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
  /** Le journal actuel + les notes non enregistrées. */
  private async journalWithDirty(): Promise<Record<string, Note>> {
    const j = await this.readJournal()
    for (const id of this.dirty) { const n = this.notes.get(id); if (n) j[id] = n }
    return j
  }
  /** Rend une promesse : coffre ouvert, le chiffrement est asynchrone. */
  async writeJournal(): Promise<boolean> {
    if (!this.dirty.size || this.readOnly) return true
    try {
      await this.saveJournal(await this.journalWithDirty())
      return true
    } catch { return false /* localStorage plein : l'alerte d'erreur reste affichée */ }
  }
  /**
   * Coffre ouvert : prépare (chiffre) le journal à l'avance après chaque modification, pour que
   * writeJournalNow() puisse l'écrire d'un coup à la fermeture, sans attendre.
   */
  private prepareJournal() {
    if (!this.crypt) return // en clair, l'écriture est immédiate de toute façon
    if (this.crypt.sealTextSync) return // chiffrement sans attendre à la fermeture : rien à préparer
    if (this.preparing) { this.prepareAgain = true; return }
    this.preparing = true
    void (async () => {
      try {
        do {
          this.prepareAgain = false
          const crypt = this.crypt
          const j = this.dirty.size && crypt ? await this.journalWithDirty() : {}
          this.prepared = crypt && Object.keys(j).length ? await crypt.sealText(JSON.stringify(j)) : null
        } while (this.prepareAgain)
      } catch (e) { console.warn('Trame : préparation du journal de secours', e) }
      finally { this.preparing = false }
    })()
  }
  /**
   * Fermeture / mise en arrière-plan : écrit le journal TOUT DE SUITE (synchrone). Coffre ouvert, c'est la
   * dernière version chiffrée préparée (les toutes dernières millisecondes de frappe peuvent manquer ;
   * writeJournal(), lancée juste après, les ajoute si la page vit encore).
   */
  writeJournalNow(): boolean {
    if (!this.dirty.size || this.readOnly) return true
    try {
      if (!this.crypt) {
        let j: Record<string, Note> = {}
        try { j = JSON.parse(localStorage.getItem(JOURNAL_KEY) || '{}') } catch { return false /* illisible : writeJournal le met de côté */ }
        for (const id of this.dirty) { const n = this.notes.get(id); if (n) j[id] = n }
        localStorage.setItem(JOURNAL_KEY, JSON.stringify(j))
      } else {
        const j: Record<string, Note> = { ...this.journalCopy }
        for (const id of this.dirty) { const n = this.notes.get(id); if (n) j[id] = n }
        const sealed = this.crypt.sealTextSync?.(JSON.stringify(j))
        if (sealed) { localStorage.setItem(JOURNAL_ENC, sealed); localStorage.removeItem(JOURNAL_KEY) }
        else if (this.prepared) localStorage.setItem(JOURNAL_ENC, this.prepared)
        else return false
      }
      return true
    } catch { return false }
  }
  /** Retire du journal ces notes (enregistrées). */
  private async clearJournal(ids: string[]) {
    try {
      if (!localStorage.getItem(JOURNAL_KEY) && !localStorage.getItem(JOURNAL_ENC)) return
      const j = await this.readJournal()
      ids.forEach((id) => delete j[id])
      await this.saveJournal(j)
    } catch (e) { console.warn('Trame : nettoyage du journal de secours', e) /* il reste : rejoué sans dommage */ }
  }
  /**
   * Au démarrage : chaque note du journal revient en mémoire (plus récente que la base) ou rejoint
   * l'historique (plus ancienne). Une note ne quitte le journal que lorsqu'elle est écrite ; si une
   * écriture échoue, le journal est gardé et l'erreur affichée.
   */
  protected async replayJournal() {
    let j: Record<string, Note>
    try { j = await this.readJournal() } catch (e) { console.warn('Trame : journal de secours illisible', e); return }
    let k = 0
    const done: string[] = [], failed: string[] = []
    for (const n of Object.values(j)) {
      const cur = this.notes.get(n.id)
      if (!cur || n.updated >= cur.updated) {
        // la base peut contenir une version arrivée d'ailleurs juste avant la fermeture (synchro, autre onglet) :
        // load() l'a déjà « vue », l'enregistrement ne la verserait pas dans l'historique → copie gardée ici,
        // écrite avec la note (même transaction). Même texte : rien à garder.
        if (cur && (JSON.stringify(n.doc) !== JSON.stringify(cur.doc) || n.title !== cur.title) && (!isEmptyDoc(cur.doc) || cur.title)) {
          const v: Version = { noteId: n.id, t: await freeT(n.id, cur.updated), saved: Date.now(), title: cur.title, doc: cur.doc, why: 'Journal de secours : version remplacée au redémarrage' }
          if (!this.pendingSnaps.has(n.id)) this.pendingSnaps.set(n.id, v)
          else {
            try { await db.put('versions', v) } catch (e) {
              // copie impossible : on ne remplace pas la base ; le journal est gardé et rejoué au prochain lancement
              console.warn('Trame : copie avant le journal de secours non écrite', e)
              failed.push(n.id)
              continue
            }
          }
        }
        this.notes.set(n.id, n); this.dirty.add(n.id); k++
      }
      else if (JSON.stringify(n.doc) !== JSON.stringify(cur.doc) || n.title !== cur.title) {
        // journal plus ancien que la base : rien n'est jeté, il rejoint l'historique de la note
        try {
          const v: Version = { noteId: n.id, t: await freeT(n.id, n.updated), saved: Date.now(), title: n.title, doc: n.doc, why: 'Journal de secours (plus ancien que la note)' }
          await db.put('versions', v)
          done.push(n.id)
        } catch (e) {
          console.warn('Trame : version du journal de secours non écrite', e)
          failed.push(n.id)
        }
      } else done.push(n.id) // identique à la base : rien à faire
    }
    if (done.length) await this.clearJournal(done)
    if (failed.length) {
      failed.forEach((id) => this.failed.set(id, 'Journal de secours : une version n’a pas pu être écrite (le journal est gardé)'))
      this.setState(this.errorState())
    }
    if (k) await this.flush()
  }

  /**
   * 0.3.12 : modification faite dans une fenêtre séparée (voir solo.ts). Cette fenêtre-ci est la seule à écrire :
   * elle applique, enregistre, et rend la note telle qu'elle est rangée. Lève une erreur si l'enregistrement a
   * échoué (l'autre fenêtre garde alors son texte et réessaie). `seen` : version de la note que l'autre fenêtre
   * avait sous les yeux ; si celle d'ici a changé depuis, son texte rejoint l'historique avant d'être remplacé.
   */
  async receive(m: SaveMsg): Promise<Note> {
    this.assertWritable()
    if (this.paused()) throw new Error('Stockage plein')
    const cur = this.notes.get(m.id)
    if (!cur) {
      if (!m.full) throw new Error(GONE)
      this.notes.set(m.id, m.full)
      this.dirty.add(m.id)
      this.emit()
    } else {
      const { id: _id, created: _c, updated: _u, moved, ...patch } = m.full ?? { ...m.patch, id: m.id }
      if (patch.doc && m.seen !== stampOf(cur) && !isEmptyDoc(cur.doc) && !sameJSON(cur.doc, patch.doc)) {
        await db.put('versions', { noteId: m.id, t: await freeT(m.id, cur.updated), saved: Date.now(), title: cur.title, doc: cur.doc, why: 'Modifiée ailleurs pendant que tu tapais' } satisfies Version)
      }
      // rangement seul (dossier) : ni version, ni nouvelle date, comme move()
      if (moved !== undefined && patch.folder !== undefined && Object.keys(patch).length === 1) await this.move([{ id: m.id, folder: patch.folder }])
      else this.update(m.id, patch)
    }
    await this.flush()
    const err = this.failed.get(m.id)
    if (err) throw new Error(err)
    const n = this.notes.get(m.id)
    if (!n) throw new Error(GONE)
    return { ...n }
  }

  /** Suppression définitive (depuis la corbeille) : la note et ses versions. */
  async purge(id: string) {
    this.assertWritable()
    await this.flush()
    const vs = await this.versions(id)
    await addPurge(id) // avant d'effacer : la synchro saura que c'est voulu
    await db.del('versions', vs.map((v) => [v.noteId, v.t]))
    // ses versions retirées d'ici seulement partent aussi du stockage synchronisé
    await forgetTrimmed(id)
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
    if (this.refuse()) return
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
    this.assertWritable()
    const n = this.notes.get(noteId)
    if (!n) return
    await this.flush()
    const sink: Sink = new Map()
    const doc = await externalizeDoc(n.doc, sink)
    await db.putMany([
      ...[...sink.values()].map((a) => ({ store: 'assets' as const, value: a })),
      { store: 'versions', value: { noteId, t: Date.now(), title: n.title, doc, why } satisfies Version },
    ])
    this.lastSnap.set(noteId, Date.now()) // cette version vaut « Avant modification » : pas une seconde, identique
  }

  async restore(v: Version) {
    this.assertWritable()
    await this.snapshot(v.noteId, 'Avant restauration')
    this.update(v.noteId, { title: v.title, doc: structuredClone(v.doc) })
    this.lastSnap.set(v.noteId, Date.now())
    await this.flush()
    this.emit()
  }

  /** Éclaircit l'historique de ces notes (règle : voir versionsToDrop dans versions.ts). */
  private async prune(ids: string[]) {
    for (const id of new Set(ids)) {
      const drop = versionsToDrop(await this.versions(id)).map((v) => [v.noteId, v.t])
      if (drop.length) await db.del('versions', drop).catch((e) => console.warn('Trame : ménage de l’historique', e))
    }
  }

  // ---------- import en masse (migration) ----------
  async importMany(notes: Note[], versions: Version[], folders: string[], assets: unknown[] = []) {
    this.assertWritable()
    const sink: Sink = new Map()
    notes = await Promise.all(notes.map(async (n) => ({ ...n, doc: await externalizeDoc(n.doc, sink) })))
    versions = await Promise.all(versions.map(async (v) => ({ ...v, doc: await externalizeDoc(v.doc, sink) })))
    assets = [...assets, ...sink.values()]
    // réunie avec la liste de la base : les dossiers créés ici (même vides) ne disparaissent pas
    const stored = (await db.get<string[]>('meta', 'folders')) ?? this.folders
    folders = [...new Set([...stored, ...folders])]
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

/** Repère de version d'une note (modification du texte ET rangement discret). */
export const stampOf = (n: Note) => `${n.updated}:${n.moved ?? 0}`

export function isEmptyDoc(d: JSONContent | undefined): boolean {
  if (!d || !d.content || !d.content.length) return true
  return d.content.length === 1 && d.content[0].type === 'paragraph' && !d.content[0].content?.length
}

/** Le patch sans les champs déjà identiques dans la note (le texte comparé en profondeur). */
export function unchanged(n: Note, patch: Partial<Omit<Note, 'id'>>): Partial<Omit<Note, 'id'>> {
  const out: Partial<Omit<Note, 'id'>> = {}
  for (const [k, v] of Object.entries(patch) as [keyof Omit<Note, 'id'>, unknown][]) {
    const cur = n[k]
    const same = k === 'doc' ? sameJSON(cur, v) : cur === v
    if (!same) (out as Record<string, unknown>)[k] = v
  }
  return out
}

/** Égalité profonde de deux valeurs JSON (l'ordre des clés d'un objet ne compte pas). */
export function sameJSON(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  if (Array.isArray(a)) {
    const B = b as unknown[]
    return a.length === B.length && a.every((x, i) => sameJSON(x, B[i]))
  }
  const A = a as Record<string, unknown>, B = b as Record<string, unknown>
  const ka = Object.keys(A).filter((k) => A[k] !== undefined), kb = Object.keys(B).filter((k) => B[k] !== undefined)
  return ka.length === kb.length && ka.every((k) => Object.prototype.hasOwnProperty.call(B, k) && sameJSON(A[k], B[k]))
}
