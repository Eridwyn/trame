import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { Vault } from '../src/store/vault'
import * as db from '../src/store/db'
import { random, toB64 } from '../src/crypto/bytes'
import { bioSecret, enroll, BioError } from '../src/crypto/bio'
import type { BioRecord } from '../src/store/vault'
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

describe('gestionnaire sans PRF (Bitwarden sur Android) : secret rangé dans la passkey', () => {
  const CRED = 'Y3JlZA==', SALT = 'c2FsdHNhbHRzYWx0c2FsdHNhbHRzYWx0c2FsdHNhbHQ='

  it('ouvre avec la clé de ce navigateur, jamais sans elle', async () => {
    const v = await fresh()
    const secret = random(32)
    await v.setBio(CRED, SALT, secret, 'Trame', { how: 'handle', transports: ['internal', 'hybrid'] })
    const rec = (await v.bioInfo())!
    expect(rec).toMatchObject({ how: 'handle', transports: ['internal', 'hybrid'], w: { iv: '', ct: '' } })
    expect(rec.dev!.extractable).toBe(false)
    await expect(crypto.subtle.exportKey('raw', rec.dev!)).rejects.toThrow()
    v.lock()
    expect(await v.unlockBio(random(32))).toBe(false)
    expect(await v.unlockBio(secret)).toBe(true)
    expect(await v.checkBio(secret)).toBe(true)
    // la fiche copiée sans la clé du navigateur, ou avec une autre : le secret seul n'ouvre rien
    const other = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
    for (const dev of [undefined, other]) {
      await db.put('meta', { ...rec, dev } as BioRecord, 'bio')
      v.lock()
      expect(await v.unlockBio(secret)).toBe(false)
    }
  })

  it('une ancienne fiche (PRF, sans « how ») s’ouvre toujours', async () => {
    const v = await fresh()
    const secret = random(32)
    await v.setBio(CRED, SALT, secret, 'Trame')
    const { how: _, ...old } = (await v.bioInfo())!
    await db.put('meta', old, 'bio')
    v.lock()
    expect(await v.unlockBio(secret)).toBe(true)
  })
})

describe('création et relecture de la passkey', () => {
  afterEach(() => { vi.unstubAllGlobals() })
  /** Faux gestionnaire : `prf` = quand il rend le secret PRF ; `handle` = rend l'identifiant ; `uv` = personne vérifiée. */
  function manager(o: { prf?: 'create' | 'get'; handle?: boolean; uv?: boolean; fail?: number }) {
    const prf = random(32), id = random(16)
    let user = new Uint8Array()
    let fail = o.fail ?? 0
    const create = vi.fn(async ({ publicKey: p }: { publicKey: PublicKeyCredentialCreationOptions }) => {
      user = new Uint8Array(p.user.id as ArrayBuffer)
      return { rawId: id.buffer, getClientExtensionResults: () => (o.prf === 'create' ? { prf: { enabled: true, results: { first: prf.buffer } } } : {}), response: { getTransports: () => ['hybrid', 'internal'] } }
    })
    const get = vi.fn(async (_: { publicKey: PublicKeyCredentialRequestOptions }) => {
      if (fail-- > 0) throw Object.assign(new Error('x'), { name: 'NotReadableError' })
      const authenticatorData = new Uint8Array(37); authenticatorData[32] = o.uv === false ? 1 : 5
      return { getClientExtensionResults: () => (o.prf ? { prf: { results: { first: prf.buffer } } } : {}), response: { authenticatorData: authenticatorData.buffer, userHandle: o.handle ? user.slice().buffer : null } }
    })
    vi.stubGlobal('navigator', { credentials: { create, get } })
    return { create, get, prf, id, user: () => user }
  }

  it('PRF à la création : gardée, même si l’identifiant est rendu aussi', async () => {
    const m = manager({ prf: 'create', handle: true })
    const r = await enroll('Trame')
    expect(r).toMatchObject({ how: 'prf', checked: false, transports: ['hybrid', 'internal'] })
    expect(r.secret).toEqual(m.prf)
    expect(m.get).not.toHaveBeenCalled()
    expect(await bioSecret(r)).toEqual(m.prf)
  })

  it('PRF seulement à la relecture', async () => {
    const m = manager({ prf: 'get', handle: true })
    const r = await enroll('Trame')
    expect(r).toMatchObject({ how: 'prf', checked: true })
    expect(r.secret).toEqual(m.prf)
  })

  it('sans PRF : le secret est l’identifiant, et la relecture dit où est la passkey', async () => {
    const m = manager({ handle: true })
    const r = await enroll('Trame')
    expect(r).toMatchObject({ how: 'handle', checked: true, cred: toB64(m.id) })
    expect(r.secret).toHaveLength(32)
    expect(r.secret).toEqual(m.user())
    expect(m.create.mock.calls[0][0].publicKey.authenticatorSelection).toMatchObject({ residentKey: 'required', userVerification: 'required' })
    expect(await bioSecret(r)).toEqual(m.user())
    for (const [o] of m.get.mock.calls) expect(o.publicKey.allowCredentials![0].transports).toEqual(['hybrid', 'internal'])
  })

  it('refuse un gestionnaire qui ne rend rien, ou qui n’a pas vérifié la personne', async () => {
    manager({})
    await expect(enroll('Trame')).rejects.toThrow(BioError)
    manager({ handle: true, uv: false })
    await expect(enroll('Trame')).rejects.toThrow(BioError)
  })

  it('gestionnaire muet une fois : réessayer ne recrée pas de passkey', async () => {
    const m = manager({ handle: true, fail: 1 })
    const r = await enroll('Trame', 'any', async (f) => { try { return await f() } catch (e) { expect((e as BioError).cancelled).toBe(true); return f() } })
    expect(r.how).toBe('handle')
    expect(m.create).toHaveBeenCalledTimes(1)
    expect(m.get).toHaveBeenCalledTimes(2)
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
