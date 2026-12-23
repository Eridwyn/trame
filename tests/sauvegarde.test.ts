/** 0.3.13 : sauvegarde .zip écrite morceau par morceau (mémoire bornée, annulable, relue à l'identique). */
import { describe, it, expect, beforeEach } from 'vitest'
import * as db from '../src/store/db'
import { NoteStore } from '../src/store/notes'
import { Vault } from '../src/store/vault'
import { makeZipBackup, readZipBackup, writeBackup } from '../src/store/backup'
import { ZipWriter, readZip, writeZip } from '../src/store/zip'

const MO = 1048576
async function coffre() {
  const v = new Vault(); v.kdfParams = { m: 1024, t: 1, p: 1 }; await v.init(); await v.create('pw')
  const s = new NoteStore(); await s.load()
  for (let i = 0; i < 120; i++) s.create('Général', `Note ${i}`)
  await s.flush()
  // deux gros fichiers joints, plus grands qu'un morceau
  for (const id of ['g1', 'g2']) await db.put('assets', { id, type: 'image/png', size: 5 * MO, data: new Uint8Array(5 * MO).fill(7).buffer, created: 1 })
  return v
}

beforeEach(async () => {
  await db.closeDB(); db.setKey(null)
  await new Promise<void>((r) => { const q = indexedDB.deleteDatabase(db.DB_NAME); q.onsuccess = q.onerror = () => r() })
  localStorage.clear()
})

describe('sauvegarde morceau par morceau', () => {
  it('morceaux de 4 Mo au plus, avancement jusqu’au bout, tout est relu', async () => {
    const v = await coffre()
    const parts: Uint8Array<ArrayBuffer>[] = [], seen: number[] = []
    let total = 0
    const bytes = await writeBackup(v, async (b) => { parts.push(b.slice()) }, { progress: (d, t) => { seen.push(d); total = t } })
    expect(Math.max(...parts.map((p) => p.length))).toBeLessThanOrEqual(4 * MO)
    const file = await new Blob(parts).arrayBuffer()
    expect(file.byteLength).toBe(bytes)
    expect(seen).toEqual([...seen].sort((a, b) => a - b))
    expect(seen.at(-1)).toBe(total)
    const c = await readZipBackup(file, v)
    if (typeof c === 'string') throw new Error(c)
    expect(c.rejected).toEqual([])
    expect(c.notes.length).toBe(120)
    expect(c.assets.map((a) => a.data.byteLength)).toEqual([5 * MO, 5 * MO])
    expect(new Uint8Array(await (await makeZipBackup(v)).arrayBuffer()).length).toBe(bytes)
  })

  it('annulée : s’arrête, AbortError ; une écriture refusée (disque plein) remonte telle quelle', async () => {
    const v = await coffre(), stop = new AbortController()
    let n = 0
    await expect(writeBackup(v, async () => { n++; stop.abort() }, { signal: stop.signal })).rejects.toMatchObject({ name: 'AbortError' })
    expect(n).toBe(1)
    await expect(writeBackup(v, async () => { throw new Error('Espace insuffisant') })).rejects.toThrow('Espace insuffisant')
  })

  it('ZipWriter et writeZip donnent les mêmes octets', async () => {
    const files = [{ name: 'a', data: new Uint8Array([1, 2]) }, { name: 'n/é', data: new Uint8Array(0) }], when = new Date(2026, 11, 23)
    const w = new ZipWriter(when)
    const a = await new Blob([...files.flatMap((f) => w.add(f)), ...w.end()] as Uint8Array<ArrayBuffer>[]).arrayBuffer()
    expect(new Uint8Array(a)).toEqual(new Uint8Array(await writeZip(files, when).arrayBuffer()))
    expect(readZip(a).map((f) => f.name)).toEqual(['a', 'n/é'])
  })
})
