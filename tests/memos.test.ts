/** « Mes mémos » (🧰 Outils réseau) : modification, synchro entre appareils et sauvegarde, sans perdre une ligne. */
import { describe, it, expect, beforeEach } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import * as db from '../src/store/db'
import { NoteStore } from '../src/store/notes'
import { Vault } from '../src/store/vault'
import { MemoryStorage, type Storage } from '../src/sync/storage'
import { syncOnce } from '../src/sync/engine'
import { usedAssets } from '../src/store/cleanup'
import { dataKey } from '../src/crypto/keys'
import { fromUtf8 } from '../src/crypto/bytes'
import { makeBackup, restoreBackup } from '../src/store/backup'
import { KEY, applyDraft, draftOf, newDraft, newRow, mergeMemos, parseGrid, loadMemos, saveMemo, deleteMemo, type Memo } from '../src/tools/memos'
import { memoHtml } from '../src/tools/memo-ui'

beforeEach(() => localStorage.clear())

class Device {
  idb = new IDBFactory(); vault = new Vault(); store = new NoteStore()
  constructor() { this.vault.kdfParams = { m: 256, t: 1, p: 1 } }
  async use() {
    await db.closeDB(); (globalThis as { indexedDB: IDBFactory }).indexedDB = this.idb
    db.setKey(this.vault.unlocked ? await dataKey(this.vault.masterCopy()) : null, this.vault.exists && !this.vault.unlocked)
    return this
  }
  async sync(st: Storage) {
    await this.use(); await this.store.flush()
    const r = await syncOnce(this.vault, st, { isDirty: (id) => this.store.isDirty(id), usedAssets: () => usedAssets(this.store.active), allowMassDeletion: () => false })
    await this.store.load()
    return r
  }
}
async function pair(st: Storage) {
  const A = await new Device().use(); await A.vault.init(); await A.vault.create('pw'); await A.store.load()
  await A.sync(st)
  const B = await new Device().use(); await B.vault.init()
  expect(await B.vault.join(JSON.parse(fromUtf8((await st.read('coffre.json'))!)), 'pw')).toBe(true)
  await B.store.load()
  return { A, B }
}

/** Un mémo à deux colonnes. */
function memo(title: string, rows: [string, string][], now?: number): Memo {
  const d = newDraft()
  d.title = title
  d.cols = d.cols.slice(0, 2); d.cols[0].name = 'VLAN'; d.cols[1].name = 'Nom'
  d.rows = rows.map((r) => ({ ...newRow(), cells: { [d.cols[0].id]: r[0], [d.cols[1].id]: r[1] } }))
  return applyDraft(undefined, d, now)
}
const grid = (m: Memo) => { const d = draftOf(m); return d.rows.map((r) => d.cols.map((c) => r.cells[c.id] ?? '').join(' ')) }
const addRow = (m: Memo, a: string, b: string, now?: number) => {
  const d = draftOf(m)
  d.rows.push({ ...newRow(), cells: { [d.cols[0].id]: a, [d.cols[1].id]: b } })
  return applyDraft(m, d, now)
}

describe('modification', () => {
  it('ne redate que ce qui change, oublie les lignes vides, garde l’ordre', () => {
    const m = memo('Site', [['10', 'Admin'], ['', ' '], ['20', 'Compta']], 1000)
    expect(grid(m)).toEqual(['10 Admin', '20 Compta'])
    expect(applyDraft(m, draftOf(m), 5000)).toEqual(m)
    const d = draftOf(m); d.rows[1].cells[d.cols[1].id] = 'Paie'; d.rows.splice(0, 1)
    const n = applyDraft(m, d, 5000)
    expect(grid(n)).toEqual(['20 Paie'])
    expect(n.updated).toBe(1000)
    expect(n.rows.map((r) => r.updated)).toEqual([5000, 5000])
    expect(n.cols).toEqual(m.cols)
  })
  it('supprimer puis rajouter une colonne', () => {
    const m = memo('Site', [['10', 'Admin']])
    const d = draftOf(m); d.cols.splice(0, 1)
    expect(grid(applyDraft(m, d))).toEqual(['Admin'])
  })
  it('collage : tableau d’un tableur, ou simple valeur', () => {
    expect(parseGrid('10\tAdmin\r\n20\tCompta\r\n')).toEqual([['10', 'Admin'], ['20', 'Compta']])
    expect(parseGrid('Admin')).toBeNull()
    expect(parseGrid('Admin\n')).toBeNull()
  })
  it('le texte est affiché tel quel, jamais interprété', () => {
    const html = memoHtml(memo('x', [['<img src=x onerror=alert(1)>', 'a & b']]))
    expect(html).not.toContain('<img')
    expect(html).toContain('a &amp; b')
  })
})

describe('fusion', () => {
  it('même résultat dans les deux sens ; supprimé d’un côté = supprimé', () => {
    const m = memo('Site', [['10', 'Admin']], 1000)
    const a = { list: [addRow(m, '20', 'A', 2000)] }, b = { list: [addRow(m, '30', 'B', 2000)] }
    expect(mergeMemos(a, b)).toEqual(mergeMemos(b, a))
    expect(grid(mergeMemos(a, b).list[0]).sort()).toEqual(['10 Admin', '20 A', '30 B'])
    const gone = { list: [{ ...m, deleted: true, updated: 1500, title: '', cols: [], rows: [] }] }
    expect(mergeMemos(a, gone).list[0].deleted).toBe(true)
    expect(mergeMemos(gone, a)).toEqual(mergeMemos(a, gone))
  })
})

describe('dans le coffre', () => {
  it('chiffrés, et une ligne arrivée pendant la modification est gardée', async () => {
    const A = await new Device().use(); await A.vault.init(); await A.vault.create('pw')
    const m = memo('Site', [['10', 'Admin']])
    await saveMemo(m)
    expect(db.isSealed(await db.rawGet('meta', KEY))).toBe(true)
    await saveMemo(addRow(m, '20', 'synchro'))
    await saveMemo(addRow(m, '30', 'fenêtre'))
    expect(grid((await loadMemos())[0]).sort()).toEqual(['10 Admin', '20 synchro', '30 fenêtre'])
  })
  it('même mémo complété sur deux appareils : les lignes des deux restent, et la synchro se calme', async () => {
    const st = new MemoryStorage()
    const { A, B } = await pair(st)
    await A.use(); await saveMemo(memo('Site', [['10', 'Admin']]))
    await A.sync(st); await B.sync(st)
    await A.use(); await saveMemo(addRow((await loadMemos())[0], '20', 'de A'))
    await B.use(); await saveMemo(addRow((await loadMemos())[0], '30', 'de B'))
    await A.sync(st); await B.sync(st); await B.sync(st); await A.sync(st)
    for (const d of [A, B]) { await d.use(); expect(grid((await loadMemos())[0]).sort()).toEqual(['10 Admin', '20 de A', '30 de B']) }
    await A.sync(st); await B.sync(st)
    expect((await A.sync(st)).up).toBe(0)
    expect((await B.sync(st)).up).toBe(0)
    await A.use(); expect(await deleteMemo((await loadMemos())[0])).toEqual([])
    await A.sync(st); await B.sync(st); await B.use()
    expect(await loadMemos()).toEqual([])
  })
  it('sauvegarde : repris dans un autre coffre, à côté de ceux qui y sont', async () => {
    const A = await new Device().use(); await A.vault.init(); await A.vault.create('pw')
    await saveMemo(memo('Erreurs', [['0x80', 'Accès refusé']]))
    const b = JSON.parse(JSON.stringify(await makeBackup()))
    const B = await new Device().use(); await B.vault.init(); await B.vault.create('pw2')
    await saveMemo(memo('Site', [['10', 'Admin']]))
    await restoreBackup(b)
    expect((await loadMemos()).map((m) => m.title)).toEqual(['Erreurs', 'Site'])
  })
})
