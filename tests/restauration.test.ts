/** 0.3.13 : restaurer une sauvegarde .zip sans la charger en mémoire (lue par fenêtres, arrêtable, complétée si on recommence). */
import { describe, it, expect, beforeEach } from 'vitest'
import * as db from '../src/store/db'
import { NoteStore } from '../src/store/notes'
import { Vault } from '../src/store/vault'
import { makeZipBackup, openZipBackup, type ZipBackup } from '../src/store/backup'
import { ZipReader, readZip, writeZip } from '../src/store/zip'
import { prepare } from '../src/store/assets'
import { findOrphans, usedAssets } from '../src/store/cleanup'
import type { Note, Version } from '../src/model'

const MO = 1048576
const para = (t: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }] })
async function wipe() {
  await db.closeDB(); db.setKey(null)
  await new Promise<void>((r) => { const q = indexedDB.deleteDatabase(db.DB_NAME); q.onsuccess = q.onerror = () => r() })
  localStorage.clear()
}
async function vault(pw = 'pw') { const v = new Vault(); v.kdfParams = { m: 1024, t: 1, p: 1 }; await v.init(); await v.create(pw); return v }
/** Un Blob qui note la taille de chaque lecture : il ne doit jamais être lu en entier. */
function spy(b: Blob) {
  const reads: number[] = [], slice = b.slice.bind(b)
  b.slice = (a?: number, z?: number, t?: string) => { reads.push((z ?? b.size) - (a ?? 0)); return slice(a, z, t) }
  b.arrayBuffer = () => { throw new Error('sauvegarde lue en entier') }
  return { blob: b, reads }
}
const opened = async (b: Blob, v: Vault, pw?: string): Promise<ZipBackup> => { const r = await openZipBackup(b, v, pw); if (typeof r === 'string') throw new Error(r); return r }

async function full() {
  const v = await vault(), s = new NoteStore(); await s.load()
  const imgs = await Promise.all([1, 2, 3].map((n) => prepare('image/png', new Uint8Array(5 * MO).fill(n).buffer)))
  for (const a of imgs) await db.put('assets', { ...a, created: 1 })
  for (let i = 0; i < 250; i++) s.create('Général', `Note ${i}`, para(`texte ${i} asset:${imgs[i % 3].id}`) as never)
  await s.flush()
  const id = [...s.notes.keys()][0]
  for (let i = 0; i < 300; i++) await db.put('versions', { noteId: id, t: 1000 + i, title: 'v', doc: para(`version ${i}`), why: 'Avant modification' } as Version)
  return { v, id, zip: await makeZipBackup(v) }
}
const count = async () => ({ notes: (await db.rawKeys('notes')).length, versions: (await db.rawKeys('versions')).length, assets: (await db.rawKeys('assets')).length })

beforeEach(wipe)

describe('restaurer un gros .zip', () => {
  it('jamais lu en entier, tout revient dans un coffre neuf, avancement jusqu’au bout', async () => {
    const { zip } = await full(); const before = await count()
    await wipe()
    const v2 = await vault('autre'), { blob, reads } = spy(zip)
    expect(await openZipBackup(blob, v2)).toBe('need-secret')
    const b = await opened(blob, v2, 'pw')
    expect(b).toMatchObject({ notes: 250, assets: 3 })
    const seen: number[] = []; let total = 0
    expect(await b.restore({ progress: (d, t) => { seen.push(d); total = t } })).toEqual({ notes: 250, rejected: [] })
    expect(Math.max(...reads)).toBeLessThan(6 * MO) // un fichier joint de 5 Mo, ou 4 Mo de petits fichiers
    expect(seen).toEqual([...seen].sort((a, c) => a - c))
    expect(total).toBeGreaterThan(15 * MO)
    expect(await count()).toEqual(before)
    // recommencer n'ajoute rien, et ne relit même pas les fichiers joints
    reads.length = 0
    await (await opened(blob, v2, 'pw')).restore()
    expect(await count()).toEqual(before)
    expect(Math.max(...reads)).toBeLessThan(5 * MO)
  })

  it('arrêtée en route : rien de perdu, la reprise complète sans doublon', async () => {
    const { zip } = await full(); const before = await count()
    await wipe()
    const v2 = await vault('autre'), b = await opened(zip, v2, 'pw'), stop = new AbortController()
    await expect(b.restore({ signal: stop.signal, progress: (d) => { if (d > 11 * MO) stop.abort() } })).rejects.toMatchObject({ name: 'AbortError' })
    expect((await count()).notes).toBe(0)
    expect((await count()).assets).toBeGreaterThan(0)
    await (await opened(zip, v2, 'pw')).restore()
    expect(await count()).toEqual(before)
  })

  it('la note la plus récente gagne, l’autre va dans l’historique', async () => {
    const v = await vault(), s = new NoteStore(); await s.load()
    const old = s.create('Général', 'Ancienne ici', para('sauvegardée A') as never), keep = s.create('Général', 'Récente ici', para('sauvegardée B') as never)
    await s.flush()
    const zip = await makeZipBackup(v)
    const at = (id: string) => db.get<Note>('notes', id) as Promise<Note>
    await db.put('notes', { ...(await at(old.id)), updated: 1, doc: para('vieux texte A') })
    await db.put('notes', { ...(await at(keep.id)), updated: Date.now() + 9e6, doc: para('texte neuf B') })
    await (await opened(zip, v)).restore()
    expect(JSON.stringify((await at(old.id)).doc)).toContain('sauvegardée A')
    expect(JSON.stringify((await at(keep.id)).doc)).toContain('texte neuf B')
    const vs = await db.getAll<Version>('versions')
    expect(vs.map((x) => [x.noteId, x.why, JSON.stringify(x.doc).match(/texte A|sauvegardée B/)?.[0]]).sort()).toEqual([
      [keep.id, 'Depuis une sauvegarde', 'sauvegardée B'], [old.id, 'Avant restauration de sauvegarde', 'texte A'],
    ].sort())
  })

  it('un fichier abîmé (empreinte du zip fausse) n’empêche pas le reste, et il est nommé', async () => {
    const { v, zip } = await full()
    const bytes = new Uint8Array(await zip.arrayBuffer()), at = (await ZipReader.open(zip)).items.find((f) => f.name.startsWith('n/'))!
    bytes[at.at + 30 + at.name.length + 40] ^= 0xff
    expect(() => readZip(bytes.buffer)).toThrow(/abîmé/)
    expect(await (await opened(new Blob([bytes]), v)).restore()).toEqual({ notes: 249, rejected: [at.name] })
  })

  it('un .zip coupé est refusé clairement, avant toute écriture', async () => {
    const { v, zip } = await full()
    await expect(openZipBackup(zip.slice(0, zip.size - 5000), v)).rejects.toThrow(/incomplet/)
    await expect(openZipBackup(writeZip([{ name: 'a', data: new Uint8Array(3) }]), v)).rejects.toThrow(/pas une sauvegarde/)
  })
})

it('ZipReader lit les mêmes octets que readZip, ZIP64 compris, même par très petites fenêtres', async () => {
  const files = Array.from({ length: 40 }, (_, i) => ({ name: `n/${i}`, data: crypto.getRandomValues(new Uint8Array(i * 7)) }))
  for (const z64 of [false, true]) {
    const zip = writeZip(files, new Date(), z64), r = await ZipReader.open(zip), got: string[] = []
    for await (const { item, data } of r.read(r.items, 100)) got.push(`${item.name}:${data!.join()}`)
    expect(got).toEqual(readZip(await zip.arrayBuffer()).map((f) => `${f.name}:${f.data.join()}`))
  }
})

it('fichiers utilisés : une note écrite pendant la lecture compte aussi', async () => {
  await vault()
  const id = 'a'.repeat(40)
  for (let i = 0; i < 120; i++) await db.put('versions', { noteId: 'n', t: i, title: '', doc: para('x'), why: '' } as Version)
  await db.put('notes', { id: 'n1', title: '', doc: para('rien') })
  const p = usedAssets()
  await db.put('notes', { id: 'n1', title: '', doc: para('asset:' + id) })
  expect((await p).has(id)).toBe(true)
  await db.put('assets', { id, type: 'image/png', size: 1, data: new ArrayBuffer(1), created: 1 })
  expect(await findOrphans()).toEqual([])
})
