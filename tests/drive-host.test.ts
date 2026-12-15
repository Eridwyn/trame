import 'fake-indexeddb/auto'
import { describe, it, expect } from 'vitest'
import { FakeDrive } from './fake-drive'
import { DriveLinkHost, SHARE_FOLDER } from '../src/share/drive-host'
import { sealPage, openPage, makeLink, parseLink } from '../src/share/link'

describe('liens de partage sur Google Drive', () => {
  it('dépose le partage chiffré, lisible par lien seulement, puis le supprime', async () => {
    const drive = new FakeDrive()
    const host = new DriveLinkHost({ fetch: drive.fetch, auth: { token: async () => drive.token, invalidate() {} } })
    expect(host.ready()).toBe(true)
    const { data, key } = await sealPage('<p>Secret VLAN 10</p>', null)
    const src = await host.upload(data, 'Partage.trame-lien')
    expect(src.kind).toBe('drive')
    const id = (src as { id: string }).id
    const folder = [...drive.files.values()].find((f) => f.name === SHARE_FOLDER)!
    expect(drive.files.get(id)!.parents).toEqual([folder.id])
    expect(drive.anyone.has(id)).toBe(true)
    // rien de lisible sur le Drive
    expect(new TextDecoder('latin1').decode(drive.files.get(id)!.data)).not.toContain('VLAN')
    // lecture comme lire.html : clé d'API, sans jeton
    const link = parseLink('#' + makeLink('https://trame.exemple/', src, key).split('#')[1])!
    const r = await drive.fetch(`https://www.googleapis.com/drive/v3/files/${(link.src as { id: string }).id}?alt=media&key=CLE`, {})
    expect((await openPage(new Uint8Array(await r.arrayBuffer()), link.key)).html).toContain('VLAN 10')
    // un 2e partage réutilise le dossier
    await host.upload((await sealPage('x')).data, 'b')
    expect([...drive.files.values()].filter((f) => f.name === SHARE_FOLDER)).toHaveLength(1)
    // révocation
    await host.remove(src)
    expect(drive.files.has(id)).toBe(false)
    const r2 = await drive.fetch(`https://www.googleapis.com/drive/v3/files/${id}?alt=media&key=CLE`, {})
    expect(r2.status).toBe(404)
    await host.remove(src) // déjà supprimé : pas d'erreur
  })
  it('sans identifiant Google : pas prêt', () => {
    expect(new DriveLinkHost({ clientId: () => '' }).ready()).toBe(false)
  })
})
