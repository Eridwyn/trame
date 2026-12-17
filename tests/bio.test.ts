import { describe, it, expect, beforeEach } from 'vitest'
import { Vault } from '../src/store/vault'
import * as db from '../src/store/db'
import { random } from '../src/crypto/bytes'
import { indices, plain, passphrase, bits } from '../src/crypto/passphrase'
import { isLocalOnly } from '../src/store/vault-files'

async function wipe() {
  await db.closeDB()
  db.setKey(null)
  await new Promise<void>((r) => { const q = indexedDB.deleteDatabase(db.DB_NAME); q.onsuccess = q.onerror = () => r() })
}
beforeEach(async () => { await wipe(); localStorage.clear() })
async function fresh() {
  const v = new Vault()
  v.kdfParams = { m: 256, t: 1, p: 1 }
  await v.init()
  await v.create('mot de passe solide')
  return v
}

describe('déverrouillage par passkey (PRF)', () => {
  it('le bon secret ouvre, un autre non ; jamais synchronisé ni rangé chiffré', async () => {
    const v = await fresh()
    const secret = random(32)
    await v.setBio('Y3JlZA==', 'c2FsdHNhbHRzYWx0c2FsdHNhbHRzYWx0c2FsdHNhbHQ=', secret, 'Trame')
    expect(await v.bioInfo()).toMatchObject({ cred: 'Y3JlZA==', label: 'Trame' })
    expect(isLocalOnly('bio')).toBe(true)
    expect(db.CLEAR_META.has('bio')).toBe(true)
    v.lock()
    expect(v.unlocked).toBe(false)
    expect(await v.unlockBio(random(32))).toBe(false)
    expect(await v.unlockBio(secret.slice(0, 16))).toBe(false)
    expect(v.unlocked).toBe(false)
    expect(await v.unlockBio(secret)).toBe(true)
    expect(v.unlocked).toBe(true)
    await v.removeBio()
    v.lock()
    expect(await v.unlockBio(secret)).toBe(false)
    expect(await v.unlockPassword('mot de passe solide')).toBe(true)
  })
})

describe('phrase de passe', () => {
  it('indices uniformes sur 11 bits', () => {
    expect(indices(3, (a) => { a.set([0xffff, 0x0800, 0x07ff]); return a })).toEqual([2047, 0, 2047])
  })
  it('6 mots français sans accents, 66 bits', async () => {
    const p = await passphrase()
    expect(p.split('-')).toHaveLength(6)
    expect(p).toMatch(/^[a-z]+(-[a-z]+){5}$/)
    expect(plain('élève')).toBe('eleve')
    expect(bits()).toBe(66)
  })
})

describe('vérification de la passkey', () => {
  it('checkBio ne change rien et refuse un autre secret', async () => {
    const v = await fresh()
    const secret = random(32)
    await v.setBio('Y3JlZA==', 'c2FsdHNhbHRzYWx0c2FsdHNhbHRzYWx0c2FsdHNhbHQ=', secret, 'Trame')
    expect(await v.checkBio(secret)).toBe(true)
    expect(await v.checkBio(random(32))).toBe(false)
    expect(v.unlocked).toBe(true)
  })
})
