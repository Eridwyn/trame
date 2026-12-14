/**
 * Synchro du coffre avec un dossier (clé USB, SynologyDrive…) : réglages, statut, déclenchement.
 * Quand : à l'ouverture, quelques secondes après chaque enregistrement, toutes les minutes, et au
 * retour sur l'onglet.
 */
import * as db from '../store/db'
import { h, dialog, toast } from './dom'
import { syncOnce, forgetState, VaultMismatch, type SyncReport } from '../sync/engine'
import { FolderStorage, folderSupported, permission, pickFolder } from '../sync/folder'
import { cleanOrphans, findOrphans, usedAssets } from '../store/cleanup'
import type { Vault } from '../store/vault'
import type { VaultHeader } from '../crypto/keys'
import type { NoteStore } from '../store/notes'

export const FOLDER_KEY = 'sync:folder'
const EVERY = 60_000
const AFTER_SAVE = 4_000

export interface SyncHost {
  store: NoteStore
  vault: Vault
  commitEditor(): void
  isEditing(id: string): boolean
  refreshAfterSync(ids: string[]): Promise<void>
  banner(msg: string, kind: 'warn' | 'error', id?: string): HTMLElement
}

type Status = { kind: 'off' } | { kind: 'wait' } | { kind: 'busy' } | { kind: 'ok'; at: number } | { kind: 'error'; msg: string } | { kind: 'reconnect' }

export class SyncManager {
  storage: FolderStorage | null = null
  status: Status = { kind: 'off' }
  private running: Promise<void> | null = null
  private again = false
  private timer: ReturnType<typeof setTimeout> | null = null

  constructor(private app: SyncHost) {}

  async start() {
    const dir = await db.get<FileSystemDirectoryHandle>('meta', FOLDER_KEY).catch(() => undefined)
    if (dir && folderSupported()) {
      this.storage = new FolderStorage(dir)
      if (await permission(dir, false)) void this.syncNow()
      else this.askReconnect()
    } else void this.dailyCleanup()
    setInterval(() => { if (this.storage && this.status.kind !== 'reconnect') void this.syncNow() }, EVERY)
    this.app.store.onState(() => {
      if (this.app.store.state.kind !== 'saved' || !this.storage) return
      if (this.timer) clearTimeout(this.timer)
      this.timer = setTimeout(() => void this.syncNow(), AFTER_SAVE)
    })
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && this.storage && this.status.kind !== 'reconnect') void this.syncNow() })
    this.render()
  }

  /** Après un redémarrage du navigateur, il faut un clic pour réautoriser l'accès au dossier. */
  private askReconnect() {
    this.setStatus({ kind: 'reconnect' })
    const b = this.app.banner(`Synchro en pause : autorise à nouveau l’accès au dossier « ${this.storage!.label} ». `, 'warn', 'syncBanner')
    const btn = h('button', { class: 'btn small', type: 'button', textContent: 'Reprendre la synchro' })
    btn.onclick = async () => {
      if (await permission(this.storage!.dir, true)) { b.remove(); void this.syncNow() }
    }
    b.append(btn)
  }

  private setStatus(s: Status) { this.status = s; this.render() }

  render() {
    const b = document.getElementById('syncBtn')
    if (!b) return
    const s = this.status
    b.textContent = s.kind === 'error' || s.kind === 'reconnect' ? '⚠' : s.kind === 'busy' ? '⟳' : '☁'
    b.classList.toggle('off', s.kind === 'off')
    b.classList.toggle('bad', s.kind === 'error' || s.kind === 'reconnect')
    b.title = s.kind === 'off' ? 'Synchro : pas de dossier choisi (clic pour régler)'
      : s.kind === 'busy' ? 'Synchro en cours…'
      : s.kind === 'ok' ? `Synchronisé avec « ${this.storage?.label} » à ${new Date(s.at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}`
      : s.kind === 'reconnect' ? 'Synchro en pause : accès au dossier à réautoriser'
      : s.kind === 'error' ? 'Synchro impossible : ' + s.msg : 'Synchro'
  }

  /** Lance une synchro (une seule à la fois ; une demande pendant qu'elle tourne en relance une après). */
  syncNow(): Promise<void> {
    if (!this.storage) return Promise.resolve()
    if (this.running) { this.again = true; return this.running }
    this.running = this.run().finally(() => {
      this.running = null
      if (this.again) { this.again = false; void this.syncNow() }
    })
    return this.running
  }

  private async run() {
    const st = this.storage!
    if (!this.app.vault.unlocked) return
    this.setStatus({ kind: 'busy' })
    this.app.commitEditor()
    await this.app.store.flush()
    let rep: SyncReport
    try {
      rep = await syncOnce(this.app.vault, st, {
        isDirty: (id) => this.app.store.isDirty(id) || this.app.isEditing(id),
        usedAssets: () => usedAssets([...this.app.store.notes.values()]),
      })
    } catch (e) {
      if (e instanceof VaultMismatch) { this.setStatus({ kind: 'error', msg: 'autre coffre dans ce dossier' }); void this.offerJoin(e.remote); return }
      const msg = e instanceof Error ? e.message : String(e)
      if ((e as DOMException)?.name === 'NotAllowedError') { this.askReconnect(); return }
      this.setStatus({ kind: 'error', msg })
      return
    }
    this.setStatus({ kind: 'ok', at: Date.now() })
    document.getElementById('syncBanner')?.remove()
    if (rep.changedNotes.length || rep.down || rep.deleted) await this.app.refreshAfterSync(rep.changedNotes)
    if (rep.conflicts.length) toast(`Modifiée aussi sur un autre appareil : « ${rep.conflicts.slice(0, 3).join(' », « ')} ». L’autre version est dans l’historique (🕘 Versions).`, 9000)
    if (rep.headerAdopted) toast('Ton mot de passe a été changé sur un autre appareil : c’est le nouveau qu’il faudra saisir ici.', 9000)
    if (rep.rejected.length) this.app.banner(`⚠ ${rep.rejected.length} fichier(s) du dossier de synchro sont abîmés ou ne viennent pas de ce coffre : ignorés (rien n’a été modifié ici).`, 'warn', 'syncRejected')
    void this.dailyCleanup()
  }

  /** Ménage des fichiers joints orphelins, une fois par jour au plus. */
  private async dailyCleanup() {
    try {
      const last = (await db.get<number>('meta', 'cleanup:last')) ?? 0
      if (Date.now() - last < 864e5 || !this.app.vault.unlocked) return
      await this.app.store.flush()
      const r = await cleanOrphans(undefined, [...this.app.store.notes.values()])
      if (r.removed) console.info(`Trame : ménage de ${r.removed} fichier(s) orphelin(s), ${(r.bytes / 1e6).toFixed(1)} Mo`)
    } catch (e) { console.warn('Trame : ménage', e) }
  }

  // ------------------------------------------------------------------ réglages
  async choose() {
    if (!folderSupported()) { await dialog({ title: 'Synchro par dossier', body: 'Ce navigateur ne sait pas écrire dans un dossier. Utilise Chrome ou Edge.', cancel: false }); return }
    let dir: FileSystemDirectoryHandle
    try { dir = await pickFolder() } catch { return }
    await db.put('meta', dir, FOLDER_KEY)
    await forgetState()
    this.storage = new FolderStorage(dir)
    document.getElementById('syncBanner')?.remove()
    toast(`Dossier « ${dir.name} » choisi : première synchro…`)
    await this.syncNow()
    if (this.status.kind === 'ok') toast('Synchro faite ✅')
  }

  async disconnect() {
    await db.del('meta', [FOLDER_KEY])
    await forgetState()
    this.storage = null
    document.getElementById('syncBanner')?.remove()
    this.setStatus({ kind: 'off' })
    toast('Synchro arrêtée (le dossier et son contenu ne sont pas touchés)')
  }

  /** Le dossier contient un autre coffre : on propose de le rejoindre (les notes d'ici y sont ajoutées). */
  async offerJoin(remote: VaultHeader) {
    const body = h('div', {},
      h('p', { textContent: `Ce dossier contient un autre coffre Trame (créé le ${new Date(remote.created).toLocaleDateString('fr-FR')}, sans doute sur un autre PC).` }),
      h('p', { textContent: 'Pour synchroniser, ce navigateur doit le rejoindre : tes notes d’ici y seront ajoutées (rien n’est perdu), et Trame s’ouvrira ensuite ici avec le mot de passe de ce coffre. Le PIN de ce PC sera à refaire.' }),
    )
    let label = 'Mot de passe du coffre du dossier (ou sa clé de secours)'
    for (;;) {
      const pw = await dialog({ title: 'Rejoindre le coffre du dossier', body, input: '', placeholder: label, password: true, ok: 'Rejoindre' })
      if (pw === null) { await this.disconnect(); return }
      this.app.commitEditor(); await this.app.store.flush()
      if (await this.app.vault.join(remote, pw)) break
      label = 'Incorrect : réessaie'
    }
    toast('Coffre rejoint ✅ Synchro…')
    await this.app.refreshAfterSync([])
    await this.syncNow()
  }

  async openPanel() {
    const s = this.status
    const orphans = this.app.vault.unlocked ? await findOrphans(undefined, [...this.app.store.notes.values()]) : []
    const last = await db.get<number>('meta', 'sync:last').catch(() => undefined)
    const act = (label: string, f: () => Promise<void>, cls = 'btn') => h('button', { class: cls, type: 'button', textContent: label, onclick: () => { document.querySelector('.overlay')?.remove(); void f() } })
    const body = h('div', { class: 'vault-settings' },
      h('p', { textContent: this.storage
        ? `Dossier : « ${this.storage.label} ». ${s.kind === 'error' ? '⚠ ' + s.msg : s.kind === 'reconnect' ? '⚠ accès à réautoriser' : last ? 'Dernière synchro : ' + new Date(last).toLocaleString('fr-FR') : ''}`
        : 'Aucun dossier. Choisis un dossier de ta clé USB, ou ton dossier SynologyDrive : Trame y range ton coffre (chiffré), et tes autres PC peuvent s’y synchroniser.' }),
      h('p', { class: 'muted', textContent: 'Les fichiers du dossier sont chiffrés et ont des noms sans signification : sans ton mot de passe, ils sont illisibles. Si une note est modifiée sur deux appareils, la plus récente gagne et l’autre version va dans l’historique.' }),
      h('div', { class: 'lock-btns left' },
        act(this.storage ? 'Changer de dossier…' : 'Choisir un dossier…', () => this.choose(), this.storage ? 'btn' : 'btn primary'),
        this.storage ? act('Synchroniser maintenant', async () => { if (this.status.kind === 'reconnect') { if (await permission(this.storage!.dir, true)) document.getElementById('syncBanner')?.remove(); else return } await this.syncNow(); if (this.status.kind === 'ok') toast('Synchro faite ✅') }) : null,
        this.storage ? act('Arrêter la synchro', () => this.disconnect()) : null,
      ),
      h('p', { class: 'muted', textContent: orphans.length
        ? `Ménage : ${orphans.length} fichier(s) joint(s) inutilisé(s) depuis plus de 7 jours (${(orphans.reduce((n, a) => n + a.size, 0) / 1e6).toFixed(1)} Mo). Fait automatiquement une fois par jour.`
        : 'Ménage : aucun fichier joint inutilisé.' }),
      orphans.length ? h('div', { class: 'lock-btns left' }, act('Faire le ménage maintenant', async () => {
        const r = await cleanOrphans(undefined, [...this.app.store.notes.values()])
        toast(`${r.removed} fichier(s) supprimé(s), ${(r.bytes / 1e6).toFixed(1)} Mo libérés`)
        void this.syncNow()
      })) : null,
    )
    await dialog({ title: 'Synchronisation', body, ok: 'Fermer', cancel: false, wide: true })
  }
}

/** Écran de premier lancement : ouvrir un coffre qui existe déjà dans un dossier. Rend true si c'est fait. */
export async function joinFromFolder(v: Vault, ask: (title: string) => Promise<string | null>): Promise<boolean> {
  if (!folderSupported()) { toast('Ce navigateur ne sait pas ouvrir un dossier : utilise Chrome ou Edge.'); return false }
  let dir: FileSystemDirectoryHandle
  try { dir = await pickFolder() } catch { return false }
  const raw = await new FolderStorage(dir).read('coffre.json')
  let hdr: VaultHeader | null = null
  try { hdr = raw ? JSON.parse(new TextDecoder().decode(raw)) : null } catch { /* illisible */ }
  if (!hdr || hdr.format !== 'trame-vault') { toast('Pas de coffre Trame dans ce dossier (fichier coffre.json absent).', 6000); return false }
  let title = 'Mot de passe de ce coffre (ou sa clé de secours)'
  for (;;) {
    const pw = await ask(title)
    if (pw === null) return false
    if (await v.join(hdr, pw)) break
    title = 'Incorrect : réessaie'
  }
  await db.put('meta', dir, FOLDER_KEY)
  return true
}
