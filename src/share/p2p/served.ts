/**
 * Ce que cet appareil sert, rangé À PART du coffre (base « trame-partage » du navigateur ou de Trame.exe) :
 * il doit pouvoir servir même coffre verrouillé. On n'y range que des choses déjà prévues pour être partagées :
 * la version complète CHIFFRÉE avec la clé du lien (qui n'est pas ici), et la clé de contrôle d'accès.
 */
export interface ServedRec {
  /** sealed : version complète chiffrée ; null dans ce que rendent listServed et getServedInfo (audit 0.3.8) */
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

/**
 * audit 0.3.8 : la version complète (plusieurs Mo, images comprises) est rangée À PART des petites données,
 * dans le même magasin mais sous sa propre clé (« ~scelle:<partage> », hors de la plage des identifiants, qui
 * sont hexadécimaux) : lister les partages (chaque enregistrement, chaque minute, à chaque connexion) ne la
 * relit plus. Pas de changement de version de la base : les anciens enregistrements (version complète dedans)
 * sont déplacés à la première lecture (un par un : voir migrateOld).
 */
const SEALED = '~scelle:'
/** clés des petites données : tout ce qui est avant « ~ » */
const light = () => IDBKeyRange.upperBound('~', true)

/** Plusieurs opérations dans une même transaction (tout ou rien). */
async function batch<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => () => T): Promise<T> {
  const db = await open()
  return new Promise((res, rej) => {
    const t = db.transaction('servis', mode)
    const done = f(t.objectStore('servis'))
    t.oncomplete = () => res(done())
    t.onerror = () => rej(t.error)
    t.onabort = () => rej(t.error)
  })
}

/** Petites données d'un partage (sans la version complète : sealed vaut null). */
export const getServedInfo = (share: string) => tx<ServedRec | undefined>('servis', 'readonly', (s) => s.get(share)).then((r) => r && { ...r, sealed: null })
/** Version complète chiffrée d'un partage (lue seulement pour la servir). */
export const getSealed = (share: string) => batch('readonly', (s) => {
  const a = s.get(SEALED + share), b = s.get(share)
  // ancien enregistrement pas encore déplacé : la version complète est encore dedans
  return () => (a.result as Uint8Array | undefined) ?? (b.result as ServedRec | undefined)?.sealed ?? null
})
/** Partage complet (petites données et version complète). */
export async function getServed(share: string): Promise<ServedRec | undefined> {
  const r = await getServedInfo(share)
  return r && { ...r, sealed: await getSealed(share) }
}
export const putServed = (r: ServedRec) => batch('readwrite', (s) => {
  s.put({ ...r, sealed: null }, r.share)
  if (r.sealed) s.put(r.sealed, SEALED + r.share)
  else s.delete(SEALED + r.share)
  return () => undefined
})
export const delServed = (share: string) => batch('readwrite', (s) => { s.delete(share); s.delete(SEALED + share); return () => undefined })
/** Petites données de tous les partages (sans les versions complètes). */
export async function listServed(): Promise<ServedRec[]> {
  await migrateOld()
  const all = await tx<ServedRec[]>('servis', 'readonly', (s) => s.getAll(light()))
  // ancien enregistrement apparu depuis (base copiée d'ailleurs, essais) : déplacé lui aussi
  if (all.some((r) => r.sealed)) { migration = null; await migrateOld() }
  return all.map((r) => (r.sealed ? { ...r, sealed: null } : r))
}

/**
 * Anciens enregistrements (version complète dedans) : déplacée sous sa propre clé, une fois par lancement au plus.
 * Audit 0.3.8 ter : un partage à la fois, lu et réécrit dans sa propre transaction, en rendant la main entre deux
 * (avant : tout lu puis réécrit d'un bloc, 10 partages de 15 Mo gelaient l'écran 0,4 s ; et une écriture du même
 * partage entre la lecture et la réécriture était écrasée).
 */
let migration: Promise<void> | null = null
function migrateOld(): Promise<void> {
  return (migration ??= (async () => {
    const keys = await tx<IDBValidKey[]>('servis', 'readonly', (s) => s.getAllKeys(light()))
    for (const k of keys) {
      let moved = false
      await batch('readwrite', (s) => {
        const g = s.get(k)
        g.onsuccess = () => {
          const r = g.result as ServedRec | undefined
          if (r?.sealed) { moved = true; s.put(r.sealed, SEALED + r.share); s.put({ ...r, sealed: null }, r.share) }
        }
        return () => undefined
      })
      if (moved) await new Promise((r) => setTimeout(r, 0))
    }
  })().catch((e) => { migration = null; console.warn('Trame : rangement des partages servis', e) }))
}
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
