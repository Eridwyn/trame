/**
 * Synchro du coffre avec un dossier (clé USB, SynologyDrive…) : réglages, statut, déclenchement.
 * Quand : à l'ouverture, quelques secondes après chaque enregistrement, toutes les minutes, et au
 * retour sur l'onglet.
 */
import { setIcon } from '../icons/icon'
import * as db from '../store/db'
import { critical } from './critical'
import { h, dialog, toast } from './dom'
import { storageInfo, askPersist, nearFull, describe as describeStorage } from '../store/persist'
import { syncOnce, forgetMemory, fetchVersion, fetchAsset, sentTest, forgetState, samePlace, reportOf, VaultMismatch, StorageEmptied, MassDeletion, STATE_KEY, type SyncReport } from '../sync/engine'
import { FolderStorage, folderSupported, permission, pickFolder } from '../sync/folder'
import { WebDavStorage, relayAvailable, type WebDavConfig } from '../sync/webdav'
import { PRESETS, presetOf, serverOf, presetError, presetProblem, TRAME_DIR } from '../sync/webdav-presets'
import type { Storage } from '../sync/storage'
import { DriveStorage } from '../sync/gdrive'
import { GoogleAuth, NeedsLogin, builtInClientId, forgetToken, DRIVE_ACCESS } from '../sync/google-auth'
import { DesktopGoogleAuth, desktopGoogleAvailable } from '../platform/desktop-google'
import { forgotNotice, tellForgot } from './google-forgot'
import { isDesktop, lieux, NativeFolderStorage, pickNativeFolder, defaultVaultHere, dossierInfo, dossiersAnciens } from '../platform/desktop'
import { cleanOrphans, findOrphans, usedAssets } from '../store/cleanup'
import { setMissingFetcher } from '../store/assets'
import type { Vault } from '../store/vault'
import { tooNew, VaultTooNew, type VaultHeader } from '../crypto/keys'
import { manualUpdateCheck } from './update'
import type { NoteStore } from '../store/notes'
import type { Version } from '../model'

export const FOLDER_KEY = 'sync:folder'
/** dernier dossier dont la synchro a été arrêtée : y revenir garde la base (un nom de dossier ne prouve rien) */
export const FOLDER_LAST = 'sync:folder-last'
/** réglages WebDAV (adresse, identifiant, mot de passe du NAS) : CHIFFRÉS comme le reste */
export const WEBDAV_KEY = 'sync:webdav'
/** identifiant OAuth Google (pas un secret) */
export const GDRIVE_KEY = 'sync:gdrive'
interface DriveConfig { clientId: string }
const GUIDE_GOOGLE = 'https://console.cloud.google.com/auth/clients'
/** Trame.exe : dossier du coffre (« @cle/Coffre » par défaut = à côté de l'exe ; « off » = pas de synchro) */
export const NATIVE_KEY = 'sync:native'
/** Trame.exe : un dossier EN PLUS du coffre local (SynologyDrive, OneDrive…), à côté de Drive ou du NAS */
export const NATIVE_PLUS_KEY = 'sync:native-plus'
/** état de synchro du coffre local de Trame.exe (celui de l'endroit en plus garde `sync:state`) */
export const LOCAL_STATE_KEY = 'sync:state:local'
/** relecture de l'endroit : toutes les minutes… */
const EVERY = 60_000
/** … et toutes les 10 s quand une note est ouverte dans une fenêtre visible (passage éclair : une requête si rien n'a bougé) */
const WATCH_EVERY = 10_000
/** envoi juste après un enregistrement (première écriture après une pause : environ 1 s)… */
const AFTER_SAVE = 1_000
/** … et pendant une frappe continue, au plus un envoi toutes les 4 s (la relecture de toute la base coûte) */
const SAVE_GAP = 4_000
/** renouvellement du jeton Google au prochain clic, 5 min avant l'échéance */
const RENEW_BEFORE = 5 * 60_000
/** audit 0.3.8 : ce que dit l'onglet en lecture seule (la synchro et ses réglages sont à l'autre onglet) */
export const SYNC_ELSEWHERE = 'La synchro tourne dans l’autre onglet de Trame : ferme-le pour changer ces réglages.'

export interface SyncHost {
  store: NoteStore
  vault: Vault
  commitEditor(): void
  isEditing(id: string): boolean
  refreshAfterSync(ids: string[], full?: boolean): Promise<void>
  banner(msg: string, kind: 'warn' | 'error', id?: string, action?: { label: string; run: () => void }): HTMLElement
  /** 0.3.12 : ferme les notes ouvertes à part (enregistrées), avant de changer de clé. */
  closeWindows?(): Promise<void>
  /** Ouvre l'écran « Nouvelle clé de secours » (mot de passe redemandé, comme depuis les réglages du coffre). */
  newRecovery?(): void
  /** « Libérer de la place » (stockage du navigateur presque plein ou plein). */
  freeSpace?(): void
  /** Le même texte a changé sur deux appareils : prévenir, et pouvoir voir les deux (lost.ts). */
  tellLost?(lost: SyncReport['lost']): Promise<void>
  spaceLevel?(): 'ok' | 'near' | 'full'
  /** Une note est-elle affichée (on relit alors l'endroit plus souvent, pour voir vite les modifs d'ailleurs) ? */
  noteOpen?(): boolean
}

/**
 * Message après une synchro où une version est partie dans l'historique (modifiée des deux côtés, ou copie
 * « en conflit » d'un outil de synchro) : la personne sait où la retrouver.
 */
export function conflictMessage(titles: string[]): string {
  const list = [...new Set(titles)]
  const names = list.slice(0, 3).map((t) => `« ${t} »`).join(', ') + (list.length > 3 ? ` et ${list.length - 3} autre(s)` : '')
  return list.length === 1
    ? `Une version de ${names} a été gardée dans l’historique (conflit de synchro avec un autre appareil) : 🕘 Versions pour la retrouver.`
    : `Une version de ${names} a été gardée dans l’historique de chaque note (conflit de synchro avec un autre appareil) : 🕘 Versions pour les retrouver.`
}

type Live = { phase: 'synchro' | 'efface'; done: number; total: number; start: number }
interface PlaceInfo { files?: number; bytes?: number; live?: Live | null; lastOk?: number }
type Status = { kind: 'off' } | { kind: 'wait' } | { kind: 'busy' } | { kind: 'ok'; at: number } | { kind: 'error'; msg: string } | { kind: 'reconnect' }

/** Arrêt « suppressions en masse » : ce que sont les fichiers, et quoi vérifier avant d'accepter. */
export function massDeletionText(e: MassDeletion, label: string): string {
  const n = (k: string, one: string, many: string) => (e.by[k] ? [`${e.by[k]} ${e.by[k] > 1 ? many : one}`] : [])
  const parts = [...n('n', 'note', 'notes'), ...n('v', 'ancienne version', 'anciennes versions'), ...n('a', 'image ou fichier joint', 'images ou fichiers joints'), ...n('m', 'réglage', 'réglages')]
  const what = parts.length ? ` (${parts.join(', ')}${e.by.n ? '' : ' ; aucune note'})` : ''
  const head = `⚠ Synchro arrêtée par sécurité avec « ${label} » : elle voudrait supprimer ${e.count} fichiers${what} `
  return e.where === 'ici'
    ? `${head}sur cet appareil, parce qu’ils ne sont plus à cet endroit. S’il est incomplet (non monté, en cours de copie), attends et réessaie. `
    : `${head}à cet endroit, parce qu’ils ne sont plus dans Trame sur cet appareil. Vérifie d’abord que tes notes sont toutes là ; s’il en manque, ne supprime rien. `
}

/**
 * Où va le coffre :
 *  - navigateur : UN endroit (`storage`) : dossier, NAS ou Google Drive ;
 *  - Trame.exe  : le coffre LOCAL (`local`, dossier « Coffre » à côté de l'exe ou ailleurs) est TOUJOURS
 *    synchronisé, et `storage` est un endroit EN PLUS (Google Drive, NAS ou un autre dossier). Les deux
 *    sont synchronisés l'un après l'autre, chacun avec son état : une panne de l'un n'arrête pas l'autre.
 */
export class SyncManager {
  /** l'endroit en plus (navigateur : le seul) */
  storage: Storage | null = null
  status: Status = { kind: 'off' }
  /** Trame.exe : le coffre local, toujours actif */
  local: NativeFolderStorage | null = null
  localStatus: Status = { kind: 'off' }
  private running: Promise<void> | null = null
  private again = false
  /** la relance demandée pendant une synchro n'est qu'automatique (n'insiste pas sur un endroit en pause) */
  private againAuto = true
  /** Ménage lancé après une synchro, qui continue en fond (les essais l'attendent avant de changer de base). */
  background: Promise<void> = Promise.resolve()
  private timer: ReturnType<typeof setTimeout> | null = null
  /** début du dernier passage (relecture régulière) */
  private lastStart = 0
  /** écritures déjà couvertes par une synchro (NoteStore.writes) et heure du dernier envoi après enregistrement */
  private seenWrites = 0
  private lastSaveSync = 0

  constructor(private app: SyncHost) {
    if (typeof document !== 'undefined') document.addEventListener('click', (e) => this.renewOnClick(e), true)
  }

  /**
   * audit 0.3.8 : onglet en lecture seule (Trame ouverte dans un autre onglet) : la synchro tourne LÀ-BAS. Ici,
   * rien ne se règle ni ne se lance : un second moteur écraserait les réglages de l'autre onglet et sa base.
   */
  private ro(): boolean { return this.app.store.readOnly }
  /** Lecture seule : refuse (avec un message) ; rend vrai si l'action doit s'arrêter là. */
  private refuse(): boolean {
    if (!this.ro()) return false
    toast(SYNC_ELSEWHERE, 6000)
    return true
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
    // audit 0.3.8 : jamais dans l'onglet en lecture seule (l'appli ne l'y lance pas ; garde en plus)
    if (this.ro()) { this.render(); return }
    setMissingFetcher((id) => this.fetchAsset(id))
    // réglages illisibles (erreur passagère d'IndexedDB) : on ne devine RIEN. Croire qu'il n'y a pas
    // d'endroit en plus ferait déplacer puis oublier son état (migrateLocalState) ; on s'arrête là.
    let dav: WebDavConfig | undefined, dir: FileSystemDirectoryHandle | undefined, gd: DriveConfig | undefined
    let root: string | undefined, plus: string | undefined
    try {
      dav = await db.get<WebDavConfig>('meta', WEBDAV_KEY)
      dir = await db.get<FileSystemDirectoryHandle>('meta', FOLDER_KEY)
      gd = await db.get<DriveConfig>('meta', GDRIVE_KEY)
      if (isDesktop()) { root = await db.get<string>('meta', NATIVE_KEY); plus = await db.get<string>('meta', NATIVE_PLUS_KEY) }
    } catch (e) {
      console.warn('Trame : réglages de synchro illisibles', e)
      this.setStatus({ kind: 'error', msg: 'réglages de synchro illisibles : recharge la page' })
      return
    }
    if (isDesktop()) {
      // audit 0.3.8 (M5 de 0.3.4) : un dossier réglé avant 0.3.0 n'a jamais été « choisi » ; l'exe le reprend
      // (une seule fois, au premier lancement de cette version, et seulement s'il contient déjà un coffre.json),
      // et il reste ensuite permis même si son coffre.json disparaît un moment
      const old = [root, plus].filter((x): x is string => typeof x === 'string' && !!x && x !== 'off')
      await dossiersAnciens(old).catch((e) => console.warn('Trame : reprise des dossiers réglés', e))
      // Trame.exe : le coffre local (à côté de l'exe, sur la clé) est TOUJOURS synchronisé, sans rien demander
      if (!root || root === 'off') root = (await lieux()).coffre // « off » : ancien réglage, le local ne s'arrête plus
      await migrateLocalState(!!(gd || dav || plus))
      this.local = new NativeFolderStorage(root)
      if (plus) this.storage = new NativeFolderStorage(plus)
    }
    if (gd) {
      this.auth = isDesktop() ? new DesktopGoogleAuth() : new GoogleAuth(gd.clientId)
      this.storage = new DriveStorage(this.auth)
    } else if (dav) {
      this.storage = new WebDavStorage(dav)
    } else if (!isDesktop() && dir && folderSupported()) {
      this.storage = new FolderStorage(dir)
      if (!(await permission(dir, false))) this.askReconnect()
    }
    if (this.local || this.storage) void this.syncNow(true)
    else void this.dailyCleanup()
    setInterval(() => {
      const watching = document.visibilityState === 'visible' && !!this.app.noteOpen?.()
      if (watching || Date.now() - this.lastStart >= EVERY - 1000) void this.syncNow(true)
    }, WATCH_EVERY)
    this.seenWrites = this.app.store.writes
    this.app.store.onState(() => {
      const store = this.app.store
      if (store.state.kind !== 'saved' || !this.active()) return
      // seulement après une VRAIE écriture (un enregistrement sans rien à écrire ne relance rien)
      if (store.writes === this.seenWrites) return
      this.seenWrites = store.writes
      // déjà prévu : on ne repousse pas (pendant une frappe continue, un envoi part quand même)
      if (this.timer) return
      const wait = Math.max(AFTER_SAVE, this.lastSaveSync + SAVE_GAP - Date.now())
      this.timer = setTimeout(() => { this.timer = null; this.lastSaveSync = Date.now(); void this.syncNow(true) }, wait)
    })
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void this.syncNow(true) })
    this.render()
  }

  /** Y a-t-il un endroit à synchroniser ? (`auto` : sans insister sur un endroit en pause) */
  private active(auto = true) { return !!this.local || (!!this.storage && !(auto && this.status.kind === 'reconnect')) }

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

  /** « Changer toutes les clés » : suit l'avancement de chaque endroit (voir rotate) */
  watch: ((w: { place: string; phase: 'efface' | 'synchro'; done: number; total: number }) => void) | null = null
  private placeOf(stateKey: string) { return stateKey === LOCAL_STATE_KEY && this.local ? `coffre local « ${this.local.label} »` : this.placeName() }

  /** panneau Synchronisation : ce qu'on sait de chaque endroit (contenu, avancement, dernière réussite) */
  private info: Record<'local' | 'plus', PlaceInfo> = { local: {}, plus: {} }
  private panelUpdate: (() => void) | null = null
  private track(stateKey: string, live: Live | null | undefined, extra: Partial<PlaceInfo> = {}) {
    const i = this.info[stateKey === LOCAL_STATE_KEY ? 'local' : 'plus']
    if (live !== undefined) i.live = live && live.done < live.total ? { ...live, start: i.live?.phase === live.phase && i.live.total === live.total ? i.live.start : Date.now() } : null
    Object.assign(i, extra)
    this.panelUpdate?.()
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

  private lines: { text: string; warn: boolean } | null = null
  /** appelé après chaque changement d'état (tableau de bord) */
  onRender: (() => void) | null = null
  /** État en une phrase, pour le tableau de bord. */
  summary(): { text: string; warn: boolean } {
    if (!this.lines) this.render()
    const l = this.lines ?? { text: '', warn: false }
    return { text: l.text.replace(/ \(clic pour régler\)/, '').replace('Synchro : ', '') || 'pas de synchro', warn: l.warn }
  }

  render() {
    // panneau : dernière réussite retenue, avancement oublié une fois le passage fini
    for (const [k, x] of [['local', this.localStatus], ['plus', this.status]] as const) {
      if (x.kind === 'ok') this.info[k].lastOk = x.at
      if (x.kind !== 'busy') this.info[k].live = null
    }
    this.panelUpdate?.()
    const b = document.getElementById('syncBtn')
    if (!b) return
    const s = this.status, l = this.localStatus
    const bad = (x: Status) => x.kind === 'error' || x.kind === 'reconnect'
    setIcon(b, bad(s) || bad(l) ? 'warn' : s.kind === 'busy' || l.kind === 'busy' ? 'sync' : 'cloud')
    b.classList.toggle('off', s.kind === 'off' && l.kind === 'off')
    b.classList.toggle('bad', bad(s) || bad(l))
    const hm = (t: number) => new Date(t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })
    const line = (x: Status, label: string) => x.kind === 'off' ? `Synchro : pas de dossier choisi (clic pour régler)`
      : x.kind === 'busy' ? `Synchro en cours avec « ${label} »…`
      : x.kind === 'wait' ? `« ${label} » : en attente`
      : x.kind === 'ok' ? `Synchronisé avec « ${label} » à ${hm(x.at)}`
      : x.kind === 'reconnect' ? (this.storage instanceof DriveStorage ? 'Google Drive en pause : connexion à renouveler' + (isDesktop() ? ' (☁ pour te reconnecter)' : ' (le prochain clic s’en charge)') : `« ${label} » en pause : accès au dossier à réautoriser`)
      : `« ${label} » : synchro impossible : ${x.msg}`
    const lines: string[] = []
    // audit 0.3.8 : onglet en lecture seule : la synchro est celle de l'autre onglet (jamais « pas de dossier choisi »)
    if (this.ro()) lines.push('Synchro : gérée par l’autre onglet de Trame')
    else {
      if (this.local) lines.push(line(l, this.local.label))
      if (this.storage) lines.push(line(s, this.placeName()))
      else if (!this.local) lines.push(line(s, ''))
      else lines.push('Pas de copie ailleurs (☁ pour ajouter Google Drive, ton NAS ou un dossier)')
    }
    b.title = lines.join('\n')
    this.lines = { text: lines.join('\n'), warn: bad(s) || bad(l) }
    this.onRender?.()
    // navigateur sans aucune synchro : le coffre n'existe qu'ici, on le rappelle discrètement
    const alone = !isDesktop() && !this.local && !this.storage && !this.ro()
    let pill = document.getElementById('oneCopy')
    if (alone && !pill) {
      pill = h('button', { id: 'oneCopy', class: 'one-copy', type: 'button', textContent: 'Une seule copie : ce navigateur', title: 'Tes notes ne sont rangées que dans ce navigateur. Clique pour choisir une copie ailleurs (Google Drive, NAS, dossier).' })
      pill.onclick = () => void this.openPanel()
      b.closest('.brand')?.after(pill)
    } else if (!alone) pill?.remove()
  }

  /** Nom de l'endroit en plus, pour les messages. */
  private placeName() {
    const st = this.storage
    return st instanceof DriveStorage ? 'Google Drive' : st instanceof WebDavStorage ? `NAS ${st.label}` : st?.label ?? ''
  }

  /**
   * Lance une synchro (une seule à la fois ; une demande pendant qu'elle tourne en relance une après).
   * `auto` (minuterie, après un enregistrement) : un endroit en pause (connexion à refaire) est laissé de
   * côté ; une demande de la personne (ou à la fermeture) le retente.
   */
  syncNow(auto = false): Promise<void> {
    // audit 0.3.8 : l'onglet en lecture seule ne lance jamais de synchro
    if (this.ro() || !this.active(auto)) return Promise.resolve()
    // synchro en pause (« Alléger l'historique ») : elle repart dès la fin de la pause
    if (this.held) { this.again = true; this.againAuto &&= auto; return this.held.then(() => this.running ?? undefined) }
    // une synchro tourne déjà : on attend aussi celle qui la suit (à la fermeture, la dernière modif doit partir)
    if (this.running) { this.again = true; this.againAuto &&= auto; return this.running.then(() => this.running ?? undefined) }
    this.lastStart = Date.now()
    this.running = this.run(auto).finally(() => {
      this.running = null
      if (this.again) { const a = this.againAuto; this.again = false; this.againAuto = true; void this.syncNow(a) }
    })
    return this.running
  }

  /** Endroits réglés (coffre local de Trame.exe, endroit en plus) : leurs noms, pour « Changer toutes les clés ». */
  rotatePlaces(): string[] {
    const out: string[] = []
    if (this.local) out.push(`coffre local « ${this.local.label} »`)
    if (this.storage) out.push(this.placeName())
    return out
  }

  /**
   * « Changer toutes les clés » : synchronise d'abord avec l'ancienne clé (les notes écrites ailleurs arrivent
   * ici, sinon elles seraient perdues avec l'ancien coffre), puis, synchro en pause, lance `fn` (le
   * rechiffrement), puis synchronise avec la nouvelle clé (chaque endroit est vidé puis rempli à nouveau).
   * Rend un message d'erreur si la première synchro a échoué (rien n'est alors changé).
   */
  async rotate<T>(fn: () => Promise<T>, step?: (s: 'avant' | 'rechiffre' | 'remplace') => void): Promise<{ error: string } | { value: T; replaced: string[]; failed: string[] }> {
    const err = (x: Status) => (x.kind === 'error' ? x.msg : x.kind === 'reconnect' ? 'accès à réautoriser' : null)
    if (this.local || this.storage) {
      step?.('avant')
      await this.syncNow()
      const e = (this.local ? err(this.localStatus) : null) ?? (this.storage ? err(this.status) : null)
      if (e) return { error: e }
    }
    step?.('rechiffre')
    const value = await this.paused(async () => { forgetMemory(); return fn() })
    if (!this.local && !this.storage) return { value, replaced: [], failed: [] }
    step?.('remplace')
    await this.syncNow()
    const replaced: string[] = [], failed: string[] = []
    if (this.local) (err(this.localStatus) ? failed : replaced).push(`coffre local « ${this.local.label} »`)
    if (this.storage) (err(this.status) ? failed : replaced).push(this.placeName())
    return { value, replaced, failed }
  }

  private held: Promise<void> | null = null
  /**
   * audit 0.3.8 : `fn` tourne synchro en pause. Le passage en cours est attendu, le suivant attend la fin
   * de `fn`, puis repart s'il a été demandé entre-temps. Sert à « Alléger l'historique » : un passage qui
   * croise l'allègement ne doit pas prendre une version retirée d'ici pour une version supprimée.
   */
  async paused<T>(fn: () => Promise<T>): Promise<T> {
    while (this.held) await this.held.catch(() => {})
    let release!: () => void
    this.held = new Promise<void>((r) => { release = r })
    try {
      while (this.running) await this.running.catch(() => {})
      return await fn()
    } finally {
      this.held = null
      if (this.again) { const a = this.againAuto; this.again = false; this.againAuto = true; void this.syncNow(a) }
      release()
    }
  }

  /**
   * Suppressions en masse confirmées par la personne, par endroit (clé de son état) : l'accord ne sert
   * qu'au passage qui l'utilise (une synchro déjà en cours ne l'efface pas), et pas plus de 10 minutes.
   */
  private allowDel = new Map<string, { count: number; where: string; until: number }>()

  /** `busy` : appelé quand un fichier part ou arrive vraiment ; un passage où rien ne bouge ne fait pas tourner ⟳ */
  private hooks(busy: () => void, stateKey: string) {
    return {
      busy,
      allowMassDeletion: (n: number, where: string) => {
        const a = this.allowDel.get(stateKey)
        if (!a || a.where !== where || n > a.count || Date.now() > a.until) return false
        this.allowDel.delete(stateKey)
        return true
      },
      isDirty: (id: string) => this.app.store.isDirty(id) || this.app.isEditing(id),
      usedAssets: (without?: Set<string>) => usedAssets([...this.app.store.notes.values()], without),
      progress: (done: number, total: number) => { this.progress(done, total); this.track(stateKey, { phase: 'synchro', done, total, start: 0 }); this.watch?.({ place: this.placeOf(stateKey), phase: 'synchro', done, total }) },
      erasing: (done: number, total: number) => { this.track(stateKey, { phase: 'efface', done, total, start: 0 }); this.watch?.({ place: this.placeOf(stateKey), phase: 'efface', done, total }) },
      listed: (files: number, bytes: number | undefined) => this.track(stateKey, undefined, { files, bytes }),
      // les notes arrivent avant l'historique : on les montre sans attendre la fin
      storeDone: async (store: string, r: SyncReport) => { if (store === 'notes') await this.refreshChanged(r) },
    }
  }

  /** Écritures déjà envoyées partout par le dernier passage réussi (-1 : pas encore) : voir closeSync. */
  private sentWrites = -1
  private closing = false
  /**
   * 0.3.11 : synchro de la fermeture. Rien d'écrit depuis le dernier passage réussi : rien à envoyer, la fenêtre
   * se ferme tout de suite (avant, un passage complet relisait tout l'endroit, plusieurs secondes avec Drive).
   * Sinon, un passage sans le ménage du jour. `progress` : fichiers envoyés / à envoyer.
   */
  async closeSync(progress?: (done: number, total: number) => void): Promise<'aucune' | 'a-jour' | 'envoye' | 'erreur'> {
    if (this.ro() || !this.active(false)) return 'aucune'
    if (!this.running && !this.held && this.app.store.writes === this.sentWrites) return 'a-jour'
    this.closing = true
    const before = this.watch
    this.watch = (w) => { before?.(w); if (w.phase === 'synchro') progress?.(w.done, w.total) }
    try { await this.syncNow() } finally { this.watch = before }
    const bad = (x: Status) => x.kind === 'error' || x.kind === 'reconnect'
    return (this.local && bad(this.localStatus)) || (this.storage && bad(this.status)) ? 'erreur' : 'envoye'
  }

  private async run(auto: boolean) {
    try {
      if (!this.app.vault.unlocked || this.ro()) return
      this.app.commitEditor()
      await this.app.store.flush()
      const writes = this.app.store.writes
      // ce qui vient d'être écrit part avec ce passage : l'envoi prévu après l'enregistrement est inutile
      if (this.timer) { clearTimeout(this.timer); this.timer = null }
      this.seenWrites = this.app.store.writes
      // 1. le coffre local (Trame.exe), toujours ; 2. l'endroit en plus
      const okLocal = this.local ? await this.runLocal() : true
      const okPlus = await this.runPlus(auto)
      // ménage des fichiers joints : seulement quand TOUT est à jour (jamais pendant une synchro, ni après
      // une synchro ratée : un nouvel appareil n'a pas encore reçu les notes qui utilisent ses images)
      if (okLocal && okPlus) {
        this.sentWrites = writes
        // à la fermeture, pas de ménage : il attendra le prochain lancement
        if (!this.closing) { this.background = this.dailyCleanup(); await this.background }
      }
    } catch (e) {
      // rien ne doit passer inaperçu (enregistrement impossible avant la synchro…)
      this.setStatus({ kind: 'error', msg: e instanceof Error ? e.message : String(e) })
    }
  }

  /** Accord « Supprimer ces N fichiers » donné pour un endroit. */
  private allow(stateKey: string, count: number, where: 'ici' | 'là-bas') {
    if (this.refuse()) return
    const until = Date.now() + 10 * 60_000
    this.allowDel.set(stateKey, { count, where, until })
    // Trame.exe : supprimer ICI ce qui a disparu d'un endroit, c'est aussi le supprimer de l'autre au
    // passage suivant : l'accord vaut pour lui aussi (pas de seconde confirmation)
    const other = !this.local ? null : stateKey === LOCAL_STATE_KEY ? (this.storage ? STATE_KEY : null) : LOCAL_STATE_KEY
    if (where === 'ici' && other && !this.allowDel.has(other)) this.allowDel.set(other, { count, where: 'là-bas', until })
  }

  /** Arrêt de sécurité (stockage vidé, suppressions en masse) : bandeau avec la décision à prendre. */
  private safetyStop(e: StorageEmptied | MassDeletion, label: string, stateKey: string) {
    // un bandeau par endroit : l'arrêt du coffre local et celui de l'endroit en plus ne s'écrasent pas
    const b = this.app.banner('', 'error', stateKey === LOCAL_STATE_KEY ? 'syncSafetyLocal' : 'syncSafety')
    b.textContent = ''
    if (e instanceof StorageEmptied) {
      b.append(e.dir
        ? `⚠ Synchro arrêtée : une partie de ton coffre (sous-dossier « ${e.dir} ») a disparu de « ${label} » (dossier déplacé, copie incomplète, lecteur mal monté ?). Rien n’a été supprimé ici. Vérifie l’endroit puis réessaie ; s’il est incomplet exprès, recopie ton coffre dedans. `
        : `⚠ Synchro arrêtée : ton coffre a disparu de « ${label} » (dossier vidé, déplacé, ou lecteur non branché ?). Rien n’a été supprimé ici. Vérifie l’endroit puis réessaie ; s’il est vide exprès, recopie ton coffre dedans. `)
      const again = h('button', { class: 'btn small', type: 'button', textContent: 'Réessayer' })
      again.onclick = () => { b.remove(); void this.syncNow() }
      const copy = h('button', { class: 'btn small', type: 'button', textContent: 'Recopier mon coffre ici' })
      copy.onclick = async () => { b.remove(); await forgetState(stateKey); void this.syncNow() }
      b.append(again, ' ', copy)
    } else {
      b.append(massDeletionText(e, label))
      const again = h('button', { class: 'btn small', type: 'button', textContent: 'Réessayer' })
      again.onclick = () => { b.remove(); void this.syncNow() }
      const go = h('button', { class: 'btn small danger', type: 'button', textContent: `Supprimer ces ${e.count} fichiers` })
      go.onclick = () => { b.remove(); this.allow(stateKey, e.count, e.where); void this.syncNow() }
      b.append(again, ' ', go)
    }
  }

  /** Le stockage contient un coffre d'un format plus récent : synchro arrêtée (rien lu ni écrit), on le dit une fois. */
  private tooNewBanner() {
    if (document.getElementById('syncTooNew')) return
    const b = this.app.banner('Ton coffre a été mis au format d’une version plus récente de Trame (sur un autre appareil). La synchro est en pause, rien n’a été modifié : mets Trame à jour ici pour la reprendre.', 'warn', 'syncTooNew')
    b.append(h('button', {
      class: 'btn small', type: 'button', textContent: isDesktop() ? 'Mettre à jour' : 'Recharger',
      onclick: () => { if (isDesktop()) void manualUpdateCheck(this.app as unknown as Parameters<typeof manualUpdateCheck>[0]); else location.reload() },
    }))
  }

  /** L'endroit en plus (navigateur : le seul). Rend vrai si tout s'est bien passé (ou rien à faire). */
  private async runPlus(auto: boolean): Promise<boolean> {
    const st = this.storage
    if (!st) return true
    if (auto && this.status.kind === 'reconnect') return false
    let rep: SyncReport
    try {
      rep = await syncOnce(this.app.vault, st, this.hooks(() => this.setStatus({ kind: 'busy' }), STATE_KEY), STATE_KEY)
    } catch (e) {
      this.progress(0, 0)
      await this.showPartial(e)
      if (e instanceof StorageEmptied || e instanceof MassDeletion) { this.setStatus({ kind: 'error', msg: e.message }); this.safetyStop(e, this.placeName(), STATE_KEY); return false }
      if (e instanceof VaultMismatch) { this.setStatus({ kind: 'error', msg: 'autre coffre à cet endroit' }); void this.offerJoin(e.remote); return false }
      if (e instanceof VaultTooNew) { this.setStatus({ kind: 'error', msg: 'Trame à mettre à jour' }); this.tooNewBanner(); return false }
      const msg = e instanceof Error ? e.message : String(e)
      // Google : jeton expiré → en pause sans bandeau, le prochain clic renouvelle (bandeau si ça a échoué)
      if (e instanceof NeedsLogin && st instanceof DriveStorage && !this.renewFailed && !isDesktop()) { this.setStatus({ kind: 'reconnect' }); return false }
      if ((e as DOMException)?.name === 'NotAllowedError' || e instanceof NeedsLogin) { this.askReconnect(); return false }
      this.setStatus({ kind: 'error', msg })
      return false
    }
    this.progress(0, 0)
    this.setStatus({ kind: 'ok', at: Date.now() })
    document.getElementById('syncBanner')?.remove()
    document.getElementById('syncSafety')?.remove() // l'arrêt de sécurité est réglé
    await this.after(rep, this.local ? `de ${this.placeName()}` : 'du dossier de synchro')
    return true
  }

  /** Trame.exe : synchro avec le coffre local. Une erreur ici n'empêche pas l'endroit en plus. */
  private async runLocal(retried = false): Promise<boolean> {
    const st = this.local!
    let rep: SyncReport
    try {
      rep = await syncOnce(this.app.vault, st, this.hooks(() => { this.localStatus = { kind: 'busy' }; this.render() }, LOCAL_STATE_KEY), LOCAL_STATE_KEY)
    } catch (e) {
      this.progress(0, 0)
      await this.showPartial(e)
      if (e instanceof VaultMismatch && !retried && this.app.vault.header) {
        // le dossier local contient un AUTRE coffre (on vient d'en rejoindre un ailleurs) : on n'y touche
        // pas, le coffre local va à côté, dans son propre dossier
        const root = `${st.root}-${this.app.vault.header.id.slice(0, 6)}`
        await db.put('meta', root, NATIVE_KEY)
        await forgetState(LOCAL_STATE_KEY)
        this.local = new NativeFolderStorage(root)
        toast(`Le dossier « ${st.label} » contient un autre coffre Trame : il est laissé tel quel. Ce coffre-ci est maintenant rangé dans « ${this.local.label} ».`, 9000)
        return this.runLocal(true)
      }
      if (e instanceof StorageEmptied || e instanceof MassDeletion) this.safetyStop(e, st.label, LOCAL_STATE_KEY)
      if (e instanceof VaultTooNew) this.tooNewBanner()
      this.localStatus = { kind: 'error', msg: e instanceof VaultMismatch ? 'autre coffre dans ce dossier' : e instanceof Error ? e.message : String(e) }
      this.render()
      return false
    }
    this.progress(0, 0)
    this.localStatus = { kind: 'ok', at: Date.now() }; this.render()
    document.getElementById('syncSafetyLocal')?.remove()
    await this.after(rep, 'du coffre local')
    return true
  }

  /** Combien de `changedNotes` de chaque passage ont déjà été montrés (storeDone puis after : jamais deux fois). */
  private shown = new WeakMap<SyncReport, number>()
  /** Relit seulement les notes changées depuis le dernier rafraîchissement de ce passage. */
  private async refreshChanged(rep: SyncReport) {
    const from = this.shown.get(rep) ?? 0
    const ids = [...new Set(rep.changedNotes.slice(from))]
    this.shown.set(rep, rep.changedNotes.length)
    if (ids.length) await this.app.refreshAfterSync(ids)
  }

  /**
   * Synchro interrompue (réseau coupé, arrêt de sécurité…) : ce qui a déjà été reçu ou supprimé ici
   * est montré quand même (sinon on éditerait un texte périmé, qui repartirait vers les autres appareils).
   */
  private async showPartial(e: unknown) {
    const part = reportOf(e)
    if (part) await this.refreshChanged(part).then(() => this.app.tellLost?.(part.lost)).catch((err) => console.warn('Trame : rafraîchissement après synchro interrompue', err))
  }

  /** Ce qui suit une synchro réussie : rafraîchir, prévenir des conflits, ménage. */
  private async after(rep: SyncReport, from: string) {
    await this.refreshChanged(rep)
    // tranchés par la synchro : dit avec les deux textes sous la main ; le reste vient d'un outil de synchro
    const copies = [...rep.conflicts]
    for (const x of rep.lost) { const i = copies.indexOf(x.title); if (i >= 0) copies.splice(i, 1) }
    if (copies.length) toast(conflictMessage(copies), 9000)
    await this.app.tellLost?.(rep.lost)
    if (rep.headerAdopted) toast(rep.headerLost.includes('password')
      ? 'Le mot de passe a aussi été changé sur un autre appareil, juste avant la synchro : c’est celui de l’autre appareil qui compte maintenant, c’est lui qu’il faudra saisir ici.'
      : 'Ton mot de passe a été changé sur un autre appareil : c’est le nouveau qu’il faudra saisir ici.', 9000)
    if (rep.headerLost.includes('recovery')) {
      this.app.banner('⚠ La clé de secours créée sur cet appareil ne marche plus : la sécurité du coffre a aussi été changée sur un autre appareil avant la synchro, et c’est son réglage qui a été gardé. Crée une nouvelle clé de secours et range-la à la place de l’ancienne. ',
        'warn', 'recoveryLost', this.app.newRecovery ? { label: 'Créer une nouvelle clé de secours', run: () => { document.getElementById('recoveryLost')?.remove(); this.app.newRecovery?.() } } : undefined)
    }
    if (rep.rejected.length) this.app.banner(`⚠ ${rep.rejected.length} fichier(s) ${from} sont abîmés ou ne viennent pas de ce coffre : ignorés (rien n’a été modifié ici).`, 'warn', 'syncRejected')
  }

  /** Ménage des fichiers joints orphelins, une fois par jour au plus. */
  private async dailyCleanup() {
    try {
      const last = (await db.get<number>('meta', 'cleanup:last')) ?? 0
      if (Date.now() - last < 864e5 || !this.app.vault.unlocked || this.ro() || critical()) return // restauration en cours : une image peut attendre sa note
      await this.app.store.flush()
      const r = await cleanOrphans(undefined, [...this.app.store.notes.values()], this.app.store)
      if (r.removed) console.info(`Trame : ménage de ${r.removed} fichier(s) orphelin(s), ${(r.bytes / 1e6).toFixed(1)} Mo`)
    } catch (e) { console.warn('Trame : ménage', e) }
  }

  // ------------------------------------------------------------------ réglages
  /**
   * `sameEntry` (dossier du navigateur) : le dossier choisi est-il le même que l'ancien (isSameEntry) ?
   * Revenir au MÊME endroit garde la base de la synchro : rien n'est relu, et ce qui a été supprimé
   * ailleurs entre-temps ne revient pas. Un autre endroit repart de zéro.
   */
  private async use(st: Storage, what: string, sameEntry = true) {
    if (this.refuse()) return
    if (!sameEntry || !(await samePlace(st, STATE_KEY))) await forgetState(STATE_KEY)
    this.storage = st
    this.setStatus({ kind: 'wait' })
    document.getElementById('syncBanner')?.remove()
    toast(`${what} : première synchro…`)
    await this.syncNow()
    if (this.status.kind === 'ok') toast('Synchro faite ✅')
  }

  /** Juste après la création d'un coffre : proposer tout de suite où le ranger pour le retrouver partout. */
  async offerFirstSync() {
    if (this.refuse()) return
    const opts: [string, string][] = [['drive', '☁ Google Drive'], ['nas', '🖧 Mon NAS ou mon cloud (kDrive, Nextcloud…)']]
    if (folderSupported() || isDesktop()) opts.push(['folder', '📁 Un dossier (clé USB, SynologyDrive…)'])
    const where = isDesktop()
      ? await choice('Une copie ailleurs ?', opts, 'Plus tard', 'Ton coffre est rangé (chiffré) dans le dossier « Coffre » à côté de Trame. Pour le retrouver sur tes autres appareils (et en ligne), Trame peut en garder EN PLUS une copie sur Google Drive, ton NAS ou un dossier synchronisé. Tu pourras changer plus tard avec ☁.')
      : await choice('Où ranger ton coffre ?', opts, 'Plus tard', 'Pour retrouver tes notes sur tes autres appareils (et en ligne), Trame range une copie chiffrée de ton coffre là où tu veux. Tu pourras changer plus tard avec ☁.')
    if (where === 'drive') await this.chooseDrive()
    else if (where === 'nas') await this.chooseWebDav()
    else if (where === 'folder') await this.choose()
  }

  async chooseWebDav() {
    if (this.refuse()) return
    const cur = await db.get<WebDavConfig>('meta', WEBDAV_KEY).catch(() => undefined)
    const cfg = await webdavForm(cur)
    if (!cfg) return
    await db.put('meta', cfg, WEBDAV_KEY)
    await db.del('meta', [FOLDER_KEY, GDRIVE_KEY, NATIVE_PLUS_KEY])
    this.auth = null
    await this.use(new WebDavStorage(cfg), `NAS « ${new WebDavStorage(cfg).label} »`)
  }

  async chooseDrive() {
    if (this.refuse()) return
    const cur = await db.get<DriveConfig>('meta', GDRIVE_KEY).catch(() => undefined)
    const r = await driveForm(cur?.clientId)
    if (!r) return
    await db.put('meta', { clientId: r.auth.clientId } satisfies DriveConfig, GDRIVE_KEY)
    await db.del('meta', [FOLDER_KEY, WEBDAV_KEY, NATIVE_PLUS_KEY])
    this.auth = r.auth
    this.renewFailed = false
    await this.use(r.storage, 'Google Drive')
  }

  async choose() {
    if (this.refuse()) return
    if (isDesktop()) {
      // Trame.exe : un dossier EN PLUS du coffre local (SynologyDrive, OneDrive, autre clé…)
      const root = await pickNativeFolder().catch(() => null)
      if (!root) return
      if (root === this.local?.root) { toast('C’est déjà le dossier du coffre local.'); return }
      await db.put('meta', root, NATIVE_PLUS_KEY)
      const f = await forgetToken(DRIVE_ACCESS) // Drive remplacé : jeton effacé et révoqué chez Google
      if (forgotNotice(f, 'drive')) void tellForgot(f, 'drive') // audit 0.3.8 : dit si l'accès reste ouvert chez Google
      await db.del('meta', [WEBDAV_KEY, FOLDER_KEY, GDRIVE_KEY, 'sync:gtoken'])
      this.auth = null
      const st = new NativeFolderStorage(root)
      await this.use(st, `Dossier « ${st.label} »`)
      return
    }
    if (!folderSupported()) { await dialog({ title: 'Synchro par dossier', body: 'Ce navigateur ne sait pas écrire dans un dossier. Utilise Chrome ou Edge.', cancel: false }); return }
    let dir: FileSystemDirectoryHandle
    try { dir = await pickFolder() } catch { return }
    // synchro arrêtée puis reprise dans le même dossier : ce qui avait été synchronisé compte encore (0.3.22)
    const old = (await db.get<FileSystemDirectoryHandle>('meta', FOLDER_KEY).catch(() => undefined)) ?? (await db.get<FileSystemDirectoryHandle>('meta', FOLDER_LAST).catch(() => undefined))
    const same = !!old && (await old.isSameEntry(dir).catch(() => false))
    await db.put('meta', dir, FOLDER_KEY)
    await db.del('meta', [WEBDAV_KEY, GDRIVE_KEY])
    await this.use(new FolderStorage(dir), `Dossier « ${dir.name} »`, same)
  }

  /** Arrête la synchro avec l'endroit en plus (Trame.exe : le coffre local continue). */
  async disconnect() {
    if (this.refuse()) return
    // la base de la synchro est gardée (elle dit de quel endroit elle vient) : revenir au même endroit
    // plus tard ne relit rien et ne fait pas revenir ce qui a été supprimé ailleurs entre-temps
    if (this.storage instanceof FolderStorage) await db.put('meta', this.storage.dir, FOLDER_LAST)
    const f = await forgetToken(DRIVE_ACCESS) // Google Drive : jeton effacé et révoqué chez Google (sans attendre)
    await db.del('meta', [FOLDER_KEY, WEBDAV_KEY, GDRIVE_KEY, 'sync:gtoken', NATIVE_PLUS_KEY])
    this.storage = null
    this.auth = null
    document.getElementById('syncBanner')?.remove()
    this.setStatus({ kind: 'off' })
    toast(this.local ? 'Copie arrêtée (son contenu n’est pas touché). Le coffre local continue.' : 'Synchro arrêtée (le contenu du dossier ou du NAS n’est pas touché)')
    // audit 0.3.8 : accès Google encore ouvert (Agenda branché, ou hors ligne) : on le dit, avec la marche à suivre
    if (forgotNotice(f, 'drive')) void tellForgot(f, 'drive')
  }

  /** Y a-t-il un stockage synchronisé (coffre local de Trame.exe, Drive, NAS, dossier) ? */
  connected(): boolean { return !!this.local || !!this.storage }

  /**
   * audit 0.3.8 : les endroits RÉGLÉS (enregistrés dans la base), et non ceux de ce gestionnaire : un onglet en
   * lecture seule ne démarre pas la synchro, et un endroit illisible au démarrage reste réglé. Trame.exe : le
   * coffre local l'est toujours. null : réglages illisibles (on ne sait pas : rien n'est tenu pour envoyé).
   */
  async places(): Promise<{ local: boolean; plus: boolean } | null> {
    try {
      const keys = [WEBDAV_KEY, FOLDER_KEY, GDRIVE_KEY, ...(isDesktop() ? [NATIVE_PLUS_KEY] : [])]
      const plus = (await Promise.all(keys.map((k) => db.get('meta', k)))).some((v) => v !== undefined && v !== null)
      return { local: isDesktop() || !!this.local, plus: plus || !!this.storage }
    } catch (e) {
      console.warn('Trame : réglages de synchro illisibles', e)
      return null
    }
  }

  /** Une synchro est-elle réglée (enregistrée), même si elle ne tourne pas dans cet onglet ? Illisible : oui, par prudence. */
  async configured(): Promise<boolean> {
    const p = await this.places()
    return !p || p.local || p.plus
  }

  /**
   * « Alléger l'historique » : test « cette version est déjà dans le stockage synchronisé ». undefined :
   * aucune synchro réglée (l'allègement ne dépend alors de rien).
   * audit 0.3.8 : avec un endroit en plus (Drive, NAS, dossier), la version doit y être : le coffre local de
   * Trame.exe ne suffit pas (la synchro va toujours d'ici vers chaque endroit, jamais de l'un à l'autre :
   * retirée d'ici, elle n'atteindrait jamais Drive ni les autres appareils).
   */
  async sentTest(): Promise<((key: [string, number], rec: unknown) => Promise<boolean>) | undefined> {
    const p = await this.places()
    if (!p) return async () => false
    const keys = p.plus ? [STATE_KEY] : p.local ? [LOCAL_STATE_KEY] : []
    return keys.length ? sentTest(this.app.vault, keys) : undefined
  }

  /**
   * Relit une version retirée de cet appareil (« Alléger l'historique ») dans le stockage synchronisé :
   * coffre local de Trame.exe d'abord, puis l'endroit en plus. Rend la version, ou un message clair.
   */
  async fetchVersion(noteId: string, t: number): Promise<{ version: Version } | { error: string }> {
    const places = [this.local, this.storage].filter((x): x is Storage => !!x)
    if (!places.length) return { error: 'Cette version a été retirée de cet appareil pour libérer de la place. Elle est gardée dans ton stockage synchronisé, mais aucune synchro n’est réglée ici : règle-la (☁) pour la consulter.' }
    let failed = ''
    for (const st of places) {
      try {
        const v = await fetchVersion(this.app.vault, st, noteId, t)
        if (v) return { version: v }
      } catch (e) { failed = e instanceof Error ? e.message : String(e) }
    }
    if (failed) return { error: `Cette version a été retirée de cet appareil. Impossible de la relire dans le stockage synchronisé pour l’instant (${failed}) : vérifie la connexion (☁) puis réessaie.` }
    return { error: 'Cette version a été retirée de cet appareil, et elle n’est pas non plus dans le stockage synchronisé : soit elle y a été supprimée entre-temps (historique éclairci sur un autre appareil), soit elle n’y avait jamais été envoyée quand elle a été retirée d’ici (avant Trame 0.3.5).' }
  }

  /**
   * audit 0.3.8 bis (M2) : un fichier joint retiré de cet appareil, qu'une note affichée utilise de nouveau, est
   * relu dans le stockage synchronisé (coffre local de Trame.exe d'abord). null : rien pour en juger maintenant.
   */
  async fetchAsset(id: string): Promise<boolean | null> {
    if (this.ro() || !this.app.vault.unlocked) return null
    const places = [this.local, this.storage].filter((x): x is Storage => !!x)
    if (!places.length) return null
    let unsure = false
    for (const st of places) {
      try { if (await fetchAsset(this.app.vault, st, id)) return true }
      catch (e) { unsure = true; console.warn('Trame : fichier joint absent d’ici', e) }
    }
    return unsure ? null : false
  }

  /** Trame.exe : ranger le coffre local ailleurs (autre dossier, autre disque). */
  async moveLocal() {
    if (this.refuse()) return
    const root = await pickNativeFolder().catch(() => null)
    if (!root || !this.local || root === this.local.root) return
    if (this.storage instanceof NativeFolderStorage && this.storage.root === root) { toast('Ce dossier sert déjà de copie en plus.'); return }
    const st = new NativeFolderStorage(root)
    // comme pour l'endroit en plus (use) : revenir au MÊME endroit garde la base. Sinon elle repart de zéro,
    // et si le dossier contient déjà une copie de ce coffre (ancienne clé USB…), ce qui a été supprimé ici
    // depuis y reviendrait : on prévient avant
    if (!(await samePlace(st, LOCAL_STATE_KEY))) {
      const old = await dossierInfo(root).then((i) => i.coffre, () => false)
      if (old) {
        const ok = await dialog({
          title: 'Ce dossier contient déjà un coffre',
          body: `« ${st.label} » contient déjà une copie de coffre Trame (une ancienne clé USB, une ancienne sauvegarde ?). Si c’est une ancienne copie de celui-ci, les notes supprimées ici depuis vont réapparaître (rien n’est perdu, tu pourras les supprimer de nouveau). S’il s’agit d’un autre coffre, il n’est pas touché : le tien est rangé à côté.`,
          ok: 'Utiliser ce dossier',
        })
        if (!ok) return
      }
      await forgetState(LOCAL_STATE_KEY)
    }
    await db.put('meta', root, NATIVE_KEY)
    this.local = st
    toast(`Coffre local : « ${this.local.label} ». Première synchro…`)
    await this.syncNow()
    if (this.localStatus.kind === 'ok') toast('Synchro faite ✅ (l’ancien dossier n’est pas touché)')
  }

  /** Le dossier contient un autre coffre : on propose de le rejoindre (les notes d'ici y sont ajoutées). */
  async offerJoin(remote: VaultHeader) {
    if (this.refuse()) return
    const where = this.storage instanceof WebDavStorage ? 'Le NAS' : this.storage instanceof DriveStorage ? 'Ton Google Drive' : 'Ce dossier'
    // 0.3.10 : le coffre d'ici a été remplacé ailleurs par « Changer toutes les clés »
    const rotated = !!remote.from && remote.from === this.app.vault.header?.id
    const body = rotated ? h('div', {},
      h('p', { textContent: `Les clés de ton coffre ont été changées sur un autre appareil (« Changer toutes les clés »). ${where} contient maintenant le coffre avec les nouvelles clés.` }),
      h('p', { textContent: 'Tape le mot de passe du coffre (le nouveau, s’il a été changé en même temps) ou la NOUVELLE clé de secours : les notes d’ici y seront ajoutées (rien n’est perdu). Le PIN et l’empreinte de cet appareil seront à refaire.' }),
    ) : h('div', {},
      h('p', { textContent: `${where} contient un autre coffre Trame (créé le ${new Date(remote.created).toLocaleDateString('fr-FR')}, sans doute sur un autre PC).` }),
      h('p', { textContent: 'Pour synchroniser, ce navigateur doit le rejoindre : tes notes d’ici y seront ajoutées (rien n’est perdu), et Trame s’ouvrira ensuite ici avec le mot de passe de ce coffre. Le PIN de ce PC sera à refaire.' }),
    )
    let label = 'Mot de passe de ce coffre (ou sa clé de secours)'
    for (;;) {
      const pw = await dialog({ title: rotated ? 'Nouvelles clés du coffre' : 'Rejoindre ce coffre', body, input: '', placeholder: label, password: true, ok: 'Rejoindre' })
      if (pw === null) { await this.disconnect(); return }
      await this.app.closeWindows?.()
      this.app.commitEditor(); await this.app.store.flush()
      if (await this.app.vault.join(remote, pw)) break
      label = 'Incorrect : réessaie'
    }
    // rejoindre efface les réglages de synchro chiffrés avec l'ancienne clé : on remet ceux du NAS
    if (this.storage instanceof WebDavStorage) await db.put('meta', this.storage.cfg, WEBDAV_KEY)
    if (this.storage instanceof DriveStorage && this.auth) { await db.put('meta', { clientId: this.auth.clientId } satisfies DriveConfig, GDRIVE_KEY); await this.auth.persist() }
    if (this.storage instanceof NativeFolderStorage && this.local) await db.put('meta', this.storage.root, NATIVE_PLUS_KEY)
    if (this.local) await db.put('meta', this.local.root, NATIVE_KEY)
    toast('Coffre rejoint ✅ Synchro…')
    await this.app.refreshAfterSync([], true)
    await this.syncNow()
  }

  async openPanel() {
    if (this.ro()) return this.openPanelReadOnly()
    // repères gardés de la dernière synchro réussie (avant que ce passage ne les complète)
    for (const [k, key] of [['local', LOCAL_STATE_KEY], ['plus', STATE_KEY]] as const) {
      const st = await db.get<{ files?: Record<string, unknown>; full?: number }>('meta', key).catch(() => undefined)
      if (st) { this.info[k].files ??= Object.keys(st.files ?? {}).length; this.info[k].lastOk ??= st.full }
    }
    // 0.3.13 : cherchés pendant que la fenêtre est déjà ouverte (relire tout un gros historique prend du temps)
    let orphans: Awaited<ReturnType<typeof findOrphans>> | null = null
    const browser = !this.local && !isDesktop() ? await storageInfo() : null
    const opened = new Set<string>()
    let showAdd = !this.local && !this.storage, showClean = false, showHow = false
    const close = () => document.querySelector('.overlay')?.remove()
    const act = (label: string, f: () => Promise<void>, cls = 'btn small') => h('button', { class: cls, type: 'button', textContent: label, onclick: () => { close(); void f() } })
    const fmt = (n: number) => n.toLocaleString('fr-FR')
    const mo = (b: number) => b < 1e6 ? `${Math.max(1, Math.round(b / 1e3))} Ko` : `${(b / 1e6).toLocaleString('fr-FR', { maximumFractionDigits: b < 1e8 ? 1 : 0 })} Mo`
    const when = (t: number) => {
      const d = new Date(t), today = new Date().toDateString() === d.toDateString()
      const hm = d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })
      return today ? hm : new Date(Date.now() - 864e5).toDateString() === d.toDateString() ? `hier ${hm}` : `${d.toLocaleDateString('fr-FR')} ${hm}`
    }
    const left = (l: Live) => {
      if (l.done < 5) return ''
      const s = (Date.now() - l.start) / l.done * (l.total - l.done) / 1000
      return s > 20 ? ` · encore ~${s < 90 ? Math.round(s) + ' s' : Math.round(s / 60) + ' min'}` : ''
    }
    const kindOf = (x: Status) => x.kind === 'error' || x.kind === 'reconnect' ? 'r' : x.kind === 'busy' ? 'o' : x.kind === 'ok' ? 'g' : 'n'
    const errText = (x: Status) => x.kind === 'error' ? x.msg : x.kind === 'reconnect' ? (this.storage instanceof DriveStorage ? 'connexion à Google Drive à renouveler' : 'accès au dossier à réautoriser') : ''
    const syncNow = async () => {
      const rc = this.reconnect()
      if (this.status.kind === 'reconnect' && rc) { if (await rc()) document.getElementById('syncBanner')?.remove(); else return }
      await this.syncNow()
      if (this.status.kind !== 'error' && this.localStatus.kind !== 'error') toast('Synchro faite ✅')
    }
    type Place = { k: 'local' | 'plus'; icon: string; name: string; where: string; st: Status; actions: () => HTMLElement[] }
    const places = (): Place[] => {
      const out: Place[] = []
      if (this.local) out.push({ k: 'local', icon: '💾', name: isDesktop() ? 'Ce PC' : 'Coffre local', where: `Dossier « ${this.local.label} » · toujours actif`, st: this.localStatus,
        actions: () => [act('Synchroniser', syncNow), act('Déplacer…', () => this.moveLocal(), 'btn small ap-link')] })
      if (this.storage) {
        const st = this.storage
        const name = st instanceof DriveStorage ? 'Google Drive' : st instanceof WebDavStorage ? 'NAS ou cloud' : 'Dossier'
        const where = st instanceof DriveStorage ? 'Dossier « Trame-coffre » de ton Google Drive' : `« ${st.label} »`
        out.push({ k: 'plus', icon: st instanceof DriveStorage ? '☁' : st instanceof WebDavStorage ? '🖧' : '📁', name, where: where + (this.local ? ' · copie en plus, pour tes autres appareils' : ''), st: this.status,
          actions: () => [act(this.status.kind === 'reconnect' ? 'Reconnecter' : 'Synchroniser', syncNow), act(this.local ? 'Arrêter cette copie' : 'Arrêter la synchro', () => this.disconnect(), 'btn small ap-link')] })
      }
      return out
    }
    const hero = () => {
      const ps = places()
      const bad = ps.find((p) => kindOf(p.st) === 'r'), busy = ps.find((p) => p.st.kind === 'busy')
      const live = busy ? this.info[busy.k].live : null
      let dot = 'g', big = 'Tout est à jour', small = ''
      if (!ps.length) { dot = 'o'; big = 'Une seule copie : ce navigateur'; small = 'Ajoute Google Drive, ton NAS ou un dossier pour retrouver tes notes ailleurs et ne pas les perdre avec ce navigateur.' }
      else if (bad) { dot = 'r'; big = `${bad.name} : synchro arrêtée`; small = `${errText(bad.st)}. Tes notes restent sur cet appareil.` }
      else if (busy) {
        dot = 'o'
        big = live?.phase === 'efface' ? `${busy.name} : effacement de l’ancien coffre…` : `Synchro avec ${busy.name}…`
        small = live && live.total ? `${fmt(live.done)} sur ${fmt(live.total)} fichiers${left(live)}` : 'Vérification des fichiers…'
      } else {
        const last = Math.max(...ps.map((p) => p.st.kind === 'ok' ? p.st.at : this.info[p.k].lastOk ?? 0))
        if (last) small = `Dernière synchro : ${when(last)} · ${ps.map((p) => p.name).join(' et ')}`
      }
      let bar: HTMLElement | null = null
      if (live && live.total) { const i = h('i'); i.style.width = `${Math.round(live.done / live.total * 100)}%`; bar = h('div', { class: 'sy-bar' }, i) }
      return h('div', { class: 'sy-hero' }, h('span', { class: `sy-dot ${dot} big` }), h('div', { class: 'sy-ht' }, h('b', { textContent: big }), small ? h('small', { textContent: small }) : null, bar))
    }
    const row = (p: Place) => {
      const inf = this.info[p.k], live = p.st.kind === 'busy' ? inf.live : null, k = kindOf(p.st)
      const state = p.st.kind === 'busy' ? (live && live.total ? `en cours · ${Math.round(live.done / live.total * 100)} %` : 'en cours…')
        : p.st.kind === 'ok' ? `à jour · ${when(p.st.at)}` : k === 'r' ? (inf.lastOk ? `arrêtée · réussie ${when(inf.lastOk)}` : 'arrêtée') : p.st.kind === 'wait' ? 'en attente' : inf.lastOk ? `réussie ${when(inf.lastOk)}` : '—'
      const kv: (Node | string)[] = []
      const add = (a: string, b: string) => kv.push(h('span', { textContent: a }), h('b', { textContent: b }))
      add('Endroit', p.where)
      if (live && live.total) add(live.phase === 'efface' ? 'Ancien coffre effacé' : 'Fichiers', `${fmt(live.done)} / ${fmt(live.total)}${left(live)}`)
      else if (inf.files !== undefined) add('Fichiers', fmt(inf.files))
      if (inf.bytes !== undefined) add('Taille', mo(inf.bytes))
      if (inf.lastOk) add('Dernière réussie', when(inf.lastOk))
      const d = h('details', { class: 'sy-place' + (k === 'r' ? ' bad' : '') }) as HTMLDetailsElement
      d.open = opened.has(p.k) || k === 'r'
      d.ontoggle = () => { if (d.open) opened.add(p.k); else opened.delete(p.k) }
      d.append(h('summary', {}, h('span', { class: `sy-dot ${k}` }), h('span', { class: 'sy-n', textContent: `${p.icon} ${p.name}` }), h('span', { class: 'sy-s', textContent: state })),
        h('div', { class: 'sy-kv' }, ...kv))
      if (k === 'r') d.append(h('p', { class: 'sy-err', textContent: `⚠ ${errText(p.st)}` }))
      d.append(h('div', { class: 'sy-acts' }, ...p.actions()))
      return d
    }
    const toggle = (label: string, on: boolean, flip: () => void) => h('button', { type: 'button', class: 'link' + (on ? ' on' : ''), textContent: label, onclick: () => { flip(); paint() } })
    const box = h('div', { class: 'vault-settings sy' })
    const paint = () => {
      const ps = places()
      const sections: (Node | null)[] = []
      if (showAdd) sections.push(h('div', { class: 'sy-more' },
        h('p', { class: 'muted small', textContent: this.storage ? 'Changer d’endroit (ton coffre y est recopié, l’ancien endroit n’est pas effacé) :' : this.local ? 'Une copie en plus, pour retrouver ton coffre sur tes autres appareils :' : 'Trame y range ton coffre (chiffré), et tes autres appareils peuvent s’y synchroniser :' }),
        h('div', { class: 'lock-btns left' }, ...(() => {
          const cls = ps.length ? 'btn' : 'btn primary'
          const drive = act('☁ Google Drive…', () => this.chooseDrive(), cls)
          const nas = act('🖧 NAS ou cloud (kDrive, Nextcloud…)…', () => this.chooseWebDav(), cls)
          // navigateur : le dossier d'abord (clé USB, dossier SynologyDrive) ; Trame.exe : Drive d'abord
          return this.local ? [drive, nas, act('📁 Autre dossier (SynologyDrive, OneDrive…)…', () => this.choose(), cls)] : [act('📁 Dossier…', () => this.choose(), cls), nas, drive]
        })())))
      if (showClean) sections.push(h('div', { class: 'sy-more' },
        h('p', { class: 'muted small', textContent: !orphans ? 'Recherche des fichiers joints inutilisés…' : orphans.length
          ? `${fmt(orphans.length)} fichier(s) joint(s) inutilisé(s) depuis plus de 7 jours (${mo(orphans.reduce((n, a) => n + a.size, 0))}). Trame les supprime d’elle-même une fois par jour.`
          : 'Aucun fichier joint inutilisé. Trame fait ce ménage d’elle-même une fois par jour.' }),
        orphans?.length ? h('div', { class: 'lock-btns left' }, act('Faire le ménage maintenant', async () => {
          const r = await cleanOrphans(undefined, [...this.app.store.notes.values()], this.app.store)
          toast(`${r.removed} fichier(s) supprimé(s), ${(r.bytes / 1e6).toFixed(1)} Mo libérés`)
          void this.syncNow()
        })) : null,
        // 0.3.14 : atteignable sans attendre que le stockage soit presque plein
        this.app.freeSpace ? h('div', { class: 'lock-btns left' }, act('🗄 Alléger l’historique, notes lourdes…', async () => { this.app.freeSpace?.() })) : null))
      if (showHow) sections.push(h('div', { class: 'sy-more' }, h('p', { class: 'muted small', textContent: 'Les fichiers synchronisés sont chiffrés et ont des noms sans signification : sans ton mot de passe, ils sont illisibles. Deux changements différents sur deux appareils sont gardés tous les deux. Si le même texte est changé des deux côtés, le plus récent reste et l’autre va dans l’historique.' })))
      // navigateur : la place prise ici, à part (visible d'office seulement si elle demande une action)
      if (browser) {
        const dsc = describeStorage(browser, !!this.storage)
        if (dsc.text && (dsc.warn || showHow || !this.storage)) sections.push(h('div', { class: 'sy-more' },
          h('p', { class: dsc.warn ? 'warn-text' : 'muted small', textContent: '🗄 Stockage de ce navigateur : ' + dsc.text }),
          browser.persisted === false ? h('div', { class: 'lock-btns left' }, act('Demander la protection', async () => {
            toast(await askPersist() ? 'Stockage protégé 🔒' : 'Le navigateur a refusé pour l’instant. Installer Trame (icône ⊕ dans la barre d’adresse) ou la mettre en favori aide souvent.')
          })) : null,
          this.app.freeSpace && (nearFull(browser) || (this.app.spaceLevel?.() ?? 'ok') !== 'ok') ? h('div', { class: 'lock-btns left' }, act('Libérer de la place…', async () => { this.app.freeSpace?.() })) : null))
      }
      box.replaceChildren(hero(),
        ...(ps.length ? [h('div', { class: 'sy-list' }, ...ps.map(row))] : []),
        h('div', { class: 'sy-links' },
          toggle(this.storage || this.local ? '＋ Ajouter ou changer d’endroit' : '＋ Choisir un endroit', showAdd, () => { showAdd = !showAdd }),
          toggle('🧹 Ménage', showClean, () => { showClean = !showClean }),
          toggle('🔐 Comment c’est protégé', showHow, () => { showHow = !showHow })),
        ...sections.filter((x): x is Node => !!x))
    }
    paint()
    if (this.app.vault.unlocked) void findOrphans(undefined, [...this.app.store.notes.values()]).catch((e) => { console.warn('Trame : fichiers inutilisés', e); return [] })
      .then((o) => { orphans = o; if (showClean && box.isConnected) paint() })
    // l'état bouge pendant que la fenêtre est ouverte : on la redessine (au plus 3 fois par seconde)
    let queued = false
    this.panelUpdate = () => { if (queued) return; queued = true; setTimeout(() => { queued = false; if (box.isConnected) paint() }, 300) }
    try { await dialog({ title: '☁ Synchronisation', body: box, ok: 'Fermer', cancel: false, wide: true }) } finally { this.panelUpdate = null }
  }

  /**
   * audit 0.3.8 : le panneau de l'onglet en lecture seule. Il dit l'endroit RÉGLÉ (lu dans la base, la synchro
   * ne tourne pas ici) et qu'elle tourne dans l'autre onglet. Aucun bouton qui écrit.
   */
  private async openPanelReadOnly() {
    const set = await this.placesSet()
    const last = await db.get<number>('meta', 'sync:last').catch(() => undefined)
    const body = h('div', { class: 'vault-settings' },
      h('p', { class: 'warn-text', textContent: SYNC_ELSEWHERE }),
      h('p', { textContent: set === null ? 'Réglages de synchro illisibles pour l’instant.'
        : set.length ? `Réglée : ${set.join(' ; ')}.${last ? ' Dernière synchro : ' + new Date(last).toLocaleString('fr-FR') + '.' : ''}`
        : 'Aucune synchro n’est réglée. Tu peux en choisir une dans l’autre onglet de Trame.' }),
      h('p', { class: 'muted', textContent: 'Les fichiers synchronisés sont chiffrés et ont des noms sans signification : sans ton mot de passe, ils sont illisibles.' }),
    )
    await dialog({ title: 'Synchronisation (lecture seule)', body, ok: 'Fermer', cancel: false, wide: true })
  }

  /** Les endroits réglés (enregistrés), en clair pour la personne ; null : réglages illisibles. */
  private async placesSet(): Promise<string[] | null> {
    try {
      const out: string[] = []
      if (isDesktop()) {
        const root = await db.get<string>('meta', NATIVE_KEY)
        out.push(`coffre local « ${root && root !== 'off' ? new NativeFolderStorage(root).label : 'Coffre (à côté de Trame)'} »`)
      }
      const gd = await db.get<DriveConfig>('meta', GDRIVE_KEY)
      const dav = await db.get<WebDavConfig>('meta', WEBDAV_KEY)
      const plus = isDesktop() ? await db.get<string>('meta', NATIVE_PLUS_KEY) : undefined
      const dir = isDesktop() ? undefined : await db.get<FileSystemDirectoryHandle>('meta', FOLDER_KEY)
      if (gd) out.push('Google Drive (dossier « Trame-coffre »)')
      else if (dav) out.push(`NAS « ${new WebDavStorage(dav).label} »`)
      else if (plus) out.push(`dossier « ${new NativeFolderStorage(plus).label} »`)
      else if (dir) out.push(`dossier « ${dir.name} »`)
      return out
    } catch (e) {
      console.warn('Trame : réglages de synchro illisibles', e)
      return null
    }
  }
}

/**
 * Trame.exe d'avant (un seul endroit) : si c'était le coffre local, sa « base » devient celle du local
 * (pas de grande relecture de tous les fichiers à la mise à jour).
 */
async function migrateLocalState(hadPlace: boolean) {
  if (hadPlace || (await db.get('meta', LOCAL_STATE_KEY).catch(() => undefined))) return
  const old = await db.get('meta', STATE_KEY).catch(() => undefined)
  if (!old) return
  await db.put('meta', old, LOCAL_STATE_KEY)
  await forgetState(STATE_KEY)
}

/** Fenêtre de réglage du NAS ou d'un service WebDAV : on ne rend la config qu'une fois la connexion vérifiée. */
export async function webdavForm(cur?: WebDavConfig): Promise<WebDavConfig | null> {
  const relay = await relayAvailable()
  const inp = (v: string, ph: string, type = 'text') => h('input', { value: v, placeholder: ph, type, autocomplete: type === 'password' ? 'current-password' : 'off', spellcheck: false } as Partial<HTMLInputElement>)
  const curPreset = presetOf(cur?.url, cur?.user ?? '')
  const service = h('select', {}) as HTMLSelectElement
  service.append(h('option', { value: '', textContent: '🖧 Mon NAS (Synology…) ou autre serveur WebDAV' }), ...PRESETS.map((p) => h('option', { value: p.id, textContent: p.name })))
  service.value = curPreset?.id ?? ''
  const url = inp(cur?.url ?? '', relay ? 'https://192.168.1.10:5006/home/Trame' : 'https://nas.exemple.synology.me:5318/home/Trame')
  const server = inp(curPreset && cur ? serverOf(curPreset, cur.url) : '', '')
  const user = inp(cur?.user ?? '', 'identifiant DSM')
  const pass = inp(cur?.pass ?? '', 'mot de passe DSM', 'password')
  const insecure = h('input', { type: 'checkbox', checked: cur?.insecure ?? false })
  const direct = h('input', { type: 'checkbox', checked: cur ? cur.via === 'direct' : !relay })
  const m = h('p', { class: 'lock-msg', role: 'alert' })
  const field = (label: string, i: HTMLElement) => h('label', { class: 'lock-field' }, h('span', { textContent: label }), i)
  const urlF = field('Adresse WebDAV + dossier', url)
  const serverF = field('Serveur', server)
  const userF = field('Identifiant', user)
  const help = h('p', { class: 'muted' })
  // aide propre au champ (numéro de kDrive, serveur Nextcloud…) : sous ce champ, pas sous « Service » (audit 0.3.4)
  const serverHelp = h('p', { class: 'muted small' })
  const passHelp = h('p', { class: 'muted small' })
  const nasOpts = h('div', {}, ...(relay ? [
    h('label', { class: 'lock-check' }, insecure, ' Certificat du NAS « auto-signé » (adresse IP locale) : l’accepter'),
    h('label', { class: 'lock-check' }, direct, ' Parler au NAS directement (sinon : via le serveur local de Trame, recommandé)'),
  ] : [
    // Trame en ligne / téléphone : pas de serveur local, on passe par le relais posé sur le NAS
    h('p', { class: 'muted small', textContent: 'Trame en ligne ou sur téléphone : mets ici l’adresse du « relais Trame » installé sur ton NAS (en HTTPS), suivie du dossier. Voir le guide « Trame sur téléphone avec le NAS ».' }),
  ]))
  // services en ligne : leurs serveurs refusent les appels directs d'une page web (CORS)
  const noRelay = h('p', { class: 'muted small warn', textContent: 'Dans le navigateur, ce service refuse les appels directs de Trame : utilise Trame pour Windows (ou le serveur local de Trame), qui passe par son relais.' })
  const where = h('p', { class: 'muted small' })
  const sync = () => {
    const p = PRESETS.find((x) => x.id === service.value) ?? null
    urlF.hidden = !!p; nasOpts.hidden = !!p
    serverF.hidden = !p?.server
    noRelay.hidden = !p || relay
    if (p?.server) { (serverF.firstChild as HTMLElement).textContent = p.server.label; server.placeholder = p.server.placeholder }
    ;(userF.firstChild as HTMLElement).textContent = p ? p.userLabel : 'Identifiant'
    user.placeholder = p ? p.userPh : 'identifiant DSM'
    pass.placeholder = p ? 'mot de passe' : 'mot de passe DSM'
    serverHelp.textContent = p?.server?.help ?? ''
    serverHelp.hidden = !p?.server?.help
    help.textContent = p ? `Trame range ton coffre (chiffré) dans un dossier « ${TRAME_DIR} » de ton ${p.name}.`
      : 'Sur le NAS Synology : installe le paquet « WebDAV Server » et active HTTPS (port 5006). Choisis un dossier partagé où ton compte peut écrire ; Trame y crée son dossier.'
    passHelp.textContent = p?.passHelp ?? ''
    passHelp.hidden = !p
    const u = p && !presetError(p, server.value, user.value) ? p.url(server.value, user.value) : ''
    where.textContent = u ? `Adresse utilisée : ${u}` : ''
  }
  service.onchange = sync; server.oninput = sync; user.oninput = sync
  sync()
  const body = h('div', {},
    field('Service', service), help,
    urlF, serverF, serverHelp, userF, field('Mot de passe', pass), passHelp, where,
    nasOpts, noRelay,
    m,
  )
  // après une erreur, la fenêtre rouverte place le focus sur le champ à corriger (pas sur « Tester et utiliser »)
  let bad: HTMLElement | null = null
  for (;;) {
    const ok = await dialog({ title: 'NAS ou service WebDAV', body, ok: 'Tester et utiliser', wide: true, focus: bad })
    bad = null
    if (!ok) return null
    const p = PRESETS.find((x) => x.id === service.value) ?? null
    if (p) { const err = presetProblem(p, server.value, user.value); if (err) { m.textContent = err.msg; bad = err.field === 'server' ? server : user; continue } }
    const cfg: WebDavConfig = p
      ? { url: p.url(server.value, user.value), user: user.value.trim(), pass: pass.value, via: relay ? 'relais' : 'direct' }
      : { url: url.value.trim(), user: user.value.trim(), pass: pass.value, via: direct.checked || !relay ? 'direct' : 'relais', insecure: relay && insecure.checked }
    if (!/^https?:\/\/./.test(cfg.url)) { m.textContent = 'L’adresse doit commencer par https:// (ou http://).'; bad = url; continue }
    if (cfg.via === 'direct' && cfg.insecure) { m.textContent = 'Un certificat auto-signé ne peut être accepté que via le serveur local de Trame.'; bad = insecure; continue }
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
  const where = preset ?? await choice('Où est ton coffre ?', [['folder', '📁 Dans un dossier (clé USB, SynologyDrive…)'], ['nas', '🖧 Sur mon NAS ou un service WebDAV (kDrive, Nextcloud…)'], ['drive', '☁ Sur Google Drive']])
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
export async function forgetSyncPlace() { await db.del('meta', [FOLDER_KEY, WEBDAV_KEY, GDRIVE_KEY, NATIVE_KEY, NATIVE_PLUS_KEY]).catch(() => {}) }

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
    void dialog({ title, body, ok: close, cancel: false, plain: true }).then(() => res(picked)) // « Plus tard » : bouton neutre, pas l'action mise en avant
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
  if (tooNew(hdr)) { toast(new VaultTooNew(hdr.v).message, 10000); return false }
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
  const where = preset ?? await choice('Où est ton coffre ?', [['drive', '☁ Sur Google Drive'], ['nas', '🖧 Sur mon NAS ou un service WebDAV (kDrive, Nextcloud…)'], ['folder', '📁 Dans un dossier (autre clé, SynologyDrive…)']])
  if (where === 'nas' || where === 'drive') return joinExisting(v, ask, where, true)
  if (where !== 'folder') return false
  const root = await pickNativeFolder().catch(() => null)
  if (!root) return false
  const r = await joinOrCreate(v, new NativeFolderStorage(root), ask, 'dans ce dossier')
  // ce dossier devient la copie en plus ; le coffre local reste à côté de Trame.exe
  if (r) await db.put('meta', root, root === (await lieux()).coffre ? NATIVE_KEY : NATIVE_PLUS_KEY)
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
