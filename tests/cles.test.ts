/**
 * 0.3.10 « Changer toutes les clés » : nouvelle clé maître, tout rechiffré, ancien coffre effacé des stockages,
 * les autres appareils rejoignent le nouveau sans rien perdre.
 */
import { describe, it, expect, beforeEach } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import * as db from '../src/store/db'
import { NoteStore } from '../src/store/notes'
import { Vault, masterOf } from '../src/store/vault'
import { MemoryStorage } from '../src/sync/storage'
import { forgetMemory, forgetState, syncOnce, VaultMismatch } from '../src/sync/engine'
import { usedAssets } from '../src/store/cleanup'
import { dataKey, type VaultHeader } from '../src/crypto/keys'
import { fromUtf8 } from '../src/crypto/bytes'
import { readVaultFiles } from '../src/store/vault-files'
import { makeBackup, restoreBackup } from '../src/store/backup'

const para = (t: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }] }) as never
const FAST = { m: 256, t: 1, p: 1 }
const text = (n: { doc: unknown } | undefined) => JSON.stringify(n?.doc ?? '')

class Device {
  idb = new IDBFactory()
  vault = new Vault()
  store = new NoteStore()
  constructor() { this.vault.kdfParams = FAST }
  async use() {
    await db.closeDB()
    ;(globalThis as { indexedDB: IDBFactory }).indexedDB = this.idb
    db.setKey(this.vault.unlocked ? await dataKey(this.vault.masterCopy()) : null, this.vault.exists && !this.vault.unlocked)
    return this
  }
  async sync(st: MemoryStorage) {
    await this.use()
    await this.store.flush()
    const r = await syncOnce(this.vault, st, { isDirty: (id) => this.store.isDirty(id), usedAssets: () => usedAssets(this.store.active) })
    await this.store.load()
    return r
  }
}
const header = async (st: MemoryStorage) => JSON.parse(fromUtf8((await st.read('coffre.json'))!)) as VaultHeader

beforeEach(() => { localStorage.clear() })

describe('Changer toutes les clés', () => {
  it('mauvais mot de passe : rien ne change', async () => {
    const A = await new Device().use(); await A.vault.init(); await A.vault.create('pw'); await A.store.load()
    const id = A.vault.header!.id
    expect(await A.vault.rotate('faux')).toBeNull()
    expect(A.vault.header!.id).toBe(id)
  })

  it('tout est rechiffré : l’ancienne clé n’ouvre plus rien, le mot de passe (gardé ou nouveau) et la nouvelle clé de secours oui', async () => {
    const A = await new Device().use(); await A.vault.init(); const oldRec = await A.vault.create('pw'); await A.store.load()
    const n = A.store.create('Général', 'Plan', para('secret 10.0.0.1')); await A.store.flush()
    await db.put('meta', { url: 'https://nas' }, 'sync:webdav')
    const oldHeader = A.vault.header!, oldMaster = A.vault.masterCopy()
    const rec = await A.vault.rotate('pw', 'nouveau-mdp')
    expect(rec).toMatch(/^[0-9A-Z]{4}(-[0-9A-Z]{1,4})+$/)
    const h = A.vault.header!
    expect(h.id).not.toBe(oldHeader.id)
    expect(h.from).toBe(oldHeader.id)
    // l'ancienne clé n'ouvre plus les enregistrements
    const raw = await db.rawEntries('notes')
    await expect(db.openRecord('notes', raw[0].rec, undefined, await dataKey(oldMaster))).rejects.toThrow()
    // la base relue avec la nouvelle clé : la note est là, le réglage de synchro aussi
    await A.store.load()
    expect(text(A.store.get(n.id))).toContain('10.0.0.1')
    expect(await db.get('meta', 'sync:webdav')).toEqual({ url: 'https://nas' })
    // ouvertures : ancien mot de passe et ancienne clé de secours refusés, nouveaux acceptés
    expect(await masterOf(h, 'pw')).toBeNull()
    expect(await masterOf(h, oldRec)).toBeNull()
    expect(await masterOf(h, 'nouveau-mdp')).not.toBeNull()
    expect(await masterOf(h, rec!)).not.toBeNull()
    A.vault.lock(); await A.vault.init()
    expect(await A.vault.unlockPassword('nouveau-mdp')).toBe(true)
  })

  it('stockage : l’ancien coffre est effacé et remplacé ; l’autre appareil rejoint et garde ses notes non envoyées', async () => {
    const st = new MemoryStorage()
    const A = await new Device().use(); await A.vault.init(); await A.vault.create('pw'); await A.store.load()
    const a1 = A.store.create('Général', 'De A', para('note A')); await A.store.flush()
    await A.sync(st)
    const B = await new Device().use(); await B.vault.init()
    expect(await B.vault.join(await header(st), 'pw')).toBe(true); await B.store.load()
    await B.sync(st)
    const oldNames = new Set([...st.files.keys()])
    // B écrit une note sans synchroniser
    await B.use(); const b1 = B.store.create('Général', 'De B', para('note B pas envoyée')); await B.store.flush()

    await A.sync(st) // synchro d'abord (comme le fait l'appli)
    await A.use(); const rec = await A.vault.rotate('pw')
    expect(rec).toBeTruthy()
    // gardée (chiffrée, ici seulement) jusqu'à ce qu'elle ait été montrée : coupé avant, elle l'est à la réouverture
    expect(await A.vault.pendingRecovery()).toBe(rec)
    const rep = await A.sync(st)
    expect(rep.replaced).toBe(true)
    const h = await header(st)
    expect(h.id).toBe(A.vault.header!.id)
    // plus aucun fichier de l'ancien coffre
    for (const name of st.files.keys()) expect(oldNames.has(name) && name !== 'coffre.json').toBe(false)
    // tout se relit avec la nouvelle clé
    const files = [...st.files].map(([name, f]) => ({ name, data: f.data }))
    const c = await readVaultFiles(files, h, A.vault.masterCopy())
    expect(c.rejected).toEqual([])
    expect(c.notes.map((x) => x.id)).toContain(a1.id)
    expect(Object.keys(c.meta)).not.toContain('rec:pending')
    await A.use(); await A.vault.clearPendingRecovery()
    expect(await A.vault.pendingRecovery()).toBeNull()

    // B : autre coffre à cet endroit → il rejoint le nouveau, avec le même mot de passe
    await expect(B.sync(st)).rejects.toBeInstanceOf(VaultMismatch)
    await B.use()
    expect(h.from).toBe(B.vault.header!.id)
    expect(await B.vault.join(h, 'pw')).toBe(true); await B.store.load()
    await B.sync(st)
    await A.sync(st)
    expect(text(A.store.get(b1.id))).toContain('note B pas envoyée')
    expect(text(B.store.get(a1.id))).toContain('note A')
  })

  it('effacement coupé en route : le passage suivant le termine', async () => {
    const st = new MemoryStorage()
    const A = await new Device().use(); await A.vault.init(); await A.vault.create('pw'); await A.store.load()
    for (let i = 0; i < 5; i++) A.store.create('Général', 'N' + i, para('x' + i))
    await A.store.flush(); await A.sync(st)
    await A.use(); await A.vault.rotate('pw')
    // panne au 3e effacement
    const real = st.remove.bind(st)
    let k = 0
    st.remove = async (n: string) => { if (++k === 3) throw new Error('réseau coupé'); return real(n) }
    await expect(A.sync(st)).rejects.toThrow('réseau coupé')
    st.remove = real
    expect((await header(st)).id).not.toBe(A.vault.header!.id) // l'ancien en-tête est encore là
    const rep = await A.sync(st)
    expect(rep.replaced).toBe(true)
    expect((await header(st)).id).toBe(A.vault.header!.id)
    const files = [...st.files].map(([name, f]) => ({ name, data: f.data }))
    const c = await readVaultFiles(files, await header(st), A.vault.masterCopy())
    expect(c.rejected).toEqual([])
    expect(c.notes.length).toBe(5)
  })

  it('un AUTRE coffre (pas l’ancien) n’est jamais effacé', async () => {
    const st = new MemoryStorage()
    const X = await new Device().use(); await X.vault.init(); await X.vault.create('autre'); await X.store.load()
    X.store.create('Général', 'X', para('x')); await X.store.flush(); await X.sync(st)
    const before = st.files.size
    const A = await new Device().use(); await A.vault.init(); await A.vault.create('pw'); await A.store.load()
    await A.vault.rotate('pw')
    await expect(A.sync(st)).rejects.toBeInstanceOf(VaultMismatch)
    expect(st.files.size).toBe(before)
  })
})

describe('Écrire pendant un changement de clé (0.3.20)', () => {
  /** enregistre sans arrêt pendant `during`, puis rouvre le coffre et compare tout à ce qui était à l'écran */
  async function writeDuring(A: Device, during: () => Promise<unknown>) {
    const notes = Array.from({ length: 120 }, (_, i) => A.store.create('Général', `Note ${i}`, para(`texte ${i}`)))
    await A.store.flush()
    let stop = false, n = 0
    const writer = (async () => {
      while (!stop) {
        if (n % 5 === 0) A.store.create('Général', `Nouvelle ${n}`, para('née pendant le changement'))
        A.store.update(notes[n % notes.length].id, { title: `modifiée ${n++}` })
        await A.store.flush()
        await new Promise((r) => setTimeout(r, 0))
      }
    })()
    await new Promise((r) => setTimeout(r, 5))
    await during()
    stop = true; await writer
    expect(n).toBeGreaterThan(1)
    const shown = [...A.store.notes.values()].map((x) => [x.id, x.title]).sort()
    const again = new NoteStore()
    await again.load()
    expect(again.damaged).toEqual([])
    expect([...again.notes.values()].map((x) => [x.id, x.title]).sort()).toEqual(shown)
  }

  it('« Changer toutes les clés » : rien n’est perdu ni illisible', async () => {
    const A = await new Device().use(); await A.vault.init(); await A.vault.create('pw'); await A.store.load()
    await writeDuring(A, () => A.vault.rotate('pw'))
  })

  it('« Rejoindre » un autre coffre : rien n’est perdu ni illisible', async () => {
    const B = await new Device().use(); await B.vault.init(); await B.vault.create('pw-b')
    const A = await new Device().use(); await A.vault.init(); await A.vault.create('pw'); await A.store.load()
    await writeDuring(A, async () => expect(await A.vault.join(B.vault.header!, 'pw-b')).toBe(true))
  })

  it('le changement échoue : l’ancienne clé reste, les écritures en attente aussi', async () => {
    const A = await new Device().use(); await A.vault.init(); await A.vault.create('pw'); await A.store.load()
    const n = A.store.create('Général', 'Avant', para('x')); await A.store.flush()
    const failing = db.rekey(await dataKey(new Uint8Array(32)), async () => { await new Promise((r) => setTimeout(r, 20)); throw new Error('panne') })
    A.store.update(n.id, { title: 'Après' })
    const saved = A.store.flush()
    await expect(failing).rejects.toThrow('panne')
    await saved
    expect((await db.get<{ title: string }>('notes', n.id))!.title).toBe('Après')
  })

  it('un enregistrement préparé avec l’ancienne clé n’est pas rangé après le changement', async () => {
    const A = await new Device().use(); await A.vault.init(); await A.vault.create('pw'); await A.store.load()
    const rec = await db.sealRecord('meta', { a: 1 }, 'essai')
    const turning = db.rekey(await dataKey(new Uint8Array(32)), async () => { await new Promise((r) => setTimeout(r, 20)); return { puts: [], dels: [] } })
    await expect(db.putRaw('meta', [{ key: 'essai', rec }])).rejects.toThrow('clés du coffre')
    await turning
    expect(await db.rawGet('meta', 'essai')).toBeUndefined()
  })
})

describe('Note illisible (0.3.20)', () => {
  const damage = async (id: string) => db.putRaw('notes', [{ key: id, rec: { id, [db.ENC]: new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]) } }])

  it('les autres notes s’ouvrent, et l’enregistrement abîmé est gardé', async () => {
    const A = await new Device().use(); await A.vault.init(); await A.vault.create('pw'); await A.store.load()
    const good = A.store.create('Général', 'Bonne'), bad = A.store.create('Général', 'Abîmée'); await A.store.flush()
    await damage(bad.id)
    const again = new NoteStore(); await again.load()
    expect([...again.notes.keys()]).toEqual([good.id])
    expect(again.damaged).toEqual([bad.id])
    expect(await db.rawGet('notes', bad.id)).toBeDefined()
  })

  it('restaurer une sauvegarde la remplace, même si une version et la liste des dossiers sont illisibles aussi', async () => {
    const A = await new Device().use(); await A.vault.init(); await A.vault.create('pw'); await A.store.load()
    const bad = A.store.create('Projets', 'Abîmée', para('retrouvée')); await A.store.flush(); await A.store.snapshot(bad.id, 'essai')
    const file = await makeBackup()
    await damage(bad.id)
    const junk = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]), t = file.versions[0].t
    await db.putRaw('versions', [{ key: [bad.id, t], rec: { noteId: bad.id, t, [db.ENC]: junk } }])
    await db.putRaw('meta', [{ key: 'folders', rec: { [db.ENC]: junk } }])
    await restoreBackup(file)
    const again = new NoteStore(); await again.load()
    expect(again.damaged).toEqual([])
    expect(text(again.get(bad.id))).toContain('retrouvée')
    expect((await again.versions(bad.id)).length).toBe(1)
  })

  it('tout est illisible (mauvaise clé) : l’erreur remonte, comme avant', async () => {
    const A = await new Device().use(); await A.vault.init(); await A.vault.create('pw'); await A.store.load()
    A.store.create('Général', 'Une'); await A.store.flush()
    db.setKey(await dataKey(new Uint8Array(32)))
    await expect(new NoteStore().load()).rejects.toThrow('illisibles')
  })

  /** Deux appareils à jour ; sur A, un bit de la note change sur le disque (l'enregistrement garde sa forme), puis Trame est relancée. */
  async function damagedOnA() {
    const st = new MemoryStorage()
    const A = await new Device().use(); await A.vault.init(); await A.vault.create('pw'); await A.store.load()
    const n = A.store.create('Général', 'Précieuse', para('contenu précieux')); A.store.create('Général', 'Saine', para('saine')); await A.store.flush(); await A.store.snapshot(n.id, 'essai')
    await A.sync(st)
    const B = await new Device().use(); await B.vault.init()
    expect(await B.vault.join(await header(st), 'pw')).toBe(true); await B.store.load(); await B.sync(st)
    await A.use()
    const flip = async (store: 'notes' | 'versions', key: IDBValidKey) => {
      const raw = (await db.rawGet(store, key)) as Record<string, unknown>
      const env = (raw[db.ENC] as Uint8Array).slice(); env[env.length >> 1] ^= 1
      await db.putRaw(store, [{ key, rec: { ...raw, [db.ENC]: env } }])
    }
    await flip('notes', n.id)
    await flip('versions', (await db.rawKeys('versions'))[0])
    forgetMemory(); await A.store.load()
    expect(A.store.damaged).toEqual([n.id])
    return { st, A, B, n }
  }

  it('la bonne copie du stockage la répare, au lieu d’être écrasée', async () => {
    const { st, A, B, n } = await damagedOnA()
    const before = new Map([...st.files].map(([k, f]) => [k, f.data.slice()]))
    const r = await A.sync(st)
    expect(r.up).toBe(0)
    expect(r.rejected).toEqual([])
    for (const [k, d] of before) expect(st.files.get(k)!.data).toEqual(d)
    expect(A.store.damaged).toEqual([])
    expect(text(A.store.get(n.id))).toContain('contenu précieux')
    expect((await A.store.versions(n.id)).length).toBe(1)
    expect((await B.sync(st)).rejected).toEqual([])
    const again = await A.sync(st)
    expect(again.up + again.down + again.deleted).toBe(0)
  })

  it('modifiée ailleurs entre-temps : c’est la nouvelle qui arrive, sans conflit', async () => {
    const { st, A, B, n } = await damagedOnA()
    await B.use(); B.store.update(n.id, { doc: para('suite écrite sur B') }); await B.store.flush(); await B.sync(st)
    const r = await A.sync(st)
    expect(r.conflicts).toEqual([])
    expect(text(A.store.get(n.id))).toContain('suite écrite sur B')
  })

  it('base de synchro perdue (endroit reconnecté) : réparée aussi', async () => {
    const { st, A, n } = await damagedOnA()
    await forgetState()
    await A.sync(st)
    expect(text(A.store.get(n.id))).toContain('contenu précieux')
  })

  it('absente du stockage : jamais envoyée, gardée telle quelle, et le reste se synchronise', async () => {
    const { st, A, n } = await damagedOnA()
    for (const k of [...st.files.keys()]) if (/^[nv]\//.test(k)) st.files.delete(k)
    const files = new Set(st.files.keys())
    const other = A.store.create('Général', 'Nouvelle', para('suite')); await A.store.flush()
    await A.sync(st)
    expect([...st.files.keys()].filter((k) => !files.has(k) && /^n\//.test(k)).length).toBe(1)
    expect(A.store.damaged).toEqual([n.id])
    expect(A.store.get(other.id)).toBeDefined()
  })

  it('jamais prise pour une suppression par la synchro', async () => {
    const st = new MemoryStorage()
    const A = await new Device().use(); await A.vault.init(); await A.vault.create('pw'); await A.store.load()
    const good = A.store.create('Général', 'Bonne', para('un')), bad = A.store.create('Général', 'Abîmée', para('deux'))
    await A.sync(st)
    const B = await new Device().use(); await B.vault.init()
    expect(await B.vault.join(await header(st), 'pw')).toBe(true); await B.store.load(); await B.sync(st)
    expect(text(B.store.get(bad.id))).toContain('deux')
    await A.use(); await damage(bad.id); await A.store.load()
    await A.sync(st).catch(() => undefined)
    await B.sync(st).catch(() => undefined)
    expect(text(B.store.get(good.id))).toContain('un')
    expect(text(B.store.get(bad.id))).toContain('deux')
  })
})
