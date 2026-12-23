// Deux sauvegardes faites par Trame.exe (coffre d'origine, coffre restauré) ouvertes et comparées en entier. Lancé par
// e2e/windows.mjs : E2E=1 ZIP_AVANT=… ZIP_APRES=… ZIP_MDP=… npx vitest run e2e/windows-comparer.test.ts
import { it, expect } from 'vitest'
import { openAsBlob } from 'node:fs'
import { IDBFactory } from 'fake-indexeddb'
import * as db from '../src/store/db'
import { NoteStore } from '../src/store/notes'
import { Vault } from '../src/store/vault'
import { openZipBackup } from '../src/store/backup'

const sha = async (x: BufferSource | string) => Buffer.from(await crypto.subtle.digest('SHA-256', typeof x === 'string' ? new TextEncoder().encode(x) : x)).toString('hex')

async function content(path: string) {
  await db.closeDB(); (globalThis as { indexedDB: IDBFactory }).indexedDB = new IDBFactory(); db.setKey(null)
  const v = new Vault(); v.kdfParams = { m: 1024, t: 1, p: 1 }; await v.init(); await v.create('comparaison')
  const z = await openZipBackup(await openAsBlob(path) as unknown as Blob, v, process.env.ZIP_MDP)
  if (typeof z === 'string') throw new Error(z)
  expect((await z.restore()).rejected).toEqual([])
  const s = new NoteStore(); await s.load()
  const notes: Record<string, string> = {}, assets: string[] = []
  for (const n of s.notes.values()) {
    const versions = (await s.versions(n.id)).map((x) => [x.t, x.title, x.doc])
    notes[n.title] = await sha(JSON.stringify([n.id, n.folder, n.updated, n.doc, versions]))
  }
  // chaque image : son contenu correspond bien à son nom (son empreinte)
  await db.scan<{ id: string; data: ArrayBuffer }>('assets', async (a) => { expect((await sha(new Uint8Array(a.data))).slice(0, a.id.length)).toBe(a.id); assets.push(a.id) })
  return { notes, assets: assets.sort(), folders: [...s.folders].sort() }
}
it.skipIf(!process.env.E2E || !process.env.ZIP_AVANT)('le coffre restauré est identique', async () => {
  const before = await content(process.env.ZIP_AVANT!), after = await content(process.env.ZIP_APRES!)
  console.log(`${Object.keys(before.notes).length} notes, ${before.assets.length} images et fichiers, ${before.folders.length} dossiers`)
  expect(Object.keys(before.notes).length).toBeGreaterThan(Number(process.env.VRAI_NOTES ?? 1000))
  expect(after).toEqual(before)
}, 300000)
