/**
 * Ce que cet appareil sert, rangé À PART du coffre (base « trame-partage » du navigateur ou de Trame.exe) :
 * il doit pouvoir servir même coffre verrouillé. On n'y range que des choses déjà prévues pour être partagées :
 * la version complète CHIFFRÉE avec la clé du lien (qui n'est pas ici), et la clé de contrôle d'accès.
 */
export interface ServedRec { share: string; host: string; secret: string; auth: Uint8Array; sealed: Uint8Array | null; expires: number | null; updated: number; live: boolean; title: string }
export interface HostRec { secret: string; hostId: string }

const NAME = 'trame-partage'
let dbp: Promise<IDBDatabase> | null = null
function open(): Promise<IDBDatabase> {
  return (dbp ??= new Promise((res, rej) => {
    const r = indexedDB.open(NAME, 1)
    r.onupgradeneeded = () => { r.result.createObjectStore('servis'); r.result.createObjectStore('hote') }
    r.onsuccess = () => res(r.result)
    r.onerror = () => { dbp = null; rej(r.error) }
  }))
}
async function tx<T>(store: 'servis' | 'hote', mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open()
  return new Promise((res, rej) => {
    const t = db.transaction(store, mode)
    const q = f(t.objectStore(store))
    t.oncomplete = () => res(q.result)
    t.onerror = () => rej(t.error)
    t.onabort = () => rej(t.error)
  })
}

export const getServed = (share: string) => tx<ServedRec | undefined>('servis', 'readonly', (s) => s.get(share))
export const putServed = (r: ServedRec) => tx('servis', 'readwrite', (s) => s.put(r, r.share)).then(() => undefined)
export const delServed = (share: string) => tx('servis', 'readwrite', (s) => s.delete(share)).then(() => undefined)
export const listServed = () => tx<ServedRec[]>('servis', 'readonly', (s) => s.getAll())
export const getHost = () => tx<HostRec | undefined>('hote', 'readonly', (s) => s.get('hote'))
export const putHost = (h: HostRec) => tx('hote', 'readwrite', (s) => s.put(h, 'hote')).then(() => undefined)

export const isLive = (r: ServedRec, now = Date.now()) => r.expires === null || r.expires > now
