import { describe, it, expect } from 'vitest'
import { putServed, getServed, getServedInfo, getSealed, listServed, delServed, type ServedRec } from '../src/share/p2p/served'

const rec = (share: string, n: number): ServedRec => ({ share, host: 'h', secret: 's', auth: new Uint8Array(32), sealed: new Uint8Array(n).fill(7), expires: null, v: 1, live: true })

describe('partages servis : version complète rangée à part (audit 0.3.8)', () => {
  it('la liste ne contient que les petites données ; la version complète se lit à part', async () => {
    await putServed(rec('aa01', 1000))
    await putServed(rec('aa02', 2000))
    const list = await listServed()
    expect(list.map((r) => r.share).sort()).toEqual(['aa01', 'aa02'])
    expect(list.every((r) => r.sealed === null)).toBe(true)
    expect((await getServedInfo('aa02'))?.sealed).toBeNull()
    expect((await getSealed('aa02'))?.length).toBe(2000)
    expect((await getServed('aa01'))?.sealed?.length).toBe(1000)
    await delServed('aa01')
    expect(await getServed('aa01')).toBeUndefined()
    expect(await getSealed('aa01')).toBeNull()
    await delServed('aa02')
  })
  it('ancien enregistrement (version complète dedans) : lu, puis déplacé à la première liste', async () => {
    // écrit comme le faisait la 0.3.8 : tout dans un seul enregistrement
    const db = await new Promise<IDBDatabase>((res, rej) => { const r = indexedDB.open('trame-partage', 1); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error) })
    await new Promise<void>((res, rej) => { const t = db.transaction('servis', 'readwrite'); t.objectStore('servis').put(rec('bb01', 500), 'bb01'); t.oncomplete = () => res(); t.onerror = () => rej(t.error) })
    expect((await getSealed('bb01'))?.length).toBe(500)
    const list = await listServed()
    expect(list.find((r) => r.share === 'bb01')?.sealed).toBeNull()
    const raw = await new Promise<ServedRec>((res) => { const q = db.transaction('servis').objectStore('servis').get('bb01'); q.onsuccess = () => res(q.result) })
    expect(raw.sealed).toBeNull()
    expect((await getSealed('bb01'))?.length).toBe(500)
    await delServed('bb01')
  })
})
