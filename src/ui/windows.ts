/**
 * Fenêtres séparées (0.3.12), côté fenêtre principale : une note de la liste s'ouvre dans sa propre fenêtre.
 *
 * - Une note n'est ouverte qu'à UN endroit : la redemander ramène sa fenêtre devant.
 * - Cette fenêtre-ci reste la seule à écrire (coffre, synchro, partages) : les autres lui envoient leurs
 *   modifications et attendent sa confirmation (solo-store.ts). Elle vit donc tant qu'une note est ouverte à
 *   part ; « fermer » la cache (platform/desktop.ts).
 * - La clé du coffre, non extractible, n'est prêtée qu'à une fenêtre que l'exe a vraiment ouverte.
 * - Rien n'est retenu d'un lancement à l'autre : les fenêtres reviennent après un verrouillage, jamais au
 *   lancement suivant de Trame.
 */
import type { App } from './app'
import { toast } from './dom'
import { currentKey, onOtherTabWrite } from '../store/db'
import type { SaveMsg } from '../store/notes'
import { hideMain, windowHost, type WindowHost } from '../platform/windows'
import { HIDE_AGAIN, SIZE_KEY, WINDOWS_CHANNEL, type ToMain, type ToSolo } from './solo-state'
import { appCommands } from './commands'
import { openShare } from '../share/ui'
import { lockNow } from './lock'

/** Temps laissé à une fenêtre pour enregistrer (dessin ouvert compris) avant un verrouillage ou une fermeture. */
const COMMIT_MS = 8000



export class Windows {
  private open = new Set<string>()
  private ch = new BroadcastChannel(WINDOWS_CHANNEL)
  private host: WindowHost = windowHost()
  private waiting = new Map<string, () => void>()
  private listTimer: ReturnType<typeof setTimeout> | null = null
  private n = 0
  /** notes chargées : avant, aucune demande des autres fenêtres n'est servie */
  private loaded = false

  constructor(private app: App) {}

  has(id: string) { return this.open.has(id) }
  get size() { return this.open.size }

  /** Coffre ouvert : retrouve les fenêtres restées là pendant le verrouillage, et leur dit que tout est prêt. */
  async start() {
    this.ch.onmessage = (e) => void this.on(e.data as ToMain)
    this.host.onClosed((id) => this.closed(id))
    for (const id of await this.host.list().catch(() => [] as string[])) this.open.add(id)
    // une fenêtre séparée range elle-même quelques réglages (commandes à variables…) : relus ici
    onOtherTabWrite((ids) => { if (ids.includes('')) void this.app.refreshAfterSync(['']).catch((e) => console.warn('Trame : réglages d’une autre fenêtre', e)) })
  }
  /** Notes chargées : les fenêtres qui attendaient peuvent s'ouvrir. */
  ready() {
    this.loaded = true
    this.send({ t: 'ready' })
    let again = false
    try { again = localStorage.getItem(HIDE_AGAIN) === '1'; localStorage.removeItem(HIDE_AGAIN) } catch { /* rien */ }
    if (again && this.open.size) void hideMain()
  }

  private send(m: ToSolo) { this.ch.postMessage(m) }

  /** Ouvre la note dans sa fenêtre (ou ramène celle où elle est déjà). */
  async detach(id: string) {
    if (this.open.has(id)) { await this.front(id); return }
    const n = this.app.store.get(id)
    if (!n || n.trashed) return
    if (this.app.readOnly) { toast('Lecture seule : Trame est déjà ouverte dans un autre onglet'); return }
    if (this.app.current?.id === id) {
      if ((await this.app.finishDrawing().catch(() => 'lost' as const)) === 'lost') { toast('Clique d’abord « Terminer » dans le dessin ouvert.'); return }
      this.app.commitEditor()
    }
    this.open.add(id)
    if (this.app.current?.id === id) this.app.showEmpty()
    await this.app.store.flush()
    let w = 860, h = 820
    try { const s = JSON.parse(localStorage.getItem(SIZE_KEY) || 'null') as { w: number; h: number } | null; if (s?.w && s.h) { w = s.w; h = s.h } } catch { /* taille par défaut */ }
    try { await this.host.open(id, w, h) } catch (e) {
      this.open.delete(id)
      toast('Fenêtre pas ouverte : ' + (e instanceof Error ? e.message : String(e)))
      this.app.open(id)
    }
    this.app.renderSide()
  }

  /** Met la fenêtre de la note devant ; si elle n'existe plus, la note s'ouvre ici. */
  async front(id: string) {
    if (await this.host.front(id).catch(() => false)) return
    this.closed(id)
    this.app.open(id)
  }

  /** Une fenêtre a disparu (fermée, ramenée, plantée). */
  private closed(id: string) {
    for (const [k, done] of this.waiting) if (k.startsWith(id + '/')) done()
    if (this.open.delete(id)) this.app.renderSide()
  }

  /** Demande à une fenêtre d'enregistrer ce qui y est tapé ; rend la main quand c'est fait (ou trop long). */
  private commit(id: string): Promise<void> {
    const n = `${id}/${++this.n}`
    return new Promise((res) => {
      const t = setTimeout(() => done(), COMMIT_MS)
      const done = () => { clearTimeout(t); this.waiting.delete(n); res() }
      this.waiting.set(n, done)
      this.send({ t: 'commit', note: id, n })
    })
  }
  /** Avant un verrouillage : tout ce qui est tapé ailleurs est enregistré ici. */
  async collect() { await Promise.all([...this.open].map((id) => this.commit(id))) }

  /** Ferme la fenêtre d'une note, enregistrée d'abord. */
  async close(id: string) {
    if (!this.open.has(id)) return
    await this.commit(id)
    await this.host.close(id).catch((e) => console.warn('Trame : fermeture d’une fenêtre', e))
    this.closed(id)
  }
  /** Quitter, mise à jour, changement des clés : toutes les fenêtres se ferment, enregistrées. */
  async closeAll() { await Promise.all([...this.open].map((id) => this.close(id))) }

  private async on(m: ToMain) {
    if (m.t === 'done') { this.waiting.get(m.n)?.(); return }
    if (m.t === 'hello') {
      if (!this.loaded) return
      const key = currentKey(), header = this.app.vault.header
      // la clé ne part que vers une fenêtre ouverte par Trame.exe lui-même
      if (!key || !header || !this.app.vault.unlocked || !(await this.host.list()).includes(m.note)) return
      if (!this.app.store.get(m.note)) { await this.host.close(m.note); this.closed(m.note); return }
      if (this.app.current?.id === m.note) this.app.showEmpty()
      if (!this.open.has(m.note)) { this.open.add(m.note); this.app.renderSide() }
      this.send({ t: 'key', note: m.note, key, header })
      return
    }
    if (m.t !== 'call' || !this.app.vault.unlocked) return
    if (!this.loaded) { this.send({ t: 'ack', note: m.note, n: m.n, error: 'Trame est en train de s’ouvrir' }); return }
    try { this.send({ t: 'ack', note: m.note, n: m.n, value: await this.run(m.note, m.op, m.args) }) } catch (e) {
      this.send({ t: 'ack', note: m.note, n: m.n, error: e instanceof Error ? e.message : String(e) })
    }
  }

  private async run(from: string, op: string, a: unknown[]): Promise<unknown> {
    const { app } = this, { store } = app
    switch (op) {
      case 'save': {
        const n = await store.receive(a[0] as SaveMsg)
        // aperçu et ordre de la liste : rafraîchis de temps en temps, pas à chaque frappe
        this.listTimer ??= setTimeout(() => { this.listTimer = null; app.renderSide() }, 1500)
        return n
      }
      case 'purge': return store.purge(a[0] as string)
      case 'snapshot': return store.snapshot(a[0] as string, a[1] as string)
      case 'folders': {
        const [added, gone] = a as [string[], string[]]
        await store.setFolders([...new Set([...store.folders.filter((x) => !gone.includes(x)), ...added])])
        return store.folders
      }
      case 'back': // « Ramener dans Trame » : enregistrée là-bas, rouverte ici
        await this.host.close(from); this.closed(from)
        await this.host.main()
        app.open(from)
        return
      case 'trash': return app.trashNote(a[0] as string)
      case 'lock': void lockNow(app, app.vault); return
      case 'open': if (!this.open.has(a[0] as string)) await this.host.main(); app.open(a[0] as string); return
      case 'new': await this.host.main(); app.newNote(a[0] as string); return
      case 'share': await this.host.main(); openShare(app, a[0] as string); return
      case 'search': await this.host.main(); app.searchFor((a[0] as string) ?? ''); return
      case 'command': await this.host.main(); appCommands().find((c) => c.name === a[0])?.run(app, (a[1] as string) ?? ''); return
    }
    throw new Error('Demande inconnue : ' + op)
  }
}
