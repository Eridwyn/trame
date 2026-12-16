import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import * as db from '../src/store/db'
import * as assets from '../src/store/assets'
import { NoteStore } from '../src/store/notes'
import { plainPng } from '../src/editor/lossless'
import { collectionFp } from '../src/sync/webdav'
import { findOrphans } from '../src/store/cleanup'
import type { Note } from '../src/model'

const para = (t: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }] }) as never
const textOf = (n: Note | undefined) => JSON.stringify(n?.doc ?? '')
const bytes = (n: number, fill: number) => new Uint8Array(n).fill(fill).buffer as ArrayBuffer

beforeEach(async () => {
  await db.closeDB()
  await new Promise<void>((r) => { const q = indexedDB.deleteDatabase(db.DB_NAME); q.onsuccess = q.onerror = () => r() })
  localStorage.clear()
  assets.resetCaches()
})
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

describe('cache des fichiers joints : borné, et jamais une image affichée cassée', () => {
  const saved = { ...assets.LIMITS }
  afterEach(() => { Object.assign(assets.LIMITS, saved) })

  it('LRU borné en nombre : les URL évincées et plus affichées sont rendues (revokeObjectURL)', async () => {
    Object.assign(assets.LIMITS, { urlCount: 3, revokeDelay: 0 })
    const revoked: string[] = []
    let k = 0
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:t/${++k}`)
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation((u) => { revoked.push(u) })
    const refs: string[] = []
    for (let i = 0; i < 5; i++) refs.push(await assets.save(await assets.prepare('image/png', bytes(100, i))))
    const u: string[] = []
    for (const r of refs) u.push(await assets.displayUrl(r))
    expect(assets.cacheStats().urls).toBe(3)
    await new Promise((r) => setTimeout(r, 5))
    expect(revoked).toEqual([u[0], u[1]])
    // déjà connue : même URL, rien de recréé
    expect(await assets.displayUrl(refs[4])).toBe(u[4])
    expect(k).toBe(5)
  })

  it('borné en octets ; une URL encore affichée dans la page n’est PAS rendue tant qu’elle l’est', async () => {
    Object.assign(assets.LIMITS, { urlBytes: 250, revokeDelay: 0 })
    const revoked: string[] = []
    let k = 0
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:t/${++k}`)
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation((u) => { revoked.push(u) })
    const a = await assets.save(await assets.prepare('image/png', bytes(100, 1)))
    const b = await assets.save(await assets.prepare('image/png', bytes(100, 2)))
    const c = await assets.save(await assets.prepare('image/png', bytes(100, 3)))
    const ua = await assets.displayUrl(a)
    const img = document.createElement('img'); img.src = ua; document.body.append(img)
    await assets.displayUrl(b)
    await assets.displayUrl(c) // 300 octets > 250 : la plus ancienne (a) est évincée… mais affichée
    await new Promise((r) => setTimeout(r, 5))
    expect(revoked).toEqual([])
    expect(assets.cacheStats().parked).toBe(1)
    // l'image quitte la page : à la prochaine éviction, son URL est enfin rendue
    img.remove()
    const d = await assets.save(await assets.prepare('image/png', bytes(100, 4)))
    await assets.displayUrl(d)
    await new Promise((r) => setTimeout(r, 5))
    expect(revoked).toContain(ua)
    expect(assets.cacheStats().parked).toBe(0)
  })

  it('évincée mais redemandée pendant qu’elle est encore affichée : la même URL revient', async () => {
    Object.assign(assets.LIMITS, { urlCount: 1, revokeDelay: 0 })
    let k = 0
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:t/${++k}`)
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    const a = await assets.save(await assets.prepare('image/png', bytes(10, 1)))
    const b = await assets.save(await assets.prepare('image/png', bytes(10, 2)))
    const ua = await assets.displayUrl(a)
    const img = document.createElement('img'); img.src = ua; document.body.append(img)
    await assets.displayUrl(b)
    expect(await assets.displayUrl(a)).toBe(ua)
    expect(revoke).not.toHaveBeenCalledWith(ua)
    img.remove()
  })

  it('les fichiers enregistrés ne sont plus gardés sans limite en mémoire', async () => {
    Object.assign(assets.LIMITS, { recentCount: 2 })
    for (let i = 0; i < 10; i++) await assets.save(await assets.prepare('image/png', bytes(50, i)))
    expect(assets.cacheStats().recent).toBe(2)
    Object.assign(assets.LIMITS, { recentCount: 100, recentBytes: 120 })
    for (let i = 0; i < 10; i++) await assets.save(await assets.prepare('image/png', bytes(50, 20 + i)))
    expect(assets.cacheStats().recentBytes).toBeLessThanOrEqual(120)
  })
})

describe('ménage : clés seulement', () => {
  it('ne déchiffre que les candidats orphelins (pas toutes les images)', async () => {
    const used = await assets.save(await assets.prepare('image/png', bytes(100, 1)))
    const orphan = await assets.save(await assets.prepare('image/png', bytes(100, 2)))
    const getAll = vi.spyOn(db, 'getAll')
    const get = vi.spyOn(db, 'get')
    const o = await findOrphans(-1, [{ src: used }])
    expect(o.map((x) => x.id)).toEqual([orphan.slice(6)])
    expect(getAll.mock.calls.some((c) => c[0] === 'assets')).toBe(false)
    expect(get.mock.calls.filter((c) => c[0] === 'assets').map((c) => c[1])).toEqual([orphan.slice(6)])
  })
})

describe('NoteStore.reload : ne relit que les notes changées', () => {
  it('relit les ids donnés, retire les notes effacées, garde une note sale, relit les dossiers avec ""', async () => {
    const s = new NoteStore(); await s.load()
    const a = s.create('Général', 'A', para('a1'))
    const b = s.create('Général', 'B', para('b1'))
    const c = s.create('Général', 'C', para('c1'))
    await s.flush()
    await new Promise((r) => setTimeout(r, 3)) // heures de modification distinctes
    // une « synchro » change la base derrière le dos du magasin
    const other = new NoteStore(); await other.load()
    other.update(a.id, { doc: para('a2 venue d’ailleurs') })
    other.update(b.id, { doc: para('b2 venue d’ailleurs') })
    await other.flush()
    await db.del('notes', [c.id])
    await db.put('meta', ['Général', 'Nouveau'], 'folders')
    // b est en cours de modification ici
    s.update(b.id, { doc: para('b local non enregistré') })
    let emitted = 0
    s.onChange(() => emitted++)
    const read = vi.spyOn(db, 'get')
    await s.reload([a.id, b.id, c.id, ''])
    expect(textOf(s.get(a.id))).toContain('a2 venue')
    expect(textOf(s.get(b.id))).toContain('b local non enregistré') // garantie 2
    expect(s.get(c.id)).toBeUndefined()
    expect(s.folders).toEqual(['Général', 'Nouveau'])
    expect(emitted).toBe(1)
    // b (sale) n'a même pas été relue ; aucune autre note non plus
    expect(read.mock.calls.filter((x) => x[0] === 'notes').map((x) => x[1]).sort()).toEqual([a.id, c.id].sort())
    // la version d'ailleurs de b n'est pas perdue à l'enregistrement (Map `known` intacte)
    await s.flush()
    const vs = await s.versions(b.id)
    expect(vs.some((v) => JSON.stringify(v.doc).includes('b2 venue'))).toBe(true)
  })

  it('après reload, une note relue sert de nouvelle référence (pas de fausse « version d’ailleurs »)', async () => {
    const s = new NoteStore(); await s.load()
    const a = s.create('Général', 'A', para('1')); await s.flush()
    await new Promise((r) => setTimeout(r, 3))
    const other = new NoteStore(); await other.load()
    other.update(a.id, { doc: para('2') }); await other.flush()
    await s.reload([a.id])
    s.update(a.id, { doc: para('3') }); await s.flush()
    const vs = await s.versions(a.id)
    expect(vs.some((v) => v.why?.startsWith('Modifiée sur un autre appareil'))).toBe(false)
  })
})

describe('captures PNG → WebP sans perte : seulement les PNG « simples »', () => {
  const chunk = (type: string, data: number[]) => {
    const len = data.length
    return [len >>> 24, (len >>> 16) & 255, (len >>> 8) & 255, len & 255, ...[...type].map((c) => c.charCodeAt(0)), ...data, 0, 0, 0, 0]
  }
  const png = (depth: number, extra: number[][] = []) => new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, ...chunk('IHDR', [0, 0, 0, 10, 0, 0, 0, 10, depth, 2, 0, 0, 0]), ...extra.flat(), ...chunk('IDAT', [1, 2, 3])])
  it('8 bits sRGB : oui ; 16 bits, profil ICC, gamma sans sRGB : non', () => {
    expect(plainPng(png(8))).toBe(true)
    expect(plainPng(png(8, [chunk('sRGB', [0]), chunk('gAMA', [0, 0, 177, 143])]))).toBe(true)
    expect(plainPng(png(16))).toBe(false)
    expect(plainPng(png(8, [chunk('iCCP', [1, 2, 3])]))).toBe(false)
    expect(plainPng(png(8, [chunk('gAMA', [0, 0, 177, 143])]))).toBe(false)
    expect(plainPng(new Uint8Array([1, 2, 3]))).toBe(false)
  })
})

describe('WebDAV : empreinte d’un dossier', () => {
  it('ETag et date du dossier (Depth 0), vide si le serveur ne donne rien', () => {
    expect(collectionFp('<D:multistatus xmlns:D="DAV:"><D:response><D:href>/x/</D:href><D:propstat><D:prop><D:getetag>"d1"</D:getetag><D:getlastmodified>Tue, 01 Dec 2026 10:00:00 GMT</D:getlastmodified></D:prop></D:propstat></D:response></D:multistatus>')).toBe('"d1"@Tue, 01 Dec 2026 10:00:00 GMT')
    expect(collectionFp('<d:multistatus xmlns:d="DAV:"><d:response><d:href>/x/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop></d:propstat></d:response></d:multistatus>')).toBe('')
  })
})
