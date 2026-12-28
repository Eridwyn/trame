/**
 * Trame.exe (version bureau, Tauri) : ce que la page lui demande.
 * Dans un navigateur, rien de tout ça n'est chargé (imports à la demande).
 */
import type { RemoteFile, Storage } from '../sync/storage'
import type { CloseUi } from '../ui/closing'
import { critical } from '../ui/critical'
import { toast } from '../ui/dom'

export const isDesktop = (): boolean => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window

async function invoke<T>(cmd: string, args?: Record<string, unknown> | Uint8Array, headers?: Record<string, string>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core')
  return invoke<T>(cmd, args, headers ? { headers } : undefined)
}

export interface Lieux {
  /** dossier de Trame.exe (ou dossier de repli si la clé n'est pas modifiable) */
  racine: string
  /** coffre par défaut, sous la forme rangée dans les réglages (« @cle/Coffre ») */
  coffre: string
  /** true quand tout est rangé à côté de l'exe */
  portable: boolean
  /** installé par Trame-setup.exe (données dans le profil Windows, mise à jour par l'installeur) */
  installe: boolean
  version: string
}

let lieuxCache: Promise<Lieux> | null = null
export const lieux = (): Promise<Lieux> => (lieuxCache ??= invoke<Lieux>('trame_lieux'))

/** Nom lisible d'un chemin rangé dans les réglages. */
export function labelOf(chemin: string): string {
  if (chemin === '@cle/Coffre') return 'Coffre de Trame (sur cette clé ou ce PC)'
  const parts = chemin.split(/[\\/]/).filter(Boolean)
  return parts[parts.length - 1] || chemin
}

/** Le coffre dans un dossier, lu et écrit par l'exe (aucune autorisation à redonner au démarrage). */
export class NativeFolderStorage implements Storage {
  readonly kind = 'folder'
  constructor(readonly root: string) {}
  get label() { return labelOf(this.root) }
  async placeId() { return `natif:${this.root.replace(/\\/g, '/').replace(/\/+$/, '')}` }
  missing: string[] = []
  async list(): Promise<RemoteFile[]> {
    const all = await invoke<RemoteFile[]>('coffre_lister', { racine: this.root })
    // l'exe signale un sous-dossier ABSENT par une entrée « n/ » (pas un fichier) : stockage incomplet
    this.missing = all.filter((f) => f.name.endsWith('/') && f.fp === 'absent').map((f) => f.name.slice(0, -1))
    return all.filter((f) => !f.name.endsWith('/'))
  }
  async read(name: string): Promise<Uint8Array | null> {
    try { return new Uint8Array(await invoke<ArrayBuffer>('coffre_lire', { racine: this.root, nom: name })) } catch (e) {
      if (e === 'absent') return null
      throw new Error(String(e), { cause: e })
    }
  }
  async write(name: string, data: Uint8Array): Promise<string> {
    try { return await invoke<string>('coffre_ecrire', data, { 'x-racine': encodeURIComponent(this.root), 'x-nom': encodeURIComponent(name) }) } catch (e) { throw new Error(String(e), { cause: e }) }
  }
  async remove(name: string): Promise<void> {
    try { await invoke('coffre_supprimer', { racine: this.root, nom: name }) } catch (e) { throw new Error(String(e), { cause: e }) }
  }
}

export interface DossierInfo { chemin: string; coffre: boolean; vide: boolean }
export const dossierInfo = (chemin: string) => invoke<DossierInfo>('dossier_info', { chemin })
/**
 * audit 0.3.8 (M5 de 0.3.4) : dossiers rangés dans les réglages (coffre local, dossier en plus), repris par
 * l'exe comme « choisis » une seule fois par installation (les réglages d'avant 0.3.0 ne l'étaient pas).
 */
export const dossiersAnciens = (racines: string[]) => invoke<number>('dossiers_anciens', { racines })

/** Le coffre par défaut (à côté de l'exe) existe-t-il déjà ? */
export async function defaultVaultHere(): Promise<boolean> {
  try { return (await dossierInfo((await lieux()).coffre)).coffre } catch { return false }
}

/**
 * Fenêtre « Choisir un dossier » de Windows. Comme dans le navigateur : s'il contient déjà un coffre
 * ou s'il est vide on l'utilise, sinon on y crée « Trame-coffre ». Rend le chemin à ranger.
 */
export async function pickNativeFolder(): Promise<string | null> {
  // fenêtre ouverte par l'exe : il retient le dossier choisi (seuls ceux-là sont permis au coffre)
  const info = await invoke<DossierInfo | null>('choisir_dossier')
  if (!info) return null
  return info.coffre || info.vide ? info.chemin : info.chemin.replace(/[\\/]*$/, '/Trame-coffre')
}

const parentOf = (path: string) => path.replace(/[\\/][^\\/]*$/, '')
/** Dossier du dernier « Enregistrer sous » de cette sorte. */
const lastDir = (key: string): Record<string, string> => { const d = localStorage.getItem(key); return d ? { dossier: d } : {} }
const keepDir = (key: string, path: string) => { try { localStorage.setItem(key, parentOf(path)) } catch { /* rien */ } }

/** « Enregistrer sous » de Windows pour un petit texte (clé de secours .txt) : rend le chemin choisi, ou null si annulé. */
export async function saveTextAs(name: string, blob: Blob): Promise<string | null> {
  const DIR = 'trame-dossier-cle'
  const { dossier } = lastDir(DIR)
  const path = await invoke<string | null>('enregistrer_sous', new Uint8Array(await blob.arrayBuffer()), { 'x-nom': encodeURIComponent(name), ...(dossier ? { 'x-dossier': encodeURIComponent(dossier) } : {}) })
  if (path) keepDir(DIR, path)
  return path
}

/** Un fichier choisi dans « Enregistrer sous », écrit morceau par morceau. Rien n'existe sous ce nom avant `finish`. */
export interface SaveTarget {
  where: string
  write(b: Uint8Array<ArrayBuffer>): Promise<void>
  /** `bytes` : taille attendue, vérifiée sur le disque avant de donner son nom au fichier */
  finish(bytes: number): Promise<void>
  abort(): Promise<void>
}

/** Sauvegarde .zip : la fenêtre de Windows s'ouvre tout de suite, le contenu suit. null : annulé. */
export async function openBackupFile(name: string): Promise<SaveTarget | null> {
  const DIR = 'trame-dossier-sauvegarde'
  const r = await invoke<{ id: number; chemin: string } | null>('sauvegarde_ouvrir', { nom: name, ...lastDir(DIR) })
  if (!r) return null
  keepDir(DIR, r.chemin)
  const say = (e: unknown) => { throw new Error(String(e), { cause: e }) }
  return {
    where: r.chemin,
    write: (b) => invoke<void>('sauvegarde_ecrire', b, { 'x-id': String(r.id) }).catch(say),
    finish: (octets) => invoke<void>('sauvegarde_finir', { id: r.id, octets }).catch(say),
    abort: () => invoke<void>('sauvegarde_abandonner', { id: r.id }).catch((e) => console.warn('Trame : sauvegarde abandonnée', e)),
  }
}

/**
 * Fermeture de la fenêtre : on laisse le temps d'enregistrer (et de ranger dans le coffre). 0.3.11 : une
 * fenêtre dit ce qui se passe (closing.ts) ; « Fermer sans attendre l'envoi » coupe l'attente de la synchro,
 * jamais celle de l'enregistrement sur ce PC.
 */
export async function onClose(save: (ui?: CloseUi) => Promise<void>, limit: () => number = () => 6000, places: () => string[] = () => [], drawing: () => boolean = () => false, solo?: { keep(): Promise<unknown>; closeAll(): Promise<void> }) {
  const { getCurrentWindow } = await import('@tauri-apps/api/window')
  // « Quitter » dans la barre des tâches : même chemin que la fermeture (on enregistre), sans se ranger
  const { listen } = await import('@tauri-apps/api/event')
  let quitting = false
  /** fermeture déjà en cours : un deuxième clic sur la croix ne doit pas la couper (un dessin s'enregistre peut-être) */
  let closing = false
  await listen('trame-quitter', () => { keepInTray = false; quitting = true; void getCurrentWindow().close() })
  // 0.3.12 : notes ouvertes à part. Fermer cette fenêtre la cache (elle seule enregistre) ; la dernière note fermée
  // ferme Trame, même coffre verrouillé
  const apart = () => invoke<string[]>('fenetres_ouvertes').catch(() => [] as string[])
  await listen('trame-fenetre-fermee', async () => {
    if (!keepInTray && !(await apart()).length && !(await getCurrentWindow().isVisible())) void getCurrentWindow().close()
  })
  await getCurrentWindow().onCloseRequested(async (e) => {
    if (closing) { e.preventDefault(); return }
    // « Changer toutes les clés » en cours : on ne ferme pas (la nouvelle clé de secours n'est pas encore montrée)
    const busy = critical()
    if (busy) { e.preventDefault(); void getCurrentWindow().show(); toast(busy, 8000); return }
    if ((await apart()).length) {
      if (!quitting) {
        e.preventDefault()
        await solo?.keep().catch((x) => console.error('Trame : enregistrement avant de cacher la fenêtre', x))
        await getCurrentWindow().hide()
        return
      }
      await solo?.closeAll().catch((x) => console.error('Trame : fermeture des notes à part', x))
      for (const note of await apart()) await invoke('fenetre_fermer', { note }).catch(() => undefined) // coffre verrouillé : rien à y enregistrer
    }
    closing = true
    const ms = limit() // lu avant : un dessin ouvert demande plus de temps
    const { closingWindow } = await import('../ui/closing')
    const ui = closingWindow(places(), drawing())
    let saved = false
    const saving = save(ui).catch((e) => console.error('Trame : enregistrement à la fermeture', e)).finally(() => { saved = true })
    // « sans attendre » : seulement une fois tout enregistré sur ce PC (l'étape synchro est la dernière)
    await Promise.race([saving, new Promise((r) => setTimeout(r, ms)), ui.skip])
    if (!saved) console.info('Trame : fermeture sans attendre la fin de l’envoi')
    // partages en cours : la fenêtre se range dans la barre des tâches, Trame continue de les servir
    if (keepInTray) { closing = false; e.preventDefault(); ui.close(); await getCurrentWindow().hide() }
  })
}

let keepInTray = false
/** Trame.exe garde des partages dans la barre des tâches. */
export const inTray = () => keepInTray
/** Trame.exe : icône dans la barre des tâches (zone de notification) tant qu'un partage par lien est en cours. */
export async function setKeepInTray(on: boolean) {
  if (keepInTray === on) return
  const { invoke } = await import('@tauri-apps/api/core')
  try {
    await invoke('barre_taches', { actif: on })
    keepInTray = on
  } catch (e) {
    // pas d'icône : fermer la fenêtre ferme Trame (sinon elle tournerait cachée, sans moyen de la retrouver)
    console.warn('Trame : barre des tâches', e)
    keepInTray = false
  }
}

/** Le relais (NAS, capture web) passe par l'exe : à appeler avant le démarrage de l'appli. */
export async function setupDesktopRelay() {
  const [{ invoke }, { installDesktopRelay }] = await Promise.all([import('@tauri-apps/api/core'), import('./relay')])
  installDesktopRelay((cmd, args, opts) => invoke<ArrayBuffer>(cmd, args, opts))
}

// ------------------------------------------------------------------ liens web
const EXTERNAL = /^(https?:|mailto:|tel:)/i

async function openExternal(url: string) {
  const { invoke } = await import('@tauri-apps/api/core')
  try { await invoke('lien_ouvrir', { url }) } catch (e) {
    console.error('lien non ouvert', url, e)
    const { toast } = await import('../ui/dom')
    toast('Impossible d’ouvrir le lien dans le navigateur')
  }
}

/** Le lien cliqué, y compris dans un shadow DOM (e.target n'y voit que l'hôte de l'ombre). */
export function linkOf(e: Event): HTMLAnchorElement | null {
  for (const n of e.composedPath()) {
    if (n instanceof Element && n.localName === 'a' && n.hasAttribute('href')) return n as HTMLAnchorElement
  }
  return null
}

/**
 * Les liens web s'ouvrent dans le navigateur de Windows (Vivaldi…), jamais dans la fenêtre de Trame
 * (qui quitterait l'appli). Dans le texte en cours d'édition, l'éditeur garde son comportement
 * (il passe par window.open, détourné lui aussi).
 */
export function routeExternalLinks(win: Window & typeof globalThis = window) {
  const orig = win.open.bind(win)
  win.open = ((url?: string | URL, target?: string, features?: string) => {
    const u = url ? String(url) : ''
    if (EXTERNAL.test(u)) { void openExternal(u); return null }
    return orig(url, target, features)
  }) as typeof win.open
  win.document.addEventListener('click', (e) => {
    // composedPath : un lien dans un bloc « HTML brut » (shadow DOM) est vu, pas seulement l'hôte de l'ombre
    const a = linkOf(e)
    if (!a || e.defaultPrevented) return
    const href = a.getAttribute('href') || ''
    if (!EXTERNAL.test(href)) return
    if (a.closest('[contenteditable="true"]')) return
    e.preventDefault()
    void openExternal(href)
  }, true)
}

// ------------------------------------------------------------------ mise à jour de l'exe
export interface UpdateInfo { actuelle: string; derniere: string; plusRecente: boolean; notes: string; url: string | null }
export const checkUpdate = () => invoke<UpdateInfo>('maj_verifier')
/** Télécharge, remplace Trame.exe sur la clé et relance (ne revient pas si tout va bien). */
export const installUpdate = (url: string) => invoke<void>('maj_installer', { url })

/**
 * Essai automatique de Trame.exe (CI) : la page dit ce qu'elle affiche. Sans la variable d'environnement
 * TRAME_ESSAI (jamais posée chez un utilisateur), la commande ne fait rien et rend false. `etat` vide : simple question
 * « essai en cours ? ».
 */
export const reportSmoke = (etat: string) => invoke<boolean>('essai_rapport', { etat })
