/**
 * Essai croisé de la synchro (0.3.22) : tout ce qu'on peut changer sur un appareil × tout ce qu'on peut changer sur
 * l'autre avant la synchro, dans les deux sens (qui a changé en dernier, qui synchronise en premier).
 *
 * Il échoue dès qu'un changement n'est plus VISIBLE sur l'un des appareils, même s'il reste dans les versions : c'est ce
 * que ne regardait pas l'essai au hasard (sync-aleatoire.test.ts), qui ne change que le texte et accepte les versions.
 * La même chose changée des deux côtés est à part (`règle`) : la plus récente reste.
 *
 * Nouveau champ d'une note ou nouveau réglage synchronisé : l'ajouter ici, sinon « rien n'est oublié » échoue.
 */
import { describe, it, expect, beforeEach } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { IDBFactory } from 'fake-indexeddb'
import * as db from '../src/store/db'
import { NoteStore } from '../src/store/notes'
import { Vault } from '../src/store/vault'
import { MemoryStorage } from '../src/sync/storage'
import { syncOnce } from '../src/sync/engine'
import { TREE_KEYS } from '../src/sync/settings'
import { usedAssets } from '../src/store/cleanup'
import { dataKey } from '../src/crypto/keys'
import { fromUtf8 } from '../src/crypto/bytes'
import type { Note } from '../src/model'

const para = (t: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }] }) as never
const text = (n: { doc: unknown } | undefined) => JSON.stringify(n?.doc ?? '')
const tick = () => new Promise((r) => setTimeout(r, 3))
beforeEach(() => { localStorage.clear() })

class Device {
  idb = new IDBFactory(); vault = new Vault(); store = new NoteStore()
  constructor(readonly name: string) { this.vault.kdfParams = { m: 256, t: 1, p: 1 } }
  async use() {
    await db.closeDB(); (globalThis as { indexedDB: IDBFactory }).indexedDB = this.idb
    db.setKey(this.vault.unlocked ? await dataKey(this.vault.masterCopy()) : null, this.vault.exists && !this.vault.unlocked)
    return this
  }
  async sync(st: MemoryStorage) {
    await this.use(); await this.store.flush()
    const r = await syncOnce(this.vault, st, { isDirty: (id) => this.store.isDirty(id), usedAssets: () => usedAssets(this.store.active), allowMassDeletion: () => true })
    await this.store.load()
    return r
  }
}
async function pair(st: MemoryStorage) {
  const A = await new Device('A').use(); await A.vault.init(); await A.vault.create('pw'); await A.store.load(); await A.sync(st)
  const B = await new Device('B').use(); await B.vault.init()
  expect(await B.vault.join(JSON.parse(fromUtf8((await st.read('coffre.json'))!)), 'pw')).toBe(true)
  await B.store.load(); await B.sync(st)
  return [A, B] as const
}
/** Synchronise jusqu'au calme, en commençant par `first`. */
async function settle(st: MemoryStorage, first: Device, second: Device) {
  for (let i = 0; i < 6; i++) {
    let n = 0
    for (const D of [first, second]) { const r = await D.sync(st); n += r.up + r.down + r.deleted + r.postponed }
    if (!n) return
  }
  throw new Error('la synchro ne se calme pas')
}

// ------------------------------------------------------------------ une note
/** `what` : la chose changée ; deux actions sur la même chose s'opposent. `who` rend le changement reconnaissable. */
interface NoteAct { name: string; what: string; start?: Partial<Note>; run(s: NoteStore, id: string, who: string): unknown; seen(n: Note, who: string): boolean }
const NOTE: NoteAct[] = [
  { name: 'titre', what: 'title', run: (s, id, w) => s.update(id, { title: 'titre ' + w }), seen: (n, w) => n.title === 'titre ' + w },
  { name: 'texte', what: 'doc', run: (s, id, w) => s.update(id, { doc: para('texte ' + w) }), seen: (n, w) => text(n).includes('texte ' + w) },
  { name: 'dossier', what: 'folder', run: (s, id, w) => s.update(id, { folder: 'D' + w }), seen: (n, w) => n.folder === 'D' + w },
  { name: 'dossier (glissée)', what: 'folder', run: (s, id, w) => s.move([{ id, folder: 'M' + w }]), seen: (n, w) => n.folder === 'M' + w },
  // le titre proposé cède toujours à celui que la personne a tapé en face
  { name: 'rangée dans un projet', what: 'folder', run: (s, id, w) => s.move([{ id, folder: 'R' + w, title: 'proposé' }]), seen: (n, w) => n.folder === 'R' + w },
  { name: 'épingle', what: 'pinned', run: (s, id) => s.update(id, { pinned: true }), seen: (n) => n.pinned },
  { name: 'épingle retirée', what: 'pinned', start: { pinned: true }, run: (s, id) => s.update(id, { pinned: false }), seen: (n) => !n.pinned },
  { name: 'corbeille', what: 'trashed', run: (s, id) => s.update(id, { trashed: 1000 }), seen: (n) => !!n.trashed },
  { name: 'sortie de la corbeille', what: 'trashed', start: { trashed: 500 }, run: (s, id) => s.update(id, { trashed: undefined }), seen: (n) => !n.trashed },
  { name: 'modèle : dossier d’arrivée', what: 'tplFolder', run: (s, id, w) => s.update(id, { tplFolder: 'T' + w }), seen: (n, w) => n.tplFolder === 'T' + w },
  { name: 'modèle : titre des notes', what: 'tplTitle', run: (s, id, w) => s.update(id, { tplTitle: 'TP ' + w }), seen: (n, w) => n.tplTitle === 'TP ' + w },
  { name: 'réimport', what: 'import', run: (s, id, w) => s.update(id, { origin: 'dossier:' + w, parts: [w], imported: 1, legacyId: 'x' }), seen: (n, w) => n.origin === 'dossier:' + w },
]

describe('une note changée sur deux appareils avant la synchro', () => {
  for (const first of ['A', 'B']) it(`${first} synchronise en premier : chaque changement reste visible`, { timeout: 60_000 }, async () => {
    const st = new MemoryStorage(), [A, B] = await pair(st)
    const cases: { id: string; a: NoteAct; b: NoteAct; last: string }[] = []
    await A.use()
    for (const a of NOTE) for (const b of NOTE) for (const last of ['A', 'B']) {
      // épingler ce qui l'est déjà n'est pas un changement : pas de cas « opposé » possible
      if (a.what === 'pinned' && b.what === 'pinned' && a !== b) continue
      const n = A.store.create('Général', 'avant', para('avant'))
      A.store.update(n.id, { ...a.start, ...b.start })
      cases.push({ id: n.id, a, b, last })
    }
    await A.store.flush(); await settle(st, A, B)
    // les deux appareils travaillent chacun de leur côté ; `last` : celui qui change la note en dernier
    for (const [D, late] of [[A, false], [B, false], [A, true], [B, true]] as const) {
      await tick(); await D.use()
      for (const c of cases) if ((c.last === D.name) === late) await (D === A ? c.a : c.b).run(D.store, c.id, D.name)
      await D.store.flush()
    }
    const order = first === 'A' ? [A, B] as const : [B, A] as const
    await settle(st, ...order)
    const lost: string[] = []
    for (const D of [A, B]) {
      await D.use()
      for (const c of cases) {
        const n = D.store.get(c.id)
        const label = `${D.name} : « ${c.a.name} » sur A, « ${c.b.name} » sur B (${c.last} en dernier)`
        if (!n) { lost.push(label + ' : note disparue'); continue }
        if (c.a.what !== c.b.what) {
          if (!c.a.seen(n, 'A')) lost.push(label + ' : A perdu')
          if (!c.b.seen(n, 'B')) lost.push(label + ' : B perdu')
        } else if (!(c.last === 'A' ? c.a.seen(n, 'A') : c.b.seen(n, 'B'))) lost.push(label + ' : le plus récent devait rester')
        else if (c.a.what === 'title' || c.a.what === 'doc') {
          const loser = c.last === 'A' ? 'B' : 'A', a = c.a.what === 'title' ? 'titre ' : 'texte '
          if (!(await D.store.versions(c.id)).some((v) => (v.title + text(v)).includes(a + loser))) lost.push(label + ' : le perdant devait rejoindre les versions')
        }
      }
    }
    expect(lost).toEqual([])
  })

  it('supprimée pour de bon d’un côté, changée de l’autre : la note reste (règle)', async () => {
    const st = new MemoryStorage(), [A, B] = await pair(st)
    await A.use()
    const ids = NOTE.map((a) => { const n = A.store.create('Général', 'avant', para('avant')); if (a.start) A.store.update(n.id, a.start); return n.id })
    await A.store.flush(); await settle(st, A, B)
    await A.use(); for (const id of ids) await A.store.purge(id)
    await B.use(); for (const [i, a] of NOTE.entries()) await a.run(B.store, ids[i], 'B')
    await settle(st, A, B)
    for (const D of [A, B]) for (const [i, a] of NOTE.entries()) expect(D.store.get(ids[i]) && a.seen(D.store.get(ids[i])!, 'B'), `${D.name} ${a.name}`).toBe(true)
  })

  it('changement reçu pendant qu’on change autre chose dans la même note : les deux restent', async () => {
    const st = new MemoryStorage(), [A, B] = await pair(st)
    await A.use()
    const cases = NOTE.flatMap((a) => NOTE.filter((b) => b.what !== a.what && !(a.what === 'title' && b.name === 'rangée dans un projet')).map((b) => { const n = A.store.create('Général', 'avant', para('avant')); A.store.update(n.id, { ...a.start, ...b.start }); return { id: n.id, a, b } }))
    await A.store.flush(); await settle(st, A, B)
    await A.use(); for (const c of cases) await c.a.run(A.store, c.id, 'A')
    await A.sync(st)
    // B : la synchro a rangé la note dans la base, l'écran n'est pas encore rafraîchi quand on y touche
    await B.use()
    await syncOnce(B.vault, st, { isDirty: () => false, usedAssets: () => usedAssets(B.store.active), allowMassDeletion: () => true })
    for (const c of cases) await c.b.run(B.store, c.id, 'B')
    await B.store.flush()
    const lost: string[] = []
    const look = (D: Device, when: string) => { for (const c of cases) { const n = D.store.get(c.id)!; if (!c.a.seen(n, 'A')) lost.push(`${when} : ${c.a.name} perdu (${c.b.name})`); if (!c.b.seen(n, 'B')) lost.push(`${when} : ${c.b.name} perdu (${c.a.name})`) } }
    look(B, 'mémoire de B')
    await settle(st, B, A)
    for (const D of [A, B]) look(D, D.name)
    expect(lost).toEqual([])
  })
})

// ------------------------------------------------------------------ les dossiers
describe('dossiers changés sur deux appareils avant la synchro', () => {
  const acts: { name: string; run(s: NoteStore, d: string, who: string): Promise<unknown>; seen(s: NoteStore, d: string, who: string): boolean }[] = [
    { name: 'nouveau dossier', run: (s, d, w) => s.setFolders([...s.folders, d + ' neuf ' + w]), seen: (s, d, w) => s.folders.includes(d + ' neuf ' + w) },
    { name: 'sous-dossier', run: (s, d, w) => s.setFolders([...s.folders, d + ' / ' + w]), seen: (s, d, w) => s.folders.includes(d + ' / ' + w) },
    { name: 'dossier vide supprimé', run: (s, d) => s.setFolders(s.folders.filter((x) => x !== d + ' vide')), seen: (s, d) => !s.folders.includes(d + ' vide') },
    { name: 'dossier renommé', run: async (s, d) => { await s.move([...s.notes.values()].filter((n) => n.folder === d).map((n) => ({ id: n.id, folder: d + ' bis' }))); await s.setFolders(s.folders.map((x) => (x === d ? d + ' bis' : x))) },
      seen: (s, d) => s.folders.includes(d + ' bis') && !s.folders.includes(d) && !!s.active.find((n) => n.title.startsWith('dans ' + d + '.') && n.folder === d + ' bis') },
    { name: 'note écrite dedans', run: async (s, d, w) => { s.create(d, `écrite ${d} ${w}`, para('x')) }, seen: (s, d, w) => s.active.some((n) => n.title === `écrite ${d} ${w}`) },
    { name: 'texte d’une note du dossier', run: async (s, d, w) => s.update(s.active.find((n) => n.title.startsWith('dans ' + d + '.'))!.id, { doc: para('tapé ' + w) }), seen: (s, d, w) => s.active.some((n) => n.title.startsWith('dans ' + d + '.') && text(n).includes('tapé ' + w)) },
  ]
  for (const first of ['A', 'B']) it(`${first} synchronise en premier`, { timeout: 60_000 }, async () => {
    const st = new MemoryStorage(), [A, B] = await pair(st)
    const cases = acts.flatMap((a, i) => acts.flatMap((b, j) => (i === j ? [] : [{ a, b, d: `P${i}${j}` }])))
    await A.use()
    await A.store.setFolders([...A.store.folders, ...cases.flatMap((c) => [c.d, c.d + ' vide'])])
    for (const c of cases) A.store.create(c.d, `dans ${c.d}.`, para('avant'))
    await A.store.flush(); await settle(st, A, B)
    for (const D of [A, B]) { await tick(); await D.use(); for (const c of cases) await (D === A ? c.a : c.b).run(D.store, c.d, D.name); await D.store.flush() }
    await settle(st, ...(first === 'A' ? [A, B] as const : [B, A] as const))
    const lost: string[] = []
    for (const D of [A, B]) for (const c of cases) {
      if (!c.a.seen(D.store, c.d, 'A')) lost.push(`${D.name} : « ${c.a.name} » perdu (« ${c.b.name} » en face)`)
      if (!c.b.seen(D.store, c.d, 'B')) lost.push(`${D.name} : « ${c.b.name} » perdu (« ${c.a.name} » en face)`)
    }
    expect(lost).toEqual([])
  })
})

// ------------------------------------------------------------------ les réglages
type Any = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
interface SetAct { name: string; what: string; run(v: Any, who: string, now: number): void; seen(v: Any, who: string): boolean }
const item = (v: Any, id: string) => v.list.find((x: Any) => x.id === id)
/** champ d'un élément : modifié avec sa nouvelle heure, comme le fait l'appli */
const field = (name: string, id: string, k: string): SetAct => ({ name, what: `${id}.${k}`, run: (v, w, now) => { Object.assign(item(v, id), { [k]: w, updated: now }) }, seen: (v, w) => item(v, id)?.[k] === w })
const added = (name: string, make: (w: string, now: number) => Any): SetAct => ({ name, what: 'neuf', run: (v, w, now) => { v.list.push(make('neuf' + w, now)) }, seen: (v, w) => !!item(v, 'neuf' + w) })
const gone = (name: string, id: string): SetAct => ({ name, what: id, run: (v, _w, now) => { Object.assign(item(v, id), { deleted: true, updated: now }) }, seen: (v) => !!item(v, id)?.deleted })
const at = (name: string, path: string[]): SetAct => ({ name, what: path.join('.'), run: (v, w, now) => { let o = v; for (const k of path.slice(0, -1)) o = o[k]; o[path.at(-1)!] = w; v.t = now }, seen: (v, w) => { let o: unknown = v; for (const k of path) o = (o as Any)?.[k]; return o === w } })
const word = (name: string, path: string[], out?: string): SetAct => ({ name, what: name, run: (v, w, now) => { let o = v; for (const k of path.slice(0, -1)) o = o[k]; const k = path.at(-1)!; o[k] = out ? o[k].filter((x: string) => x !== out) : [...o[k], 'neuf' + w]; v.t = now },
  seen: (v, w) => { let o: Any = v; for (const k of path) o = o[k]; return out ? !o.includes(out) : o.includes('neuf' + w) } })

const row = (id: string, at_: number, cells: Any, updated = 1) => ({ id, updated, at: at_, cells })
const SETTINGS: Record<string, { start: Any | Any[]; acts: SetAct[]; list?: true }> = {
  templates: { start: { list: [{ id: 'a', name: 'n', body: 'b', updated: 1 }, { id: 'z', name: 'n', body: 'b', updated: 1 }] }, acts: [field('nom', 'a', 'name'), field('commande', 'a', 'body'), added('ajout', (id, updated) => ({ id, name: 'x', body: 'y', updated })), gone('suppression', 'z')] },
  ports: { start: { list: [{ id: 'a', port: '1', proto: 'TCP', service: 's', usage: 'u', updated: 1 }, { id: 'z', port: '2', proto: 'TCP', service: 's', usage: 'u', updated: 1 }] },
    acts: [...['port', 'proto', 'service', 'usage'].map((k) => field(k, 'a', k)), added('ajout', (id, updated) => ({ id, port: '3', proto: 'UDP', service: '', usage: '', updated })), gone('suppression', 'z')] },
  memos: { start: { list: [{ id: 'a', updated: 1, title: 't', cols: [{ id: 'c1', updated: 1, at: 1, name: 'x' }, { id: 'c2', updated: 1, at: 2, name: 'y' }], rows: [row('r1', 1, { c1: '1', c2: '2' }), row('r2', 2, { c1: '3' })] }, { id: 'z', updated: 1, title: 'z', cols: [], rows: [] }] }, acts: [
    field('titre', 'a', 'title'), gone('suppression', 'z'), added('ajout', (id, updated) => ({ id, updated, title: 'x', cols: [], rows: [] })),
    ...['c1', 'c2'].map((c): SetAct => ({ name: 'case ' + c, what: 'case ' + c, run: (v, w, now) => { const r = item(v, 'a').rows[0]; r.cells[c] = w; r.updated = now }, seen: (v, w) => item(v, 'a').rows.find((r: Any) => r.id === 'r1').cells[c] === w })),
    { name: 'colonne', what: 'colonne', run: (v, w, now) => { Object.assign(item(v, 'a').cols[0], { name: w, updated: now }) }, seen: (v, w) => item(v, 'a').cols.some((c: Any) => c.name === w) },
    { name: 'ligne ajoutée', what: 'neuf', run: (v, w, now) => { item(v, 'a').rows.push(row('r' + w, 3, { c1: w }, now)) }, seen: (v, w) => item(v, 'a').rows.some((r: Any) => r.id === 'r' + w) },
    { name: 'ligne supprimée', what: 'r2', run: (v, _w, now) => { Object.assign(item(v, 'a').rows[1], { deleted: true, updated: now }) }, seen: (v) => !!item(v, 'a').rows.find((r: Any) => r.id === 'r2').deleted }] },
  modules: { start: { profile: 'perso', on: ['ia', 'commandes', 'graphe'], known: ['ia', 'commandes', 'graphe'], t: 1 }, acts: [word('module activé', ['on']), word('module coupé', ['on'], 'ia'), word('autre module coupé', ['on'], 'graphe')] },
  graphe: { start: { s: { depth: 2, search: '', folders: ['F'], groups: [{ value: 'g', color: '#111111' }] }, views: [{ name: 'v', s: { depth: 1 } }], panel: false, t: 1 }, acts: [
    at('profondeur', ['s', 'depth']), at('force', ['s', 'force']), at('panneau', ['panel']), word('dossier filtré', ['s', 'folders']), word('dossier retiré', ['s', 'folders'], 'F'),
    { name: 'couleur d’un groupe', what: 'couleur', run: (v, w, now) => { v.s.groups[0].color = w; v.t = now }, seen: (v, w) => v.s.groups.some((g: Any) => g.color === w) },
    { name: 'groupe ajouté', what: 'neuf', run: (v, w, now) => { v.s.groups.push({ value: w, color: '#222222' }); v.t = now }, seen: (v, w) => v.s.groups.some((g: Any) => g.value === w) },
    { name: 'vue enregistrée', what: 'neuf', run: (v, w, now) => { v.views.push({ name: w, s: { depth: 3 } }); v.t = now }, seen: (v, w) => v.views.some((x: Any) => x.name === w) },
    { name: 'vue supprimée', what: 'v', run: (v, _w, now) => { v.views = v.views.filter((x: Any) => x.name !== 'v'); v.t = now }, seen: (v) => !v.views.some((x: Any) => x.name === 'v') }] },
  ai: { start: { provider: 'claude', key: {}, model: {}, t: 1 }, acts: [at('fournisseur', ['provider']), at('clé Claude', ['key', 'claude']), at('clé OpenAI', ['key', 'openai']), at('modèle Claude', ['model', 'claude']), at('modèle Ollama', ['model', 'ollama']), at('adresse Ollama', ['ollamaUrl'])] },
  // une seule case : seul « le plus récent reste » se vérifie
  flou: { start: { ask: false, t: 1 }, acts: [at('redemander', ['ask'])] },
  projets: { start: { list: { p: { f: 'P', ft: 1, ot: 1, links: {}, ids: [], it: 0 }, q: { f: 'Q', ft: 1, ot: 1, links: {}, ids: [], it: 0 }, r: { f: 'R', ft: 1, ot: 1, links: {}, ids: [], it: 0 } }, no: {} }, acts: [
    { name: 'dossier renommé', what: 'f', run: (v, w, now) => { Object.assign(v.list.p, { f: 'P' + w, ft: now }) }, seen: (v, w) => v.list.p.f === 'P' + w },
    { name: 'projet défait', what: 'off', run: (v, _w, now) => { Object.assign(v.list.p, { off: true, ot: now }) }, seen: (v) => !!v.list.p.off },
    { name: 'nouveau projet', what: 'neuf', run: (v, w, now) => { v.list['n' + w] = { f: 'N' + w, ft: now, ot: now, links: {}, ids: [], it: 0 } }, seen: (v, w) => !!v.list['n' + w] },
    ...['q', 'r'].map((o): SetAct => ({ name: 'lié à ' + o, what: 'lien ' + o, run: (v, _w, now) => { v.list.p.links[o] = { on: true, t: now } }, seen: (v) => !!v.list.p.links[o]?.on })),
    { name: '« Pas là »', what: 'neuf', run: (v, w, now) => { v.no['note' + w] = now }, seen: (v, w) => !!v.no['note' + w] }] },
  partages: { start: { list: ['a', 'z'].map((id) => ({ id, title: 't', notes: 1, host: 'p2p', url: 'u', created: 1, expires: null, updated: 1, p2p: { secret: 's', share: 'x' } })) }, acts: [
    field('titre', 'a', 'title'), field('durée', 'a', 'expires'), added('ajout', (id, updated) => ({ id, title: 'x', updated })),
    { name: 'révocation', what: 'revoque', run: (v, _w, now) => { Object.assign(item(v, 'a'), { removed: now, updated: now }) }, seen: (v) => !!item(v, 'a').removed }] },
  ...Object.fromEntries(['ink:inkIcons', 'ink:inkLib'].map((k) => [k, { list: true as const, start: [{ id: 'a', name: 'n', src: 's' }, { id: 'z', name: 'n', src: 's' }], acts: [
    { name: 'nom', what: 'nom', run: (v: Any, w: string) => { v.list[0].name = w }, seen: (v: Any, w: string) => item(v, 'a')?.name === w },
    { name: 'ajout', what: 'neuf', run: (v: Any, w: string) => { v.list.push({ id: 'n' + w, name: 'x', src: 'y' }) }, seen: (v: Any, w: string) => !!item(v, 'n' + w) },
    { name: 'suppression', what: 'z', run: (v: Any) => { v.list = v.list.filter((x: Any) => x.id !== 'z') }, seen: (v: Any) => !item(v, 'z') }] }])),
}

describe('réglages du coffre changés sur deux appareils avant la synchro', () => {
  for (const [key, { start, acts, list }] of Object.entries(SETTINGS)) it(`${key} : chaque changement reste visible`, { timeout: 60_000 }, async () => {
    const st = new MemoryStorage(), [A, B] = await pair(st)
    const lost: string[] = []
    let t = 10
    const read = async () => { const v = structuredClone(await db.get('meta', key)); return (list ? { list: v } : v) as Any }
    const write = (v: Any) => db.put('meta', list ? v.list : v, key)
    // l'ajout des deux côtés est aussi essayé (deux éléments différents)
    for (const a of acts) for (const b of acts) for (const last of ['A', 'B']) {
      const same = a.what === b.what && a.what !== 'neuf'
      await A.use(); const s = structuredClone(list ? { list: start } : start) as Any; s.t = ++t; await write(s); await settle(st, A, B)
      const now = { A: last === 'A' ? 1e6 + t + 1 : 1e6 + t, B: last === 'A' ? 1e6 + t : 1e6 + t + 1 }; t += 2
      for (const [D, act] of [[A, a], [B, b]] as const) { await D.use(); const v = await read(); act.run(v, D.name, now[D.name as 'A']); await write(v) }
      await settle(st, ...(t % 2 ? [A, B] as const : [B, A] as const))
      for (const D of [A, B]) {
        await D.use(); const v = await read()
        const label = `${D.name} : « ${a.name} » sur A, « ${b.name} » sur B (${last} en dernier)`
        if (same) { if (!list && !(last === 'A' ? a.seen(v, 'A') : b.seen(v, 'B'))) lost.push(label + ' : le plus récent devait rester') }
        else { if (!a.seen(v, 'A')) lost.push(label + ' : A perdu'); if (!b.seen(v, 'B')) lost.push(label + ' : B perdu') }
      }
    }
    expect(lost).toEqual([])
  })
})

describe('rien n’est oublié', () => {
  it('chaque champ d’une note est essayé', () => {
    const src = /export interface Note \{([\s\S]*?)\n\}/.exec(readFileSync('src/model.ts', 'utf8'))![1].replace(/\/\*[\s\S]*?\*\//g, '')
    const fields = [...src.matchAll(/^\s+(\w+)\??:/gm)].map((m) => m[1])
    const tried = new Set([...NOTE.map((a) => a.what), 'origin', 'parts', 'imported', 'legacyId', /* jamais changés à la main */ 'id', 'created', 'updated', 'moved'])
    expect(fields.length).toBeGreaterThan(8)
    expect(fields.filter((f) => !tried.has(f))).toEqual([])
  })
  it('chaque réglage rangé dans le coffre est essayé', () => {
    const files = (d: string): string[] => readdirSync(d).flatMap((f) => { const p = d + '/' + f; return statSync(p).isDirectory() ? files(p) : /\.ts$/.test(f) ? [p] : [] })
    const keys = files('src').filter((f) => /db\.put\('meta'/.test(readFileSync(f, 'utf8'))).flatMap((f) => [...readFileSync(f, 'utf8').matchAll(/^export const KEY = '([^']+)'/gm)].map((m) => m[1]))
    expect(keys.length).toBeGreaterThan(6)
    expect([...keys, ...TREE_KEYS].filter((k) => !SETTINGS[k])).toEqual([])
  })
})
