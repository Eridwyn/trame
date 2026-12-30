/**
 * Le coffre : création, ouverture (mot de passe, clé de secours, PIN), verrouillage, réglages.
 *
 * Garanties (testées dans tests/vault.test.ts) :
 *  - Sans la bonne clé, rien n'est lisible ; un enregistrement abîmé ou échangé est refusé.
 *  - Chiffrer un carnet existant est reprenable : si l'opération est coupée, ce qui reste en clair
 *    reste lisible et sera chiffré à l'ouverture suivante. Rien n'est réécrit avant d'être chiffré.
 *  - Changer de mot de passe ne rechiffre rien (seule la clé maître est ré-enveloppée).
 *  - PIN : 5 essais faux et il est effacé ; il faut alors le mot de passe.
 *  - Empreinte / passkey : la clé maître n'est ouverte qu'avec le secret de la passkey (vérification de
 *    l'utilisateur exigée) ; sans l'extension PRF, il faut EN PLUS une clé non exportable de ce navigateur ; propre à cet appareil, jamais synchronisée.
 *  - Ajouter un moyen d'ouverture (nouvelle clé de secours, PIN, passkey) exige le mot de passe, retapé
 *    juste avant (audit 0.3.0) : une session laissée ouverte ne suffit pas à se fabriquer un double des clés.
 */
import * as db from './db'
import * as K from '../crypto/keys'
import { buf, fromB64, fromUtf8, random, toB64, utf8 } from '../crypto/bytes'
import * as envelope from '../crypto/envelope'
import { bioKey, type BioHow } from '../crypto/bio'

export const PIN_TRIES = 5
/** Durée pendant laquelle le mot de passe retapé autorise UN ajout de moyen d'ouverture. */
export const REAUTH_MS = 5 * 60_000
const ENCRYPTED_FLAG = 'enc:v1'

interface PinRecord {
  kdf: K.Kdf
  w: K.Wrapped
  tries: number
  /** clé propre à ce navigateur (non exportable) : le PIN seul ne suffit pas hors de ce navigateur */
  dev?: CryptoKey
  devW?: K.Wrapped
}

export type PinResult = 'ok' | 'bad' | 'blocked'

/** Déverrouillage par passkey (empreinte, Windows Hello, Bitwarden) : propre à cet appareil, comme le PIN. */
export interface BioRecord {
  /** identifiant de la passkey (base64) */
  cred: string
  /** sel (base64) : donné à l'extension PRF, et à la dérivation de la clé d'enveloppe */
  salt: string
  /** clé maître enveloppée par la clé dérivée du secret (vide si devW : l'enveloppe est dedans) */
  w: K.Wrapped
  /** absent (anciennes fiches) : « prf » */
  how?: BioHow
  /** où se trouve la passkey, dit par le navigateur à la création : à redonner à chaque lecture */
  transports?: string[]
  /** « handle » seulement : clé de ce navigateur, non exportable, et l'enveloppe `w` rechiffrée avec */
  dev?: CryptoKey
  devW?: K.Wrapped
  label: string
  created: number
}

const NO_WRAP: K.Wrapped = { iv: '', ct: '' }

/** Rechiffre une enveloppe avec une clé neuve, propre à ce navigateur et non exportable. */
async function sealDevice(inner: K.Wrapped): Promise<{ dev: CryptoKey; devW: K.Wrapped }> {
  const dev = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
  const iv = random(12)
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: buf(iv) }, dev, buf(utf8.encode(JSON.stringify(inner))))
  return { dev, devW: { iv: toB64(iv), ct: toB64(new Uint8Array(ct)) } }
}

async function openDevice(dev: CryptoKey, w: K.Wrapped): Promise<K.Wrapped> {
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: buf(fromB64(w.iv)) }, dev, buf(fromB64(w.ct)))
  return JSON.parse(fromUtf8(new Uint8Array(pt)))
}

/** Ouvre la clé maître d'un AUTRE coffre (sauvegarde venue d'ailleurs) avec son mot de passe ou sa clé de secours. */
export async function masterOf(h: K.VaultHeader, secret: string): Promise<Uint8Array | null> {
  const aad = (w: string) => `trame:${h.id}:${w}`
  const code = K.parseRecovery(secret)
  if (code) { const m = await K.unwrap(await K.recoveryKey(code, h.id), h.rec, aad('rec')); if (m) return m }
  return K.unwrap(await K.passwordKey(secret, h.kdf), h.pw, aad('pw'))
}

/** Le mot de passe doit être retapé avant d'ajouter un moyen d'ouverture. */
export class ReauthError extends Error {
  constructor() { super('Retape ton mot de passe pour continuer.') }
}

/** meta : nouvelle clé de secours pas encore montrée (« Changer toutes les clés » coupé avant la fin) */
const PENDING_REC = 'rec:pending'

export class Vault {
  header: K.VaultHeader | null = null
  private master: Uint8Array | null = null
  /** Mot de passe retapé jusqu'à cette heure (0 : non) ; consommé par le premier ajout. */
  private reauthUntil = 0
  /** Clé de données en octets (journal de secours écrit sans attendre à la fermeture). */
  private journalKey: Uint8Array | null = null
  /** pour les tests : Argon2 plus léger */
  kdfParams = K.KDF_DEFAULT
  /**
   * Argon2 plus lourd pour le PIN (Trame.exe sur clé USB : la clé volée permet d'essayer les 10⁶ PIN
   * ailleurs ; chaque essai coûte alors plus cher). Réglé par l'écran du PIN.
   */
  pinKdf: Partial<K.Kdf> | null = null
  /**
   * audit 0.3.8 : l'onglet est-il en lecture seule (Trame ouverte dans un autre onglet, qui écrit) ? Réglé par
   * l'appli. Alors ni le mot de passe, ni la clé de secours, ni le PIN, ni l'empreinte ne changent ici : l'autre
   * onglet garde l'ancien en-tête en mémoire et le renverrait.
   */
  isReadOnly: () => boolean = () => false
  private assertWritable() { if (this.isReadOnly()) throw new db.ReadOnlyError() }

  get exists() { return !!this.header }
  /** 0.3.12 : fenêtre de note séparée, ouverte avec la clé (non extractible) prêtée par la fenêtre principale. */
  private guest = false
  get unlocked() { return !!this.master || this.guest }

  /** Ouvre la base avec la clé prêtée ; la clé maître reste dans la fenêtre principale. */
  adopt(header: K.VaultHeader, key: CryptoKey) {
    this.header = header
    this.guest = true
    db.setKey(key)
  }

  /** Lit l'en-tête : s'il existe, la base est considérée verrouillée jusqu'à l'ouverture. */
  async init() {
    this.header = (await db.get<K.VaultHeader>('meta', 'vault')) ?? null
    db.setKey(null, !!this.header)
  }

  private aad(what: string) { return `trame:${this.header!.id}:${what}` }

  /** Crée le coffre et chiffre tout ce qui existe déjà. Rend la clé de secours (à montrer UNE fois). */
  async create(password: string, progress?: (done: number, total: number) => void): Promise<string> {
    if (this.header) throw new Error('Le coffre existe déjà')
    const master = random(32)
    const code = random(K.RECOVERY_BYTES)
    const kdf: K.Kdf = { alg: 'argon2id', salt: K.newSalt(), ...this.kdfParams }
    const id = toB64(random(12)).replace(/[+/=]/g, '')
    this.header = { format: 'trame-vault', v: 1, id, created: Date.now(), kdf, pw: { iv: '', ct: '' }, rec: { iv: '', ct: '' } }
    this.header.pw = await K.wrap(await K.passwordKey(password, kdf), master, this.aad('pw'))
    this.header.rec = await K.wrap(await K.recoveryKey(code, id), master, this.aad('rec'))
    this.header = await K.sealHeader(this.header, master)
    // l'en-tête d'abord : si tout s'arrête ensuite, le mot de passe ouvre déjà le coffre
    await db.put('meta', this.header, 'vault')
    await this.open(master, false)
    await this.encryptExisting(progress)
    this.grantReauth() // le mot de passe vient d'être choisi : le PIN proposé juste après n'a pas à le redemander
    return K.formatRecovery(code)
  }

  async unlockPassword(password: string): Promise<boolean> {
    if (!this.header) return false
    const m = await K.unwrap(await K.passwordKey(password, this.header.kdf), this.header.pw, this.aad('pw'))
    if (!m) return false
    await this.open(m)
    return true
  }

  async unlockRecovery(text: string): Promise<boolean> {
    if (!this.header) return false
    const code = K.parseRecovery(text)
    if (!code) return false
    const m = await K.unwrap(await K.recoveryKey(code, this.header.id), this.header.rec, this.aad('rec'))
    if (!m) return false
    await this.open(m)
    return true
  }

  private async open(master: Uint8Array, convert = true) {
    // base écrite par une Trame plus récente (retour à une ancienne version) : on n'y touche pas
    if (this.header) K.assertReadable(this.header)
    this.master = master
    db.setKey(await K.dataKey(master))
    await this.deriveJournalKey()
    if (convert) await this.encryptExisting()
  }

  /** Chiffre ce qui est encore en clair (reprend là où une opération coupée s'est arrêtée). */
  async encryptExisting(progress?: (done: number, total: number) => void) {
    if (!this.master) throw new db.LockedError()
    if (await db.get('meta', ENCRYPTED_FLAG)) return
    const stores: db.StoreName[] = ['meta', 'notes', 'versions', 'assets']
    // ce qui est en clair, repéré sans rien garder en mémoire que les clés (0.3.13)
    const todo: { store: db.StoreName; key: IDBValidKey }[] = []
    for (const store of stores) await db.scanRaw(store, (key, rec) => {
      if (!db.isSealed(rec) && !(store === 'meta' && db.CLEAR_META.has(String(key)))) todo.push({ store, key })
    })
    // par petits paquets : chaque paquet est relu, chiffré PUIS écrit en une transaction (tout ou rien)
    for (let i = 0; i < todo.length;) {
      const { store } = todo[i], step = store === 'assets' ? 5 : 50
      const part = todo.slice(i, i + step).filter((t) => t.store === store).map((t) => t.key)
      const recs = await db.rawMany(store, part), items: { key: IDBValidKey; rec: unknown }[] = []
      for (let j = 0; j < part.length; j++) if (recs[j] !== undefined && !db.isSealed(recs[j])) items.push({ key: part[j], rec: await db.sealRecord(store, recs[j], store === 'meta' ? part[j] : undefined) })
      await db.putRaw(store, items)
      i += part.length
      progress?.(i, todo.length)
    }
    await db.put('meta', Date.now(), ENCRYPTED_FLAG)
  }

  /** Oublie la clé (l'appli doit ensuite effacer ce qu'elle affiche : on recharge la page). */
  lock() {
    this.guest = false
    this.reauthUntil = 0
    this.master?.fill(0)
    this.master = null
    this.journalKey?.fill(0)
    this.journalKey = null
    db.setKey(null, true)
  }

  async changePassword(oldPassword: string, newPassword: string): Promise<boolean> {
    this.assertWritable()
    if (!this.header || !this.master) return false
    const check = await K.unwrap(await K.passwordKey(oldPassword, this.header.kdf), this.header.pw, this.aad('pw'))
    if (!check) return false
    const kdf: K.Kdf = { alg: 'argon2id', salt: K.newSalt(), ...this.kdfParams }
    const h = { ...this.header, kdf, changed: Date.now(), pw: await K.wrap(await K.passwordKey(newPassword, kdf), this.master, this.aad('pw')) }
    await this.saveHeader(h)
    return true
  }

  /**
   * Vérifie, coffre ouvert, que `password` est bien le mot de passe de CE coffre (il doit redonner la clé
   * maître déjà ouverte) ; s'il l'est, autorise un ajout de moyen d'ouverture pendant REAUTH_MS.
   * Le PIN, la passkey ou la clé de secours ne comptent pas.
   */
  async confirmPassword(password: string): Promise<boolean> {
    if (!this.header || !this.master || !password) return false
    const m = await K.unwrap(await K.passwordKey(password, this.header.kdf), this.header.pw, this.aad('pw'))
    const same = !!m && m.length === this.master.length && m.every((b, i) => b === this.master![i])
    m?.fill(0)
    if (same) this.grantReauth()
    return same
  }

  private grantReauth() { this.reauthUntil = Date.now() + REAUTH_MS }
  /** Oublie une autorisation non utilisée (PIN refusé à la création, fenêtre fermée). */
  dropReauth() { this.reauthUntil = 0 }
  /** Une autorisation récente est-elle là ? Elle est consommée : un ajout par mot de passe retapé. */
  private takeReauth() {
    const ok = this.reauthUntil > Date.now()
    this.reauthUntil = 0
    if (!ok) throw new ReauthError()
  }

  /** Range l'en-tête, scellé avec la clé maître. */
  private async saveHeader(h: K.VaultHeader) {
    if (!this.master) throw new db.LockedError()
    const sealed = await K.sealHeader(h, this.master)
    await db.put('meta', sealed, 'vault')
    this.header = sealed
  }

  /** L'en-tête d'ici n'a pas encore de sceau (coffre créé avant le 16/12) : on le scelle. */
  async ensureSealed(): Promise<boolean> {
    if (!this.header || !this.master || (await K.headerSealed(this.header, this.master))) return false
    await this.saveHeader(this.header)
    return true
  }

  /** L'en-tête vient-il de quelqu'un qui a la clé maître de CE coffre ? */
  async isAuthentic(h: K.VaultHeader): Promise<boolean> {
    return !!this.master && K.kdfOk(h.kdf) && (await K.headerSealed(h, this.master))
  }

  /**
   * En-tête mis à jour ailleurs (même coffre, même clé maître) : nouveau mot de passe, nouvelle clé de secours.
   * Refusé s'il n'est pas scellé avec la clé maître (audit : quelqu'un qui peut écrire dans le stockage
   * rendrait sinon le coffre impossible à ouvrir).
   */
  async adoptHeader(h: K.VaultHeader) {
    if (!this.header || h.id !== this.header.id) throw new Error('Autre coffre')
    K.assertReadable(h)
    if (!(await this.isAuthentic(h))) throw new Error('En-tête du coffre non authentifié')
    await db.put('meta', h, 'vault')
    this.header = h
  }

  /**
   * Rejoindre un AUTRE coffre (trouvé dans un dossier, sur un autre PC…) : tout ce qui est ici est
   * rechiffré avec sa clé, en UNE transaction (jamais un mélange des deux clés). Rien n'est perdu :
   * les notes d'ici seront ajoutées au coffre rejoint à la synchro.
   */
  async join(h: K.VaultHeader, secret: string): Promise<boolean> {
    this.assertWritable()
    K.assertReadable(h)
    if (!K.kdfOk(h.kdf)) return false
    const m = await masterOf(h, secret)
    if (!m) return false
    // en-tête scellé : il doit l'être par CE coffre ; ancien en-tête sans sceau : scellé maintenant
    if (h.mac && !(await K.headerSealed(h, m))) return false
    if (!h.mac) h = await K.sealHeader(h, m)
    if (this.header && !this.master) throw new db.LockedError()
    const key = await K.dataKey(m)
    // 0.3.20 : une note enregistrée pendant ce temps attend, puis est rangée avec la nouvelle clé (voir db.rekey)
    await db.rekey(key, async () => {
      const puts: { store: db.StoreName; key: IDBValidKey; rec: unknown }[] = []
      // lu et rechiffré un par un : une seule copie du coffre en mémoire, celle qui sera écrite (0.3.13)
      for (const s of ['meta', 'notes', 'versions', 'assets'] as db.StoreName[]) {
        await db.scan(s, async (value, k) => {
          if (s === 'meta' && (db.CLEAR_META.has(String(k)) || String(k).startsWith('sync:'))) return
          puts.push({ store: s, key: k, rec: await db.sealRecord(s, value, s === 'meta' ? k : undefined, key) })
        })
      }
      puts.push({ store: 'meta', key: 'vault', rec: h })
      puts.push({ store: 'meta', key: 'enc:v1', rec: await db.sealRecord('meta', Date.now(), 'enc:v1', key) })
      // ce qui n'est pas réécrit (PIN de l'ancien coffre, état de synchro) est effacé dans la même transaction
      const dels = (await db.rawKeys('meta')).map(String)
        .filter((k) => k === 'pin' || k === 'bio' || (k.startsWith('sync:') && !db.CLEAR_META.has(k)))
        .map((k) => ({ store: 'meta' as const, key: k }))
      return { puts, dels }
    })
    this.master?.fill(0)
    this.master = m
    this.header = h
    await this.deriveJournalKey()
    this.grantReauth() // secret du coffre tapé à l'instant : le PIN proposé ensuite ne le redemande pas
    return true
  }

  /**
   * « Changer toutes les clés » : nouvelle clé maître, nouvel identifiant, nouvelle clé de secours, et TOUT ce
   * qui est rangé ici rechiffré avec la nouvelle clé, en UNE transaction (jamais un mélange des deux clés).
   * L'ancienne clé maître est effacée de la mémoire : l'ancien mot de passe et l'ancienne clé de secours
   * n'ouvrent plus rien de ce qui sera écrit ensuite. Le PIN et l'empreinte (enveloppes de l'ancienne clé)
   * sont retirés ; les réglages de synchro sont gardés (rechiffrés). Les stockages sont remplacés à la
   * synchro suivante (en-tête `from`, voir sync/engine.ts).
   * `password` : le mot de passe actuel (vérifié) ; `newPassword` : facultatif, sinon le même.
   * Rend la nouvelle clé de secours (à montrer UNE fois), ou null si le mot de passe est faux.
   */
  async rotate(password: string, newPassword?: string, progress?: (done: number, total: number) => void): Promise<string | null> {
    this.assertWritable()
    if (!this.header || !this.master) throw new db.LockedError()
    const check = await K.unwrap(await K.passwordKey(password, this.header.kdf), this.header.pw, this.aad('pw'))
    const same = !!check && check.length === this.master.length && check.every((b, i) => b === this.master![i])
    check?.fill(0)
    if (!same) return null
    const master = random(32), code = random(K.RECOVERY_BYTES)
    const id = toB64(random(12)).replace(/[+/=]/g, '')
    const kdf: K.Kdf = { alg: 'argon2id', salt: K.newSalt(), ...this.kdfParams }
    const aad = (w: string) => `trame:${id}:${w}`
    let h: K.VaultHeader = {
      format: 'trame-vault', v: 1, id, created: this.header.created, changed: Date.now(), from: this.header.id, kdf,
      pw: await K.wrap(await K.passwordKey(newPassword || password, kdf), master, aad('pw')),
      rec: await K.wrap(await K.recoveryKey(code, id), master, aad('rec')),
    }
    h = await K.sealHeader(h, master)
    const oldKey = await K.dataKey(this.master), newKey = await K.dataKey(master)
    // 0.3.20 : une note enregistrée pendant ce temps attend, puis est rangée avec la nouvelle clé (voir db.rekey)
    let all = 0
    await db.rekey(newKey, async () => {
      const puts: { store: db.StoreName; key: IDBValidKey; rec: unknown }[] = []
      const dels: { store: db.StoreName; key: IDBValidKey }[] = []
      const stores: db.StoreName[] = ['meta', 'notes', 'versions', 'assets']
      let n = 0
      for (const s of stores) all += (await db.rawKeys(s)).length
      // lu et rechiffré un par un : une seule copie du coffre en mémoire, celle qui sera écrite (0.3.13, avant : trois)
      for (const store of stores) await db.scanRaw(store, async (key, rec) => {
        const k = String(key), meta = store === 'meta'
        if (meta && (k === 'pin' || k === 'bio' || k.startsWith('sync:state'))) { dels.push({ store, key }); return }
        if (meta && db.CLEAR_META.has(k)) return // en clair (en-tête, dossier choisi) : l'en-tête est remplacé plus bas
        // un enregistrement illisible avec l'ancienne clé (abîmé) arrête tout : rien n'est écrit
        const value = await db.openRecord(store, rec, meta ? key : undefined, oldKey)
        puts.push({ store, key, rec: await db.sealRecord(store, value, meta ? key : undefined, newKey) })
        if (++n % 50 === 0) progress?.(n, all)
      })
      puts.push({ store: 'meta', key: 'vault', rec: h })
      // la nouvelle clé de secours est gardée (chiffrée) jusqu'à ce qu'elle ait été montrée : si Trame est
      // fermée avant la fin du remplacement, elle est montrée à la prochaine ouverture (voir pendingRecovery)
      puts.push({ store: 'meta', key: PENDING_REC, rec: await db.sealRecord('meta', K.formatRecovery(code), PENDING_REC, newKey) })
      return { puts, dels }
    })
    progress?.(all, all)
    this.master.fill(0)
    this.master = master
    this.header = h
    this.reauthUntil = 0
    await this.deriveJournalKey()
    return K.formatRecovery(code)
  }

  /** Clé de secours d'un « Changer toutes les clés » pas encore montrée (Trame fermée avant la fin). */
  async pendingRecovery(): Promise<string | null> { return (await db.get<string>('meta', PENDING_REC).catch(() => undefined)) ?? null }
  /** La personne a vu (et rangé) sa nouvelle clé de secours. */
  async clearPendingRecovery() { await db.del('meta', [PENDING_REC]).catch(() => {}) }

  /** Nouveau mot de passe sans l'ancien (après ouverture par la clé de secours). */
  async resetPassword(newPassword: string) {
    this.assertWritable()
    if (!this.header || !this.master) throw new db.LockedError()
    const kdf: K.Kdf = { alg: 'argon2id', salt: K.newSalt(), ...this.kdfParams }
    const h = { ...this.header, kdf, changed: Date.now(), pw: await K.wrap(await K.passwordKey(newPassword, kdf), this.master, this.aad('pw')) }
    await this.saveHeader(h)
  }

  /** Nouvelle clé de secours : l'ancienne ne marche plus. Exige confirmPassword juste avant. */
  async newRecovery(): Promise<string> {
    this.assertWritable()
    if (!this.header || !this.master) throw new db.LockedError()
    this.takeReauth()
    const code = random(K.RECOVERY_BYTES)
    const h = { ...this.header, changed: Date.now(), rec: await K.wrap(await K.recoveryKey(code, this.header.id), this.master, this.aad('rec')) }
    await this.saveHeader(h)
    return K.formatRecovery(code)
  }

  // ---------------------------------------------------------------- PIN (propre à cet appareil)
  async hasPin(): Promise<boolean> { return !!(await db.get<PinRecord>('meta', 'pin')) }

  /** Exige confirmPassword juste avant (ou la création du coffre). */
  async setPin(pin: string) {
    this.assertWritable()
    if (!this.header || !this.master) throw new db.LockedError()
    if (!/^\d{6}$/.test(pin)) throw new Error('Le PIN doit faire 6 chiffres')
    this.takeReauth()
    const kdf: K.Kdf = { alg: 'argon2id', salt: K.newSalt(), ...this.kdfParams, ...(this.pinKdf ?? {}) }
    const inner = await K.wrap(await K.passwordKey(pin, kdf), this.master, this.aad('pin'))
    const rec: PinRecord = { kdf, w: inner, tries: 0 }
    try {
      Object.assign(rec, await sealDevice(inner), { w: NO_WRAP })
    } catch { /* navigateur sans clé non exportable stockable : PIN seul */ }
    await db.put('meta', rec, 'pin')
  }

  async removePin() { this.assertWritable(); await this.dropPin() }
  /** PIN bloqué (trop d'essais) : effacé même à l'écran de verrouillage. */
  private async dropPin() { await db.del('meta', ['pin']) }

  async unlockPin(pin: string): Promise<PinResult> {
    const m = await this.pinMaster(pin)
    if (typeof m === 'string') return m
    await this.open(m)
    return 'ok'
  }

  /** Clé maître ouverte par le PIN. L'essai est compté, qu'on ouvre le coffre ou qu'on vérifie seulement la personne. */
  private async pinMaster(pin: string): Promise<Uint8Array | 'bad' | 'blocked'> {
    if (!this.header) return 'blocked'
    const rec = await db.get<PinRecord>('meta', 'pin')
    if (!rec) return 'blocked'
    // l'essai est compté AVANT d'être tenté : recharger la page ne remet pas le compteur à zéro
    rec.tries++
    if (rec.tries > PIN_TRIES) { await this.dropPin(); return 'blocked' }
    await db.put('meta', rec, 'pin')
    let inner = rec.w
    if (rec.dev && rec.devW) {
      try {
        inner = await openDevice(rec.dev, rec.devW)
      } catch { await this.dropPin(); return 'blocked' }
    }
    const m = /^\d{6}$/.test(pin) ? await K.unwrap(await K.passwordKey(pin, rec.kdf), inner, this.aad('pin')) : null
    if (!m) {
      if (rec.tries >= PIN_TRIES) { await this.dropPin(); return 'blocked' }
      return 'bad'
    }
    rec.tries = 0
    await db.put('meta', rec, 'pin')
    return m
  }

  async pinTriesLeft(): Promise<number> {
    const rec = await db.get<PinRecord>('meta', 'pin')
    return rec ? PIN_TRIES - rec.tries : 0
  }

  // ---------------------------------------------------------------- empreinte / passkey (propre à cet appareil)
  async bioInfo(): Promise<BioRecord | null> { return (await db.get<BioRecord>('meta', 'bio').catch(() => undefined)) ?? null }

  /**
   * Enregistre le déverrouillage par passkey : `secret` = ce que rend la passkey (voir crypto/bio).
   * Avec « handle », la clé de ce navigateur est obligatoire : s'il ne sait pas la garder, l'erreur remonte.
   * Exige confirmPassword juste avant.
   */
  async setBio(cred: string, salt: string, secret: Uint8Array, label: string, opts: { how?: BioHow; transports?: string[] } = {}) {
    this.assertWritable()
    if (!this.header || !this.master) throw new db.LockedError()
    if (secret.length < 32) throw new Error('secret trop court')
    this.takeReauth()
    const w = await K.wrap(await bioKey(secret, salt), this.master, this.aad('bio'))
    const rec: BioRecord = { cred, salt, w, label, created: Date.now(), how: opts.how ?? 'prf' }
    if (opts.transports?.length) rec.transports = opts.transports
    if (rec.how === 'handle') Object.assign(rec, await sealDevice(w), { w: NO_WRAP })
    await db.put('meta', rec, 'bio')
  }

  /** Clé maître ouverte par le secret de la passkey, ou null. */
  private async bioMaster(rec: BioRecord, secret: Uint8Array): Promise<Uint8Array | null> {
    if (secret.length < 32) return null
    let w = rec.w
    if (rec.how === 'handle') {
      if (!rec.dev || !rec.devW) return null
      try { w = await openDevice(rec.dev, rec.devW) } catch { return null }
    }
    return K.unwrap(await bioKey(secret, rec.salt), w, this.aad('bio'))
  }

  async removeBio() { this.assertWritable(); await db.del('meta', ['bio']) }

  /** Ouvre le coffre avec le secret de la passkey ; false si elle ne correspond pas. */
  async unlockBio(secret: Uint8Array): Promise<boolean> {
    if (!this.header) return false
    const rec = await this.bioInfo()
    if (!rec) return false
    const m = await this.bioMaster(rec, secret)
    if (!m) return false
    // en-tête scellé : la clé ouverte doit être celle de CE coffre (une fiche glissée dans la base ne suffit pas)
    if (this.header.mac && !(await K.headerSealed(this.header, m))) { m.fill(0); return false }
    await this.open(m)
    return true
  }

  /** Vérifie, coffre ouvert, que le secret de la passkey redonne bien la clé maître (sans rien changer). */
  async checkBio(secret: Uint8Array): Promise<boolean> {
    const rec = await this.bioInfo()
    if (!rec || !this.master) return false
    const m = await this.bioMaster(rec, secret)
    const same = !!m && m.length === this.master.length && m.every((b, i) => b === this.master![i])
    m?.fill(0)
    return same
  }

  // ---------------------------------------------------------------- « c'est bien toi ? » (données floutées)
  /** Le PIN peut-il servir ici ? Compter les essais écrit dans le coffre : pas en lecture seule ni en fenêtre séparée. */
  async canCheckPin(): Promise<boolean> { return !this.guest && !this.isReadOnly() && (await this.hasPin()) }

  /** Coffre ouvert : la personne est-elle bien la sienne ? Ne change rien, n'autorise rien d'autre. */
  async isOwner(by: { password: string } | { pin: string } | { bio: Uint8Array }): Promise<PinResult> {
    if (!this.header || !this.unlocked) return 'blocked'
    let m: Uint8Array | null
    if ('pin' in by) {
      const r = await this.pinMaster(by.pin)
      if (typeof r === 'string') return r
      m = r
    } else if ('bio' in by) {
      const rec = await this.bioInfo()
      m = rec && (await this.bioMaster(rec, by.bio))
    } else m = by.password ? await K.unwrap(await K.passwordKey(by.password, this.header.kdf), this.header.pw, this.aad('pw')) : null
    if (!m) return 'bad'
    // fenêtre séparée : elle n'a pas la clé maître, le sceau de l'en-tête la remplace
    const same = this.master ? m.length === this.master.length && m.every((b, i) => b === this.master![i]) : await K.headerSealed(this.header, m)
    m.fill(0)
    return same ? 'ok' : 'bad'
  }

  // ---------------------------------------------------------------- pour le journal de secours et l'export
  async sealText(s: string): Promise<string> {
    if (!this.master) throw new db.LockedError()
    return toB64(await envelope.seal(await K.dataKey(this.master), utf8.encode(s)))
  }
  /** Chiffre sans attendre (fermeture de l'onglet) ; null si le coffre n'est pas ouvert. Relu par openText. */
  sealTextSync(s: string): string | null {
    if (!this.master || !this.journalKey) return null
    return toB64(envelope.sealSync(this.journalKey, utf8.encode(s)))
  }
  private async deriveJournalKey() {
    const old = this.journalKey
    this.journalKey = this.master ? await K.dataKeyRaw(this.master) : null
    old?.fill(0)
  }
  async openText(b64: string): Promise<string> {
    if (!this.master) throw new db.LockedError()
    return fromUtf8(await envelope.open(await K.dataKey(this.master), fromB64(b64)))
  }
  /** Copie de la clé maître (pour lire un fichier de ce même coffre). */
  masterCopy(): Uint8Array {
    if (!this.master) throw new db.LockedError()
    return this.master.slice()
  }
}
