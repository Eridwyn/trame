/**
 * Connexion Google (« Google Identity Services ») pour l'accès Drive limité aux fichiers de Trame.
 *
 * Le navigateur seul n'obtient qu'un jeton d'une heure. Trame le garde (chiffré dans le coffre)
 * pour ne pas redemander à chaque rechargement ; quand il expire, un clic sur « Reconnecter Google
 * Drive » suffit (la fenêtre Google se referme seule si tu es déjà connecté).
 */
import * as db from '../store/db'
import type { TokenProvider } from './gdrive'

export const SCOPE = 'https://www.googleapis.com/auth/drive.file'
export const TOKEN_KEY = 'sync:gtoken'
const GIS = 'https://accounts.google.com/gsi/client'

/** Identifiant client OAuth fourni à la construction (VITE_GOOGLE_CLIENT_ID) : rien à saisir pour l'utilisateur. */
export const builtInClientId = (): string => ((import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined) || '').trim()

export class NeedsLogin extends Error {
  constructor() { super('Connexion Google à refaire'); this.name = 'NeedsLogin' }
}

export interface Saved { access_token: string; exp: number; /** Trame.exe : jeton de renouvellement (connexion permanente) */ refresh?: string }
interface TokenResponse { access_token?: string; expires_in?: number; error?: string; error_description?: string; scope?: string }
interface Gis { accounts: { oauth2: { initTokenClient(o: { client_id: string; scope: string; callback: (r: TokenResponse) => void; error_callback?: (e: { type: string; message?: string }) => void }): { requestAccessToken(o?: { prompt?: string; login_hint?: string }): void } } } }

let gisLoading: Promise<Gis> | null = null
function loadGis(): Promise<Gis> {
  const w = window as unknown as { google?: Gis }
  if (w.google?.accounts?.oauth2) return Promise.resolve(w.google)
  gisLoading ??= new Promise((res, rej) => {
    const s = document.createElement('script')
    s.src = GIS; s.async = true
    s.onload = () => (w.google ? res(w.google) : rej(new Error('Google indisponible')))
    s.onerror = () => { gisLoading = null; rej(new Error('Impossible de joindre Google (connexion internet ?)')) }
    document.head.append(s)
  })
  return gisLoading
}

/** Google Agenda : voir et modifier les événements de tous tes agendas, et la liste de tes agendas. */
export const CAL_SCOPE = 'https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.calendarlist.readonly'
export const CAL_TOKEN_KEY = 'sync:gcal-token'

/** Quel accès : Drive (fichiers de Trame) ou Agenda. Chacun a son propre jeton. */
export interface Access { scope: string; key: string; /** ce qui doit figurer dans la réponse de Google */ need: string; refused: string; quoi: 'drive' | 'agenda' }
export const DRIVE_ACCESS: Access = { scope: SCOPE, key: TOKEN_KEY, need: SCOPE, refused: 'Il faut cocher l’accès « fichiers créés par cette appli » dans la fenêtre Google', quoi: 'drive' }
export const CAL_ACCESS: Access = { scope: CAL_SCOPE, key: CAL_TOKEN_KEY, need: 'calendar.events', refused: 'Il faut cocher l’accès à tes agendas dans la fenêtre Google', quoi: 'agenda' }

export class GoogleAuth implements TokenProvider {
  protected saved: Saved | null = null
  constructor(readonly clientId: string, readonly access: Access = DRIVE_ACCESS) {}

  async token(): Promise<string> {
    this.saved ??= (await db.get<Saved>('meta', this.access.key).catch(() => undefined)) ?? null
    if (this.saved && this.saved.exp > Date.now() + 60_000) return this.saved.access_token
    throw new NeedsLogin()
  }

  /** Échéance du jeton en mémoire (0 si aucun) : lu sans attendre, pour agir dans un clic. */
  expiresAt(): number { return this.saved?.exp ?? 0 }

  /** Charge le script Google à l'avance (pour que la fenêtre s'ouvre au clic sans être bloquée). */
  async warm() { await loadGis() }

  /** Réenregistre le jeton (après avoir rejoint un coffre, qui efface les réglages de synchro). */
  async persist() { if (this.saved) await db.put('meta', this.saved, this.access.key) }

  invalidate() { this.saved = null; void db.del('meta', [this.access.key]).catch(() => {}) }

  /** « Déconnecter » : efface le jeton (y compris celui de renouvellement) et le révoque chez Google. */
  async forget(): Promise<Forgot> {
    const s = this.saved
    this.saved = null
    return forgetToken(this.access, s)
  }

  /** À appeler depuis un CLIC (sinon le navigateur bloque la fenêtre Google). */
  async login(prompt: '' | 'consent' = '', quiet = false): Promise<void> {
    const g = await loadGis()
    const r = await new Promise<TokenResponse>((res, rej) => {
      const c = g.accounts.oauth2.initTokenClient({
        client_id: this.clientId, scope: this.access.scope,
        callback: res,
        error_callback: (e) => rej(new Error(e.type === 'popup_closed' ? 'Fenêtre Google fermée' : e.type === 'popup_failed_to_open' ? 'Le navigateur a bloqué la fenêtre Google : autorise les fenêtres pour cette adresse' : e.message || e.type)),
      })
      c.requestAccessToken({ prompt })
      // Google ne prévient pas toujours quand sa fenêtre est fermée (sa propre protection COOP) :
      // on affiche « Annuler » pour ne jamais rester bloqué, et on abandonne au bout de 5 minutes
      // renouvellement discret (fenêtre qui se referme seule) : pas de bandeau, abandon plus rapide
      if (!quiet) waitBox(() => rej(new Error('Connexion Google annulée. Si la fenêtre Google affichait une erreur, note-la et réessaie.')))
      setTimeout(() => rej(new Error('Pas de réponse de Google (fenêtre fermée ou bloquée ?). Réessaie.')), quiet ? 45_000 : 5 * 60_000)
    }).finally(() => document.getElementById('gWait')?.remove())
    if (r.error || !r.access_token) throw new Error(r.error_description || r.error || 'Connexion Google refusée')
    if (r.scope && !r.scope.includes(this.access.need)) throw new Error(this.access.refused)
    this.saved = { access_token: r.access_token, exp: Date.now() + (r.expires_in ?? 3600) * 1000 }
    await db.put('meta', this.saved, this.access.key)
  }
}

/** Petit bandeau « connexion en cours » avec Annuler, au-dessus de tout. */
function waitBox(cancel: () => void) {
  if (typeof document === 'undefined') return
  document.getElementById('gWait')?.remove()
  const box = document.createElement('div')
  box.id = 'gWait'
  box.className = 'g-wait'
  box.setAttribute('role', 'status')
  const t = document.createElement('span')
  t.textContent = 'Connexion à Google… termine dans la fenêtre Google (si elle n’apparaît pas, vérifie qu’elle n’est pas derrière ou bloquée).'
  const b = document.createElement('button')
  b.className = 'btn'
  b.type = 'button'
  b.textContent = 'Annuler'
  b.onclick = () => { box.remove(); cancel() }
  box.append(t, b)
  document.body.append(box)
}

export const REVOKE_URL = 'https://oauth2.googleapis.com/revoke'
export type Forgot = 'revoked' | 'kept' | 'none'

/**
 * Déconnexion de Google Drive ou Agenda : la fiche du jeton est effacée de la copie locale, puis le jeton
 * est révoqué chez Google (de renouvellement s'il y en a un, sinon d'accès), sans attendre la réponse :
 * hors ligne, la déconnexion locale suffit et rien ne bloque.
 *
 * Google révoque d'un coup TOUTE l'autorisation donnée à Trame (Drive et Agenda : même identifiant client,
 * et sur le web les accès sont cumulés). Si l'autre accès est encore branché sur cet appareil, on ne révoque
 * donc pas (« kept ») : sinon la synchro Drive s'arrêterait en déconnectant l'agenda, ou l'inverse.
 */
export async function forgetToken(access: Access, saved?: Saved | null): Promise<Forgot> {
  const s = saved ?? (await db.get<Saved>('meta', access.key).catch(() => undefined)) ?? null
  await db.del('meta', [access.key]).catch(() => {})
  const token = s?.refresh || s?.access_token
  if (!token) return 'none'
  const other = access.key === CAL_TOKEN_KEY ? TOKEN_KEY : CAL_TOKEN_KEY
  if (await db.get('meta', other).catch(() => undefined)) return 'kept'
  revoke(token)
  return 'revoked'
}

/** Révocation chez Google : jeton dans le corps (jamais dans l'adresse), sans bloquer ni échouer. */
export function revoke(token: string) {
  try {
    void fetch(REVOKE_URL, {
      method: 'POST', body: new URLSearchParams({ token }), mode: 'no-cors', credentials: 'omit', keepalive: true,
      signal: AbortSignal.timeout?.(15_000),
    }).catch(() => { /* hors ligne : tant pis, le jeton n'est plus sur l'appareil */ })
  } catch { /* fetch absent */ }
}
