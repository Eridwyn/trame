/**
 * Accès bas niveau à IndexedDB.
 * Règle d'or : une écriture n'est « faite » que lorsque la transaction est terminée (oncomplete).
 * Toute erreur (quota plein, base bloquée…) remonte comme une promesse rejetée, jamais en silence.
 *
 * Chiffrement transparent : dès que le coffre existe, chaque enregistrement est rangé sous forme
 * d'enveloppe chiffrée ({ clé visible, __trm: octets }). Le reste de l'appli ne voit que du clair.
 * Seuls restent lisibles : les identifiants (aléatoires), l'heure des versions, l'en-tête du coffre
 * et l'enveloppe du PIN (eux-mêmes chiffrés).
 */
import * as envelope from '../crypto/envelope'
import { encode, decode } from '../crypto/codec'
import { isQuotaError } from './space'
export const DB_NAME = 'trame'
const DB_VERSION = 1

export type StoreName = 'notes' | 'versions' | 'assets' | 'meta'

let dbp: Promise<IDBDatabase> | null = null

// ---------------------------------------------------------------- marque de modification
/**
 * Change à CHAQUE écriture qui compte pour la synchro (tout sauf l'état de la synchro elle-même) :
 * la synchro s'en sert pour savoir, sans rien relire, que rien n'a bougé ici depuis son dernier passage.
 * Gardée aussi dans localStorage pour qu'un autre onglet de Trame la voie changer.
 */
const MARK_KEY = 'trame:db-mark'
const newMark = () => Math.random().toString(36).slice(2) + Date.now().toString(36)
const memMarks: Record<string, string> = {}
const quiet = (store: StoreName, k: IDBValidKey | undefined) => store === 'meta' && /^(sync:|cleanup:)/.test(String(k))
function setMark(k: string) {
  memMarks[k] = newMark()
  try { localStorage.setItem(k, memMarks[k]) } catch { /* pas de localStorage : la marque en mémoire suffit */ }
}
function bump(changes: { store: StoreName; key?: IDBValidKey }[]) {
  const stores = new Set(changes.filter((c) => !quiet(c.store, c.key)).map((c) => c.store))
  if (!stores.size) return
  for (const s of stores) setMark(`${MARK_KEY}:${s}`)
  setMark(MARK_KEY)
  announce(changes)
}

// ---------------------------------------------------------------- autres onglets
/**
 * Chaque écriture terminée est annoncée aux autres onglets de Trame (même navigateur, même base) :
 * les notes changées, et `''` si les dossiers ou réglages ont bougé. Un onglet en lecture seule s'en
 * sert pour montrer tout de suite ce que l'onglet qui écrit vient d'enregistrer.
 */
const TABS_CHANNEL = 'trame-db'
let tabs: BroadcastChannel | null | undefined
function tabsChannel(): BroadcastChannel | null {
  if (tabs === undefined) {
    try { tabs = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(TABS_CHANNEL) } catch { tabs = null }
  }
  return tabs
}
function announce(changes: { store: StoreName; key?: IDBValidKey }[]) {
  const ids = new Set<string>()
  for (const c of changes) {
    if (c.store === 'notes' && c.key !== undefined) ids.add(String(c.key))
    else if (c.store === 'meta' && !quiet(c.store, c.key)) ids.add('')
  }
  if (!ids.size) return
  try { tabsChannel()?.postMessage({ ids: [...ids] }) } catch { /* canal fermé : les autres onglets verront au prochain chargement */ }
}
/** Écoute les écritures faites par un AUTRE onglet (jamais celles de cet onglet-ci). */
export function onOtherTabWrite(fn: (ids: string[]) => void): () => void {
  const ch = tabsChannel()
  if (!ch) return () => {}
  const on = (e: MessageEvent) => { const ids = (e.data as { ids?: unknown })?.ids; if (Array.isArray(ids)) fn(ids.map(String)) }
  ch.addEventListener('message', on)
  return () => ch.removeEventListener('message', on)
}
function readMark(k: string): string {
  memMarks[k] ??= newMark()
  try { return localStorage.getItem(k) ?? memMarks[k] } catch { return memMarks[k] }
}
/** Marque de toute la base, ou d'un seul magasin. */
export const changeMark = (store?: StoreName): string => readMark(store ? `${MARK_KEY}:${store}` : MARK_KEY)

/** Un enregistrement BRUT (chiffré tel quel). */
export async function rawGet(store: StoreName, k: IDBValidKey): Promise<unknown> {
  const d = await openDB()
  return req(d.transaction(store, 'readonly').objectStore(store).get(k))
}

// ---------------------------------------------------------------- chiffrement
/** Clés « meta » jamais chiffrées (il faut pouvoir les lire coffre verrouillé). */
export const CLEAR_META = new Set(['vault', 'pin', 'bio', 'sync:folder'])
export const ENC = '__trm'

let key: CryptoKey | null = null
let locked = false

export class LockedError extends Error {
  constructor() { super('Coffre verrouillé'); this.name = 'LockedError' }
}
/** audit 0.3.8 : écriture refusée dans l'onglet en lecture seule (Trame est ouverte dans un autre onglet, qui écrit). */
export class ReadOnlyError extends Error {
  constructor() { super('Lecture seule : Trame est ouverte dans un autre onglet. Ferme-le pour faire ce changement ici.'); this.name = 'ReadOnlyError' }
}

/** Donne (ou retire) la clé de chiffrement. `lockedWithoutKey` : le coffre existe mais n'est pas ouvert. */
export function setKey(k: CryptoKey | null, lockedWithoutKey = false) { key = k; locked = !k && lockedWithoutKey }
export const isLocked = () => locked
export const hasKey = () => !!key
/** Clé de chiffrement en service (non extractible), pour les fenêtres de note séparées de Trame.exe. */
export const currentKey = () => key

const keyString = (store: StoreName, k: IDBValidKey): string => (Array.isArray(k) ? k.map(String).join('\u0000') : String(k))
const isClear = (store: StoreName, k: IDBValidKey | undefined) => store === 'meta' && CLEAR_META.has(String(k))

/** Clé (au sens IndexedDB) d'un objet à ranger dans un magasin à clé interne. */
function inlineKey(store: StoreName, v: Record<string, unknown>): IDBValidKey {
  return store === 'versions' ? [v.noteId as string, v.t as number] : (v.id as string)
}

/** Chiffre un objet pour son magasin (à faire AVANT d'ouvrir la transaction). */
export async function sealRecord(store: StoreName, value: unknown, k?: IDBValidKey, withKey: CryptoKey | null = key): Promise<unknown> {
  const id = k ?? inlineKey(store, value as Record<string, unknown>)
  if (isClear(store, id)) return value
  if (!withKey) { if (locked) throw new LockedError(); return value }
  const compress = !(store === 'assets' && /^(image\/(jpe?g|png|webp|gif|avif)|video\/|audio\/|application\/(zip|pdf))/.test(String((value as { type?: string }).type)))
  const e = await envelope.seal(withKey, encode({ s: store, k: keyString(store, id), v: value }), compress)
  if (store === 'meta') return { [ENC]: e }
  if (store === 'versions') return { noteId: (value as { noteId: string }).noteId, t: (value as { t: number }).t, [ENC]: e }
  return { id, [ENC]: e }
}

export const isSealed = (r: unknown): r is Record<string, unknown> & { [ENC]: Uint8Array } =>
  !!r && typeof r === 'object' && (r as Record<string, unknown>)[ENC] instanceof Uint8Array

/** Ouvre un enregistrement lu dans un magasin (un enregistrement en clair est rendu tel quel). */
export async function openRecord<T>(store: StoreName, rec: unknown, k?: IDBValidKey, withKey: CryptoKey | null = key): Promise<T> {
  if (!isSealed(rec)) return rec as T
  if (!withKey) throw new LockedError()
  const r = decode(await envelope.open(withKey, rec[ENC]))
  const id = k ?? inlineKey(store, rec as Record<string, unknown>)
  if (r.s !== store || r.k !== keyString(store, id)) throw new envelope.CorruptError('Enregistrement déplacé ou échangé : refusé')
  return r.v as T
}

export function openDB(name = DB_NAME): Promise<IDBDatabase> {
  if (dbp) return dbp
  dbp = new Promise((res, rej) => {
    const r = indexedDB.open(name, DB_VERSION)
    r.onupgradeneeded = () => {
      const d = r.result
      if (!d.objectStoreNames.contains('notes')) d.createObjectStore('notes', { keyPath: 'id' })
      if (!d.objectStoreNames.contains('versions')) {
        const v = d.createObjectStore('versions', { keyPath: ['noteId', 't'] })
        v.createIndex('byNote', 'noteId')
      }
      if (!d.objectStoreNames.contains('assets')) d.createObjectStore('assets', { keyPath: 'id' })
      if (!d.objectStoreNames.contains('meta')) d.createObjectStore('meta')
    }
    r.onsuccess = () => {
      const d = r.result
      d.onversionchange = () => d.close()
      res(d)
    }
    r.onerror = () => rej(r.error)
    r.onblocked = () => rej(new Error('Base bloquée par un autre onglet de Trame'))
  })
  dbp.catch(() => (dbp = null))
  return dbp
}

/** Pour les tests : oublie la connexion ouverte. */
export async function closeDB(): Promise<void> {
  if (dbp) (await dbp).close()
  dbp = null
}

// ---------------------------------------------------------------- plus de place
let quotaListener: ((e: unknown) => void) | null = null
/** Appelé à chaque écriture refusée faute de place (l'appli passe alors en lecture seule, voir space.ts). */
export function onQuota(f: ((e: unknown) => void) | null) { quotaListener = f }
function failed(e: unknown): unknown {
  if (isQuotaError(e)) { try { quotaListener?.(e) } catch (x) { console.warn('Trame : alerte de place', x) } }
  return e
}

function done(t: IDBTransaction): Promise<void> {
  return new Promise((res, rej) => {
    t.oncomplete = () => res()
    t.onerror = () => rej(failed(t.error ?? new Error('IndexedDB : erreur')))
    t.onabort = () => rej(failed(t.error ?? new Error('IndexedDB : écriture annulée')))
  })
}

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((res, rej) => {
    r.onsuccess = () => res(r.result)
    r.onerror = () => rej(r.error)
  })
}

export async function get<T>(store: StoreName, k: IDBValidKey): Promise<T | undefined> {
  const d = await openDB()
  const r = await req(d.transaction(store, 'readonly').objectStore(store).get(k))
  return r === undefined ? undefined : openRecord<T>(store, r, store === 'meta' ? k : undefined)
}

export async function getAll<T>(store: StoreName): Promise<T[]> {
  if (store === 'meta') return (await entries<T>('meta')).map((e) => e.value)
  const d = await openDB()
  const all = await req(d.transaction(store, 'readonly').objectStore(store).getAll())
  return Promise.all(all.map((r) => openRecord<T>(store, r)))
}

export async function getAllByIndex<T>(store: StoreName, index: string, k: IDBValidKey): Promise<T[]> {
  const d = await openDB()
  const all = await req(d.transaction(store, 'readonly').objectStore(store).index(index).getAll(k))
  return Promise.all(all.map((r) => openRecord<T>(store, r)))
}

/** Tous les enregistrements BRUTS (chiffrés tels quels) avec leur clé. */
export async function rawEntries(store: StoreName): Promise<{ key: IDBValidKey; rec: unknown }[]> {
  const d = await openDB()
  const s = d.transaction(store, 'readonly').objectStore(store)
  const [keys, recs] = await Promise.all([req(s.getAllKeys()), req(s.getAll())])
  return keys.map((k, i) => ({ key: k, rec: recs[i] }))
}

/** Quelques enregistrements BRUTS (undefined : effacé entre-temps), sans charger tout le magasin. */
export async function rawMany(store: StoreName, keys: IDBValidKey[]): Promise<unknown[]> {
  const d = await openDB()
  const s = d.transaction(store, 'readonly').objectStore(store)
  return Promise.all(keys.map((k) => req(s.get(k))))
}

/** Les clés seules d'un magasin (rien n'est lu ni déchiffré : utile pour les gros fichiers joints). */
export async function rawKeys(store: StoreName): Promise<IDBValidKey[]> {
  const d = await openDB()
  return req(d.transaction(store, 'readonly').objectStore(store).getAllKeys())
}

/**
 * 0.3.13 : passe en revue un magasin par petits paquets, sans jamais l'avoir en entier en mémoire (un gros
 * historique déchiffré d'un coup peut faire planter l'appli). Un enregistrement effacé en route est sauté.
 */
export async function scanRaw(store: StoreName, fn: (key: IDBValidKey, rec: unknown) => unknown, step = store === 'assets' ? 1 : 50): Promise<void> {
  const keys = await rawKeys(store)
  for (let i = 0; i < keys.length; i += step) {
    const part = keys.slice(i, i + step), recs = await rawMany(store, part)
    for (let j = 0; j < part.length; j++) if (recs[j] !== undefined) await fn(part[j], recs[j])
  }
}

/** Le même, chaque enregistrement déchiffré. */
export async function scan<T>(store: StoreName, fn: (value: T, key: IDBValidKey) => unknown): Promise<void> {
  const keys = await rawKeys(store), step = store === 'assets' ? 1 : 50
  for (let i = 0; i < keys.length; i += step) {
    const part = keys.slice(i, i + step), recs = await rawMany(store, part)
    const open = await Promise.all(recs.map((r, j) => r === undefined ? undefined : openRecord<T>(store, r, store === 'meta' ? part[j] : undefined)))
    for (let j = 0; j < part.length; j++) if (recs[j] !== undefined) await fn(open[j] as T, part[j])
  }
}

/** Écrit des enregistrements déjà préparés (chiffrés ou en clair), en une transaction. */
export async function putRaw(store: StoreName, items: { key: IDBValidKey; rec: unknown }[]): Promise<void> {
  if (!items.length) return
  const d = await openDB()
  const t = d.transaction(store, 'readwrite')
  const p = done(t)
  const s = t.objectStore(store)
  for (const i of items) { if (store === 'meta') s.put(i.rec, i.key); else s.put(i.rec) }
  return p.finally(() => bump(items.map((i) => ({ store, key: i.key }))))
}

/** Poids confié d'un coup au navigateur : il recopie chaque enregistrement sur place, l'appli attend pendant ce temps. */
const GROUP = 8 * 1048576

/**
 * Écrit des enregistrements déjà préparés dans plusieurs magasins, et en efface d'autres, en UNE transaction.
 * 0.3.13 : confiés par groupes, le suivant quand le précédent est reçu ; un gros coffre d'un bloc figeait l'appli
 * près de 2 secondes par Go. Tout ou rien quand même : la transaction ne se termine qu'après le dernier groupe.
 */
export async function rawTransaction(puts: { store: StoreName; key: IDBValidKey; rec: unknown }[], dels: { store: StoreName; key: IDBValidKey }[] = []): Promise<void> {
  if (!puts.length && !dels.length) return
  const d = await openDB()
  const stores = [...new Set([...puts.map((p) => p.store), ...dels.map((p) => p.store)])]
  const t = d.transaction(stores, 'readwrite')
  const p = done(t)
  let thrown: unknown = null
  let at = 0
  const next = () => {
    try {
      let last: IDBRequest | null = null
      for (let bytes = 0; at < puts.length && bytes < GROUP; at++) {
        const x = puts[at], s = t.objectStore(x.store)
        last = x.store === 'meta' ? s.put(x.rec, x.key) : s.put(x.rec)
        bytes += 1000 + (isSealed(x.rec) ? x.rec[ENC].byteLength : 0)
      }
      if (last && at < puts.length) last.onsuccess = next
    } catch (e) {
      thrown = e
      try { t.abort() } catch { /* déjà terminée */ }
    }
  }
  for (const x of dels) t.objectStore(x.store).delete(x.key)
  next()
  return p.catch((e) => { throw thrown ? failed(thrown) : e }).finally(() => bump([...puts, ...dels]))
}

export async function entries<T>(store: StoreName): Promise<{ key: IDBValidKey; value: T }[]> {
  const raw = await rawEntries(store)
  return Promise.all(raw.map(async ({ key: k, rec }) => ({ key: k, value: await openRecord<T>(store, rec, store === 'meta' ? k : undefined) })))
}

/** Écrit plusieurs objets dans plusieurs magasins en UNE transaction : tout ou rien. */
export async function putMany(items: { store: StoreName; value: unknown; key?: IDBValidKey }[]): Promise<void> {
  if (!items.length) return
  // le chiffrement est asynchrone : il se fait AVANT la transaction (sinon elle se fermerait en route)
  const sealed = await Promise.all(items.map(async (i) => ({ ...i, value: await sealRecord(i.store, i.value, i.key) })))
  const d = await openDB()
  const stores = [...new Set(items.map((i) => i.store))]
  const t = d.transaction(stores, 'readwrite')
  const p = done(t)
  try {
    for (const i of sealed) {
      const s = t.objectStore(i.store)
      if (i.key !== undefined) s.put(i.value, i.key)
      else s.put(i.value)
    }
  } catch (e) {
    try { t.abort() } catch { /* déjà terminée */ }
    p.catch(() => { /* l'erreur qui compte est celle levée ci-dessous */ })
    throw failed(e)
  }
  // notes : la clé est dans l'objet (son id), il faut la donner pour l'annoncer aux autres onglets
  return p.finally(() => bump(items.map((i) => ({ store: i.store, key: i.key ?? (i.store === 'notes' ? (i.value as { id?: string })?.id : undefined) }))))
}

export async function put(store: StoreName, value: unknown, key?: IDBValidKey): Promise<void> {
  return putMany([{ store, value, key }])
}

export async function del(store: StoreName, keys: IDBValidKey[]): Promise<void> {
  if (!keys.length) return
  const d = await openDB()
  const t = d.transaction(store, 'readwrite')
  const p = done(t)
  for (const k of keys) t.objectStore(store).delete(k)
  return p.finally(() => bump(keys.map((key) => ({ store, key }))))
}
