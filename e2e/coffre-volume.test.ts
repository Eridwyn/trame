// Volume comparable au vrai carnet (42 notes, 245 images ~30 Mo) : E2E=1 npx vitest run e2e/coffre-volume.test.ts
import { it, expect } from 'vitest'
import * as db from '../src/store/db'
import { NoteStore } from '../src/store/notes'
import { Vault } from '../src/store/vault'
import { prepare } from '../src/store/assets'
import { makeZipBackup, openZipBackup } from '../src/store/backup'
it.skipIf(!process.env.E2E)('volume réel', async () => {
  const s = new NoteStore(); await s.load()
  const assets = []
  for (let i = 0; i < 245; i++) { const b = crypto.getRandomValues(new Uint8Array(60000)); assets.push(await prepare('image/png', b.buffer)) }
  const notes = Array.from({ length: 42 }, (_, i) => ({ id: 'n' + i, title: 'Note ' + i, folder: 'Général', created: 1, updated: 1, pinned: false,
    doc: { type: 'doc', content: Array.from({ length: 400 }, (_, j) => ({ type: 'paragraph', content: [{ type: 'text', text: `Ligne ${j} interface Gi0/${j} vlan ${j} 192.168.${j % 255}.1` }] })) } }))
  const versions = notes.flatMap((n) => Array.from({ length: 10 }, (_, k) => ({ noteId: n.id, t: k + 1, title: n.title, doc: n.doc, why: 'x' })))
  await s.importMany(notes as never, versions as never, ['Général'], assets)
  const v = new Vault(); v.kdfParams = { m: 1024, t: 1, p: 1 }; await v.init()
  let t = Date.now(); await v.create('pw'); const enc = Date.now() - t
  t = Date.now(); const s2 = new NoteStore(); await s2.load(); const load = Date.now() - t
  t = Date.now(); const zip = await makeZipBackup(v); const zt = Date.now() - t
  t = Date.now(); const c = await openZipBackup(zip, v); if (typeof c === 'object') await c.restore(); const rt = Date.now() - t
  console.log(`chiffrement initial ${enc} ms ; chargement ${load} ms ; zip ${(zip.size / 1e6).toFixed(1)} Mo en ${zt} ms ; relecture ${rt} ms`)
  expect(typeof c === 'object' && c.notes).toBe(42)
  expect(s2.active.length).toBe(42)
  void db
}, 300000)
