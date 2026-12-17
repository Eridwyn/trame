/**
 * Audit 0.3.0, constats mineurs :
 *  - M5 (données) : un modèle de commande enregistré juste après une synchro n'efface pas celui arrivé d'ailleurs ;
 *  - M6 (données) : un rechargement complet ne remplace pas la note en cours de frappe ;
 *  - M5 (code-perfs) : la place revenue, les notes en attente s'écrivent tout de suite.
 */
import { describe, it, expect, beforeEach } from 'vitest'
import * as db from '../src/store/db'
import { NoteStore } from '../src/store/notes'
import { Space, flushWhenFreed } from '../src/store/space'
import { KEY, loadTemplates, saveTemplate, forgetTemplates, newTemplate, visible, type TemplateStore } from '../src/modules/commandes'

const para = (t: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }] }) as never

beforeEach(async () => {
  await db.closeDB()
  db.setKey(null)
  await new Promise<void>((r) => { const q = indexedDB.deleteDatabase(db.DB_NAME); q.onsuccess = q.onerror = () => r() })
  localStorage.clear()
  forgetTemplates()
})

describe('modèles de commande', () => {
  it('enregistrer juste après une synchro garde le modèle venu d’un autre appareil', async () => {
    const s = await loadTemplates() // liste en mémoire
    // la synchro range une liste plus récente (un modèle créé ailleurs), l'écran n'est pas encore rafraîchi
    const ailleurs = { ...newTemplate('Venu d’ailleurs', 'ssh {hôte}'), updated: Date.now() }
    await db.put('meta', { list: [...s.list, ailleurs] } satisfies TemplateStore, KEY)
    await saveTemplate(newTemplate('Créé ici', 'ping {ip}'))
    const names = visible((await db.get<TemplateStore>('meta', KEY))!).map((t) => t.name)
    expect(names).toContain('Venu d’ailleurs')
    expect(names).toContain('Créé ici')
  })
})

describe('rechargement complet', () => {
  it('la note en cours de frappe garde sa version mémoire (et l’autre version va dans l’historique)', async () => {
    const s = new NoteStore(); await s.load()
    const n = s.create('Général', 'Cours', para('v1')); await s.flush()
    // une restauration (ou un coffre rejoint) écrit une autre version dans la base…
    await db.put('notes', { ...s.get(n.id)!, doc: para('restaurée'), updated: s.get(n.id)!.updated + 10 })
    // … pendant que l'éditeur tient une frappe pas encore copiée en mémoire
    s.isEditing = (id) => id === n.id
    const shown = s.get(n.id)
    await s.load()
    expect(s.get(n.id)).toBe(shown)
    // la frappe est copiée puis enregistrée : la version de la base part dans l'historique, rien n'est perdu
    s.isEditing = () => false
    s.update(n.id, { doc: para('v2 tapée') }); await s.flush()
    expect(JSON.stringify((await db.get<{ doc: unknown }>('notes', n.id))!.doc)).toContain('v2 tapée')
    const vs = await s.versions(n.id)
    expect(vs.some((v) => JSON.stringify(v.doc).includes('restaurée'))).toBe(true)
  })
})

describe('place revenue', () => {
  it('plein → ok par la vérification régulière : les notes en attente s’écrivent tout de suite', async () => {
    let info = { persisted: null, usage: 99e9, quota: 100e9 }
    const space = new Space(async () => info)
    await space.check()
    expect(space.full).toBe(true)
    const s = new NoteStore(); await s.load()
    s.paused = () => space.full
    const n = s.create('Général', 'En attente', para('x')); await s.flush()
    expect(await db.get('notes', n.id)).toBeUndefined()
    flushWhenFreed(space, s)
    info = { persisted: null, usage: 10e9, quota: 100e9 }
    const w = s.writes
    await space.check()
    for (let i = 0; i < 100 && s.writes === w; i++) await new Promise((r) => setTimeout(r, 5))
    expect(s.writes).toBeGreaterThan(w) // écrit sans frappe ni « Réessayer »
    expect(await db.get('notes', n.id)).toBeDefined()
    expect(s.isDirty()).toBe(false)
  })
  it('sans retour de la place : rien n’est tenté', async () => {
    const space = new Space(async () => ({ persisted: null, usage: 50e9, quota: 100e9 }))
    await space.check()
    let flushed = 0
    flushWhenFreed(space, { isDirty: () => true, flush: async () => { flushed++ } })
    await space.check()
    expect(flushed).toBe(0)
  })
})
