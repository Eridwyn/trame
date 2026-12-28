/** « Mes ports » (🧰 Outils réseau) : saisie, liste, synchro entre appareils et sauvegarde, sans rien perdre. */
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
import { KEY, parsePort, findPorts, mergePorts, portRows, loadPorts, savePort, deletePort, type MyPort } from '../src/tools/ports'
import { PORTS } from '../src/tools/reseau'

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
const f = (port: string, service = 'Service ' + port) => ({ port, proto: 'TCP', service, usage: '' })
const names = (l: MyPort[]) => l.map((p) => p.service).sort()

describe('saisie et liste', () => {
  it('accepte un port ou une plage, refuse le reste', () => {
    expect(['8006', ' 08006 ', '5000-5010', '5000 – 5010', '80-80', '65535'].map(parsePort)).toEqual(['8006', '8006', '5000-5010', '5000-5010', '80', '65535'])
    expect(['', '0', '65536', '10-5', 'ssh', '80,443', '-5', '1.5'].map(parsePort)).toEqual(Array(8).fill(null))
  })
  it('mêlés à la liste fournie, par numéro, et trouvés par le filtre', () => {
    const mine = [{ id: 'a', updated: 1, ...f('8006', 'Proxmox') }, { id: 'b', updated: 1, ...f('5000-5010', 'Caméras') }]
    const rows = portRows(mine)
    expect(rows).toHaveLength(PORTS.length + 2)
    const n = rows.map((r) => parseInt(r.port))
    expect(n).toEqual([...n].sort((a, b) => a - b))
    expect(portRows(mine, ' PROXMOX ').map((r) => r.mine?.id)).toEqual(['a'])
    expect(portRows([], '443').some((r) => r.service === 'HTTPS')).toBe(true)
  })
  it('réponse de Ctrl+K : numéro exact ou plage, service, sans bruit', () => {
    const mine = [{ id: 'a', updated: 1, ...f('8006', 'Proxmox') }, { id: 'b', updated: 1, ...f('5000-5010', 'Caméras') }, { id: 'c', updated: 1, ...f('4443', 'HTTPS interne') }]
    const names = (q: string) => findPorts(mine, q).map((r) => r.service)
    expect(names('3389')).toEqual(['RDP'])
    expect(names('RDP')).toEqual(['RDP'])
    expect(names('5005')).toEqual(['Caméras'])
    expect(names('camera')).toEqual(['Caméras'])
    expect(names('443/udp')).toEqual([])
    expect(names('port 443')).toEqual(['HTTPS'])
    expect(names('https')).toEqual(['HTTPS interne', 'HTTPS'])
    expect(names('sftp')).toEqual(['SSH / SFTP / SCP'])
    for (const q of ['338', 'serveur', 'client', 's', '', 'mes notes', '192.168.1.1']) expect(names(q)).toEqual([])
  })
  it('fusion : le plus récent gagne, suppressions comprises, même résultat dans les deux sens', () => {
    const p = (id: string, updated: number, extra: Partial<MyPort> = {}): MyPort => ({ id, updated, ...f('1'), ...extra })
    const a = { list: [p('c', 9), p('a', 5, { service: 'ici' }), p('b', 1), p('e', 3, { service: 'x' })] }
    const b = { list: [p('a', 3), p('b', 4, { deleted: true }), p('d', 2), p('e', 3, { service: 'y' })] }
    const m = mergePorts(a, b)
    expect(m).toEqual(mergePorts(b, a))
    expect(m.list.map((x) => x.id)).toEqual(['a', 'b', 'c', 'd', 'e'])
    expect(m.list[0].service).toBe('ici')
    expect(m.list[1].deleted).toBe(true)
    expect(mergePorts(undefined, a).list).toHaveLength(4)
  })
})

describe('dans le coffre', () => {
  it('chiffrés ; modifier remplace, supprimer retire', async () => {
    const A = await new Device().use(); await A.vault.init(); await A.vault.create('pw')
    const [p] = await savePort(f('8006', 'Proxmox'))
    expect(db.isSealed(await db.rawGet('meta', KEY))).toBe(true)
    await savePort(f('8007', 'PBS'), p)
    expect((await loadPorts()).map((x) => [x.id, x.port, x.service])).toEqual([[p.id, '8007', 'PBS']])
    expect(await deletePort((await loadPorts())[0])).toEqual([])
    expect(await loadPorts()).toEqual([])
  })
  it('ajoutés sur deux appareils en même temps : les deux restent, et la synchro se calme', async () => {
    const st = new MemoryStorage()
    const { A, B } = await pair(st)
    await A.use(); await savePort(f('8006', 'commun'))
    await A.sync(st); await B.sync(st)
    await A.use(); await savePort(f('1111', 'de A'))
    await B.use(); await savePort(f('2222', 'de B'))
    await A.sync(st); await B.sync(st); await B.sync(st); await A.sync(st)
    for (const d of [A, B]) { await d.use(); expect(names(await loadPorts())).toEqual(['commun', 'de A', 'de B']) }
    await A.sync(st); await B.sync(st)
    expect((await A.sync(st)).up).toBe(0)
    expect((await B.sync(st)).up).toBe(0)
    // supprimé ici pendant qu'un autre est ajouté là-bas : il ne revient pas
    await A.use(); await deletePort((await loadPorts()).find((p) => p.service === 'commun')!)
    await B.use(); await savePort(f('3333', 'encore B'))
    await A.sync(st); await B.sync(st); await B.sync(st); await A.sync(st)
    for (const d of [A, B]) { await d.use(); expect(names(await loadPorts())).toEqual(['de A', 'de B', 'encore B']) }
  })
  it('sauvegarde : repris dans un autre coffre, réunis avec ceux qui y sont', async () => {
    const A = await new Device().use(); await A.vault.init(); await A.vault.create('pw')
    await savePort(f('8006', 'Proxmox'))
    const b = JSON.parse(JSON.stringify(await makeBackup()))
    const B = await new Device().use(); await B.vault.init(); await B.vault.create('pw2')
    await savePort(f('9443', 'Portainer'))
    await restoreBackup(b)
    expect(names(await loadPorts())).toEqual(['Portainer', 'Proxmox'])
  })
})
