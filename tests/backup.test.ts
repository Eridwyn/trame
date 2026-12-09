import { describe, it, expect, beforeEach } from 'vitest'
import * as db from '../src/store/db'
import { NoteStore } from '../src/store/notes'
import { makeBackup, restoreBackup } from '../src/store/backup'
import { fromDataUrl, load } from '../src/store/assets'

const para = (t: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }] })
async function wipe() {
  await db.closeDB()
  await new Promise<void>((r) => { const q = indexedDB.deleteDatabase(db.DB_NAME); q.onsuccess = q.onerror = () => r() })
}
beforeEach(async () => { await wipe(); localStorage.clear() })

describe('sauvegarde Trame', () => {
  it('aller-retour complet : notes, dossiers, versions, fichiers', async () => {
    const s = new NoteStore(); await s.load()
    await s.setFolders(['Général', 'Réseaux'])
    const ref = await fromDataUrl('data:image/png;base64,' + 'iVBORw0KGgo'.padEnd(400, 'A'))
    const n = s.create('Réseaux', 'Avec image', { type: 'doc', content: [{ type: 'image', attrs: { src: ref } }] } as never)
    await s.flush()
    s.update(n.id, { doc: para('v2') as never })
    await s.flush()
    const json = JSON.stringify(await makeBackup())

    await wipe()
    await restoreBackup(JSON.parse(json))
    const s2 = new NoteStore(); await s2.load()
    expect(s2.get(n.id)?.title).toBe('Avec image')
    expect(s2.folders).toEqual(['Général', 'Réseaux'])
    expect((await s2.versions(n.id)).length).toBeGreaterThan(0)
    expect((await load(ref!))?.size).toBeGreaterThan(100)
  })

  it('ne remplace pas une note plus récente par une plus ancienne', async () => {
    const s = new NoteStore(); await s.load()
    const n = s.create('Général', 'T', para('ancien') as never)
    await s.flush()
    const old = JSON.stringify(await makeBackup())
    s.update(n.id, { doc: para('récent') as never })
    await s.flush()
    await restoreBackup(JSON.parse(old))
    await db.closeDB()
    const s2 = new NoteStore(); await s2.load()
    expect(JSON.stringify(s2.get(n.id)?.doc)).toContain('récent')
  })
})
