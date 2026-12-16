/**
 * Synchronisation du coffre avec un stockage (dossier, NAS, Drive).
 *
 * Principe « à trois points » : pour chaque fichier on garde ce qu'il était des deux côtés à la
 * dernière synchro réussie (la « base »). En comparant base / ici / là-bas on sait qui a changé :
 *   - changé d'un seul côté   → on recopie vers l'autre (y compris une suppression) ;
 *   - changé des deux côtés   → note : la plus récente gagne, l'autre va dans l'HISTORIQUE (jamais perdue) ;
 *                               réglages : liste des dossiers fusionnée, sinon celui d'ici gagne ;
 *   - supprimé d'un côté, modifié de l'autre → la modification gagne (rien n'est perdu).
 *
 * Garanties (tests/sync.test.ts) :
 *  - Un fichier reçu est déchiffré et vérifié (nom, magasin, clé) AVANT d'être rangé ; sinon refusé.
 *  - Une note en cours de modification ici n'est jamais écrasée : elle est reprise au tour suivant.
 *  - Un fichier joint supprimé ailleurs mais encore utilisé ici est gardé (et renvoyé).
 *  - Une synchro coupée en route se reprend sans dégât (chaque étape peut être rejouée).
 *  - Les copies « en conflit » créées par un outil de synchro (SynologyDrive, OneDrive…) sont lues :
 *    leur contenu va dans l'historique de la note, puis elles sont effacées.
 */
import * as db from '../store/db'
import * as K from '../crypto/keys'
import * as envelope from '../crypto/envelope'
import { decode } from '../crypto/codec'
import { buf, fromUtf8, toB64, utf8 } from '../crypto/bytes'
import { fileName, HEADER_FILE, isLocalOnly, keyString, STORE } from '../store/vault-files'
import type { Vault } from '../store/vault'
import type { Storage } from './storage'
import type { Note, Version } from '../model'
import { KEY as MOD_KEY, mergeModules, type ModuleState } from '../modules/modules'
import { KEY as TPL_KEY, mergeTemplates, type TemplateStore } from '../modules/commandes'
import { KEY as LINKS_KEY, mergeLinks, type LinkStore } from '../share/links'
import { LOG_KEY, mergeFolders, mergeLogs, type FolderLog } from '../store/folder-log'

/** état de la synchro avec l'endroit principal ; un autre endroit a le sien (`sync:state:<nom>`) */
export const STATE_KEY = 'sync:state'
// images d'abord (une note les affiche), puis réglages et notes ; l'historique (le plus gros) en dernier
const ORDER: db.StoreName[] = ['assets', 'meta', 'notes', 'versions']
/** transferts menés en même temps (Drive et NAS répondent bien plus vite à plusieurs) */
const PARALLEL = 6
const NAME_RE = /^[nvam]\/[0-9a-f]{32}$/
const CONFLICT_RE = /^n\/([0-9a-f]{32}).+$/

/** `p` (notes) : empreintes des contenus déjà vus ici, pour reconnaître une version ANCIENNE remise en place */
interface Base { l: string; r: string; p?: string[] }
interface State {
  vault: string
  files: Record<string, Base>
  /** marque de modification de la base d'ici (db.changeMark) à la fin du dernier passage complet réussi */
  mark?: string
}
/** Même si tout semble calme, un passage complet au moins toutes les 10 minutes (filet de sécurité). */
const FULL_EVERY = 10 * 60_000
/** heure du dernier passage complet réussi, par endroit (en mémoire : au lancement, toujours complet) */
const lastFull = new WeakMap<Storage, Map<string, number>>()
/** empreintes déjà calculées : une enveloppe ne change jamais sans changer d'IV et d'étiquette GCM */
const shaMemo = new Map<string, string>()
const nameMemo = new Map<string, string>()

export interface SyncReport {
  up: number
  down: number
  deleted: number
  /** titres des notes modifiées des deux côtés (la version perdante est dans l'historique) */
  conflicts: string[]
  /** notes changées ici par la synchro (pour rafraîchir l'affichage) */
  changedNotes: string[]
  /** fichiers refusés (abîmés, modifiés à la main, d'un autre coffre) */
  rejected: string[]
  /** notes laissées pour le tour suivant parce qu'on était en train de les modifier */
  postponed: number
  /** l'en-tête (mot de passe changé ailleurs, nouvelle clé de secours) a été repris */
  headerAdopted: boolean
  /** rien n'avait changé, ni ici ni là-bas : rien n'a été relu */
  quick: boolean
}

/**
 * Le stockage ne contient plus l'en-tête du coffre alors qu'il l'avait : dossier vidé, NAS ou lecteur
 * non monté, dossier Drive déplacé… Continuer effacerait tout ici : on s'arrête.
 */
export class StorageEmptied extends Error {
  constructor() { super('le coffre a disparu de ce stockage (dossier vidé, déplacé ou non monté ?)'); this.name = 'StorageEmptied' }
}
/** Trop de suppressions d'un coup : on demande avant (un stockage à moitié vide ressemble à des suppressions). */
export class MassDeletion extends Error {
  constructor(readonly count: number, readonly where: 'ici' | 'là-bas') {
    super(`la synchro voudrait supprimer ${count} fichiers ${where === 'ici' ? 'sur cet appareil' : 'dans le stockage'}`)
    this.name = 'MassDeletion'
  }
}
/** Au-delà, des suppressions demandent confirmation : 20 fichiers ET 20 % de ceux du côté concerné. */
const MASS_MIN = 20, MASS_SHARE = 0.2
/** Empreintes anciennes gardées par note (reconnaître un retour en arrière fait par un outil de synchro). */
const PREV_KEEP = 8

export class VaultMismatch extends Error {
  constructor(readonly remote: K.VaultHeader) { super('Ce stockage contient un autre coffre'); this.name = 'VaultMismatch' }
}

export interface SyncHooks {
  /** la note est-elle modifiée et pas encore écrite ? (on ne l'écrase pas) */
  isDirty(id: string): boolean
  /** fichiers joints encore utilisés ici (on ne les supprime pas) */
  usedAssets(): Promise<Set<string>>
  /** avancement : fichiers examinés / total */
  progress?(done: number, total: number): void
  /** une famille de fichiers est à jour (les notes : on peut déjà les montrer) */
  storeDone?(store: db.StoreName, rep: SyncReport): Promise<void> | void
  /** un premier fichier part ou arrive vraiment (pour n'afficher ⟳ que dans ce cas) */
  busy?(): void
  /** beaucoup de suppressions d'un coup : la personne les a-t-elle confirmées ? (sinon : MassDeletion) */
  allowMassDeletion?(count: number, where: 'ici' | 'là-bas'): boolean
}

const sha = async (b: Uint8Array) => toB64(new Uint8Array(await crypto.subtle.digest('SHA-256', buf(b)))).slice(0, 22)
/** sha() d'une enveloppe chiffrée, mémorisée (IV + étiquette + taille l'identifient) */
async function envSha(env: Uint8Array): Promise<string> {
  const k = env.length < 48 ? '' : `${env.length}:${toB64(env.subarray(0, 16))}:${toB64(env.subarray(env.length - 16))}`
  const known = k && shaMemo.get(k)
  if (known) return known
  const h = await sha(env)
  if (k) { if (shaMemo.size > 200_000) shaMemo.clear(); shaMemo.set(k, h) }
  return h
}
async function memoName(vaultId: string, names: CryptoKey, store: db.StoreName, k: string): Promise<string> {
  const mk = `${vaultId}\u0000${store}\u0000${k}`
  let n = nameMemo.get(mk)
  if (!n) { n = await fileName(names, store, k); if (nameMemo.size > 200_000) nameMemo.clear(); nameMemo.set(mk, n) }
  return n
}
const VAULT_FILE = (n: string) => n === HEADER_FILE || NAME_RE.test(n) || CONFLICT_RE.test(n)

/** Rien n'a changé là-bas depuis le dernier passage ? (sans rien télécharger) */
async function remoteUnchanged(st: Storage, state: State): Promise<boolean> {
  if (st.unchanged) return st.unchanged()
  const list = (await st.list()).filter((f) => VAULT_FILE(f.name))
  if (list.length !== Object.keys(state.files).length) return false
  return list.every((f) => state.files[f.name]?.r === f.fp)
}

async function readState(vaultId: string, key: string): Promise<State> {
  const s = await db.get<State>('meta', key)
  return s && s.vault === vaultId ? s : { vault: vaultId, files: {} }
}
export async function forgetState(key = STATE_KEY) { await db.del('meta', [key]) }

/** `env` : l'enveloppe, quand elle vient d'être lue (sinon relue au besoin, voir envOf) */
interface Local { store: db.StoreName; key: IDBValidKey; env?: Uint8Array; hash: string }
/**
 * Ce que contenait chaque magasin au dernier examen (nom de fichier, empreinte), avec sa marque de
 * modification : un magasin où rien n'a été écrit depuis n'est pas relu (les images, surtout).
 */
const scanCache = new Map<string, Map<db.StoreName, { mark: string; entries: [string, Local][] }>>()
const DBID_KEY = 'sync:dbid'
async function dbId(): Promise<string> {
  let id = await db.get<string>('meta', DBID_KEY)
  if (!id) { id = crypto.randomUUID(); await db.put('meta', id, DBID_KEY) }
  return id
}
async function sealedEnv(store: db.StoreName, key: IDBValidKey, rec: unknown): Promise<Uint8Array> {
  let sealed = rec
  if (!db.isSealed(sealed)) sealed = await db.sealRecord(store, rec, store === 'meta' ? key : undefined)
  if (!db.isSealed(sealed)) throw new db.LockedError()
  return sealed[db.ENC]
}

/**
 * Une synchro complète avec un endroit. `stateKey` : où garder la « base » de CET endroit. Trame.exe
 * synchronise plusieurs endroits l'un après l'autre (coffre local + Drive ou NAS), chacun avec la sienne.
 */
export async function syncOnce(vault: Vault, st: Storage, hooks: SyncHooks, stateKey = STATE_KEY): Promise<SyncReport> {
  const rep: SyncReport = { up: 0, down: 0, deleted: 0, conflicts: [], changedNotes: [], rejected: [], postponed: 0, headerAdopted: false, quick: false }
  if (!vault.header || !vault.unlocked) throw new db.LockedError()
  const fulls = lastFull.get(st) ?? new Map<string, number>()
  lastFull.set(st, fulls)
  // ---------- passage éclair : rien n'a bougé ici (marque de la base) ni là-bas (une requête au plus)
  const before = await readState(vault.header.id, stateKey)
  const at = fulls.get(stateKey)
  if (before.mark && before.mark === db.changeMark() && at && Date.now() - at < FULL_EVERY && (await remoteUnchanged(st, before))) {
    rep.quick = true
    await db.put('meta', Date.now(), 'sync:last')
    return rep
  }
  fulls.delete(stateKey)
  await st.watchStart?.()
  let ok = false
  try {
    const busy = hooks.busy
    let told = false
    const h: SyncHooks = { ...hooks, busy: () => { if (!told) { told = true; busy?.() } } }
    for (let round = 0; round < 3; round++) {
      const again = await oneRound(vault, st, h, rep, stateKey)
      if (!again) break
    }
    ok = true
  } finally {
    await st.watchEnd?.(ok)
  }
  fulls.set(stateKey, Date.now())
  return rep
}

async function oneRound(vault: Vault, st: Storage, hooks: SyncHooks, rep: SyncReport, stateKey: string): Promise<boolean> {
  if (!vault.header || !vault.unlocked) throw new db.LockedError()
  const master = vault.masterCopy()
  try {
    const dataKey = await K.dataKey(master), names = await K.nameKey(master)
    const state = await readState(vault.header.id, stateKey)
    // relevée AVANT de lire la base : une écriture faite pendant la synchro la change, et sera vue au tour suivant
    const mark = db.changeMark()
    const remoteList = await st.list()
    const remote = new Map(remoteList.filter((f) => f.name === HEADER_FILE || NAME_RE.test(f.name)).map((f) => [f.name, f.fp]))
    let again = false

    // ---------- en-tête du coffre (scellé avec la clé maître ; un ancien coffre l'est ici, une fois)
    await vault.ensureSealed()
    const localHeader = utf8.encode(JSON.stringify(vault.header, null, 1))
    const lh = await sha(localHeader)
    const hb = state.files[HEADER_FILE]
    if (!remote.has(HEADER_FILE)) {
      // il y était au dernier passage : le stockage a été vidé, remplacé ou n'est pas monté → on ne touche à rien
      if (hb) throw new StorageEmptied()
      hooks.busy?.()
      state.files[HEADER_FILE] = { l: lh, r: await st.write(HEADER_FILE, localHeader) }
    } else if (hb && hb.l === lh && hb.r === remote.get(HEADER_FILE)) {
      // en-tête inchangé des deux côtés : inutile de le relire
    } else {
      const raw = await st.read(HEADER_FILE)
      let rh: K.VaultHeader | null = null
      try { rh = JSON.parse(fromUtf8(raw!)) } catch { /* illisible */ }
      if (!rh || rh.format !== 'trame-vault') throw new Error('coffre.json illisible dans le stockage')
      if (rh.id !== vault.header.id) throw new VaultMismatch(rh)
      const rfp = remote.get(HEADER_FILE)!
      const when = (x: K.VaultHeader) => x.changed ?? x.created
      if (JSON.stringify(rh) === JSON.stringify(vault.header)) state.files[HEADER_FILE] = { l: lh, r: rfp }
      else if (when(rh) > when(vault.header) && !(await vault.isAuthentic(rh))) {
        // plus récent mais pas scellé par ce coffre (posé par quelqu'un d'autre, ou appareil pas à jour) : ignoré
        rep.rejected.push(HEADER_FILE)
      } else if (when(rh) > when(vault.header)) {
        // mot de passe changé (ou nouvelle clé de secours) sur un autre appareil : la clé maître est la même
        await vault.adoptHeader(rh)
        rep.headerAdopted = true
        state.files[HEADER_FILE] = { l: await sha(utf8.encode(JSON.stringify(rh, null, 1))), r: rfp }
      } else { hooks.busy?.(); state.files[HEADER_FILE] = { l: lh, r: await st.write(HEADER_FILE, localHeader) } }
    }

    // ---------- état d'ici
    const local = new Map<string, Local>()
    const cacheKey = `${await dbId()}\u0000${vault.header.id}`
    let cache = scanCache.get(cacheKey)
    // au plus 4 bases mémorisées : la plus ancienne est oubliée (pas toutes : un autre appareil de test ou un
    // second endroit de synchro ne doit pas faire relire toutes les images de celle-ci)
    if (!cache) { if (scanCache.size >= 4) scanCache.delete(scanCache.keys().next().value!); cache = new Map(); scanCache.set(cacheKey, cache) }
    for (const store of ORDER) {
      const smark = db.changeMark(store) // relevée AVANT de lire le magasin
      const known = cache.get(store)
      if (known && known.mark === smark) { for (const [n, L] of known.entries) local.set(n, L); continue }
      const entries: [string, Local][] = []
      if (store === 'assets') {
        // Fichiers joints : adressés par leur contenu (l'identifiant EST son empreinte), donc jamais modifiés.
        // On ne liste que les clés ; seuls les nouveaux (ou ceux dont l'empreinte connue ne correspond pas
        // à la base de la synchro : réécrits par une synchro, un autre onglet, un changement de coffre)
        // sont relus — un par un, sans garder l'enveloppe (envOf la relira à l'envoi).
        const prev = new Map((known?.entries ?? []).map(([n, L]) => [n, L]))
        for (const key of await db.rawKeys(store)) {
          const n = await memoName(vault.header.id, names, store, keyString(key))
          let L = prev.get(n)
          if (!L || state.files[n]?.l !== L.hash) {
            const rec = await db.rawGet(store, key)
            if (rec === undefined) continue // effacé entre-temps
            L = { store, key, hash: await envSha(await sealedEnv(store, key, rec)) }
          }
          local.set(n, L)
          entries.push([n, L])
        }
        cache.set(store, { mark: smark, entries })
        continue
      }
      for (const { key, rec } of await db.rawEntries(store)) {
        if (store === 'meta' && isLocalOnly(String(key))) continue
        const env = await sealedEnv(store, key, rec)
        const L: Local = { store, key, env, hash: await envSha(env) }
        const n = await memoName(vault.header.id, names, store, keyString(key))
        local.set(n, L)
        entries.push([n, { store, key, hash: L.hash }]) // gardé sans l'enveloppe (la mémoire)
      }
      cache.set(store, { mark: smark, entries })
    }
    /** L'enveloppe à envoyer : celle lue tout à l'heure, sinon relue dans la base (null : effacée entre-temps). */
    const envOf = async (L: Local): Promise<{ env: Uint8Array; hash: string } | null> => {
      if (L.env) return { env: L.env, hash: L.hash }
      const rec = await db.rawGet(L.store, L.key)
      if (rec === undefined) return null
      const env = await sealedEnv(L.store, L.key, rec)
      return { env, hash: await envSha(env) }
    }

    /** Lit et VÉRIFIE un fichier distant. */
    const fetchRemote = async (name: string) => {
      const data = await st.read(name)
      if (!data) return null
      try {
        const r = decode(await envelope.open(dataKey, data))
        const store = STORE[name.split('/')[0]]
        if (r.s !== store || (await fileName(names, store, r.k)) !== name) throw new Error()
        return { data, rec: r, store }
      } catch { rep.rejected.push(name); return null }
    }
    const keyOf = (store: db.StoreName, k: string): IDBValidKey => {
      if (store !== 'versions') return k
      const [id, t] = k.split('\u0000'); return [id, Number(t)]
    }
    const storeRaw = (store: db.StoreName, k: string, env: Uint8Array, rec: unknown) => {
      const key = keyOf(store, k)
      const raw = store === 'meta' ? { [db.ENC]: env }
        : store === 'versions' ? { noteId: (rec as Version).noteId, t: (rec as Version).t, [db.ENC]: env }
        : { id: key, [db.ENC]: env }
      return db.putRaw(store, [{ key, rec: raw }])
    }
    /** Nouvelle base d'un fichier ; pour une note, l'ancienne empreinte rejoint celles déjà vues. */
    const setBase = (name: string, l: string, r: string) => {
      const old = state.files[name]
      const b: Base = { l, r }
      if (name.startsWith('n/')) {
        const p = old ? [...(old.l !== l ? [old.l] : []), ...(old.p ?? [])].filter((x) => x !== l).slice(0, PREV_KEEP) : []
        if (p.length) b.p = p
      }
      state.files[name] = b
    }
    const upload = async (name: string, L: Local) => {
      const got = await envOf(L)
      if (!got) return // effacé ici entre-temps : vu au prochain passage
      hooks.busy?.()
      setBase(name, got.hash, await st.write(name, got.env))
      rep.up++
    }
    const download = async (name: string): Promise<boolean> => {
      const got = await fetchRemote(name)
      if (!got) return false
      const { data, rec, store } = got
      if (store === 'notes' && hooks.isDirty(rec.k)) { rep.postponed++; return false }
      hooks.busy?.()
      await storeRaw(store, rec.k, data, rec.v)
      setBase(name, await sha(data), remote.get(name)!)
      if (store === 'notes') rep.changedNotes.push(rec.k)
      else if (store === 'meta') rep.changedNotes.push('') // dossiers, modules, modèles : l'écran doit les relire
      rep.down++
      return true
    }
    let used: Set<string> | null = null

    const all = new Set([...local.keys(), ...[...remote.keys()].filter((n) => n !== HEADER_FILE), ...Object.keys(state.files).filter((n) => n !== HEADER_FILE)])
    const sorted = [...all].sort((a, b) => ORDER.indexOf(STORE[a[0]]) - ORDER.indexOf(STORE[b[0]]))
    // ---------- garde-fou : beaucoup de suppressions d'un coup = stockage à moitié vide, pas une vraie intention
    let delHere = 0, delThere = 0
    for (const name of sorted) {
      const L = local.get(name), R = remote.get(name), B = state.files[name]
      if (L && !R && B && L.hash === B.l) delHere++
      else if (!L && R && B && R === B.r) delThere++
    }
    const tooMany = (n: number, of: number) => n > MASS_MIN && n > of * MASS_SHARE
    if (tooMany(delHere, local.size) && !hooks.allowMassDeletion?.(delHere, 'ici')) throw new MassDeletion(delHere, 'ici')
    if (tooMany(delThere, remote.size) && !hooks.allowMassDeletion?.(delThere, 'là-bas')) throw new MassDeletion(delThere, 'là-bas')

    let ops = 0
    const step = async (name: string): Promise<void> => {
      const L = local.get(name), R = remote.get(name), B = state.files[name]
      if (!L && !R) { delete state.files[name]; return }
      if (L && !R) {
        if (B && L.hash === B.l) {
          // supprimé là-bas, inchangé ici → on supprime ici… sauf un fichier joint encore utilisé
          if (L.store === 'assets') {
            used ??= await hooks.usedAssets()
            if (used.has(String(L.key))) { await upload(name, L); return }
          }
          if (L.store === 'notes' && hooks.isDirty(String(L.key))) { rep.postponed++; return }
          hooks.busy?.()
          await db.del(L.store, [L.key])
          delete state.files[name]
          if (L.store === 'notes') rep.changedNotes.push(String(L.key))
          rep.deleted++
        } else await upload(name, L)
      } else if (!L && R) {
        if (B && R === B.r) {
          // supprimé ici, inchangé là-bas → supprimé là-bas… sauf un fichier joint qu'une note d'ici utilise encore
          if (name.startsWith('a/')) {
            used ??= await hooks.usedAssets()
            const got = await fetchRemote(name)
            if (got && used.has(got.rec.k)) { await download(name); return }
          }
          hooks.busy?.(); await st.remove(name); delete state.files[name]; rep.deleted++
        }
        else { hooks.busy?.(); await download(name) }
      } else if (L && R) {
        const lc = !B || L.hash !== B.l, rc = !B || R !== B.r
        if (!lc && !rc) return
        hooks.busy?.()
        if (lc && !rc) await upload(name, L)
        else if (!lc && rc) {
          // un outil de synchro peut remplacer un fichier par une version PLUS ANCIENNE (dernier envoyé
          // au NAS ≠ dernier modifié) : une note n'est jamais remplacée par une plus ancienne
          if (L.store === 'notes') { if (await resolveConflict(name, L)) again = true }
          else await download(name)
        } else if (await resolveConflict(name, L)) again = true
      }
    }
    // famille par famille (images avant notes), plusieurs transferts à la fois dans chaque famille
    let done = 0
    hooks.progress?.(0, sorted.length)
    for (const store of ORDER) {
      const queue = sorted.filter((n) => STORE[n[0]] === store)
      const worker = async () => {
        for (let name = queue.shift(); name !== undefined; name = queue.shift()) {
          const moved = rep.up + rep.down + rep.deleted
          try { await step(name) } catch (e) { queue.length = 0; throw e } // une erreur arrête les autres
          hooks.progress?.(++done, sorted.length)
          // reprise possible si coupé : l'état est rangé tous les 100 transferts (pas à chaque fichier examiné)
          if (rep.up + rep.down + rep.deleted !== moved && ++ops % 100 === 0) await db.put('meta', state, stateKey)
        }
      }
      await Promise.all(Array.from({ length: PARALLEL }, worker))
      await hooks.storeDone?.(store, rep)
    }

    // ---------- copies « en conflit » laissées par un outil de synchro
    for (const f of remoteList) {
      const m = CONFLICT_RE.exec(f.name)
      if (!m || NAME_RE.test(f.name)) continue
      hooks.busy?.()
      const data = await st.read(f.name)
      if (!data) continue
      try {
        const r = decode(await envelope.open(dataKey, data))
        if (r.s !== 'notes' || (await fileName(names, 'notes', r.k)) !== 'n/' + m[1]) throw new Error()
        const n = r.v as Note
        await db.put('versions', { noteId: n.id, t: await freeT(n.id, n.updated), title: n.title, doc: n.doc, why: 'Copie en conflit trouvée dans le stockage' } satisfies Version)
        rep.conflicts.push(n.title || 'Sans titre')
        await st.remove(f.name)
        again = true
      } catch { rep.rejected.push(f.name) }
    }

    // la marque n'est gardée que si tout est réglé : sinon le prochain passage refait tout
    state.mark = again || rep.postponed ? undefined : mark
    await db.put('meta', state, stateKey)
    await db.put('meta', Date.now(), 'sync:last')
    return again

    /** Note modifiée des deux côtés : la plus récente gagne, l'autre va dans l'historique. */
    async function resolveConflict(name: string, L: Local): Promise<boolean> {
      const got = await fetchRemote(name)
      if (!got) return false
      const { rec, store, data } = got
      if (store === 'assets' || store === 'versions') {
        // contenu identique par construction (empreinte, ou photo datée) : on garde celle d'ici
        state.files[name] = { l: L.hash, r: remote.get(name)! }
        return false
      }
      if (store === 'meta') {
        if (rec.k === 'folders' || rec.k === LOG_KEY) {
          // dossiers changés des deux côtés : réunis, sauf ceux que le journal (des deux côtés) dit supprimés
          const logName = await memoName(vault.header!.id, names, 'meta', LOG_KEY)
          const theirLog = rec.k === LOG_KEY ? (rec.v as FolderLog) : remote.has(logName) ? ((await fetchRemote(logName))?.rec.v as FolderLog | undefined) : undefined
          const myLog = await db.get<FolderLog>('meta', LOG_KEY)
          const log = mergeLogs(myLog, theirLog)
          const mine = (await db.get<string[]>('meta', 'folders')) ?? []
          let theirs: string[] = rec.k === 'folders' ? (rec.v as string[]) : []
          if (rec.k === LOG_KEY) {
            const fName = await memoName(vault.header!.id, names, 'meta', 'folders')
            if (remote.has(fName)) theirs = ((await fetchRemote(fName))?.rec.v as string[] | undefined) ?? []
          }
          const merged = mergeFolders(mine, theirs, log)
          const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
          const ownChanged = !same(merged, mine) || !same(log, myLog ?? {})
          if (rec.k === 'folders' && same(merged, theirs) && !ownChanged) { await upload(name, L); return false }
          if (ownChanged) {
            await db.putMany([{ store: 'meta', value: merged, key: 'folders' }, { store: 'meta', value: log, key: LOG_KEY }])
            rep.changedNotes.push('') // force un rafraîchissement des dossiers
            return true // envoyé au tour suivant
          }
          await upload(name, L)
          return false
        }
        if (rec.k === MOD_KEY || rec.k === TPL_KEY || rec.k === LINKS_KEY) {
          // réglages modifiés des deux côtés : fusion (le plus récent gagne, modèle par modèle)
          const mine = await db.get<never>('meta', rec.k)
          const merged = rec.k === MOD_KEY ? mergeModules(mine, rec.v as ModuleState) : rec.k === TPL_KEY ? mergeTemplates(mine, rec.v as TemplateStore) : mergeLinks(mine, rec.v as LinkStore)
          if (JSON.stringify(merged) === JSON.stringify(rec.v)) { await storeRaw('meta', rec.k, data, rec.v); state.files[name] = { l: await sha(data), r: remote.get(name)! }; rep.changedNotes.push(''); return false }
          if (JSON.stringify(merged) === JSON.stringify(mine)) { await upload(name, L); return false }
          await db.put('meta', merged, rec.k) // mélange des deux : écrit ici, envoyé au tour suivant
          rep.changedNotes.push('')
          return true
        }
        await upload(name, L)
        return false
      }
      const id = rec.k
      if (hooks.isDirty(id)) { rep.postponed++; return false }
      const theirs = rec.v as Note
      const mine = await db.get<Note>('notes', id)
      if (!mine) { await download(name); return false }
      if (JSON.stringify(mine) === JSON.stringify(theirs)) {
        state.files[name] = { l: L.hash, r: remote.get(name)! }
        return false
      }
      const base = state.files[name]
      const dh = await sha(data)
      // un ANCIEN contenu déjà vu ici remis en place (outil de synchro, vieille sauvegarde) → on renvoie la nôtre
      if (base && L.hash === base.l && base.p?.includes(dh)) { await upload(name, L); return false }
      if (base && L.hash === base.l && theirs.updated >= mine.updated) {
        // rien n'a changé ici : simple mise à jour venue d'ailleurs. (Les heures ne reculent jamais pour une
        // note : NoteStore.update prend au moins l'heure précédente + 1, même si l'horloge de l'appareil retarde.)
        // Sinon (copie plus ancienne apparue là-bas) : traitée comme un conflit, la perdante va dans l'historique.
        await storeRaw('notes', id, data, theirs)
        setBase(name, dh, remote.get(name)!)
        rep.changedNotes.push(id)
        rep.down++
        return false
      }
      // modifiée des deux côtés : la plus récente gagne ; à égalité, la même règle sur chaque appareil (empreinte)
      const theirsWins = theirs.updated !== mine.updated ? theirs.updated > mine.updated : dh > L.hash
      const loser = theirsWins ? mine : theirs
      await db.put('versions', {
        noteId: id, t: await freeT(id, loser.updated), title: loser.title, doc: loser.doc,
        why: theirsWins ? 'Conflit de synchro : version de cet appareil' : 'Conflit de synchro : version de l’autre appareil',
      } satisfies Version)
      rep.conflicts.push(mine.title || theirs.title || 'Sans titre')
      if (theirsWins) {
        await storeRaw('notes', id, data, theirs)
        setBase(name, dh, remote.get(name)!)
        rep.changedNotes.push(id)
        rep.down++
      } else await upload(name, L)
      return true // la version perdante part au tour suivant
    }
  } finally { master.fill(0) }
}

/** Une heure de version libre pour cette note (deux versions ne peuvent pas avoir la même). */
async function freeT(noteId: string, t: number): Promise<number> {
  const taken = new Set((await db.getAllByIndex<Version>('versions', 'byNote', noteId)).map((v) => v.t))
  while (taken.has(t)) t++
  return t
}
