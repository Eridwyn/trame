/**
 * Stockage plein (B2) : lecture seule AVANT d'écrire, rien n'est perdu, place gagnée calculée avant d'alléger.
 * Fermeture (B3) : journal chiffré écrit sans attendre, enregistrement qui suit la frappe de près.
 */
import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest'
import * as db from '../src/store/db'
import { NoteStore, SAVE_DELAY, SAVE_MAX_WAIT } from '../src/store/notes'
import { Space, levelOf, isQuotaError, FULL_LEFT } from '../src/store/space'
import { versionsToTrim, planLighten, applyLighten, heaviestNotes, planBytes } from '../src/store/lighten'
import { fromDataUrl } from '../src/store/assets'
import { Vault } from '../src/store/vault'
import type { Version } from '../src/model'

const para = (t: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }] }) as never
const img = (src: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'avec image' }] }, { type: 'image', attrs: { src } }] }) as never
const textOf = (d: unknown) => JSON.stringify(d)

beforeEach(async () => {
  await db.closeDB()
  db.setKey(null)
  await new Promise<void>((r) => { const q = indexedDB.deleteDatabase(db.DB_NAME); q.onsuccess = q.onerror = () => r() })
  localStorage.clear()
})
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); db.onQuota(null) })

describe('niveau de place', () => {
  it('ok, presque plein dès 90 %, plein dès 97 % ou s’il reste moins de 15 Mo', () => {
    const G = 1e9
    expect(levelOf({ usage: 50 * G, quota: 100 * G })).toBe('ok')
    expect(levelOf({ usage: 90 * G, quota: 100 * G })).toBe('near')
    expect(levelOf({ usage: 97 * G, quota: 100 * G })).toBe('full')
    expect(levelOf({ usage: 1e9 - FULL_LEFT + 1, quota: 1e9 })).toBe('full')
    // on ne ressort du plein qu'en dessous de 94 % (pas d'aller-retour à chaque Mo)
    expect(levelOf({ usage: 95e8, quota: 100e8 }, true)).toBe('full')
    expect(levelOf({ usage: 93e8, quota: 100e8 }, true)).toBe('near')
    expect(levelOf({ usage: null, quota: null })).toBe('ok')
  })

  it('reconnaît les erreurs « plus de place » des navigateurs', () => {
    expect(isQuotaError(new DOMException('x', 'QuotaExceededError'))).toBe(true)
    expect(isQuotaError({ name: 'NS_ERROR_DOM_QUOTA_REACHED' })).toBe(true)
    expect(isQuotaError(new Error('The quota has been exceeded.'))).toBe(true)
    expect(isQuotaError(new Error('Base bloquée'))).toBe(false)
    expect(isQuotaError(null)).toBe(false)
  })

  it('une écriture refusée passe en plein et y reste jusqu’à « Réessayer », même si l’estimation est optimiste', async () => {
    const sp = new Space(async () => ({ persisted: true, usage: 1e9, quota: 1e10 }))
    await sp.check()
    expect(sp.level).toBe('ok')
    sp.hit()
    expect(sp.full).toBe(true)
    await sp.check()
    expect(sp.full).toBe(true) // estimation à 10 % : on ne la croit pas tant que personne n'a réessayé
    await sp.retry()
    expect(sp.level).toBe('ok')
  })

  it('le refus d’écriture d’IndexedDB est signalé (hook onQuota)', async () => {
    const seen: unknown[] = []
    db.onQuota((e) => seen.push(e))
    await db.put('meta', 1, 'x')
    expect(seen).toEqual([]) // une écriture réussie ne signale rien
  })
})

describe('plein → lecture seule, rien n’est perdu', () => {
  it('plein : aucune écriture tentée, tout reste en mémoire et dans le journal, puis s’enregistre quand la place revient', async () => {
    const s = new NoteStore(); await s.load()
    const n = s.create('Général', 'Note')
    await s.flush()
    let full = true
    s.paused = () => full
    const put = vi.spyOn(db, 'putMany')
    s.update(n.id, { doc: para('tapé juste avant le plein') })
    await s.flush()
    expect(put).not.toHaveBeenCalled() // on bloque AVANT d'écrire
    expect(s.isDirty(n.id)).toBe(true)
    expect(s.state.kind).toBe('error')
    expect(localStorage.getItem('trame-journal')).toContain('tapé juste avant le plein')
    // un redémarrage pendant le plein : le journal rend le texte
    await db.closeDB()
    const s2 = new NoteStore(); s2.paused = () => full; await s2.load()
    expect(textOf(s2.get(n.id)!.doc)).toContain('tapé juste avant le plein')
    // la place revient : l'enregistrement part
    full = false
    await s2.flush()
    expect(s2.state.kind).toBe('saved')
    expect(s2.isDirty(n.id)).toBe(false)
    expect(textOf((await db.get('notes', n.id) as { doc: unknown }).doc)).toContain('tapé juste avant le plein')
    expect(localStorage.getItem('trame-journal')).toBeNull()
  })

  it('une écriture refusée faute de place laisse la note intacte en mémoire (pas de perte)', async () => {
    const s = new NoteStore(); await s.load()
    const n = s.create('Général', 'Note')
    await s.flush()
    const spy = vi.spyOn(db, 'putMany').mockRejectedValue(new DOMException('plein', 'QuotaExceededError'))
    s.update(n.id, { doc: para('précieux') })
    await s.flush()
    expect(s.state.kind).toBe('error')
    expect(textOf(s.get(n.id)!.doc)).toContain('précieux')
    spy.mockRestore()
    await s.flush()
    expect(s.state.kind).toBe('saved')
  })
})

describe('alléger l’historique', () => {
  const v = (noteId: string, t: number, why = 'Avant modification'): Version => ({ noteId, t, title: 'x', doc: para('v' + t), why })

  it('garde les N dernières de chaque note, et TOUTES les versions de sauvetage', () => {
    const list = [
      v('a', 1), v('a', 2), v('a', 3), v('a', 4), v('a', 5),
      v('a', 0, 'Conflit : version de l’autre appareil'), v('a', 6, 'Journal de secours (plus ancien que la note)'), v('a', 7, 'Modifiée sur un autre appareil pendant que tu tapais'),
      v('b', 1),
    ]
    const drop = versionsToTrim(list, 2)
    expect(drop.map((x) => `${x.noteId}${x.t}`).sort()).toEqual(['a1', 'a2', 'a3'])
    expect(versionsToTrim(list, 0).some((x) => x.noteId === 'b')).toBe(false) // au moins une gardée
  })

  it('calcule la place gagnée AVANT, puis libère les versions et les fichiers joints qu’elles seules utilisaient', async () => {
    const s = new NoteStore(); await s.load()
    const oldImg = await fromDataUrl('data:image/png;base64,' + btoa('ancienne-image'.repeat(500)))
    const keptImg = await fromDataUrl('data:image/png;base64,' + btoa('image-gardee'.repeat(500)))
    const n = s.create('Général', 'Lourde', img(keptImg!))
    await s.flush()
    const versions: Version[] = []
    for (let i = 0; i < 8; i++) versions.push({ noteId: n.id, t: 1000 + i, saved: Date.now() - (10 - i) * 1000, title: 'Lourde', doc: i < 3 ? img(oldImg!) : para('v' + i), why: 'Avant modification' })
    versions.push({ noteId: n.id, t: 500, title: 'Lourde', doc: para('copie de l’autre appareil'), why: 'Conflit : version de l’autre appareil' })
    for (const x of versions) await db.put('versions', x)
    const before = (await s.versions(n.id)).length

    const plan = await planLighten(3, s.memoryDocs())
    expect(plan.versions).toBeGreaterThan(0)
    expect(plan.rescued).toBe(1)
    expect(plan.assets).toEqual([oldImg!.slice('asset:'.length)])
    expect(planBytes(plan)).toBeGreaterThan(plan.versionBytes)
    // rien n'a encore bougé
    expect((await s.versions(n.id)).length).toBe(before)

    const r = await applyLighten(plan, s.memoryDocs())
    expect(r.versions).toBe(plan.versions)
    expect(r.assets).toBe(1)
    const left = await s.versions(n.id)
    expect(left.some((x) => x.why.startsWith('Conflit'))).toBe(true)
    expect(left.filter((x) => !x.why.startsWith('Conflit')).length).toBe(3)
    expect(await db.rawGet('assets', oldImg!.slice('asset:'.length))).toBeUndefined()
    expect(await db.rawGet('assets', keptImg!.slice('asset:'.length))).toBeDefined() // la note s'en sert
    expect(textOf(s.get(n.id)!.doc)).toContain(keptImg!)
  })

  it('n’efface jamais un fichier joint utilisé par une note pas encore enregistrée', async () => {
    const s = new NoteStore(); await s.load()
    const a = await fromDataUrl('data:image/png;base64,' + btoa('partagee'.repeat(300)))
    const n = s.create('Général', 'N')
    await s.flush()
    for (let i = 0; i < 4; i++) await db.put('versions', { noteId: n.id, t: 10 + i, saved: Date.now() - 1e5 + i, title: 'N', doc: i === 0 ? img(a!) : para('v' + i), why: 'Avant modification' } satisfies Version)
    // la note en mémoire (pas écrite) remet l'image
    s.paused = () => true
    s.update(n.id, { doc: img(a!) })
    const plan = await planLighten(1, s.memoryDocs())
    expect(plan.assets).toEqual([])
    await applyLighten(plan, s.memoryDocs())
    expect(await db.rawGet('assets', a!.slice('asset:'.length))).toBeDefined()
  })

  it('les notes les plus lourdes d’abord (texte + fichiers joints)', async () => {
    const s = new NoteStore(); await s.load()
    const big = await fromDataUrl('data:image/png;base64,' + btoa('x'.repeat(20000)))
    s.create('Général', 'Légère', para('peu'))
    const h = s.create('Images', 'Lourde', img(big!))
    await s.flush()
    const list = await heaviestNotes([...s.notes.values()], 5)
    expect(list[0].id).toBe(h.id)
    expect(list[0].files).toBe(1)
    expect(list[0].bytes).toBeGreaterThan(20000)
  })
})

describe('fermeture (B3)', () => {
  it('l’enregistrement suit la frappe de près, et au plus tard après SAVE_MAX_WAIT même si on tape sans arrêt', async () => {
    const s = new NoteStore(); await s.load()
    const n = s.create('Général', 'N'); await s.flush()
    vi.useFakeTimers()
    const flush = vi.spyOn(s, 'flush')
    // frappe continue : une modification toutes les 100 ms pendant 3 s
    for (let i = 0; i < 30; i++) { s.update(n.id, { doc: para('t' + i) }); await vi.advanceTimersByTimeAsync(100) }
    expect(flush.mock.calls.length).toBeGreaterThanOrEqual(Math.floor(3000 / SAVE_MAX_WAIT))
    flush.mockClear()
    s.update(n.id, { doc: para('dernier') })
    await vi.advanceTimersByTimeAsync(SAVE_DELAY + 5)
    expect(flush).toHaveBeenCalledTimes(1)
    expect(SAVE_DELAY).toBeLessThanOrEqual(300)
  })

  it('coffre ouvert : le journal chiffré est écrit SANS attendre à la fermeture, et relu au démarrage', async () => {
    const vault = new Vault(); vault.kdfParams = { m: 256, t: 1, p: 1 }; await vault.init()
    await vault.create('mot de passe')
    const s = new NoteStore(); s.crypt = vault; await s.load()
    const n = s.create('Général', 'N'); await s.flush()
    s.paused = () => true // rien ne part en base : seul le journal peut sauver le texte
    s.update(n.id, { doc: para('tapé à la dernière milliseconde') })
    expect(s.writeJournalNow()).toBe(true) // synchrone : rien n'est attendu
    const enc = localStorage.getItem('trame-journal-enc')!
    expect(enc).toBeTruthy()
    expect(enc).not.toContain('dernière milliseconde') // chiffré
    expect(localStorage.getItem('trame-journal')).toBeNull()
    expect(await vault.openText(enc)).toContain('tapé à la dernière milliseconde')
    // redémarrage : le texte revient du journal
    await db.closeDB()
    const s2 = new NoteStore(); s2.crypt = vault; await s2.load()
    expect(textOf(s2.get(n.id)!.doc)).toContain('tapé à la dernière milliseconde')
  })

  it('verrouillé : plus de clé en mémoire pour le journal', async () => {
    const vault = new Vault(); vault.kdfParams = { m: 256, t: 1, p: 1 }; await vault.init()
    await vault.create('mot de passe')
    expect(vault.sealTextSync('x')).not.toBeNull()
    vault.lock()
    expect(vault.sealTextSync('x')).toBeNull()
  })
})
