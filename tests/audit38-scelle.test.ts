/**
 * audit 0.3.8 (constat I1 du second audit) : le scellé de la version complète passe par des jetons, du HTML gardé
 * par note et un Worker. Ce qu'on scelle doit rester EXACTEMENT ce qu'on scellait avant (makePage), octet pour octet :
 * lire.html n'a rien à changer.
 */
import 'fake-indexeddb/auto'
import { describe, it, expect } from 'vitest'
import type { Note } from '../src/model'
import { makePage } from '../src/share/render'
import { sealFull } from '../src/share/p2p/full'
import * as assets from '../src/store/assets'
import * as envelope from '../src/crypto/envelope'
import { aesKey } from '../src/share/p2p/format'
import { random } from '../src/crypto/bytes'

const para = (...c: unknown[]) => ({ type: 'paragraph', content: c })
const txt = (text: string) => ({ type: 'text', text })
const note = (id: string, title: string, content: unknown[], updated = 5): Note =>
  ({ id, title, folder: 'Visite', doc: { type: 'doc', content: content as never }, created: 1, updated, pinned: false })

async function save(type: string, n: number): Promise<string> {
  const b = new Uint8Array(n); for (let i = 0; i < n; i++) b[i] = (i * 37 + n) & 255
  return assets.save(await assets.prepare(type, b.buffer))
}

async function opened(sealed: Uint8Array, key: CryptoKey) {
  return JSON.parse(new TextDecoder().decode(await envelope.open(key, sealed))) as { v: number; title: string; html: string; expires: number | null; pdf: boolean; updated: number }
}

describe('scellé de la version complète (jetons, HTML gardé, Worker)', () => {
  it('même page qu’avant, octet pour octet (photos, PDF, vidéo, type retiré, fichier absent, dessin, liens)', async () => {
    const jpg = await save('image/jpeg', 70_000), png = await save('image/png', 3000)
    const pdf = await save('application/pdf', 5000), vid = await save('video/mp4', 4000)
    const odd = await save('application/octet-stream', 100) // data:application/octet-stream : retiré par le nettoyage
    const svg = 'data:image/svg+xml;base64,' + btoa('<svg xmlns="http://www.w3.org/2000/svg"><rect width="3" height="3"/></svg>')
    const A = note('a', 'Visite « 1 »', [
      para(txt('Compte rendu & "notes" '), { type: 'noteLink', attrs: { id: 'b', title: 'Suite' } }, { type: 'noteLink', attrs: { id: 'zz', title: 'Hors lien' } }),
      { type: 'image', attrs: { src: jpg, caption: 'Façade "nord"', alt: 'a<b' } },
      { type: 'imageRow', content: [{ type: 'image', attrs: { src: png } }, { type: 'image', attrs: { src: jpg } }] },
      para({ type: 'pdfAttachment', attrs: { href: pdf, name: 'plan.pdf', size: '5 Ko' } }),
      { type: 'video', attrs: { src: vid } },
      { type: 'video', attrs: { src: odd } },
      { type: 'image', attrs: { src: 'asset:0000000000000000000000000000000000000000' } },
      { type: 'drawing', attrs: { src: svg } },
    ])
    const B = note('b', 'Suite', [para(txt('fin '), { type: 'noteLink', attrs: { id: 'a', title: 'Visite' } }), { type: 'image', attrs: { src: jpg } }], 9)
    const key = await aesKey(random(32))
    const before = await makePage([A, B], { title: 'Lien' })
    const doc = await opened(await sealFull([A, B], 'Lien', 1234, true, key), key)
    expect(doc).toEqual({ v: 2, title: 'Lien', html: before, expires: 1234, pdf: true, updated: 9 })
    expect(before).toContain('data:image/jpeg;base64,')
    expect(before).toContain('data:application/pdf;base64,')
    expect(before).toContain(svg)
    expect(before).not.toContain('octet-stream')
    expect(before).not.toContain('jeton-')
    // deuxième fois : HTML gardé, data: gardés ; toujours identique
    const again = await opened(await sealFull([A, B], 'Lien', 1234, true, key), key)
    expect(again.html).toBe(before)
    // la note B change : seule elle est refaite, et la page suit
    const B2 = note('b', 'Suite', [para(txt('autre fin')), { type: 'image', attrs: { src: png } }], 10)
    const after = await opened(await sealFull([A, B2], 'Lien', null, false, key), key)
    expect(after.html).toBe(await makePage([A, B2], { title: 'Lien' }))
    expect(after.updated).toBe(10)
    // l'ensemble des notes du lien change (le lien [[b]] de A devient du texte) : A est refaite
    const solo = await opened(await sealFull([A], 'Lien', null, false, key), key)
    expect(solo.html).toBe(await makePage([A], { title: 'Lien' }))
  })
})
