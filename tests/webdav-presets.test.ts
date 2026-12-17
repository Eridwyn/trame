import { describe, it, expect } from 'vitest'
import { PRESETS, presetOf, serverOf, presetError, serverBase } from '../src/sync/webdav-presets'

const P = (id: string) => PRESETS.find((p) => p.id === id)!

describe('préréglages WebDAV', () => {
  it('construit les adresses', () => {
    expect(P('kdrive').url('123456', 'a@b.fr')).toBe('https://123456.connect.kdrive.infomaniak.com/Trame')
    expect(P('nextcloud').url('cloud.exemple.fr/', 'jean dupont')).toBe('https://cloud.exemple.fr/remote.php/dav/files/jean%20dupont/Trame')
    expect(P('owncloud').url('http://oc.lan', 'x')).toBe('http://oc.lan/remote.php/webdav/Trame')
    expect(P('leviia').url('', 'moi')).toBe('https://cloud.leviia.com/remote.php/dav/files/moi/Trame')
    expect(P('pcloud-eu').url('', 'a')).toBe('https://ewebdav.pcloud.com/Trame')
    expect(P('koofr').url('', 'a')).toBe('https://app.koofr.net/dav/Koofr/Trame')
  })
  it('reconnaît une adresse enregistrée et relit le serveur', () => {
    for (const p of PRESETS) {
      const u = p.url(p.id === 'kdrive' ? '42' : 'cloud.x.fr', 'moi')
      expect(presetOf(u)?.id).toBe(p.id)
    }
    expect(presetOf('https://192.168.1.10:5006/home/Trame')).toBeNull()
    // adresse enregistrée que le formulaire ne redonnerait pas à l'identique : jamais réécrite en silence
    for (const p of PRESETS) expect(presetOf(p.url(p.id === 'kdrive' ? '42' : 'cloud.x.fr', 'moi'), 'moi')?.id).toBe(p.id)
    expect(presetOf('https://h.fr/remote.php/dav/files/bob/Notes/Coffre', 'bob')).toBeNull()
    expect(presetOf('https://h.fr/remote.php/dav/files/bob/Trame', 'bob@mail.fr')).toBeNull()
    expect(presetOf('https://h.fr/remote.php/dav/files/bob/Trame', 'bob')?.id).toBe('nextcloud')
    expect(serverOf(P('kdrive'), P('kdrive').url('987', ''))).toBe('987')
    expect(serverOf(P('nextcloud'), P('nextcloud').url('cloud.x.fr', 'u'))).toBe('cloud.x.fr')
  })
  it('vérifie les champs', () => {
    expect(presetError(P('kdrive'), 'abc', 'a')).toMatch(/chiffres/)
    expect(presetError(P('kdrive'), '12', '')).toMatch(/e-mail/)
    expect(presetError(P('nextcloud'), '', 'u')).toMatch(/serveur/)
    expect(presetError(P('koofr'), '', 'a@b.fr')).toBeNull()
    expect(serverBase(' x.fr/ ')).toBe('https://x.fr')
  })
})
