/** Organisation par projet (0.4.0) : ce qui est gardé, fusionné entre appareils, reconnu, rangé et défait. */
import { describe, it, expect, beforeEach } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import * as db from '../src/store/db'
import { NoteStore } from '../src/store/notes'
import { Vault } from '../src/store/vault'
import { MemoryStorage, type Storage } from '../src/sync/storage'
import { syncOnce } from '../src/sync/engine'
import { fromUtf8 } from '../src/crypto/bytes'
import { dataKey } from '../src/crypto/keys'
import { record, LOG_KEY, type FolderLog } from '../src/store/folder-log'
import { candidates, parsePlan } from '../src/ai/organize'
import { clues, decide, indexOf, itemOf, titleFrom, vague } from '../src/projets/clues'
import * as S from '../src/projets/store'
import { climb, ownMarks, type Likely } from '../src/projets/likely'
import { canBeProject, INBOX, placeForNew, projectOf, sameScope } from '../src/projets/projets'
import { file, undoFiling } from '../src/projets/offer'
import { filings, keepUndo, lastFiling, loadUndo, UNDO_KEY } from '../src/projets/undo'
import { doubtFolders, folderRow, tieOf } from '../src/projets/scope'
import { motifOf, type Place } from '../src/thread/find'
import { BAR } from '../src/secret/words'
import type { App } from '../src/ui/app'
import type { Note } from '../src/model'

const para = (t: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }] }) as never
const P = (f: string) => S.projects().find((p) => p.f === f)
const tick = () => new Promise((r) => setTimeout(r, 3))
beforeEach(async () => {
  localStorage.clear()
  await db.closeDB()
  ;(globalThis as { indexedDB: IDBFactory }).indexedDB = new IDBFactory()
  db.setKey(null, false)
  await S.loadProjects(true)
})

describe('projets dans le coffre', () => {
  it('ajouter, lier dans les deux sens, délier, défaire puis refaire (les liens reviennent), relire', async () => {
    await S.addProject('Clients / Nantes'); await S.addProject('Clients / Rezé')
    await S.link('Clients / Nantes', 'Clients / Rezé', true)
    expect(P('Clients / Rezé')!.links).toEqual(['Clients / Nantes'])
    await S.dropProject('Clients / Rezé')
    expect(P('Clients / Nantes')!.links).toEqual([])
    await S.addProject('Clients / Rezé')
    await S.loadProjects(true)
    expect(P('Clients / Nantes')!.links).toEqual(['Clients / Rezé'])
    await S.link('Clients / Rezé', 'Clients / Nantes', false)
    expect(P('Clients / Nantes')!.links).toEqual([])
  })
  it('fenêtre en lecture seule : rien n’est écrit', async () => {
    await S.loadProjects(false); await S.addProject('A')
    expect(await db.get('meta', S.KEY)).toBeUndefined()
  })
  it('valeur abîmée : pas de projet, pas de plantage', async () => {
    for (const bad of [null, 3, 'x', { list: null }, { list: { a: null, b: { f: 3 } }, no: { x: 'y' } }]) expect(S.cleanProjects(bad)).toEqual({ list: {}, no: {} })
  })
  it('un projet déplacé dans un autre ne compte plus à part, et revient quand il en ressort', async () => {
    await S.addProject('A'); await S.addProject('B')
    await S.renameProjects('B', 'A / B')
    expect(S.projects().map((p) => p.f)).toEqual(['A'])
    expect(projectOf('A / B / x')).toBe('A')
    await S.renameProjects('A / B', 'B')
    expect(S.projects().map((p) => p.f)).toEqual(['A', 'B'])
    expect(canBeProject('A / z')).toBe(false); expect(canBeProject('C')).toBe(true); expect(canBeProject('Modèles')).toBe(false); expect(canBeProject('Journal')).toBe(false)
  })
})

describe('fusion entre appareils', () => {
  const rec = (f: string, ft: number, ot: number, off?: boolean, links: S.ProjectRec['links'] = {}): S.ProjectRec => ({ f, ft, ...(off ? { off: true } : {}), ot, links, ids: [], it: 0 })
  it('information par information, dans n’importe quel ordre', () => {
    const a = { list: { x: rec('Neuf', 20, 5, false, { y: { on: true, t: 5 } }), y: rec('Y', 1, 1) }, no: { 'n x': 3 } }
    const b = { list: { x: rec('Vieux', 10, 9, true, { y: { on: false, t: 8 } }), z: rec('Z', 1, 1) }, no: { 'n x': 7 } }
    const m = S.mergeProjects(a, b)
    expect(m.list.x).toEqual(rec('Neuf', 20, 9, true, { y: { on: false, t: 8 } }))
    expect(Object.keys(m.list)).toEqual(['x', 'y', 'z']); expect(m.no).toEqual({ 'n x': 7 })
    expect(JSON.stringify(S.mergeProjects(b, a))).toBe(JSON.stringify(m))
    expect(JSON.stringify(S.mergeProjects(m, a))).toBe(JSON.stringify(m))
  })
  it('même heure des deux côtés : même résultat sur chaque appareil', () => {
    const a = { list: { x: rec('A', 5, 5) }, no: {} }, b = { list: { x: rec('B', 5, 5, true) }, no: {} }
    expect(S.mergeProjects(a, b)).toEqual(S.mergeProjects(b, a))
  })
})

describe('dossier renommé par un Trame qui ne connaît pas les projets', () => {
  const log = (before: string[], after: string[], t: number, l: FolderLog = {}) => record(l, before, after, t)
  it('renommé, déplacé, avec ses sous-dossiers ou par son parent', () => {
    expect(S.movedTo('Nantes', log(['Nantes', 'Nantes / Baie'], ['Mairie', 'Mairie / Baie'], 9), 1)).toBe('Mairie')
    expect(S.movedTo('Nantes', log(['Nantes', 'Autre'], ['Clients', 'Clients / Nantes', 'Autre'], 9), 1)).toBe('Clients / Nantes')
    expect(S.movedTo('Clients / Nantes', log(['Clients', 'Clients / Nantes', 'Clients / Rezé'], ['Clientèle', 'Clientèle / Nantes', 'Clientèle / Rezé'], 9), 1)).toBe('Clientèle / Nantes')
  })
  it('supprimé, ou plus ancien que notre dernier choix : pas suivi', () => {
    expect(S.movedTo('Nantes', log(['Nantes'], [], 9), 1)).toBeNull()
    expect(S.movedTo('Nantes', log(['Nantes'], ['Mairie'], 9), 9)).toBeNull()
  })
  it('deux renommages de suite : retrouvé par ses notes ; dossier vide supprimé : plus un projet', () => {
    let l = log(['A', 'A / Baie'], ['B', 'B / Baie'], 5); l = log(['B', 'B / Baie'], ['C', 'C / Baie'], 8, l)
    const s: S.ProjectStore = { list: { x: { f: 'A', ft: 1, ot: 1, links: {}, ids: [['n1', ''], ['n2', 'Baie'], ['n3', '']], it: 1 } }, no: {} }
    const notes = [{ id: 'n1', folder: 'C' }, { id: 'n2', folder: 'C / Baie' }, { id: 'n3', folder: 'Ailleurs' }]
    expect(S.followFolders(s, l, notes)).toBe(true)
    expect(s.list.x.f).toBe('C')
    S.followFolders(s, l, notes); expect(S.followFolders(s, l, notes)).toBe(false) // plus rien à écrire
    l = log(['C', 'C / Baie'], [], 12, l)
    expect(S.followFolders(s, l, notes)).toBe(false) // il contient encore des notes : il reste un projet
    expect(S.followFolders(s, l, [])).toBe(true)
    expect(s.list.x.off).toBe(true)
  })
})

class Device {
  idb = new IDBFactory(); vault = new Vault(); store = new NoteStore()
  constructor() { this.vault.kdfParams = { m: 256, t: 1, p: 1 } }
  async use() {
    await db.closeDB(); (globalThis as { indexedDB: IDBFactory }).indexedDB = this.idb
    db.setKey(this.vault.unlocked ? await dataKey(this.vault.masterCopy()) : null, this.vault.exists && !this.vault.unlocked)
    await this.read()
    return this
  }
  read = async () => S.loadProjects(true, await db.get<FolderLog>('meta', LOG_KEY).catch(() => undefined), this.store.active)
  async sync(st: Storage) {
    await this.use(); await this.store.flush()
    const r = await syncOnce(this.vault, st, { isDirty: (id: string) => this.store.isDirty(id), usedAssets: () => new Set<string>(), allowMassDeletion: () => false } as never)
    await this.store.load(); await this.read()
    return r
  }
}
describe('synchro', () => {
  it('une note rangée dans un projet pendant que l’autre appareil le renomme : elle le rejoint', () => {
    const log: FolderLog = record(record({}, [], ['Clients / Malo', 'Clients / Malo / Visites', 'Cours'], 1), ['Clients / Malo', 'Clients / Malo / Visites', 'Cours'], ['Clients / Saint-Malo', 'Clients / Saint-Malo / Visites', 'Cours'], 5)
    const inP = (f: string) => f.startsWith('Clients / Saint-Malo')
    const notes = [{ id: 'a', folder: 'Clients / Malo' }, { id: 'b', folder: 'Clients / Malo / Visites' }, { id: 'c', folder: 'Clients / Malo / Neuf' }, { id: 'd', folder: 'Cours' }, { id: 'e', folder: 'Clients / Saint-Malo' }]
    expect(S.strays(log, notes, inP)).toEqual([{ id: 'a', folder: 'Clients / Saint-Malo' }, { id: 'b', folder: 'Clients / Saint-Malo / Visites' }, { id: 'c', folder: 'Clients / Saint-Malo / Neuf' }])
    // refait depuis, ou simplement supprimé : on n’y touche pas
    expect(S.strays({ ...log, 'Clients / Malo': { t: 9 }, 'Clients / Malo / Visites': { t: 9 } }, notes, inP)).toEqual([])
    expect(S.strays({ Cours: { t: 9, del: true } }, notes, () => true)).toEqual([])
  })
  it('projets et liens faits de chaque côté : réunis, et chiffrés là-bas ; dossier renommé sur l’autre : suivi', async () => {
    const st = new MemoryStorage()
    const A = await new Device().use(); await A.vault.init(); await A.vault.create('pw'); await A.store.load()
    await A.store.setFolders(['Nantes', 'Rezé', 'Cours']); const n = A.store.create('Nantes', 'Baie', para('SRV1'))
    await A.sync(st)
    const B = await new Device().use(); await B.vault.init()
    expect(await B.vault.join(JSON.parse(fromUtf8((await st.read('coffre.json'))!)), 'pw')).toBe(true)
    await B.store.load(); await B.sync(st)
    await A.use(); await S.addProject('Nantes'); await S.addProject('Rezé')
    await A.sync(st); await B.sync(st)
    expect(S.projects().map((p) => p.f)).toEqual(['Nantes', 'Rezé'])
    // en même temps : lien sur B, nouveau projet sur A
    await S.link('Nantes', 'Rezé', true); await tick()
    await A.use(); await S.addProject('Cours')
    for (const D of [A, B, A, B]) await D.sync(st)
    for (const D of [A, B]) { await D.use(); expect(S.projects().map((p) => p.f)).toEqual(['Cours', 'Nantes', 'Rezé']); expect(P('Nantes')!.links).toEqual(['Rezé']) }
    // le même projet désigné des deux côtés à la fois n'apparaît qu'une fois, et se défait en une fois
    await A.use(); await A.store.setFolders([...A.store.folders, 'Pro']); await A.sync(st); await B.sync(st)
    await A.use(); await S.addProject('Pro'); await B.use(); await S.addProject('Pro')
    for (const D of [A, B, A, B]) await D.sync(st)
    expect(S.projects().filter((p) => p.f === 'Pro')).toHaveLength(1)
    await S.dropProject('Pro'); for (const D of [B, A]) await D.sync(st)
    expect(P('Pro')).toBeUndefined()
    // un ancien Trame renomme le dossier sans connaître les projets
    await B.use(); await B.store.move([{ id: n.id, folder: 'Mairie' }]); await B.store.setFolders(['Mairie', 'Rezé', 'Cours', 'Pro'])
    await B.sync(st); await A.sync(st)
    expect(P('Mairie')!.links).toEqual(['Rezé'])
    for (const f of await st.list()) expect(fromUtf8((await st.read(f.name))!)).not.toContain('Mairie')
  })
})

describe('reconnaître', () => {
  const N = (id: string, p: string | null, title: string, text: string) => itemOf({ id, title, doc: para(text) }, p)
  const known = [{ f: 'Nantes', name: 'Nantes', links: [] }, { f: 'Brest', name: 'Brest', links: [] }, { f: 'Lyon', name: 'Lyon', links: [] }]
  const base = [N('1', 'Nantes', 'Serveur', 'SRV1 192.168.10.5 et NAS-NANTES'), N('2', 'Brest', 'Serveur', 'SRV1 192.168.20.5')]
  it('l’adresse tranche entre deux SRV1', () => {
    const d = decide(N('x', null, '', 'SRV1 (192.168.20.5) ne répond plus'), known, indexOf(base))
    expect(d.state).toBe('sur'); expect(d.list[0].p).toBe('Brest')
  })
  it('SRV1 seul : on demande ; dans trois projets : on se tait', () => {
    expect(decide(N('x', null, '', 'SRV1 rame'), known, indexOf(base)).state).toBe('hesite')
    expect(decide(N('x', null, '', 'SRV1 rame'), known, indexOf([...base, N('3', 'Lyon', 'S', 'SRV1 192.168.30.5')])).state).toBe('rien')
  })
  it('un SRV1 sur un réseau jamais vu n’est à personne', () => {
    expect(decide(N('x', null, '', 'SRV1 en 172.16.4.2'), known, indexOf(base)).state).toBe('rien')
  })
  it('« Pas là » écarte le projet', () => {
    expect(decide(N('x', null, '', 'NAS-NANTES plein'), known, indexOf(base)).list[0].p).toBe('Nantes')
    expect(decide(N('x', null, '', 'NAS-NANTES plein'), known, indexOf(base), new Set(['Nantes'])).state).toBe('rien')
  })
  it('un mot flouté n’est ni un indice, ni dans le titre proposé', () => {
    const doc = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'code ' }, { type: 'text', text: 'SRV-SECRET', marks: [{ type: 'secret' }] }] }] } as never
    const it = itemOf({ id: 'x', title: '', doc }, null)
    expect(it.clues).toEqual([]); expect(titleFrom(it.lines.map((l) => l.s).join('\n'))).toBe('code'); expect(titleFrom(BAR)).toBe('')
  })
  it('un projet au nom composé est reconnu en entier, et « Saint » tout seul ne prouve rien', () => {
    const K = [{ f: 'Saint-Malo', name: 'Saint-Malo', links: [] }, { f: 'Brest', name: 'Brest', links: [] }]
    expect(decide(N('x', null, '', 'Passage à Saint-Malo ce matin'), K, indexOf([])).list[0]?.p).toBe('Saint-Malo')
    for (const t of ['Passage à Saint-Malo-Sud', 'Passage à Saint Nazaire', 'PC-SAINT-MALO2']) expect(decide(N('x', null, '', t), K, indexOf([])).state, t).toBe('rien')
  })
  it('le titre proposé ne répète jamais un mot de passe', () => {
    for (const [t, want] of [['mdp wifi Auray : Bonjour2026', 'mdp wifi Auray'], ['mot de passe box = Azerty!12', 'mot de passe box'], ['mdp Bonjour2026 chez Auray', 'mdp chez Auray'], ['code portail : 4512B', 'code portail'], ['Réunion : 14 h', 'Réunion : 14 h']]) expect(titleFrom(t)).toBe(want)
  })
  it('titres et mots banals', () => {
    expect(titleFrom('SRV1 redémarre tout seul depuis hier')).toBe('Redémarrages sur SRV1')
    expect(vague('test 2')).toBe(true); expect(vague('Baie de brassage')).toBe(false)
    expect(clues('VLAN10 et 8.8.8.8, SHA-256, IPV6')).toEqual([])
  })
})

describe('« Ça ressemble à un projet »', () => {
  const look = (notes: [string, string][]) => {
    const by = new Map<string, ReturnType<typeof itemOf>[]>(), all = new Set<string>()
    notes.forEach(([f, t], i) => { by.set(f, [...(by.get(f) ?? []), itemOf({ id: String(i), title: '', doc: para(t) }, null)]); const p = f.split(' / '); p.forEach((_, k) => all.add(p.slice(0, k + 1).join(' / '))) })
    const L = [...all]
    return climb(L.map((f) => ownMarks(f, by, L)).filter((x): x is Likely => !!x), by, L, () => true).map((x) => x.f).sort()
  }
  const client = (f: string, x: string, n: number): [string, string][] => [
    [f, `SRV-${x} 10.${n}.0.5`], [f, `SW-${x} 10.${n}.0.2 et SRV-${x}`],
    ...[1, 2, 3, 4].map((i): [string, string] => [f + ' / Interventions', `visite ${i} : SRV-${x} 10.${n}.0.5, SW-${x}`]),
  ]
  it('le dossier du client, pas son sous-dossier « Interventions » ; ni le dossier de tous les clients', () => {
    expect(look([...client('Boulot / Clients / Nantes', 'NANTES', 1), ...client('Boulot / Clients / Brest', 'BREST', 2), ['Boulot', 'congés']])).toEqual(['Boulot / Clients / Brest', 'Boulot / Clients / Nantes'])
  })
  it('les mêmes noms chez tout le monde (SRV1, SW1) ne réunissent pas deux clients', () => {
    const c = (f: string, n: number): [string, string][] => [[f, `SRV1 10.${n}.0.5`], ...[1, 2, 3].map((i): [string, string] => [f + ' / Interventions', `visite ${i} : SRV1 10.${n}.0.5 et SW1 10.${n}.0.2`])]
    expect(look([...c('Clients / Nantes', 1), ...c('Clients / Brest', 2)])).toEqual(['Clients / Brest', 'Clients / Nantes'])
  })
  it('peu de notes, un seul nom en commun : deux clients', () => {
    expect(look([['B / Nantes', 'SRV1 192.168.10.5, NAS-NANTES'], ['B / Nantes', 'NAS-NANTES et SRV1'], ['B / Nantes', 'SRV1, NAS-NANTES'], ['B / Brest', 'SRV1 192.168.20.5, SW-BREST'], ['B / Brest', 'SW-BREST, SRV1'], ['B / Brest', 'SW-BREST 192.168.20.2']])).toEqual(['B / Brest', 'B / Nantes'])
  })
  it('un gros client reste un projet, et un sous-dossier qui n’a rien à voir reste seul', () => {
    const big = Array.from({ length: 70 }, (_, i): [string, string] => ['Nantes / Notes', `SRV-NANTES 10.1.0.5 jour ${i}`])
    expect(look([...big, ...client('Nantes', 'NANTES', 1)])).toEqual(['Nantes'])
    expect(look([['Pro', 'congés'], ['Pro', 'paie'], ...client('Pro / Brest', 'BREST', 2)])).toEqual(['Pro / Brest'])
  })
})

describe('ranger et défaire', () => {
  const setup = async () => {
    const store = new NoteStore(); await store.load()
    const app = { store, scope: null, commitEditor() {}, afterFiling() {}, readOnly: false } as unknown as App
    await S.addProject('Nantes')
    const a = store.create(INBOX, 'truc', para('SRV1')), b = store.create('Général', 'Baie', para('x'))
    await store.flush()
    return { store, app, a, b }
  }
  it('en une fois : ni version, ni date ; défait après une fermeture, sauf ce qui a bougé depuis', async () => {
    const { store, app, a, b } = await setup(), when = store.get(a.id)!.updated
    await file(app, [{ id: a.id, folder: 'Nantes', title: 'Panne sur SRV1' }, { id: b.id, folder: 'Nantes' }])
    expect(store.get(a.id)).toMatchObject({ folder: 'Nantes', title: 'Panne sur SRV1', updated: when })
    expect(await store.versions(a.id)).toEqual([])
    await store.move([{ id: b.id, folder: 'Ailleurs' }])
    await loadUndo() // Trame rouverte
    expect(lastFiling()!.moves).toHaveLength(2)
    await undoFiling(app)
    expect(store.get(a.id)).toMatchObject({ folder: INBOX, title: 'truc' }); expect(store.get(b.id)!.folder).toBe('Ailleurs')
    expect(lastFiling()).toBeNull(); expect(await db.get('meta', UNDO_KEY)).toBeUndefined()
  })
  it('titre changé à la main depuis : gardé ; après 7 jours : plus rien à défaire', async () => {
    const { store, app, a } = await setup()
    await file(app, [{ id: a.id, folder: 'Nantes', title: 'Panne sur SRV1' }])
    store.update(a.id, { title: 'Mon titre' }); await undoFiling(app)
    expect(store.get(a.id)).toMatchObject({ folder: INBOX, title: 'Mon titre' })
    await keepUndo({ t: Date.now() - 8 * 864e5, moves: [{ id: a.id, from: 'x', to: 'y' }] })
    await loadUndo(); expect(lastFiling()).toBeNull()
  })
  it('chaque rangement se défait, pas seulement le dernier, et même après une fermeture', async () => {
    const { store, app, a, b } = await setup(), c = store.create('Général', 'Autre', para('z'))
    await S.addProject('Brest')
    await file(app, [{ id: a.id, folder: 'Nantes' }]); await file(app, [{ id: b.id, folder: 'Brest' }]); await file(app, [{ id: c.id, folder: 'Brest' }])
    await loadUndo()
    expect(filings().map((u) => u.moves[0].id)).toEqual([c.id, b.id, a.id])
    await undoFiling(app, filings()[2])
    expect([a, b, c].map((n) => store.get(n.id)!.folder)).toEqual([INBOX, 'Brest', 'Brest'])
    await undoFiling(app); await loadUndo(); await undoFiling(app)
    expect([b, c].map((n) => store.get(n.id)!.folder)).toEqual(['Général', 'Général']); expect(filings()).toEqual([])
  })
  it('une note rangée deux fois revient au départ, dans n’importe quel ordre', async () => {
    const { store, app, a } = await setup(); await S.addProject('Brest')
    await file(app, [{ id: a.id, folder: 'Nantes' }]); await file(app, [{ id: a.id, folder: 'Brest' }])
    await undoFiling(app, filings()[1]); expect(store.get(a.id)!.folder).toBe('Brest')
    await undoFiling(app); expect(store.get(a.id)!.folder).toBe('Nantes')
    await undoFiling(app); expect(store.get(a.id)!.folder).toBe(INBOX)
  })
  it('le rangement gardé par un aperçu de la 0.4.0 (un seul) se défait aussi', async () => {
    const { store, app, a } = await setup()
    await store.move([{ id: a.id, folder: 'Nantes' }])
    await db.put('meta', { t: Date.now(), moves: [{ id: a.id, from: INBOX, to: 'Nantes' }] }, UNDO_KEY)
    await loadUndo(); await undoFiling(app); expect(store.get(a.id)!.folder).toBe(INBOX)
  })
  it('sans projet, le fil décoche ce qui vient d’un autre dossier, sauf ce qui ne désigne qu’une chose', async () => {
    const { store, app, a, b } = await setup(), c = store.create(INBOX, 'à côté', para('x'))
    const L = () => [a, b, c].map((n) => ({ note: n.id, why: '', fixed: false }) as Place), m = (v: string) => motifOf(null, v, true)!
    const ip = L(); doubtFolders(app, a.id, m('192.168.1.10'), ip)
    expect(ip.map((p) => !!p.why)).toEqual([false, true, false]); expect(folderRow(ip)[0].textContent).toContain('Un endroit est dans un autre dossier')
    expect(tieOf(app, b.id, null, a.id)[0].textContent).toBe(' · Général'); expect(tieOf(app, c.id, null, a.id)).toEqual([])
    const mac = L(); doubtFolders(app, a.id, m('aa:bb:cc:dd:ee:ff'), mac); expect(mac.every((p) => !p.why)).toBe(true); expect(folderRow(mac)).toEqual([])
  })
  it('portée du fil, place d’une nouvelle note, et l’IA laisse les projets', async () => {
    expect(placeForNew({ scope: null })).toBeNull(); expect(sameScope('A', 'B')).toBe(true) // sans projet : comme avant
    const { store, b } = await setup()
    await S.addProject('Rezé'); await S.addProject('Brest'); await S.link('Nantes', 'Rezé', true)
    expect(sameScope('Nantes / x', 'Rezé')).toBe(true); expect(sameScope('Nantes', 'Brest')).toBe(false); expect(sameScope('Nantes', 'Général')).toBe(false)
    expect(placeForNew({ scope: null })).toBe(INBOX); expect(placeForNew({ scope: 'Rezé' })).toBe('Rezé')
    store.create('Nantes', 'dedans', para('y'))
    const L = candidates(store.active as Note[], null)
    expect(L.some((n) => n.folder === 'Nantes')).toBe(false)
    const i = L.findIndex((n) => n.id === b.id) + 1
    expect(parsePlan(JSON.stringify({ dossiers: ['Nantes / z'], deplacements: [{ note: i, vers: 'Nantes' }] }), L)).toMatchObject({ folders: [], moves: [] })
  })
})
