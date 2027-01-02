import { readFileSync } from 'node:fs'
import { describe, it, expect } from 'vitest'
import type { Note } from '../src/model'
import { collect, linksOf, backlinks, cleanForShare } from '../src/share/collect'
import { buildPage, noteBody, anchor, inlineDoc, noteCss, loadNoteCss } from '../src/share/render'
import { makePackage, readPackage, withNewIds, assetIds, isPackage } from '../src/share/package'
import { prepare, type Asset } from '../src/store/assets'
import { readZip } from '../src/store/zip'
import { fromUtf8 } from '../src/crypto/bytes'

const FAST = { m: 256, t: 1, p: 1 }
const link = (id: string, title: string) => ({ type: 'noteLink', attrs: { id, title } })
const note = (id: string, title: string, content: unknown[], extra: Partial<Note> = {}): Note =>
  ({ id, title, folder: 'Réseau', doc: { type: 'doc', content: content as never }, created: 1, updated: 2, pinned: false, ...extra })
const para = (...c: unknown[]) => ({ type: 'paragraph', content: c })
const txt = (text: string) => ({ type: 'text', text })

// A → B → C ; A → D (corbeille) ; E isolée
const A = note('a', 'VLAN', [para(txt('voir '), link('b', 'Trunk'), txt(' et '), link('d', 'Vieux'))])
const B = note('b', 'Trunk', [para(link('c', 'STP'))])
const C = note('c', 'STP', [para(txt('fin'))])
const D = note('d', 'Vieux', [], { trashed: 5 })
const E = note('e', 'Seule', [], { folder: 'Autre' })
const all = new Map([A, B, C, D, E].map((n) => [n.id, n]))

describe('choix des notes à partager', () => {
  it('liens [[ ]] d’une note', () => { expect(linksOf(A.doc)).toEqual(['b', 'd']) })
  it('profondeur 0, 1, tout ; jamais la corbeille', () => {
    expect(collect(all, ['a'], 0).map((n) => n.id)).toEqual(['a'])
    expect(collect(all, ['a'], 1).map((n) => n.id)).toEqual(['a', 'b'])
    expect(collect(all, ['a'], Infinity).map((n) => n.id)).toEqual(['a', 'b', 'c'])
  })
  it('liens retour', () => { expect(backlinks([A, B, C]).get('c')!.map((n) => n.id)).toEqual(['b']) })
  it('copie propre : ni épingle ni traces de l’ancien carnet', () => {
    const n = cleanForShare({ ...A, pinned: true, legacyId: 'x', imported: 3 })
    expect(n.pinned).toBe(false); expect('legacyId' in n).toBe(false); expect('imported' in n).toBe(false)
  })
})

describe('page web autonome', () => {
  it('liens vers les notes partagées → ancres ; vers les autres → texte simple', () => {
    const html = noteBody(A.doc, new Set(['a', 'b']))
    expect(html).toContain(`href="#${anchor('b')}"`)
    expect(html).not.toContain('#note=')
    expect(html).toMatch(/<span class="notelink off"[^>]*>Vieux<\/span>/)
  })
  it('rien qui s’exécute : scripts, onerror, javascript: retirés (même dans un bloc HTML brut)', () => {
    const doc = { type: 'doc', content: [
      { type: 'rawHtml', attrs: { html: '<p>ok</p><script>alert(1)</script><img src="x" onerror="alert(2)"><a href="javascript:alert(3)">x</a>' } },
      para({ type: 'text', text: 'lien', marks: [{ type: 'link', attrs: { href: 'javascript:alert(4)' } }] }),
    ] }
    const html = noteBody(doc as never, new Set())
    expect(html).toContain('<p>ok</p>')
    expect(html).not.toMatch(/script|onerror|javascript:/i)
  })
  it('page complète : sommaire, une section par note, liens retour, verrou CSP', async () => {
    await loadNoteCss() // audit 0.3.8 bis : styles chargés à la demande (plus au démarrage)
    const page = buildPage([A, B, C].map(cleanForShare), { title: 'Cours <réseau>' })
    expect(page).toContain('<title>Cours &lt;réseau&gt;</title>')
    for (const id of ['a', 'b', 'c']) expect(page).toContain(`<section id="${anchor(id)}">`)
    expect(page).toContain('Notes qui renvoient ici')
    expect(page).toContain("default-src 'none'")
    expect(page).not.toMatch(/<script/i)
    expect(page).toMatch(/\.editor[^{]*\{/) // les styles des notes sont bien là
  })
  it('les fichiers internes sont intégrés (asset: → data:)', async () => {
    const doc = { type: 'doc', content: [{ type: 'image', attrs: { src: 'asset:' + 'f'.repeat(40) } }, { type: 'youtube', attrs: { href: 'https://youtu.be/x' } }] }
    const out = await inlineDoc(doc as never, async (s) => (s.startsWith('asset:') ? 'data:image/png;base64,AAAA' : s))
    expect(out.content![0].attrs!.src).toBe('data:image/png;base64,AAAA')
    expect(out.content![1].attrs!.href).toBe('https://youtu.be/x')
  })
  it('styles des notes repris de l’appli, thème sombre selon l’appareil', () => {
    const css = noteCss(':root{--a:1}\n[data-theme="dark"]{--a:2}\n.editor h1{x:1}\n.side{y:1}\n@media (max-width:5px){.editor h2{z:1}}')
    expect(css).toContain(':root{--a:1}')
    expect(css).toContain('prefers-color-scheme:dark')
    expect(css).toContain('.editor h1{x:1}')
    expect(css).not.toContain('.side')
  })
  it('encadrés : fond, icône et marges de l’appli repris (page web, PDF, liens)', () => {
    const css = noteCss(readFileSync('src/styles.css', 'utf8'))
    for (const k of ['info', 'warn', 'ok']) expect(css).toContain(`.callout.${k}{background:var(--${k})}`)
    expect(css).toMatch(/\.callout\{padding:12px 16px;border-radius:12px/) // 0.4.0 : plus de trait à gauche, la couleur et l'icône suffisent
    expect(css).toMatch(/\.callout\.warn::before\{/)
    expect(css).toContain('@media screen and (prefers-color-scheme:dark)') // le papier reste clair
    // le lecteur d'un lien jette une feuille de style qui contient l'un de ceux-là : la page arriverait sans aucune mise en forme
    expect(css.match(/url\s*\(.{0,40}|image-set|@import|\\|expression|<\//gi)).toBeNull()
  })
})

describe('paquet chiffré .trame', () => {
  const png = new Uint8Array([137, 80, 78, 71, 1, 2, 3, 4]).buffer
  it('aller-retour complet, rien en clair, mauvais mot de passe refusé', async () => {
    const a = await prepare('image/png', png)
    const withImg = note('i', 'Secret VLAN 42', [{ type: 'image', attrs: { src: 'asset:' + a.id } }, para(link('c', 'STP'))])
    expect(assetIds([withImg])).toEqual([a.id])
    const { blob, missing } = await makePackage([withImg, C], 'Mon partage', 'motdepasse1', FAST, async (id) => (id === a.id ? a : undefined))
    expect(missing).toBe(0)
    const bytes = await blob.arrayBuffer()
    expect(await isPackage(new Blob([bytes]))).toBe(true)
    for (const f of readZip(bytes)) expect(fromUtf8(f.data)).not.toMatch(/Secret|STP|Mon partage/)
    expect(await readPackage(bytes, 'mauvais')).toBe('bad-password')
    const r = await readPackage(bytes, 'motdepasse1')
    if (r === 'bad-password') throw new Error()
    expect(r.title).toBe('Mon partage')
    expect(r.notes.map((n) => n.title)).toEqual(['Secret VLAN 42', 'STP'])
    expect(r.assets[0].id).toBe(a.id)
    expect(new Uint8Array(r.assets[0].data)).toEqual(new Uint8Array(png))
  })
  it('un fichier joint dont le contenu ne correspond pas à son empreinte est refusé', async () => {
    const a = await prepare('image/png', png)
    const fake: Asset = { ...a, data: new Uint8Array([9, 9, 9]).buffer }
    const n = note('i', 'x', [{ type: 'image', attrs: { src: 'asset:' + a.id } }])
    const { blob } = await makePackage([n], 't', 'motdepasse1', FAST, async () => fake)
    const r = await readPackage(await blob.arrayBuffer(), 'motdepasse1')
    if (r === 'bad-password') throw new Error()
    expect(r.assets).toEqual([]); expect(r.rejected).toBe(1)
  })
  it('un fichier zip quelconque n’est pas un partage', async () => {
    expect(await isPackage(new Blob([new Uint8Array([1, 2, 3])]))).toBe(false)
  })
  it('nouveaux identifiants à l’import : les liens entre notes reçues suivent', () => {
    const [a2, b2] = withNewIds([A, B])
    expect(a2.id).not.toBe('a'); expect(b2.id).not.toBe('b')
    expect(linksOf(a2.doc)).toEqual([b2.id, 'd'])
  })
})

import { sealPage, openPage, makeLink, parseLink } from '../src/share/link'
describe('lien chiffré', () => {
  it('scellé / ouvert ; la clé n’est que dans le lien (après #) ; mauvaise clé refusée', async () => {
    const { data, key } = await sealPage('<p>Secret VLAN</p>')
    expect(fromUtf8(data)).not.toContain('Secret')
    const link = makeLink('https://trame.pages.dev/index.html?x=1#note=a', { kind: 'drive', id: '1AbC_d-9' }, key)
    expect(link).toBe(`https://trame.pages.dev/lire.html#1.d1AbC_d-9.${key}`)
    const p = parseLink(new URL(link).hash)!
    expect(p.src).toEqual({ kind: 'drive', id: '1AbC_d-9' })
    expect(await openPage(data, p.key)).toEqual({ html: '<p>Secret VLAN</p>', expires: null, pdf: true })
    const other = (await sealPage('x')).key
    await expect(openPage(data, other)).rejects.toThrow()
  })
  it('source « adresse » : seulement http(s) ; lien abîmé → null', async () => {
    const { key } = await sealPage('x')
    const l = makeLink('https://t.dev/', { kind: 'url', url: 'https://nas.exemple/s/abc' }, key)
    expect(parseLink(new URL(l).hash)!.src).toEqual({ kind: 'url', url: 'https://nas.exemple/s/abc' })
    const js = makeLink('https://t.dev/', { kind: 'url', url: 'javascript:alert(1)' }, key)
    expect(parseLink(new URL(js).hash)).toBeNull()
    expect(parseLink('#1.dabc.court')).toBeNull()
  })
})

import 'fake-indexeddb/auto'
import { addLink, loadLinks, purgeExpired, revoke, mergeLinks, isActive, type ShareLink } from '../src/share/links'
import type { LinkHost, Source } from '../src/share/link'
import * as db from '../src/store/db'

describe('liens : durée, purge, révocation', () => {
  const fakeHost = (ready = true) => {
    const removed: string[] = []
    const h: LinkHost = { id: 'fake', name: 'Faux Drive', ready: () => ready, upload: async () => ({ kind: 'drive', id: 'x' }), remove: async (s: Source) => { removed.push(s.kind === 'drive' ? s.id : s.url) } }
    return { h, removed }
  }
  const base = { title: 'T', notes: 1, host: 'fake', url: 'https://t/lire.html#…' }
  it('l’expiration est dans le contenu chiffré', async () => {
    const { data, key } = await sealPage('<p>x</p>', 1234)
    expect((await openPage(data, key)).expires).toBe(1234)
  })
  it('purge : seuls les liens expirés sont supprimés du stockage ; stockage absent → réessayé plus tard', async () => {
    await db.closeDB()
    await new Promise<void>((r) => { const q = indexedDB.deleteDatabase(db.DB_NAME); q.onsuccess = q.onerror = () => r() })
    const now = Date.now()
    await addLink({ ...base, src: { kind: 'drive', id: 'vieux' }, expires: now - 1000 })
    await addLink({ ...base, src: { kind: 'drive', id: 'actif' }, expires: now + 864e5 })
    await addLink({ ...base, src: { kind: 'drive', id: 'toujours' }, expires: null })
    const off = fakeHost(false)
    expect(await purgeExpired([off.h], now)).toEqual({ purged: 0, waiting: 1 })
    const on = fakeHost()
    expect(await purgeExpired([on.h], now)).toEqual({ purged: 1, waiting: 0 })
    expect(on.removed).toEqual(['vieux'])
    const l = (await loadLinks()).list
    expect(l.filter((x) => isActive(x, now)).map((x) => (x.src as { id: string }).id)).toEqual(['actif', 'toujours'])
    // révocation à la main
    await revoke(l.find((x) => (x.src as { id: string }).id === 'toujours')!.id, [on.h])
    expect(on.removed).toEqual(['vieux', 'toujours'])
    // 31 jours plus tard : les liens retirés depuis 30 jours disparaissent ; « actif » a expiré entre-temps → purgé
    await purgeExpired([on.h], now + 31 * 864e5)
    const later = (await loadLinks()).list
    expect(later.map((x) => (x.src as { id: string }).id)).toEqual(['actif'])
    expect(later[0].removed).toBe(now + 31 * 864e5)
  })
  it('synchro : un lien révoqué sur un appareil est révoqué partout', () => {
    const l: ShareLink = { id: 'a', ...base, src: { kind: 'drive', id: 'f' }, created: 1, expires: null, updated: 5 }
    const m = mergeLinks({ list: [{ ...l, removed: 9, updated: 9 }] }, { list: [{ ...l, title: 'renommé', updated: 20 }, { ...l, id: 'b' }] })
    expect(m.list.find((x) => x.id === 'a')!.removed).toBe(9)
    expect(m.list.length).toBe(2)
  })
})
