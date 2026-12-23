/** « Changer toutes les clés » d'un gros coffre : confié au navigateur par groupes, mais toujours tout ou rien. */
import { describe, it, expect, beforeEach } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import * as db from '../src/store/db'

const rec = (i: number, size = 3 * 1048576) => ({ store: 'assets' as const, key: 'a' + i, rec: { id: 'a' + i, [db.ENC]: new Uint8Array(size).fill(i) } as unknown })
beforeEach(async () => { await db.closeDB(); (globalThis as { indexedDB: IDBFactory }).indexedDB = new IDBFactory(); db.setKey(null) })

describe('rawTransaction', () => {
  it('plusieurs groupes : tout est écrit, et l’ancien effacé', async () => {
    await db.rawTransaction([rec(99, 10)])
    await db.rawTransaction(Array.from({ length: 10 }, (_, i) => rec(i)), [{ store: 'assets', key: 'a99' }])
    expect(await db.rawKeys('assets')).toEqual(Array.from({ length: 10 }, (_, i) => 'a' + i))
  })
  it('un échec dans le dernier groupe annule aussi les premiers', async () => {
    await db.rawTransaction([rec(99, 10)])
    const puts = [...Array.from({ length: 9 }, (_, i) => rec(i)), { store: 'assets' as const, key: 'x', rec: { sansId: true } }]
    await expect(db.rawTransaction(puts, [{ store: 'assets', key: 'a99' }])).rejects.toThrow()
    expect(await db.rawKeys('assets')).toEqual(['a99'])
  })
})
