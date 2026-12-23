import { describe, it, expect, beforeEach, vi } from 'vitest'
import * as db from '../src/store/db'
import { NoteStore } from '../src/store/notes'
import { Vault, PIN_TRIES, ReauthError, REAUTH_MS } from '../src/store/vault'
import { makeZipBackup, openZipBackup } from '../src/store/backup'
import { readZip, writeZip } from '../src/store/zip'
import { fromDataUrl, load } from '../src/store/assets'
import { formatRecovery, parseRecovery } from '../src/crypto/keys'
import { random, fromUtf8 } from '../src/crypto/bytes'
import * as envelope from '../src/crypto/envelope'
import { dataKey } from '../src/crypto/keys'

const para = (t: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }] }) as never
const FAST = { m: 256, t: 1, p: 1 }
async function wipe() {
  await db.closeDB()
  db.setKey(null)
  await new Promise<void>((r) => { const q = indexedDB.deleteDatabase(db.DB_NAME); q.onsuccess = q.onerror = () => r() })
}
async function newVault() { const v = new Vault(); v.kdfParams = FAST; await v.init(); return v }
/** Simule un redémarrage : connexion fermée, clé oubliée. */
async function restart() { await db.closeDB(); db.setKey(null); return newVault() }
/** Tout le contenu brut de la base, en texte, pour chercher une fuite. */
async function rawDump() {
  let s = ''
  for (const st of ['notes', 'versions', 'assets', 'meta'] as db.StoreName[]) {
    for (const { rec } of await db.rawEntries(st)) s += JSON.stringify(rec, (_k, v) => (v instanceof Uint8Array ? fromUtf8(v) : v instanceof ArrayBuffer ? fromUtf8(new Uint8Array(v)) : v))
  }
  return s
}
beforeEach(async () => { await wipe(); localStorage.clear() })

describe('enveloppe', () => {
  it('aller-retour, compression, refus de toute modification', async () => {
    const k = await dataKey(random(32))
    const plain = new TextEncoder().encode('Bonjour '.repeat(500))
    const e = await envelope.seal(k, plain)
    expect(e.length).toBeLessThan(plain.length / 5)
    expect(fromUtf8(await envelope.open(k, e))).toBe(fromUtf8(plain))
    for (const pos of [3, 10, e.length - 1]) {
      const bad = e.slice(); bad[pos] ^= 1
      await expect(envelope.open(k, bad)).rejects.toThrow()
    }
    await expect(envelope.open(await dataKey(random(32)), e)).rejects.toThrow()
  })
})

describe('coffre', () => {
  it('chiffre un carnet existant : plus rien de lisible dans la base, tout se relit après ouverture', async () => {
    const s = new NoteStore(); await s.load()
    await s.setFolders(['Général', 'Réseaux secrets'])
    const ref = await fromDataUrl('data:image/svg+xml;base64,' + btoa('<svg>image-confidentielle</svg>'.repeat(20)))
    const n = s.create('Réseaux secrets', 'Mot de passe du switch', para('enable secret Cisco123'))
    await s.flush()
    s.update(n.id, { doc: para('enable secret Cisco456') }); await s.flush()

    const v = await newVault()
    const code = await v.create('correct horse battery')
    expect(parseRecovery(code)).not.toBeNull()
    const dump = await rawDump()
    for (const secret of ['Cisco123', 'Cisco456', 'Mot de passe du switch', 'Réseaux secrets', 'image-confidentielle']) expect(dump).not.toContain(secret)

    const v2 = await restart()
    expect(v2.exists).toBe(true)
    await expect(db.getAll('notes')).rejects.toThrow('verrouillé')
    expect(await v2.unlockPassword('mauvais')).toBe(false)
    expect(await v2.unlockPassword('correct horse battery')).toBe(true)
    const s2 = new NoteStore(); await s2.load()
    expect(JSON.stringify(s2.get(n.id)!.doc)).toContain('Cisco456')
    expect(s2.folders).toContain('Réseaux secrets')
    expect((await s2.versions(n.id)).length).toBeGreaterThan(0)
    expect(new TextDecoder().decode((await load(ref!))!.data)).toContain('image-confidentielle')
  })

  it('les nouvelles écritures sont chiffrées, et un enregistrement échangé est refusé', async () => {
    const v = await newVault(); await v.create('pw')
    const s = new NoteStore(); await s.load()
    const a = s.create('Général', 'A', para('texte A')); const b = s.create('Général', 'B', para('texte B'))
    await s.flush()
    expect(await rawDump()).not.toContain('texte A')
    // on recopie l'enveloppe de A sous l'identifiant de B
    const raw = await db.rawEntries('notes')
    const ra = raw.find((r) => r.key === a.id)!.rec as Record<string, unknown>
    await db.putRaw('notes', [{ key: b.id, rec: { ...ra, id: b.id } }])
    await expect(db.get('notes', b.id)).rejects.toThrow()
  })

  it('chiffrement coupé en route : rien de perdu, il reprend à l’ouverture suivante', async () => {
    const s = new NoteStore(); await s.load()
    for (let i = 0; i < 120; i++) s.create('Général', 'N' + i, para('contenu ' + i))
    await s.flush()
    const v = await newVault()
    let calls = 0
    await expect(v.create('pw', () => { if (++calls === 1) throw new Error('coupure') })).rejects.toThrow('coupure')
    const v2 = await restart()
    expect(await v2.unlockPassword('pw')).toBe(true)
    const s2 = new NoteStore(); await s2.load()
    expect(s2.active.length).toBe(120)
    expect(await rawDump()).not.toContain('contenu 7')
  })

  it('clé de secours : ouvre le coffre, tolère tirets/minuscules/O-0, et peut être remplacée', async () => {
    const v = await newVault(); const code = await v.create('pw')
    const v2 = await restart()
    expect(await v2.unlockRecovery(code.toLowerCase().replace(/0/g, 'o').replace(/-/g, ' '))).toBe(true)
    await expect(v2.newRecovery()).rejects.toThrow(ReauthError) // ouvert par la clé de secours : mot de passe exigé
    expect(await v2.confirmPassword('pw')).toBe(true)
    const fresh = await v2.newRecovery()
    const v3 = await restart()
    expect(await v3.unlockRecovery(code)).toBe(false)
    expect(await v3.unlockRecovery(fresh)).toBe(true)
    expect(formatRecovery(parseRecovery(fresh)!)).toBe(fresh)
  })

  it('changer de mot de passe : l’ancien ne marche plus, les notes sont intactes', async () => {
    const v = await newVault(); await v.create('ancien')
    const s = new NoteStore(); await s.load(); const n = s.create('Général', 'T', para('gardé')); await s.flush()
    expect(await v.changePassword('faux', 'nouveau')).toBe(false)
    expect(await v.changePassword('ancien', 'nouveau')).toBe(true)
    const v2 = await restart()
    expect(await v2.unlockPassword('ancien')).toBe(false)
    expect(await v2.unlockPassword('nouveau')).toBe(true)
    expect(JSON.stringify((await db.get<{ doc: unknown }>('notes', n.id))!.doc)).toContain('gardé')
  })

  it(`PIN : ouvre le coffre, ${PIN_TRIES} erreurs l’effacent (même en rechargeant entre deux)`, async () => {
    const v = await newVault(); await v.create('pw'); await v.setPin('123456')
    let v2 = await restart()
    expect(await v2.unlockPin('123456')).toBe('ok')
    for (let i = 1; i < PIN_TRIES; i++) { v2 = await restart(); expect(await v2.unlockPin('000000')).toBe('bad') }
    v2 = await restart()
    expect(await v2.unlockPin('000000')).toBe('blocked')
    expect(await v2.hasPin()).toBe(false)
    expect(await v2.unlockPin('123456')).toBe('blocked')
    expect(await v2.unlockPassword('pw')).toBe(true)
  })

  it('journal de secours chiffré quand l’écriture échoue, rejoué après ouverture', async () => {
    const v = await newVault(); await v.create('pw')
    const s = new NoteStore(); s.crypt = v; await s.load()
    const n = s.create('Général', 'T', para('x')); await s.flush()
    const spy = vi.spyOn(db, 'putMany').mockRejectedValue(new Error('quota'))
    s.update(n.id, { doc: para('texte très précieux') }); await s.flush()
    spy.mockRestore()
    expect(s.state.kind).toBe('error')
    expect(localStorage.getItem('trame-journal')).toBeNull()
    expect(localStorage.getItem('trame-journal-enc')).toBeTruthy()
    expect(localStorage.getItem('trame-journal-enc')).not.toContain('précieux')
    const v2 = await restart(); await v2.unlockPassword('pw')
    const s2 = new NoteStore(); s2.crypt = v2; await s2.load()
    expect(JSON.stringify(s2.get(n.id)!.doc)).toContain('texte très précieux')
    expect(localStorage.getItem('trame-journal-enc')).toBeNull()
  })
})

describe('sauvegarde .zip chiffrée', () => {
  it('aller-retour, contenu illisible dans le zip, noms de fichiers opaques', async () => {
    const v = await newVault(); await v.create('pw')
    const s = new NoteStore(); await s.load()
    await s.setFolders(['Général', 'VLAN'])
    const ref = await fromDataUrl('data:image/png;base64,' + 'iVBORw0KGgo'.padEnd(400, 'A'))
    const n = s.create('VLAN', 'Plan d’adressage', { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '192.168.10.0/24' }] }, { type: 'image', attrs: { src: ref } }] } as never)
    await s.flush()
    const zip = await makeZipBackup(v)
    const bytes = await zip.arrayBuffer()
    const text = fromUtf8(new Uint8Array(bytes))
    for (const secret of ['192.168.10.0', 'Plan d', 'VLAN']) expect(text).not.toContain(secret)
    const names = readZip(bytes).map((f) => f.name)
    expect(names).toContain('coffre.json')
    expect(names.every((x) => x === 'coffre.json' || /^[nvam]\/[0-9a-f]{32}$/.test(x))).toBe(true)

    // restauration dans un AUTRE navigateur (base vide, autre coffre) : il faut le mot de passe d'origine
    await wipe(); localStorage.clear()
    const other = await newVault(); await other.create('autre')
    expect(await openZipBackup(new Blob([bytes]), other)).toBe('need-secret')
    expect(await openZipBackup(new Blob([bytes]), other, 'faux')).toBe('bad-secret')
    const c = await openZipBackup(new Blob([bytes]), other, 'pw')
    if (typeof c === 'string') throw new Error(c)
    expect(c).toMatchObject({ notes: 1, assets: 1 })
    expect(await c.restore()).toEqual({ notes: 1, rejected: [] })
    const s2 = new NoteStore(); await s2.load()
    expect(JSON.stringify(s2.get(n.id)!.doc)).toContain('192.168.10.0/24')
    expect(s2.folders).toContain('VLAN')
    expect((await load(ref!))?.size).toBeGreaterThan(100)
    // et c'est rechiffré avec le coffre de ce navigateur
    expect(await rawDump()).not.toContain('192.168.10.0')
  })

  it('un fichier modifié dans le zip est signalé et ignoré, le reste est restauré', async () => {
    const v = await newVault(); await v.create('pw')
    const s = new NoteStore(); await s.load()
    s.create('Général', 'A', para('aaa')); s.create('Général', 'B', para('bbb')); await s.flush()
    const files = readZip(await (await makeZipBackup(v)).arrayBuffer())
    const victim = files.find((f) => f.name.startsWith('n/'))!
    victim.data[victim.data.length - 3] ^= 0xff
    const c = await openZipBackup(writeZip(files), v)
    if (typeof c === 'string') throw new Error(c)
    expect(await c.restore()).toEqual({ notes: 1, rejected: [victim.name] })
  })
})

describe('ajouter un moyen d’ouverture exige le mot de passe (audit 0.3.0)', () => {
  it('session ouverte seule : clé de secours, PIN et passkey refusés', async () => {
    const v = await newVault(); const code = await v.create('pw')
    const v2 = await restart(); expect(await v2.unlockPassword('pw')).toBe(true)
    await expect(v2.newRecovery()).rejects.toThrow(ReauthError)
    await expect(v2.setPin('123456')).rejects.toThrow(ReauthError)
    await expect(v2.setBio('Y3JlZA==', 'c2FsdA==', random(32), 'x')).rejects.toThrow(ReauthError)
    expect(await v2.hasPin()).toBe(false)
    expect(await v2.bioInfo()).toBeNull()
    // l'ancienne clé de secours marche toujours
    const v3 = await restart(); expect(await v3.unlockRecovery(code)).toBe(true)
  })

  it('ni un faux mot de passe, ni la clé de secours, ni un autre coffre ne comptent', async () => {
    const v = await newVault(); const code = await v.create('pw')
    const v2 = await restart(); expect(await v2.unlockPassword('pw')).toBe(true)
    expect(await v2.confirmPassword('faux')).toBe(false)
    expect(await v2.confirmPassword('')).toBe(false)
    expect(await v2.confirmPassword(code)).toBe(false)
    await expect(v2.setPin('123456')).rejects.toThrow(ReauthError)
    v2.lock()
    expect(await v2.confirmPassword('pw')).toBe(false) // coffre fermé : rien à comparer
  })

  it('le bon mot de passe autorise UN ajout, pendant 5 minutes', async () => {
    const v = await newVault(); await v.create('pw')
    const v2 = await restart(); expect(await v2.unlockPassword('pw')).toBe(true)
    expect(await v2.confirmPassword('pw')).toBe(true)
    await v2.setPin('123456')
    await expect(v2.newRecovery()).rejects.toThrow(ReauthError) // consommé
    expect(await v2.confirmPassword('pw')).toBe(true)
    v2.dropReauth()
    await expect(v2.newRecovery()).rejects.toThrow(ReauthError)
    expect(await v2.confirmPassword('pw')).toBe(true)
    const now = Date.now()
    const spy = vi.spyOn(Date, 'now').mockReturnValue(now + REAUTH_MS + 1)
    try { await expect(v2.newRecovery()).rejects.toThrow(ReauthError) } finally { spy.mockRestore() }
    expect(await v2.confirmPassword('pw')).toBe(true)
    v2.lock(); expect(await v2.unlockPassword('pw')).toBe(true)
    await expect(v2.newRecovery()).rejects.toThrow(ReauthError) // verrouiller oublie l'autorisation
  })

  it('après un changement de mot de passe, seul le nouveau compte', async () => {
    const v = await newVault(); await v.create('ancien')
    expect(await v.changePassword('ancien', 'nouveau')).toBe(true)
    expect(await v.confirmPassword('ancien')).toBe(false)
    expect(await v.confirmPassword('nouveau')).toBe(true)
    expect(typeof (await v.newRecovery())).toBe('string')
  })
})
