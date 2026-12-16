import { describe, it, expect, beforeEach } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import * as db from '../src/store/db'
import { Vault } from '../src/store/vault'
import { NoteStore } from '../src/store/notes'
import { WebDavStorage, parseMultistatus } from '../src/sync/webdav'
import { syncOnce } from '../src/sync/engine'
import { usedAssets } from '../src/store/cleanup'
import { dataKey } from '../src/crypto/keys'
import { fromUtf8 } from '../src/crypto/bytes'
import { FakeDav } from './fake-webdav'

const para = (t: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }] }) as never
const URL_NAS = 'https://nas.local:5006/home/Trame'
const cfg = (dav: FakeDav, pass = 'nas-pw') => new WebDavStorage({ url: URL_NAS, user: 'eridwyn', pass, via: 'direct' }, dav.fetch)

class Device {
  idb = new IDBFactory(); vault = new Vault(); store = new NoteStore()
  constructor() { this.vault.kdfParams = { m: 256, t: 1, p: 1 } }
  async use() {
    await db.closeDB(); (globalThis as { indexedDB: IDBFactory }).indexedDB = this.idb
    db.setKey(this.vault.unlocked ? await dataKey(this.vault.masterCopy()) : null, this.vault.exists && !this.vault.unlocked)
    return this
  }
  async sync(st: WebDavStorage) {
    await this.use(); await this.store.flush()
    const r = await syncOnce(this.vault, st, { isDirty: (id) => this.store.isDirty(id), usedAssets: () => usedAssets() })
    await this.store.load(); return r
  }
}
beforeEach(() => localStorage.clear())

describe('WebDAV (NAS)', () => {
  it('contrat du stockage : dossier créé, écriture par fichier temporaire + renommage, liste, lecture, suppression', async () => {
    const dav = new FakeDav(); dav.dirs.add('/home/')
    const st = cfg(dav)
    await st.check()
    expect([...dav.dirs]).toEqual(expect.arrayContaining(['/home/Trame/', '/home/Trame/n/', '/home/Trame/a/']))
    const fp1 = await st.write('n/abc', new Uint8Array([1, 2, 3]))
    expect(dav.requests.some((r) => r.startsWith('PUT /home/Trame/n/.tmp-'))).toBe(true)
    expect(dav.requests.some((r) => r.startsWith('MOVE /home/Trame/n/.tmp-'))).toBe(true)
    await st.write('coffre.json', new TextEncoder().encode('{}'))
    const list = await st.list()
    expect(list.map((f) => f.name).sort()).toEqual(['coffre.json', 'n/abc'])
    expect(list.find((f) => f.name === 'n/abc')!.fp).toBe(fp1)
    const fp2 = await st.write('n/abc', new Uint8Array([4]))
    expect(fp2).not.toBe(fp1)
    expect([...(await st.read('n/abc'))!]).toEqual([4])
    expect(await st.read('n/absent')).toBeNull()
    await st.remove('n/abc'); await st.remove('n/abc')
    expect((await st.list()).map((f) => f.name)).toEqual(['coffre.json'])
  })

  it('mauvais mot de passe du NAS : message clair', async () => {
    const dav = new FakeDav(); dav.dirs.add('/home/'); dav.dirs.add('/home/Trame/')
    await expect(cfg(dav, 'faux').check()).rejects.toThrow('refusé')
  })

  it('lit les réponses de vrais serveurs (préfixes variés, adresses encodées, sous-dossiers ignorés)', () => {
    const xml = `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:" xmlns:lp1="DAV:">
      <d:response><d:href>/home/Mon%20Trame/n/</d:href><d:propstat><d:prop><lp1:resourcetype><d:collection/></lp1:resourcetype></d:prop></d:propstat></d:response>
      <d:response><d:href>https://nas:5006/home/Mon%20Trame/n/0123</d:href><d:propstat><d:prop><lp1:getetag>"a&amp;b"</lp1:getetag><lp1:resourcetype/></d:prop></d:propstat></d:response>
      <d:response><d:href>/home/Mon%20Trame/n/sous/x</d:href><d:propstat><d:prop><lp1:getlastmodified>Mon, 14 Dec 2026 10:00:00 GMT</lp1:getlastmodified><lp1:getcontentlength>12</lp1:getcontentlength></d:prop></d:propstat></d:response>
      <d:response><d:href>/home/Mon%20Trame/n/.tmp-zz</d:href><d:propstat><d:prop><lp1:getetag>"t"</lp1:getetag></d:prop></d:propstat></d:response>
    </d:multistatus>`
    expect(parseMultistatus(xml, '/home/Mon%20Trame/n/', 'n/')).toEqual([{ name: 'n/0123', fp: '"a&b"' }])
  })

  it('synchro complète entre deux appareils à travers le NAS, rien en clair sur le NAS', async () => {
    const dav = new FakeDav(); dav.dirs.add('/home/')
    const st = cfg(dav); await st.check()
    const A = await new Device().use(); await A.vault.init(); await A.vault.create('pw'); await A.store.load()
    const n = A.store.create('Général', 'Switch cœur', para('vlan 20 name SERVEURS')); await A.store.flush()
    await A.sync(st)
    for (const f of dav.files.values()) expect(fromUtf8(f.data)).not.toContain('SERVEURS')
    const B = await new Device().use(); await B.vault.init()
    expect(await B.vault.join(JSON.parse(fromUtf8((await st.read('coffre.json'))!)), 'pw')).toBe(true)
    await B.store.load(); await B.sync(st)
    expect(JSON.stringify(B.store.get(n.id)?.doc)).toContain('SERVEURS')
    B.store.update(n.id, { doc: para('vlan 30 name VOIX') }); await B.store.flush(); await B.sync(st)
    await A.sync(st)
    expect(JSON.stringify(A.store.get(n.id)?.doc)).toContain('VOIX')
    expect([...dav.files.keys()].some((k) => k.includes('.tmp-'))).toBe(false)
  })

  it('rien n’a bougé : 5 petites requêtes (dossiers, Depth 0) au lieu de lister tout le coffre ; un autre appareil écrit → passage complet', async () => {
    const dav = new FakeDav(); dav.dirs.add('/home/')
    const stA = cfg(dav); await stA.check()
    const A = await new Device().use(); await A.vault.init(); await A.vault.create('pw'); await A.store.load()
    A.store.create('Général', 'N', para('un')); await A.store.flush()
    await A.sync(stA)
    // deux passages : le premier reprend son propre état, le second est éclair
    await A.sync(stA)
    dav.requests = []
    const r = await A.sync(stA)
    expect(r.quick).toBe(true)
    expect(dav.requests.length).toBe(5)
    expect(dav.requests.every((x) => x.startsWith('PROPFIND'))).toBe(true)
    // un autre appareil écrit sur le NAS
    const stB = cfg(dav)
    const B = await new Device().use(); await B.vault.init()
    expect(await B.vault.join(JSON.parse(fromUtf8((await stA.read('coffre.json'))!)), 'pw')).toBe(true)
    await B.store.load()
    const nb = B.store.create('Général', 'De B', para('écrit sur B')); await B.store.flush(); await B.sync(stB)
    const r2 = await A.sync(stA)
    expect(r2.quick).toBe(false)
    expect(A.store.get(nb.id)?.title).toBe('De B')
  })
})
