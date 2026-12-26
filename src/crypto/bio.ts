/**
 * Déverrouillage par empreinte, Windows Hello ou passkey (Bitwarden, gestionnaire de Google…).
 *
 * La passkey rend, après vérification de l'utilisateur (empreinte, visage, code de l'appareil), un secret de
 * 32 octets. Trame en dérive (HKDF) une clé qui enveloppe la clé maître du coffre, comme le PIN. Aucun
 * serveur. Deux façons d'obtenir ce secret (voir BioHow) :
 *
 *  - « prf » (préférée) : l'extension PRF le calcule, il ne quitte jamais la passkey sans vérification.
 *  - « handle » : le gestionnaire ne sait pas faire PRF (Bitwarden sur Android). Le secret est alors
 *    l'identifiant d'utilisateur (user.id) de la passkey, tiré au hasard à la création et rendu à chaque
 *    lecture (userHandle). La norme WebAuthn ne garantit PAS qu'il reste caché : il ne suffit donc jamais seul.
 *    Le coffre ajoute une clé propre à ce navigateur, non exportable (voir Vault.setBio).
 *
 * Le mot de passe reste toujours possible ; retirer l'empreinte ne change rien au coffre.
 * Si le gestionnaire ne rend aucun des deux, l'activation échoue proprement et rien n'est enregistré.
 */
import { buf, fromB64, random, toB64 } from './bytes'

export class BioError extends Error {
  /** Simple annulation ou délai dépassé (personne devant l'écran) : pas une vraie erreur à afficher en rouge. */
  readonly cancelled: boolean
  constructor(msg: string, cancelled = false) { super(msg); this.name = 'BioError'; this.cancelled = cancelled }
}

interface PrfOut { enabled?: boolean; results?: { first?: ArrayBuffer | ArrayBufferView } }
type Ext = { prf?: PrfOut }

const toBytes = (v: ArrayBuffer | ArrayBufferView) => (v instanceof ArrayBuffer ? new Uint8Array(v) : new Uint8Array(v.buffer, v.byteOffset, v.byteLength))

/** L'API est là (navigateur récent, page sûre). PRF n'est pas exigée : voir « handle » plus haut. */
export async function bioAvailable(): Promise<boolean> {
  const P = (globalThis as { PublicKeyCredential?: unknown }).PublicKeyCredential
  if (!P || !globalThis.isSecureContext || !navigator.credentials) return false
  return true
}

function explain(e: unknown): BioError {
  const name = (e as { name?: string })?.name
  if (name === 'NotAllowedError') return new BioError('Annulé, délai dépassé, ou passkey introuvable sur cet appareil.', true)
  if (name === 'NotReadableError') return new BioError('Le gestionnaire de clés n’a pas répondu. Déverrouille-le, puis réessaie.', true)
  if (name === 'InvalidStateError') return new BioError('Cette passkey est déjà enregistrée pour Trame sur cet appareil.')
  if (name === 'SecurityError') return new BioError('Cette page ne peut pas utiliser les passkeys (adresse non sûre).')
  if (name === 'NotSupportedError') return new BioError('Cet appareil ne propose pas de passkey compatible.')
  return e instanceof BioError ? e : new BioError(e instanceof Error ? e.message : String(e))
}

/** D'où vient le secret : extension PRF, ou identifiant d'utilisateur rangé dans la passkey. */
export type BioHow = 'prf' | 'handle'

const NO_SECRET = 'Ce gestionnaire de clés ne rend pas le secret qui ouvre le coffre.'

/** Demande la passkey (empreinte / Windows Hello / gestionnaire) et rend ce qu'elle sait donner. */
async function readPasskey(credId: string, salt: string | null, transports?: string[]): Promise<{ prf: Uint8Array | null; handle: Uint8Array | null }> {
  let cred: PublicKeyCredential | null
  try {
    cred = (await navigator.credentials.get({
      publicKey: {
        challenge: buf(random(32)),
        // sans « transports », Android peut chercher la passkey ailleurs (écran « clé NFC, clé USB, autre appareil »)
        allowCredentials: [{ type: 'public-key', id: buf(fromB64(credId)), ...(transports?.length ? { transports: transports as AuthenticatorTransport[] } : {}) }],
        userVerification: 'required',
        timeout: 120_000,
        ...(salt ? { extensions: { prf: { eval: { first: buf(fromB64(salt)) } } } as AuthenticationExtensionsClientInputs } : {}),
      },
    })) as PublicKeyCredential | null
  } catch (e) { throw explain(e) }
  if (!cred) throw new BioError('Aucune passkey trouvée.', true)
  const first = (cred.getClientExtensionResults() as Ext).prf?.results?.first
  const r = cred.response as AuthenticatorAssertionResponse
  // l'identifiant ne compte que si la passkey dit avoir vérifié la personne (drapeau UV)
  const verified = !!((new Uint8Array(r.authenticatorData)[32] ?? 0) & 4)
  return { prf: first ? toBytes(first) : null, handle: verified && r.userHandle?.byteLength ? toBytes(r.userHandle) : null }
}

/** Rend le secret d'une passkey déjà enregistrée. */
export async function bioSecret(rec: { cred: string; salt: string; how?: BioHow; transports?: string[] }): Promise<Uint8Array> {
  const how = rec.how ?? 'prf'
  const got = (await readPasskey(rec.cred, how === 'prf' ? rec.salt : null, rec.transports))[how]
  if (!got) throw new BioError(NO_SECRET)
  if (got.length < 32) throw new BioError('Réponse de la passkey trop courte.')
  return got
}

export interface Enrolled { cred: string; salt: string; secret: Uint8Array; how: BioHow; transports: string[]; /** la passkey a déjà été relue avec succès */ checked: boolean }

/**
 * Crée une passkey propre à ce coffre et rend de quoi la relire et son secret.
 * `kind` : « platform » (empreinte, Windows Hello) ou « any » (aussi Bitwarden, clé de sécurité, téléphone).
 * `retry` entoure la relecture : l'interface peut proposer de réessayer sans recréer de passkey.
 */
export async function enroll(label: string, kind: 'platform' | 'any' = 'any', retry: <T>(f: () => Promise<T>) => Promise<T> = (f) => f()): Promise<Enrolled> {
  const salt = random(32)
  const handle = random(32)
  let cred: PublicKeyCredential | null
  try {
    cred = (await navigator.credentials.create({
      publicKey: {
        // Pas de rp.id : c'est le domaine de la page. Web : trame.markcha.fr. Trame.exe (WebView2) :
        // tauri.localhost, commun à toutes les applis Tauri (audit 0.3.0 n°4, laissé tel quel). On ne peut
        // pas y mettre trame.markcha.fr (rp.id doit être un suffixe du domaine de la page), et changer
        // l'origine de l'exe (schéma https, autre hôte) changerait aussi celle d'IndexedDB : la copie
        // locale du coffre et les passkeys déjà créées seraient perdues. Risque faible : une autre appli
        // Tauri pourrait demander la passkey, mais il faut la vérification de l'utilisateur (Windows
        // Hello) ET la fiche « bio » de Trame (sel + clé enveloppée) pour en tirer quoi que ce soit.
        rp: { name: 'Trame' },
        // user.id : au hasard, sert de secret aux gestionnaires sans PRF ; residentKey : sans lui il n'est pas rendu
        user: { id: buf(handle), name: label, displayName: label },
        challenge: buf(random(32)),
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
        authenticatorSelection: { userVerification: 'required', residentKey: 'required', requireResidentKey: true, ...(kind === 'platform' ? { authenticatorAttachment: 'platform' } : {}) },
        timeout: 120_000,
        attestation: 'none',
        extensions: { prf: { eval: { first: buf(salt) } } } as AuthenticationExtensionsClientInputs,
      },
    })) as PublicKeyCredential | null
  } catch (e) { throw explain(e) }
  if (!cred) throw new BioError('Aucune passkey créée.')
  const res = cred.response as AuthenticatorAttestationResponse
  const base = { cred: toB64(new Uint8Array(cred.rawId)), salt: toB64(salt), transports: res.getTransports?.() ?? [] }
  // certains appareils donnent le secret PRF dès la création ; sinon on relit la passkey (deuxième confirmation)
  const first = (cred.getClientExtensionResults() as Ext).prf?.results?.first
  if (first) return { ...base, secret: toBytes(first), how: 'prf', checked: false }
  const got = await retry(() => readPasskey(base.cred, base.salt, base.transports))
  if (got.prf && got.prf.length >= 32) return { ...base, secret: got.prf, how: 'prf', checked: true }
  if (got.handle && got.handle.length === handle.length && got.handle.every((b, i) => b === handle[i])) return { ...base, secret: got.handle, how: 'handle', checked: true }
  throw new BioError(NO_SECRET)
}

/** Clé d'enveloppe dérivée du secret de la passkey (HKDF-SHA-256, sel = celui de la fiche, contexte propre à Trame). */
export async function bioKey(secret: Uint8Array, salt: string): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', buf(secret), 'HKDF', false, ['deriveKey'])
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: buf(fromB64(salt)), info: buf(new TextEncoder().encode('trame:bio:v1')) }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
}
