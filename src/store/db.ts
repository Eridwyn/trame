/**
 * Accès bas niveau à IndexedDB.
 * Règle d'or : une écriture n'est « faite » que lorsque la transaction est terminée (oncomplete).
 * Toute erreur (quota plein, base bloquée…) remonte comme une promesse rejetée, jamais en silence.
 */
export const DB_NAME = 'trame'
const DB_VERSION = 1

export type StoreName = 'notes' | 'versions' | 'assets' | 'meta'

let dbp: Promise<IDBDatabase> | null = null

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

function done(t: IDBTransaction): Promise<void> {
  return new Promise((res, rej) => {
    t.oncomplete = () => res()
    t.onerror = () => rej(t.error ?? new Error('IndexedDB : erreur'))
    t.onabort = () => rej(t.error ?? new Error('IndexedDB : écriture annulée'))
  })
}

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((res, rej) => {
    r.onsuccess = () => res(r.result)
    r.onerror = () => rej(r.error)
  })
}

export async function get<T>(store: StoreName, key: IDBValidKey): Promise<T | undefined> {
  const d = await openDB()
  return req(d.transaction(store, 'readonly').objectStore(store).get(key)) as Promise<T | undefined>
}

export async function getAll<T>(store: StoreName): Promise<T[]> {
  const d = await openDB()
  return req(d.transaction(store, 'readonly').objectStore(store).getAll()) as Promise<T[]>
}

export async function getAllByIndex<T>(store: StoreName, index: string, key: IDBValidKey): Promise<T[]> {
  const d = await openDB()
  return req(d.transaction(store, 'readonly').objectStore(store).index(index).getAll(key)) as Promise<T[]>
}

/** Écrit plusieurs objets dans plusieurs magasins en UNE transaction : tout ou rien. */
export async function putMany(items: { store: StoreName; value: unknown; key?: IDBValidKey }[]): Promise<void> {
  if (!items.length) return
  const d = await openDB()
  const stores = [...new Set(items.map((i) => i.store))]
  const t = d.transaction(stores, 'readwrite')
  const p = done(t)
  try {
    for (const i of items) {
      const s = t.objectStore(i.store)
      if (i.key !== undefined) s.put(i.value, i.key)
      else s.put(i.value)
    }
  } catch (e) {
    try { t.abort() } catch { /* déjà terminée */ }
    throw e
  }
  return p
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
  return p
}
