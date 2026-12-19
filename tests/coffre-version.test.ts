/**
 * Garde de version du coffre (0.3.8) : un coffre passé au format d'une Trame plus récente (1.0) n'est
 * ni ouvert, ni rejoint, ni synchronisé par une Trame plus ancienne : elle s'arrête avant de toucher à quoi
 * que ce soit, et demande de la mettre à jour.
 */
import { describe, it, expect, beforeEach } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import * as db from '../src/store/db'
import { NoteStore } from '../src/store/notes'
import { Vault } from '../src/store/vault'
import { MemoryStorage } from '../src/sync/storage'
import { syncOnce } from '../src/sync/engine'
import { usedAssets } from '../src/store/cleanup'
import { dataKey, tooNew, VaultTooNew, VAULT_V } from '../src/crypto/keys'
import { readHeader } from '../src/store/vault-files'
import { fromUtf8, utf8 } from '../src/crypto/bytes'

const para = (t: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }] }) as never
const FAST = { m: 256, t: 1, p: 1 }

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

/** Le stockage tel qu'une Trame 1.0 l'aurait laissé : même coffre, en-tête au format suivant. */
async function bumpRemote(st: MemoryStorage, v: unknown = VAULT_V + 1) {
  const h = JSON.parse(fromUtf8((await st.read('coffre.json'))!))
  h.v = v
  h.changed = Date.now() + 1000
  await st.write('coffre.json', utf8.encode(JSON.stringify(h)))
  return h
}

const snapshot = (st: MemoryStorage) => new Map([...st.files].map(([k, f]) => [k, fromUtf8(f.data)]))

beforeEach(() => { localStorage.clear() })

describe('garde de version du coffre', () => {
  it('reconnaît les formats connus et inconnus', () => {
    expect(tooNew({ v: 1 })).toBe(false)
    expect(tooNew({})).toBe(false) // très vieil en-tête sans numéro
    expect(tooNew({ v: 2 })).toBe(true)
    expect(tooNew({ v: '2' })).toBe(true)
    expect(tooNew({ v: 0 })).toBe(true)
    expect(tooNew({ v: 1.5 })).toBe(true)
  })

  it('synchro : un stockage passé au format suivant arrête tout, sans rien écrire ni lire', async () => {
    const st = new MemoryStorage()
    const A = await new Device().use(); await A.vault.init(); await A.vault.create('pw'); await A.store.load()
    A.store.create('Général', 'Avant', para('texte')); await A.store.flush()
    await A.sync(st)
    await bumpRemote(st)
    const before = snapshot(st)
    // une modif ici qui voudrait partir
    await A.use(); A.store.create('Général', 'Après', para('nouveau')); await A.store.flush()
    await expect(A.sync(st)).rejects.toBeInstanceOf(VaultTooNew)
    expect(snapshot(st)).toEqual(before)
    // l'en-tête d'ici n'a pas été remplacé par celui du stockage
    expect(A.vault.header!.v).toBe(VAULT_V)
  })

  it('rejoindre un coffre du format suivant est refusé (même avec le bon mot de passe)', async () => {
    const st = new MemoryStorage()
    const A = await new Device().use(); await A.vault.init(); await A.vault.create('pw'); await A.store.load()
    await A.sync(st)
    const h = await bumpRemote(st)
    const B = await new Device().use(); await B.vault.init()
    await expect(B.vault.join(h, 'pw')).rejects.toBeInstanceOf(VaultTooNew)
    expect(B.vault.exists).toBe(false)
  })

  it('sauvegarde .zip du format suivant : refusée avec le message de mise à jour', () => {
    const header = { format: 'trame-vault', v: 2, id: 'x' }
    const files = [{ name: 'coffre.json', data: utf8.encode(JSON.stringify(header)) }]
    expect(() => readHeader(files as never)).toThrow(VaultTooNew)
    expect(readHeader([{ name: 'coffre.json', data: utf8.encode(JSON.stringify({ ...header, v: 1 })) }] as never)?.id).toBe('x')
  })

  it('base d’ici écrite par une Trame plus récente : le mot de passe ne l’ouvre pas, rien n’est converti', async () => {
    const A = await new Device().use(); await A.vault.init(); await A.vault.create('pw')
    A.vault.lock()
    const h = { ...(await db.get<Record<string, unknown>>('meta', 'vault'))!, v: 2 }
    await db.put('meta', h, 'vault')
    const again = new Vault(); again.kdfParams = FAST; await again.init()
    await expect(again.unlockPassword('pw')).rejects.toBeInstanceOf(VaultTooNew)
    expect(again.unlocked).toBe(false)
  })
})
