/**
 * Déverrouillage par empreinte, Windows Hello ou passkey (Bitwarden, gestionnaire de Google…).
 *
 * Principe (WebAuthn + extension PRF) : la passkey sait calculer, après vérification de l'utilisateur
 * (empreinte, visage, code de l'appareil), un secret de 32 octets propre à elle et à un « sel » choisi par
 * Trame. Ce secret ne sort jamais sans cette vérification. Trame en dérive (HKDF) une clé qui enveloppe la
 * clé maître du coffre, exactement comme le PIN. Aucun serveur : rien à pirater ailleurs.
 *
 * Le mot de passe reste toujours possible ; retirer l'empreinte ne change rien au coffre.
 * Si l'appareil (ou le gestionnaire de passkeys) ne sait pas faire PRF, l'activation échoue proprement.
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

/** L'API est là (navigateur récent, page sûre) ; null si l'on sait déjà que PRF manque. */
export async function bioAvailable(): Promise<boolean> {
  const P = (globalThis as { PublicKeyCredential?: { getClientCapabilities?: () => Promise<Record<string, boolean>> } }).PublicKeyCredential
  if (!P || !globalThis.isSecureContext || !navigator.credentials) return false
  try {
    const caps = await P.getClientCapabilities?.()
    if (caps && caps['extension:prf'] === false) return false
  } catch { /* inconnu : on laisse essayer */ }
  return true
}

function explain(e: unknown): BioError {
  const name = (e as { name?: string })?.name
  if (name === 'NotAllowedError') return new BioError('Annulé, délai dépassé, ou passkey introuvable sur cet appareil.', true)
  if (name === 'InvalidStateError') return new BioError('Cette passkey est déjà enregistrée pour Trame sur cet appareil.')
  if (name === 'SecurityError') return new BioError('Cette page ne peut pas utiliser les passkeys (adresse non sûre).')
  if (name === 'NotSupportedError') return new BioError('Cet appareil ne propose pas de passkey compatible.')
  return e instanceof BioError ? e : new BioError(e instanceof Error ? e.message : String(e))
}

/** Lit le secret PRF d'une passkey (demande l'empreinte / Windows Hello / le gestionnaire). */
export async function prfSecret(credId: string, salt: string): Promise<Uint8Array> {
  let cred: PublicKeyCredential | null
  try {
    cred = (await navigator.credentials.get({
      publicKey: {
        challenge: buf(random(32)),
        allowCredentials: [{ type: 'public-key', id: buf(fromB64(credId)) }],
        userVerification: 'required',
        timeout: 120_000,
        extensions: { prf: { eval: { first: buf(fromB64(salt)) } } } as AuthenticationExtensionsClientInputs,
      },
    })) as PublicKeyCredential | null
  } catch (e) { throw explain(e) }
  const out = (cred?.getClientExtensionResults() as Ext | undefined)?.prf?.results?.first
  if (!out) throw new BioError('Cette passkey ne sait pas fournir de clé de déverrouillage (extension PRF absente). Essaie Windows Hello, l’empreinte du téléphone ou une version récente de Bitwarden.')
  const b = toBytes(out)
  if (b.length < 32) throw new BioError('Réponse de la passkey trop courte.')
  return b
}

/**
 * Crée une passkey propre à ce coffre et rend son identifiant, le sel et le secret PRF.
 * `kind` : « platform » (empreinte, Windows Hello) ou « any » (aussi Bitwarden, clé de sécurité, téléphone).
 */
export async function enroll(vaultId: string, label: string, kind: 'platform' | 'any' = 'any'): Promise<{ cred: string; salt: string; secret: Uint8Array; checked: boolean }> {
  const salt = random(32)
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
        user: { id: buf(random(16)), name: label, displayName: label },
        challenge: buf(random(32)),
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
        authenticatorSelection: { userVerification: 'required', residentKey: 'preferred', ...(kind === 'platform' ? { authenticatorAttachment: 'platform' } : {}) },
        timeout: 120_000,
        attestation: 'none',
        extensions: { prf: { eval: { first: buf(salt) } } } as AuthenticationExtensionsClientInputs,
      },
    })) as PublicKeyCredential | null
  } catch (e) { throw explain(e) }
  if (!cred) throw new BioError('Aucune passkey créée.')
  const ext = cred.getClientExtensionResults() as Ext
  if (ext.prf?.enabled === false) throw new BioError('Cette passkey ne sait pas fournir de clé de déverrouillage (extension PRF absente). Essaie Windows Hello, l’empreinte du téléphone ou une version récente de Bitwarden.')
  const id = toB64(new Uint8Array(cred.rawId))
  void vaultId
  // certains appareils donnent le secret dès la création ; sinon on le demande (deuxième confirmation)
  const first = ext.prf?.results?.first
  if (first) return { cred: id, salt: toB64(salt), secret: toBytes(first), checked: false }
  return { cred: id, salt: toB64(salt), secret: await prfSecret(id, toB64(salt)), checked: true }
}

/** Clé d'enveloppe dérivée du secret PRF (HKDF-SHA-256, sel = sel PRF, contexte propre à Trame). */
export async function bioKey(secret: Uint8Array, salt: string): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', buf(secret), 'HKDF', false, ['deriveKey'])
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: buf(fromB64(salt)), info: buf(new TextEncoder().encode('trame:bio:v1')) }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
}
