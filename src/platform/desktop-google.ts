/**
 * Google Drive dans Trame.exe : connexion par le navigateur de Windows (src-tauri/src/google.rs),
 * qui donne un jeton de RENOUVELLEMENT. La connexion est donc permanente : plus de « Reconnecter
 * Google Drive » toutes les heures. Le jeton est rangé chiffré dans la copie locale (« sync:… » :
 * jamais envoyé dans le coffre synchronisé).
 */
import * as db from '../store/db'
import { GoogleAuth, NeedsLogin, DRIVE_ACCESS, type Access, type Saved } from '../sync/google-auth'

interface Jetons { access_token: string; expires_in: number; refresh_token?: string }

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core')
  return invoke<T>(cmd, args)
}

/** Cette version de Trame.exe sait-elle se connecter à Google ? (identifiant fourni à la fabrication) */
export const desktopGoogleAvailable = () => invoke<boolean>('google_bureau_dispo').catch(() => false)

/** Valeur rangée à la place de l'identifiant client Web, dans les réglages de synchro. */
export const DESKTOP_CLIENT = 'bureau'

export class DesktopGoogleAuth extends GoogleAuth {
  private refreshing: Promise<string> | null = null
  constructor(access: Access = DRIVE_ACCESS) { super(DESKTOP_CLIENT, access) }

  private async load() { this.saved ??= (await db.get<Saved>('meta', this.access.key).catch(() => undefined)) ?? null }

  override async token(): Promise<string> {
    await this.load()
    if (this.saved && this.saved.exp > Date.now() + 60_000) return this.saved.access_token
    if (!this.saved?.refresh) throw new NeedsLogin()
    // un seul renouvellement à la fois, même si plusieurs transferts le demandent ensemble
    this.refreshing ??= this.renew(this.saved.refresh).finally(() => { this.refreshing = null })
    return this.refreshing
  }

  private async renew(refresh: string): Promise<string> {
    let j: Jetons
    try { j = await invoke<Jetons>('google_rafraichir', { refreshToken: refresh }) } catch (e) {
      if (String(e) === 'invalid_grant') { this.saved = null; await db.del('meta', [this.access.key]).catch(() => {}); throw new NeedsLogin() }
      throw new Error(String(e), { cause: e })
    }
    this.saved = { access_token: j.access_token, exp: Date.now() + j.expires_in * 1000, refresh: j.refresh_token ?? refresh }
    await db.put('meta', this.saved, this.access.key)
    return j.access_token
  }

  /** Le renouvellement est automatique : jamais besoin d'un clic. */
  override expiresAt(): number { return this.saved?.refresh ? Number.MAX_SAFE_INTEGER : super.expiresAt() }

  override async warm() { /* rien à charger : la connexion passe par l'exe */ }

  /** Jeton d'accès refusé par Drive : on l'oublie, mais on garde de quoi en redemander un. */
  override invalidate() {
    if (this.saved?.refresh) { this.saved = { ...this.saved, exp: 0 }; void db.put('meta', this.saved, this.access.key).catch(() => {}) }
    else super.invalidate()
  }

  /** Ouvre la page Google dans le navigateur de Windows ; Trame reprend la main toute seule. */
  override async login(): Promise<void> {
    await this.load()
    const j = await invoke<Jetons>('google_connexion', { quoi: this.access.quoi }).catch((e) => { throw new Error(String(e), { cause: e }) })
    this.saved = { access_token: j.access_token, exp: Date.now() + j.expires_in * 1000, refresh: j.refresh_token ?? this.saved?.refresh }
    await db.put('meta', this.saved, this.access.key)
  }
}
