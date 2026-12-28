import 'fake-indexeddb/auto'
import { describe, it, expect } from 'vitest'
import { FakeDrive } from './fake-drive'
import { DriveLinkHost } from '../src/share/drive-host'
import { sealPage, openPage } from '../src/share/link'
import { addLink, loadLinks, revoke } from '../src/share/links'
import { maintainFileLinks, fileSig } from '../src/share/file-live'
import type { Note } from '../src/model'

const note = (id: string, text: string, updated: number): Note => ({
  id, title: 'Note ' + id, folder: 'Général', tags: [], pinned: false, created: 1, updated,
  doc: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] },
} as unknown as Note)

const read = async (drive: FakeDrive, id: string, key: string) => {
  const r = await drive.fetch(`https://www.googleapis.com/drive/v3/files/${id}?alt=media&key=CLE`, {})
  return openPage(new Uint8Array(await r.arrayBuffer()), key)
}

describe('liens Drive « toujours à jour » et PDF', () => {
  it('PDF autorisé ou non : rangé dans le contenu chiffré ; anciens liens : autorisé', async () => {
    expect((await openPage(...(await sealPage('x', null, false).then((s) => [s.data, s.key] as const)))).pdf).toBe(false)
    expect((await openPage(...(await sealPage('x', null, true).then((s) => [s.data, s.key] as const)))).pdf).toBe(true)
  })
  it('même clé réutilisée : même lien, contenu refait', async () => {
    const a = await sealPage('<p>un</p>')
    const b = await sealPage('<p>deux</p>', null, true, a.key)
    expect(b.key).toBe(a.key)
    expect((await openPage(b.data, a.key)).html).toBe('<p>deux</p>')
  })
  it('une note modifiée est redéposée sur le Drive, au même lien ; révoqué : plus rien', async () => {
    const drive = new FakeDrive()
    const host = new DriveLinkHost({ fetch: drive.fetch, auth: { token: async () => drive.token, invalidate() {} } })
    let n = note('a', 'Version 1 VLAN', 100)
    const sealed = await sealPage('<p>Version 1 VLAN</p>', null, true)
    const src = await host.upload(sealed.data, 'x.trame-lien')
    const id = (src as { id: string }).id
    const l = await addLink({ title: 'Partage', notes: 1, host: 'drive', src, url: 'u', expires: null, file: { key: sealed.key, live: true, pdf: true, noteIds: ['a'], sig: await fileSig([n], 'Partage', null, true) } })
    const get = (i: string) => (i === 'a' ? n : undefined)
    // rien n'a changé : pas de dépôt
    const calls = drive.calls.length
    await maintainFileLinks(get, [host], { now: true })
    expect(drive.calls.length).toBe(calls)
    // modification : redéposé, lisible avec la même clé
    n = note('a', 'Version 2 OSPF', 200)
    await maintainFileLinks(get, [host], { now: true })
    expect((await read(drive, id, sealed.key)).html).toContain('Version 2 OSPF')
    expect(new TextDecoder('latin1').decode(drive.files.get(id)!.data)).not.toContain('OSPF')
    expect((await loadLinks()).list.find((x) => x.id === l.id)!.file!.sig).toBe(await fileSig([n], 'Partage', null, true))
    // deuxième modif aussitôt : attend l'intervalle (relance prévue)
    n = note('a', 'Version 3', 300)
    const due = await maintainFileLinks(get, [host])
    expect(due).toBeGreaterThan(0)
    expect((await read(drive, id, sealed.key)).html).not.toContain('Version 3')
    // révoqué : fichier supprimé, plus jamais redéposé
    await revoke(l.id, [host])
    n = note('a', 'Version 4', 400)
    await maintainFileLinks(get, [host], { now: true })
    expect(drive.files.has(id)).toBe(false)
  })
  it('toutes les notes à la corbeille : le contenu est retiré, et revient si on restaure', async () => {
    const drive = new FakeDrive()
    const host = new DriveLinkHost({ fetch: drive.fetch, auth: { token: async () => drive.token, invalidate() {} } })
    const N = new Map([['c', note('c', 'Secret C', 1)], ['d', note('d', 'Secret D', 1)]])
    const get = (i: string) => N.get(i)
    const sealed = await sealPage('<p>Secret C Secret D</p>')
    const src = await host.upload(sealed.data, 'z')
    const l = await addLink({ title: 'Deux notes', notes: 2, host: 'drive', src, url: 'u', expires: null, file: { key: sealed.key, live: true, pdf: true, noteIds: ['c', 'd'], sig: '' } })
    const page = async () => { await maintainFileLinks(get, [host], { now: true }); return (await read(drive, (src as { id: string }).id, sealed.key)).html }
    N.set('c', { ...N.get('c')!, trashed: 5 })
    let html = await page()
    expect(html).not.toContain('Secret C')
    expect(html).toContain('Secret D')
    N.set('d', { ...N.get('d')!, trashed: 6 })
    html = await page()
    expect(html).not.toContain('Secret')
    expect(html).toContain('a été retiré')
    const calls = drive.calls.length
    await page()
    expect(drive.calls.slice(calls).filter((c) => JSON.stringify(c).includes('PATCH')).length).toBe(0)
    N.set('d', { ...N.get('d')!, trashed: undefined })
    expect(await page()).toContain('Secret D')
    // notes inconnues ici (appareil pas encore synchronisé) : la page reste
    N.clear()
    expect(await page()).toContain('Secret D')
    await revoke(l.id, [host])
  })
  it('lien figé : jamais redéposé', async () => {
    const drive = new FakeDrive()
    const host = new DriveLinkHost({ fetch: drive.fetch, auth: { token: async () => drive.token, invalidate() {} } })
    const sealed = await sealPage('<p>figé</p>')
    const src = await host.upload(sealed.data, 'y')
    await addLink({ title: 'Figé', notes: 1, host: 'drive', src, url: 'u', expires: null, file: { key: sealed.key, live: false, pdf: true, noteIds: ['b'], sig: 'ancienne' } })
    await maintainFileLinks(() => note('b', 'changé', 999), [host], { now: true })
    expect((await read(drive, (src as { id: string }).id, sealed.key)).html).toBe('<p>figé</p>')
  })
})
