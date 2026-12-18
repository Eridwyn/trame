/**
 * Ce que cet appareil sert, rangé À PART du coffre (base « trame-partage » du navigateur ou de Trame.exe) :
 * il doit pouvoir servir même coffre verrouillé. On n'y range que des choses déjà prévues pour être partagées :
 * la version complète CHIFFRÉE avec la clé du lien (qui n'est pas ici), et la clé de contrôle d'accès.
 */
export interface ServedRec {
  share: string; host: string; secret: string; auth: Uint8Array; sealed: Uint8Array | null; expires: number | null
  /** version servie : dernière modification des notes (plusieurs appareils : la plus récente gagne) */
  v: number
  /** empreinte de ce qui a été scellé (notes, dates, titre, options) : refaite seulement si elle change */
  sig?: string
  live: boolean
  /** moitié de clé du lien (base64url) : redonnée au point de rendez-vous s'il l'avait perdue (jamais après révocation) */
  half?: string
  /** anciens enregistrements (0.3.7 d'essai) : titre en clair, plus écrit */
  title?: string
  updated?: number
}
/** révocation à annoncer au point de rendez-vous (gardée jusqu'à ce qu'il l'ait reçue) */
export interface RevokeRec { share: string; host: string; secret: string; until: number | null }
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

export const servedVersion = (r: ServedRec) => r.v ?? r.updated ?? 0

const REVOKES = 'a-revoquer'
export const pendingRevokes = async () => (await tx<RevokeRec[] | undefined>('hote', 'readonly', (s) => s.get(REVOKES))) ?? []
export async function queueRevoke(r: RevokeRec) {
  const list = (await pendingRevokes()).filter((x) => x.share !== r.share)
  await tx('hote', 'readwrite', (s) => s.put([...list, r], REVOKES))
}
export async function doneRevokes(shares: string[]) {
  const list = (await pendingRevokes()).filter((x) => !shares.includes(x.share))
  await tx('hote', 'readwrite', (s) => s.put(list, REVOKES))
  const done = await confirmedRevokes()
  for (const s of shares) done.add(s)
  await tx('hote', 'readwrite', (s) => s.put([...done], DONE))
}
/** révocations que le point de rendez-vous a reçues (depuis cet appareil) : pas besoin de les redire */
const DONE = 'revoques-recues'
export const confirmedRevokes = async () => new Set((await tx<string[] | undefined>('hote', 'readonly', (s) => s.get(DONE))) ?? [])
