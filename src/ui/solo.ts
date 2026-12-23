/**
 * Fenêtres séparées (0.3.12), côté fenêtre de note : la note et sa barre d'outils, sans la liste. Elle emprunte la
 * clé du coffre à la fenêtre principale et lui confie tout ce qui s'écrit (voir windows.ts).
 */
import type { App } from './app'
import { h, toast } from './dom'
import { SoloStore, type MainLink } from '../store/solo-store'
import type { Note } from '../model'
import type { SaveMsg } from '../store/notes'
import type { Vault } from '../store/vault'
import { closeSelf, onSoloClose, windowHost } from '../platform/windows'
import { HIDE_AGAIN, SIZE_KEY, WINDOWS_CHANNEL, type ToMain, type ToSolo } from './solo-state'

/** Sans réponse de la fenêtre principale au bout de ce temps, la demande échoue (rien n'est perdu : retentée). */
const ANSWER_MS = 15_000
const NO_ANSWER = 'la fenêtre principale de Trame ne répond pas'

export class Solo implements MainLink {
  readonly store = new SoloStore(this)
  private ch = new BroadcastChannel(WINDOWS_CHANNEL)
  private calls = new Map<string, { ok: (v: unknown) => void; ko: (e: Error) => void }>()
  private gotKey: ((m: Extract<ToSolo, { t: 'key' }>) => void) | null = null
  private app: App | null = null
  private closing = false
  private insist = 0
  /** préfixe des numéros de demande : une fenêtre rechargée ne prend pas la réponse destinée à la précédente */
  private me = Math.random().toString(36).slice(2)
  private n = 0

  constructor(readonly note: string) {
    this.ch.onmessage = (e) => this.on(e.data as ToSolo)
  }

  private send(m: ToMain) { this.ch.postMessage(m) }

  private on(m: ToSolo) {
    if (m.t === 'ready') {
      // coffre rouvert dans la fenêtre principale : on demande la clé, ou on renvoie ce qui attendait
      if (this.gotKey) this.send({ t: 'hello', note: this.note })
      else if (this.store.isDirty()) void this.store.flush()
      return
    }
    if (m.note !== this.note) return
    if (m.t === 'key') { this.gotKey?.(m); this.gotKey = null }
    else if (m.t === 'ack') {
      const c = this.calls.get(m.n)
      this.calls.delete(m.n)
      if (m.error !== undefined) c?.ko(new Error(m.error)); else c?.ok(m.value)
    } else if (m.t === 'commit') void this.saveAll().then((ok) => this.send({ t: 'done', note: this.note, n: m.n, ok }))
  }

  call<T = unknown>(op: string, ...args: unknown[]): Promise<T> {
    const n = `${this.me}${++this.n}`
    return new Promise<T>((ok, ko) => {
      const t = setTimeout(() => { this.calls.delete(n); ko(new Error(NO_ANSWER)) }, ANSWER_MS)
      this.calls.set(n, { ok: (v) => { clearTimeout(t); ok(v as T) }, ko: (e) => { clearTimeout(t); ko(e) } })
      this.send({ t: 'call', note: this.note, n, op, args })
    })
  }
  save(m: SaveMsg) { return this.call<Note>('save', m) }
  /** Demande sans réponse attendue ici (ouvrir une autre note, la palette…) : un échec est dit. */
  ask(op: string, ...args: unknown[]) { this.call(op, ...args).catch((e) => toast('Pas fait : ' + (e instanceof Error ? e.message : String(e)))) }

  /** Attend la clé prêtée par la fenêtre principale ; coffre verrouillé : la carte « Déverrouiller ». */
  async connect(v: Vault): Promise<void> {
    document.title = 'Trame'
    const card = setTimeout(() => this.lockCard(), 600)
    const again = setInterval(() => this.send({ t: 'hello', note: this.note }), 3000)
    const m = await new Promise<Extract<ToSolo, { t: 'key' }>>((res) => { this.gotKey = res; this.send({ t: 'hello', note: this.note }) })
    clearTimeout(card); clearInterval(again)
    v.adopt(m.header as NonNullable<Vault['header']>, m.key)
    document.getElementById('lockScreen')?.remove()
  }

  private lockCard() {
    const go = h('button', { type: 'button', class: 'btn primary', textContent: 'Déverrouiller' })
    go.onclick = async () => {
      // la fenêtre principale était fermée : elle s'effacera à nouveau une fois le coffre ouvert
      if (await windowHost().main()) { try { localStorage.setItem(HIDE_AGAIN, '1') } catch { /* elle restera visible */ } }
    }
    document.body.append(h('main', { id: 'lockScreen', class: 'lock-screen' }, h('div', { class: 'lock-card' },
      h('div', { class: 'lock-brand' }, h('img', { src: 'icon.svg', width: 44, height: 44, alt: '' }), h('span', { textContent: 'Trame' })),
      h('h2', { textContent: 'Trame est verrouillée' }),
      h('p', { textContent: 'Ta note revient ici dès que tu déverrouilles Trame.' }),
      h('div', { class: 'lock-btns' }, go))))
    go.focus()
  }

  /** Appli prête : titre de la fenêtre, taille retenue, fermeture qui enregistre. */
  attach(app: App) {
    this.app = app
    this.title()
    let t: ReturnType<typeof setTimeout> | undefined
    addEventListener('resize', () => {
      clearTimeout(t)
      t = setTimeout(() => {
        // agrandie en plein écran : ce n'est pas une taille à reprendre
        if (outerWidth >= screen.availWidth && outerHeight >= screen.availHeight - 8) return
        try { localStorage.setItem(SIZE_KEY, JSON.stringify({ w: innerWidth, h: innerHeight })) } catch { /* rien */ }
      }, 400)
    })
    void onSoloClose(async () => {
      if (await this.saveAll()) return true
      // enregistrement impossible : la fenêtre reste, sauf si on insiste
      if (Date.now() - this.insist < 10_000) return true
      this.insist = Date.now()
      toast('Cette note n’est pas encore enregistrée : la fenêtre reste ouverte. Ferme-la encore une fois pour la fermer quand même.', 9000)
      return false
    })
  }

  title() {
    const n = this.store.get(this.note)
    document.title = n && this.app ? `${n.title || 'Sans titre'} · Trame` : 'Trame'
  }

  /** Verse le dessin ouvert et la frappe dans la note, et attend que la fenêtre principale ait enregistré. */
  async saveAll(): Promise<boolean> {
    if (!this.app) return true
    const ink = await this.app.finishDrawing().catch(() => 'lost' as const)
    this.app.commitEditor()
    await this.store.flush()
    return ink !== 'lost' && !this.store.isDirty()
  }

  /** « Ramener dans Trame » : la fenêtre se ferme, la note se rouvre dans la fenêtre principale. */
  async back() {
    if (!(await this.saveAll())) { toast('Note pas encore enregistrée : ' + (this.store.state.kind === 'error' ? this.store.state.message : 'réessaie dans un instant')); return }
    this.ask('back')
  }

  /** La note n'est plus là (corbeille, supprimée) : sa fenêtre n'a plus de raison d'être. */
  async gone() {
    if (this.closing) return
    this.closing = true
    await this.store.flush()
    await closeSelf()
  }
}
