/**
 * Synchro du coffre avec un dossier (clé USB, SynologyDrive…) : réglages, statut, déclenchement.
 * Quand : à l'ouverture, quelques secondes après chaque enregistrement, toutes les minutes, et au
 * retour sur l'onglet.
 */
import * as db from '../store/db'
import { h, dialog, toast } from './dom'
import { syncOnce, forgetState, VaultMismatch, type SyncReport } from '../sync/engine'
import { FolderStorage, folderSupported, permission, pickFolder } from '../sync/folder'
import { WebDavStorage, relayAvailable, type WebDavConfig } from '../sync/webdav'
import type { Storage } from '../sync/storage'
import { DriveStorage } from '../sync/gdrive'
import { GoogleAuth, NeedsLogin, builtInClientId } from '../sync/google-auth'
import { DesktopGoogleAuth, desktopGoogleAvailable } from '../platform/desktop-google'
import { isDesktop, lieux, NativeFolderStorage, pickNativeFolder, defaultVaultHere } from '../platform/desktop'
import { cleanOrphans, findOrphans, usedAssets } from '../store/cleanup'
import type { Vault } from '../store/vault'
import type { VaultHeader } from '../crypto/keys'
import type { NoteStore } from '../store/notes'

export const FOLDER_KEY = 'sync:folder'
/** réglages WebDAV (adresse, identifiant, mot de passe du NAS) : CHIFFRÉS comme le reste */
export const WEBDAV_KEY = 'sync:webdav'
/** identifiant OAuth Google (pas un secret) */
export const GDRIVE_KEY = 'sync:gdrive'
interface DriveConfig { clientId: string }
const GUIDE_GOOGLE = 'https://console.cloud.google.com/auth/clients'
/** Trame.exe : dossier du coffre (« @cle/Coffre » par défaut = à côté de l'exe ; « off » = pas de synchro) */
export const NATIVE_KEY = 'sync:native'
const EVERY = 60_000
const AFTER_SAVE = 4_000
/** renouvellement du jeton Google au prochain clic, 5 min avant l'échéance */
const RENEW_BEFORE = 5 * 60_000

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
  storage: Storage | null = null
  status: Status = { kind: 'off' }
  private running: Promise<void> | null = null
  private again = false
  private timer: ReturnType<typeof setTimeout> | null = null

  constructor(private app: SyncHost) {
    if (typeof document !== 'undefined') document.addEventListener('click', (e) => this.renewOnClick(e), true)
  }

  private auth: GoogleAuth | null = null
  private renewing = false
  /** le dernier renouvellement discret a échoué : on montre le bandeau « Reconnecter » */
  private renewFailed = false

  /**
   * Google ne donne qu'un jeton d'une heure et n'ouvre sa fenêtre que dans un clic. Alors, peu avant
   * l'échéance (ou après), le prochain clic n'importe où dans Trame redemande le jeton : la fenêtre
   * Google s'ouvre et se referme seule. Le bandeau « Reconnecter » ne vient que si ça échoue.
   */
  private renewOnClick(e: Event) {
    const a = this.auth
    // Trame.exe : le jeton se renouvelle tout seul, jamais de fenêtre ouverte sur un simple clic
    if (isDesktop()) return
    if (!a || !(this.storage instanceof DriveStorage) || this.renewing || this.renewFailed || !this.app.vault.unlocked) return
    if ((e.target as Element | null)?.closest?.('#syncBanner, #gWait')) return
    if (a.expiresAt() - Date.now() > RENEW_BEFORE) return
    this.renewing = true
    a.login('', true).then(() => {
      document.getElementById('syncBanner')?.remove()
      if (this.status.kind === 'reconnect') void this.syncNow()
    }, () => {
      this.renewFailed = true
      if (this.status.kind === 'reconnect') this.askReconnect()
    }).finally(() => { this.renewing = false })
  }

  async start() {
    const dav = await db.get<WebDavConfig>('meta', WEBDAV_KEY).catch(() => undefined)
    const dir = await db.get<FileSystemDirectoryHandle>('meta', FOLDER_KEY).catch(() => undefined)
    const gd = await db.get<DriveConfig>('meta', GDRIVE_KEY).catch(() => undefined)
    if (gd) {
      this.auth = isDesktop() ? new DesktopGoogleAuth() : new GoogleAuth(gd.clientId)
      this.storage = new DriveStorage(this.auth)
      void this.syncNow()
    } else if (dav) {
      this.storage = new WebDavStorage(dav)
      void this.syncNow()
    } else if (isDesktop()) {
      // Trame.exe : le coffre est rangé à côté de l'exe (sur la clé) sans rien demander
      const root = (await db.get<string>('meta', NATIVE_KEY).catch(() => undefined)) ?? (await lieux()).coffre
      if (root !== 'off') { this.storage = new NativeFolderStorage(root); void this.syncNow() }
      else void this.dailyCleanup()
    } else if (dir && folderSupported()) {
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

  /** Ce qu'il faut faire (dans un CLIC) pour reprendre : réautoriser le dossier, ou se reconnecter à Google. */
  private reconnect(): (() => Promise<boolean>) | null {
    const st = this.storage
    if (st instanceof FolderStorage) return () => permission(st.dir, true)
    if (st instanceof DriveStorage && this.auth) { const a = this.auth; return () => a.login().then(() => { this.renewFailed = false; return true }, (e) => { toast(String(e instanceof Error ? e.message : e), 6000); return false }) }
    return null
  }

  /** Après un redémarrage du navigateur (dossier) ou au bout d'une heure (Google), il faut un clic. */
  private askReconnect() {
    const f = this.reconnect()
    if (!f) return
    this.setStatus({ kind: 'reconnect' })
    const msg = this.storage instanceof DriveStorage ? 'Synchro en pause : la connexion à Google Drive a expiré. ' : `Synchro en pause : autorise à nouveau l’accès au dossier « ${this.storage!.label} ». `
    const b = this.app.banner(msg, 'warn', 'syncBanner')
    const btn = h('button', { class: 'btn small', type: 'button', textContent: this.storage instanceof DriveStorage ? 'Reconnecter Google Drive' : 'Reprendre la synchro' })
    btn.onclick = async () => { if (await f()) { b.remove(); void this.syncNow() } }
    b.append(btn)
  }

  private progStart = 0
  private progShown = 0
  /** « Synchro : 120 / 1 450 fichiers », seulement si ça dure (première synchro, gros rattrapage). */
  private progress(done: number, total: number) {
    let el = document.getElementById('syncProg')
    if (!total || done >= total) { el?.remove(); this.progStart = 0; return }
    const now = Date.now()
    if (!this.progStart) this.progStart = now
    if (now - this.progStart < 1500 || now - this.progShown < 200) return
    this.progShown = now
    if (!el) { el = h('div', { id: 'syncProg', class: 'sync-prog', role: 'status' }); document.body.append(el) }
    el.textContent = `☁ Synchro : ${done.toLocaleString('fr-FR')} / ${total.toLocaleString('fr-FR')} fichiers`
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
      : s.kind === 'reconnect' ? (this.storage instanceof DriveStorage ? 'Synchro en pause : connexion Google à renouveler (le prochain clic s’en charge)' : 'Synchro en pause : accès au dossier à réautoriser')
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
        progress: (done, total) => this.progress(done, total),
        // les notes arrivent avant l'historique : on les montre sans attendre la fin
        storeDone: async (store, r) => { if (store === 'notes' && r.changedNotes.length) await this.app.refreshAfterSync(r.changedNotes) },
      })
    } catch (e) {
      this.progress(0, 0)
      if (e instanceof VaultMismatch) { this.setStatus({ kind: 'error', msg: 'autre coffre à cet endroit' }); void this.offerJoin(e.remote); return }
      const msg = e instanceof Error ? e.message : String(e)
      // Google : jeton expiré → en pause sans bandeau, le prochain clic renouvelle (bandeau si ça a échoué)
      if (e instanceof NeedsLogin && st instanceof DriveStorage && !this.renewFailed) { this.setStatus({ kind: 'reconnect' }); return }
      if ((e as DOMException)?.name === 'NotAllowedError' || e instanceof NeedsLogin) { this.askReconnect(); return }
      this.setStatus({ kind: 'error', msg })
      return
    }
    this.progress(0, 0)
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
  private async use(st: Storage, what: string) {
    await forgetState()
    this.storage = st
    document.getElementById('syncBanner')?.remove()
    toast(`${what} : première synchro…`)
    await this.syncNow()
    if (this.status.kind === 'ok') toast('Synchro faite ✅')
  }

  /** Juste après la création d'un coffre : proposer tout de suite où le ranger pour le retrouver partout. */
  async offerFirstSync() {
    const opts: [string, string][] = [['drive', '☁ Google Drive'], ['nas', '🖧 Mon NAS (WebDAV)']]
    if (folderSupported() || isDesktop()) opts.push(['folder', '📁 Un dossier (clé USB, SynologyDrive…)'])
    const where = await choice('Où ranger ton coffre ?', opts, 'Plus tard', 'Pour retrouver tes notes sur tes autres appareils (et en ligne), Trame range une copie chiffrée de ton coffre là où tu veux. Tu pourras changer plus tard avec ☁.')
    if (where === 'drive') await this.chooseDrive()
    else if (where === 'nas') await this.chooseWebDav()
    else if (where === 'folder') await this.choose()
  }

  async chooseWebDav() {
    const cur = await db.get<WebDavConfig>('meta', WEBDAV_KEY).catch(() => undefined)
    const cfg = await webdavForm(cur)
    if (!cfg) return
    await db.put('meta', cfg, WEBDAV_KEY)
    await db.del('meta', [FOLDER_KEY, GDRIVE_KEY, NATIVE_KEY])
    await this.use(new WebDavStorage(cfg), `NAS « ${new WebDavStorage(cfg).label} »`)
  }

  async chooseDrive() {
    const cur = await db.get<DriveConfig>('meta', GDRIVE_KEY).catch(() => undefined)
    const r = await driveForm(cur?.clientId)
    if (!r) return
    await db.put('meta', { clientId: r.auth.clientId } satisfies DriveConfig, GDRIVE_KEY)
    await db.del('meta', [FOLDER_KEY, WEBDAV_KEY, NATIVE_KEY])
    this.auth = r.auth
    this.renewFailed = false
    await this.use(r.storage, 'Google Drive')
  }

  async choose() {
    if (isDesktop()) {
      const root = await pickNativeFolder().catch(() => null)
      if (!root) return
      await db.put('meta', root, NATIVE_KEY)
      await db.del('meta', [WEBDAV_KEY, FOLDER_KEY, GDRIVE_KEY])
      const st = new NativeFolderStorage(root)
      await this.use(st, `Dossier « ${st.label} »`)
      return
    }
    if (!folderSupported()) { await dialog({ title: 'Synchro par dossier', body: 'Ce navigateur ne sait pas écrire dans un dossier. Utilise Chrome ou Edge.', cancel: false }); return }
    let dir: FileSystemDirectoryHandle
    try { dir = await pickFolder() } catch { return }
    await db.put('meta', dir, FOLDER_KEY)
    await db.del('meta', [WEBDAV_KEY, GDRIVE_KEY])
    await this.use(new FolderStorage(dir), `Dossier « ${dir.name} »`)
  }

  async disconnect() {
    await db.del('meta', [FOLDER_KEY, WEBDAV_KEY, GDRIVE_KEY, 'sync:gtoken', NATIVE_KEY])
    if (isDesktop()) await db.put('meta', 'off', NATIVE_KEY)
    await forgetState()
    this.storage = null
    this.auth = null
    document.getElementById('syncBanner')?.remove()
    this.setStatus({ kind: 'off' })
    toast('Synchro arrêtée (le contenu du dossier ou du NAS n’est pas touché)')
  }

  /** Le dossier contient un autre coffre : on propose de le rejoindre (les notes d'ici y sont ajoutées). */
  async offerJoin(remote: VaultHeader) {
    const body = h('div', {},
      h('p', { textContent: `${this.storage instanceof WebDavStorage ? 'Le NAS' : this.storage instanceof DriveStorage ? 'Ton Google Drive' : 'Ce dossier'} contient un autre coffre Trame (créé le ${new Date(remote.created).toLocaleDateString('fr-FR')}, sans doute sur un autre PC).` }),
      h('p', { textContent: 'Pour synchroniser, ce navigateur doit le rejoindre : tes notes d’ici y seront ajoutées (rien n’est perdu), et Trame s’ouvrira ensuite ici avec le mot de passe de ce coffre. Le PIN de ce PC sera à refaire.' }),
    )
    let label = 'Mot de passe de ce coffre (ou sa clé de secours)'
    for (;;) {
      const pw = await dialog({ title: 'Rejoindre ce coffre', body, input: '', placeholder: label, password: true, ok: 'Rejoindre' })
      if (pw === null) { await this.disconnect(); return }
      this.app.commitEditor(); await this.app.store.flush()
      if (await this.app.vault.join(remote, pw)) break
      label = 'Incorrect : réessaie'
    }
    // rejoindre efface les réglages de synchro chiffrés avec l'ancienne clé : on remet ceux du NAS
    if (this.storage instanceof WebDavStorage) await db.put('meta', this.storage.cfg, WEBDAV_KEY)
    if (this.storage instanceof DriveStorage && this.auth) { await db.put('meta', { clientId: this.auth.clientId } satisfies DriveConfig, GDRIVE_KEY); await this.auth.persist() }
    toast('Coffre rejoint ✅ Synchro…')
    await this.app.refreshAfterSync([])
    await this.syncNow()
  }

  async openPanel() {
    const s = this.status
    const orphans = this.app.vault.unlocked ? await findOrphans(undefined, [...this.app.store.notes.values()]) : []
    const last = await db.get<number>('meta', 'sync:last').catch(() => undefined)
    const where = this.storage instanceof WebDavStorage ? `NAS : « ${this.storage.label} »` : this.storage instanceof DriveStorage ? 'Google Drive (dossier « Trame-coffre »)' : this.storage ? `Dossier : « ${this.storage.label} »` : ''
    const act = (label: string, f: () => Promise<void>, cls = 'btn') => h('button', { class: cls, type: 'button', textContent: label, onclick: () => { document.querySelector('.overlay')?.remove(); void f() } })
    const body = h('div', { class: 'vault-settings' },
      h('p', { textContent: this.storage
        ? `${where}. ${s.kind === 'error' ? '⚠ ' + s.msg : s.kind === 'reconnect' ? '⚠ accès à réautoriser' : last ? 'Dernière synchro : ' + new Date(last).toLocaleString('fr-FR') : ''}`
        : 'Pas de synchro. Choisis un dossier (clé USB, dossier SynologyDrive), ton NAS en direct (WebDAV) ou Google Drive : Trame y range ton coffre (chiffré), et tes autres PC peuvent s’y synchroniser.' }),
      h('p', { class: 'muted', textContent: 'Les fichiers du dossier sont chiffrés et ont des noms sans signification : sans ton mot de passe, ils sont illisibles. Si une note est modifiée sur deux appareils, la plus récente gagne et l’autre version va dans l’historique.' }),
      h('div', { class: 'lock-btns left' },
        act('📁 Dossier…', () => this.choose(), this.storage ? 'btn' : 'btn primary'),
        act('🖧 NAS (WebDAV)…', () => this.chooseWebDav(), this.storage ? 'btn' : 'btn primary'),
        act('☁ Google Drive…', () => this.chooseDrive(), this.storage ? 'btn' : 'btn primary'),
        this.storage ? act('Synchroniser maintenant', async () => { const rc = this.reconnect(); if (this.status.kind === 'reconnect' && rc) { if (await rc()) document.getElementById('syncBanner')?.remove(); else return } await this.syncNow(); if (this.status.kind === 'ok') toast('Synchro faite ✅') }) : null,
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

/** Fenêtre de réglage du NAS : on ne rend la config qu'une fois la connexion vérifiée. */
export async function webdavForm(cur?: WebDavConfig): Promise<WebDavConfig | null> {
  const relay = await relayAvailable()
  const inp = (v: string, ph: string, type = 'text') => h('input', { value: v, placeholder: ph, type, autocomplete: type === 'password' ? 'current-password' : 'off', spellcheck: false } as Partial<HTMLInputElement>)
  const url = inp(cur?.url ?? '', relay ? 'https://192.168.1.10:5006/home/Trame' : 'https://nas.exemple.synology.me:5318/home/Trame')
  const user = inp(cur?.user ?? '', 'identifiant DSM')
  const pass = inp(cur?.pass ?? '', 'mot de passe DSM', 'password')
  const insecure = h('input', { type: 'checkbox', checked: cur?.insecure ?? false })
  const direct = h('input', { type: 'checkbox', checked: cur ? cur.via === 'direct' : !relay })
  const m = h('p', { class: 'lock-msg', role: 'alert' })
  const field = (label: string, i: HTMLElement) => h('label', { class: 'lock-field' }, h('span', { textContent: label }), i)
  const body = h('div', {},
    h('p', { class: 'muted', textContent: 'Sur le NAS Synology : installe le paquet « WebDAV Server » et active HTTPS (port 5006). Choisis un dossier partagé où ton compte peut écrire ; Trame y crée son dossier.' }),
    field('Adresse WebDAV + dossier', url), field('Identifiant', user), field('Mot de passe', pass),
    ...(relay ? [
      h('label', { class: 'lock-check' }, insecure, ' Certificat du NAS « auto-signé » (adresse IP locale) : l’accepter'),
      h('label', { class: 'lock-check' }, direct, ' Parler au NAS directement (sinon : via le serveur local de Trame, recommandé)'),
    ] : [
      // Trame en ligne / téléphone : pas de serveur local, on passe par le relais posé sur le NAS
      h('p', { class: 'muted small', textContent: 'Trame en ligne ou sur téléphone : mets ici l’adresse du « relais Trame » installé sur ton NAS (en HTTPS), suivie du dossier. Voir le guide « Trame sur téléphone avec le NAS ».' }),
    ]),
    m,
  )
  for (;;) {
    const ok = await dialog({ title: 'NAS (WebDAV)', body, ok: 'Tester et utiliser', wide: true })
    if (!ok) return null
    const cfg: WebDavConfig = { url: url.value.trim(), user: user.value.trim(), pass: pass.value, via: direct.checked || !relay ? 'direct' : 'relais', insecure: relay && insecure.checked }
    if (!/^https?:\/\/./.test(cfg.url)) { m.textContent = 'L’adresse doit commencer par https:// (ou http://).'; continue }
    if (cfg.via === 'direct' && cfg.insecure) { m.textContent = 'Un certificat auto-signé ne peut être accepté que via le serveur local de Trame.'; continue }
    m.textContent = 'Connexion…'
    try { await new WebDavStorage(cfg).check(); return cfg } catch (e) { m.textContent = e instanceof Error ? e.message : String(e) }
  }
}

/** Écran de premier lancement : ouvrir un coffre qui existe déjà (dossier ou NAS). Rend true si c'est fait. */
export type Where = 'folder' | 'nas' | 'drive'
/**
 * Rejoindre un coffre existant. Rend true (coffre ouvert), false (abandon), ou 'new' quand l'endroit choisi
 * est vide et que la personne veut y créer son coffre : l'endroit est alors déjà retenu pour la synchro.
 */
export async function joinExisting(v: Vault, ask: (title: string) => Promise<string | null>, preset?: Where, fromDesktop = false): Promise<boolean | 'new'> {
  if (isDesktop() && !fromDesktop) return joinExistingDesktop(v, ask, preset)
  const where = preset ?? await choice('Où est ton coffre ?', [['folder', '📁 Dans un dossier (clé USB, SynologyDrive…)'], ['nas', '🖧 Sur mon NAS (WebDAV)'], ['drive', '☁ Sur Google Drive']])
  if (where === 'nas') {
    const cfg = await webdavForm()
    if (!cfg) return false
    const r = await joinOrCreate(v, new WebDavStorage(cfg), ask, 'sur ce NAS')
    if (r) await db.put('meta', cfg, WEBDAV_KEY)
    return r
  }
  if (where === 'drive') {
    const g = await driveForm()
    if (!g) return false
    const r = await joinOrCreate(v, g.storage, ask, 'sur ce Google Drive')
    if (r) {
      await db.put('meta', { clientId: g.auth.clientId } satisfies DriveConfig, GDRIVE_KEY)
      await g.auth.persist()
    }
    return r
  }
  if (where !== 'folder') return false
  if (!folderSupported()) { toast('Ce navigateur ne sait pas ouvrir un dossier : utilise Chrome ou Edge.'); return false }
  let dir: FileSystemDirectoryHandle
  try { dir = await pickFolder() } catch { return false }
  const r = await joinOrCreate(v, new FolderStorage(dir), ask, 'dans ce dossier')
  if (r) await db.put('meta', dir, FOLDER_KEY)
  return r
}

/** Oublie l'endroit retenu pour la synchro (retour à l'accueil sans avoir créé le coffre). */
export async function forgetSyncPlace() { await db.del('meta', [FOLDER_KEY, WEBDAV_KEY, GDRIVE_KEY, NATIVE_KEY]).catch(() => {}) }

/** Ouvre le coffre trouvé à cet endroit ; s'il n'y en a pas, propose d'en créer un qui y sera rangé. */
async function joinOrCreate(v: Vault, st: Storage, ask: (title: string) => Promise<string | null>, here: string): Promise<boolean | 'new'> {
  let r: boolean | 'empty'
  try { r = await joinFrom(v, st, ask, false) } catch (e) {
    const t = e instanceof Error ? e.message : String(e)
    await dialog({ title: 'Impossible de lire ce stockage', body: h('p', { textContent: `Trame n’a pas pu regarder ${here} : ${t}` }), cancel: false })
    return false
  }
  if (r !== 'empty') return r
  const ok = await dialog({
    title: 'Aucun coffre Trame ici',
    body: h('div', {},
      h('p', { textContent: `Il n’y a pas encore de coffre Trame ${here}. C’est ta première fois ?` }),
      h('p', { class: 'muted', textContent: 'Crée ton coffre : il y sera rangé tout seul (chiffré), et tu le retrouveras depuis tes autres appareils.' })),
    ok: '＋ Créer mon coffre ici', cancel: 'Retour',
  })
  return ok ? 'new' : false
}

/** Petite fenêtre à plusieurs boutons. */
function choice(title: string, options: [string, string][], close = 'Annuler', intro?: string): Promise<string | null> {
  return new Promise((res) => {
    let picked: string | null = null
    const btns = h('div', { class: 'lock-btns left choice' }, ...options.map(([k, label]) => h('button', { class: 'btn', type: 'button', textContent: label, onclick: () => { picked = k; (document.querySelector('.overlay .dlg-btns .btn') as HTMLButtonElement)?.click() } })))
    const body = intro ? h('div', {}, h('p', { class: 'muted', textContent: intro }), btns) : btns
    void dialog({ title, body, ok: close, cancel: false }).then(() => res(picked))
  })
}

/** Connexion à Google Drive : identifiant OAuth (créé une fois dans la console Google), puis fenêtre Google. */
export async function driveForm(cur?: string): Promise<{ auth: GoogleAuth; storage: DriveStorage } | null> {
  if (isDesktop()) return driveFormDesktop()
  const builtIn = builtInClientId()
  const id = h('input', { value: cur ?? (builtIn || localStorage.getItem('trame-gclient') || ''), placeholder: '1234567890-abc….apps.googleusercontent.com', spellcheck: false, autocomplete: 'off' } as Partial<HTMLInputElement>)
  const m = h('p', { class: 'lock-msg', role: 'alert' })
  const own = [
    h('label', { class: 'lock-field' }, h('span', { textContent: 'Identifiant client OAuth (Web)' }), id),
    h('p', { class: 'muted' }, h('a', { href: GUIDE_GOOGLE, target: '_blank', rel: 'noopener', textContent: 'Ouvrir la console Google (identifiants)' }), ` · Origine JavaScript autorisée à déclarer : ${location.origin}`),
  ]
  const body = h('div', {},
    h('p', { class: 'muted', textContent: builtIn
      ? 'Connecte-toi avec ton compte Google. Trame ne verra QUE les fichiers qu’elle crée dans ton Drive (dossier « Trame-coffre »), jamais le reste, et tout y est chiffré.'
      : 'Trame ne verra QUE les fichiers qu’elle crée dans ton Drive (dossier « Trame-coffre »), jamais le reste. Il faut un « identifiant client OAuth » Google, à créer une seule fois (gratuit, 5 min) : voir le guide envoyé dans la conversation.' }),
    // identifiant intégré : juste « Se connecter avec Google », aucun réglage à voir
    ...(builtIn ? [] : own),
    m,
  )
  // le script Google est chargé tout de suite : au clic, la fenêtre Google peut s'ouvrir sans être bloquée
  const warm = new GoogleAuth('x').warm().catch(() => {})
  for (;;) {
    const ok = await dialog({ title: 'Google Drive', body, ok: 'Se connecter avec Google', wide: true })
    if (!ok) return null
    const cid = id.value.trim()
    if (!/^[\w-]+\.apps\.googleusercontent\.com$/.test(cid)) { m.textContent = 'Ça ne ressemble pas à un identifiant client Google (il finit par .apps.googleusercontent.com).'; continue }
    localStorage.setItem('trame-gclient', cid)
    const auth = new GoogleAuth(cid)
    try {
      await warm
      await auth.login('consent')
      const storage = new DriveStorage(auth)
      await storage.check()
      return { auth, storage }
    } catch (e) {
      const t = e instanceof Error ? e.message : String(e)
      m.textContent = /origin|redirect_uri|invalid_client/i.test(t) ? `Google refuse cette adresse : ajoute « ${location.origin} » aux origines JavaScript autorisées de l’identifiant. (${t})` : t
    }
  }
}

async function joinFrom(v: Vault, st: Storage, ask: (title: string) => Promise<string | null>, warn = true): Promise<boolean | 'empty'> {
  const raw = await st.read('coffre.json')
  let hdr: VaultHeader | null = null
  try { hdr = raw ? JSON.parse(new TextDecoder().decode(raw)) : null } catch { /* illisible */ }
  if (!hdr || hdr.format !== 'trame-vault') {
    if (!warn) return 'empty'
    toast('Pas de coffre Trame à cet endroit (fichier coffre.json absent).', 6000); return false
  }
  let title = 'Mot de passe de ce coffre (ou sa clé de secours)'
  for (;;) {
    const pw = await ask(title)
    if (pw === null) return false
    if (await v.join(hdr, pw)) break
    title = 'Incorrect : réessaie'
  }
  return true
}

/** Trame.exe : ouvrir le coffre de la clé, de Google Drive, du NAS ou d'un autre dossier. */
async function joinExistingDesktop(v: Vault, ask: (title: string) => Promise<string | null>, preset?: Where): Promise<boolean | 'new'> {
  if (!preset && await defaultVaultHere()) {
    const ok = await dialog({ title: 'Où est ton coffre ?', body: h('p', { textContent: 'Un coffre est déjà rangé à côté de Trame.exe. L’ouvrir ?' }), ok: 'Ouvrir le coffre de la clé', cancel: 'Ailleurs…' })
    if (ok) {
      const root = (await lieux()).coffre
      if (!(await joinFrom(v, new NativeFolderStorage(root), ask))) return false
      await db.put('meta', root, NATIVE_KEY)
      return true
    }
  }
  const where = preset ?? await choice('Où est ton coffre ?', [['drive', '☁ Sur Google Drive'], ['nas', '🖧 Sur mon NAS (WebDAV)'], ['folder', '📁 Dans un dossier (autre clé, SynologyDrive…)']])
  if (where === 'nas' || where === 'drive') return joinExisting(v, ask, where, true)
  if (where !== 'folder') return false
  const root = await pickNativeFolder().catch(() => null)
  if (!root) return false
  const r = await joinOrCreate(v, new NativeFolderStorage(root), ask, 'dans ce dossier')
  if (r) await db.put('meta', root, NATIVE_KEY)
  return r
}

/** Trame.exe : connexion Google par le navigateur de Windows, permanente (jeton de renouvellement). */
async function driveFormDesktop(): Promise<{ auth: GoogleAuth; storage: DriveStorage } | null> {
  if (!(await desktopGoogleAvailable())) {
    await dialog({ title: 'Google Drive', body: 'Cette version de Trame.exe ne contient pas encore la connexion Google. Prends la dernière version de Trame.exe.', cancel: false })
    return null
  }
  const m = h('p', { class: 'lock-msg', role: 'alert' })
  const body = h('div', {},
    h('p', { class: 'muted', textContent: 'La page de connexion Google s’ouvre dans ton navigateur. Une fois connecté, reviens dans Trame : c’est fait, et ça le reste (plus besoin de te reconnecter toutes les heures).' }),
    h('p', { class: 'muted', textContent: 'Trame ne verra QUE les fichiers qu’elle crée dans ton Drive (dossier « Trame-coffre »), jamais le reste, et tout y est chiffré.' }),
    m,
  )
  for (;;) {
    const ok = await dialog({ title: 'Google Drive', body, ok: 'Se connecter avec Google', wide: true })
    if (!ok) return null
    const auth = new DesktopGoogleAuth()
    toast('Termine la connexion dans la page Google ouverte dans ton navigateur…', 300_000)
    try {
      await auth.login()
      toast('Connecté à Google ✅ Vérification du Drive…')
      const storage = new DriveStorage(auth)
      await storage.check()
      return { auth, storage }
    } catch (e) {
      toast('Connexion Google interrompue', 2000)
      m.textContent = e instanceof Error ? e.message : String(e)
    }
  }
}
