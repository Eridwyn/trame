// Fonds de dessins et images hors du texte, sur une vraie sauvegarde :
// E2E=1 REAL=chemin npx vitest run e2e/assets-real.test.ts
import 'fake-indexeddb/auto'
import { it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import type { JSONContent } from '@tiptap/core'
import { convertBackup } from '../src/migration/legacy'
import * as db from '../src/store/db'
import { decodeSvg, docHasInline, inlineSvg, isSvgDataUrl } from '../src/store/externalize'
import { migrateInlineFiles } from '../src/store/migrate-assets'
import type { Asset } from '../src/store/assets'
import type { Note } from '../src/model'

const drawings = (d: JSONContent, out: string[] = []) => { if (d.type === 'drawing') out.push(d.attrs!.src); d.content?.forEach((c) => drawings(c, out)); return out }

it.skipIf(!process.env.REAL)('vraie sauvegarde : aucun gros fichier dans le texte, dessins identiques', async () => {
  const b = JSON.parse(readFileSync(process.env.REAL!, 'utf8'))
  const r = await convertBackup(b)
  const store = new Map(r.assets.map((a) => [a.id, a]))
  const load = async (id: string) => store.get(id)
  const docBytes = JSON.stringify(r.notes.map((n) => n.doc)).length
  const assetBytes = r.assets.reduce((a, x) => a + x.size, 0)
  console.log(`texte=${(docBytes / 1e6).toFixed(2)} Mo fichiers=${r.assets.length} (${(assetBytes / 1e6).toFixed(1)} Mo)`)
  for (const n of r.notes) expect(docHasInline(n.doc), n.title).toBe(false)

  // chaque dessin ré-assemblé = le SVG d'origine de l'ancien carnet, caractère pour caractère
  const deleted = new Set(b.deleted || [])
  let checked = 0
  for (const ln of b.notes.filter((n: { id: string }) => !deleted.has(n.id))) {
    const orig = [...String(ln.html || '').matchAll(/<img[^>]*class="[^"]*\bink\b[^"]*"[^>]*>/g)]
      .map((m) => /src="([^"]*)"/.exec(m[0])?.[1] || '').filter(isSvgDataUrl)
    const conv = drawings(r.notes.find((n) => n.id === ln.id)!.doc)
    expect(conv.length, ln.title).toBe(orig.length)
    for (let i = 0; i < orig.length; i++) {
      const back = await inlineSvg(conv[i], load)
      expect(back.missing).toEqual([])
      // le HTML de l'ancien carnet échappe les &amp; dans l'attribut : on compare au SVG décodé par le navigateur
      const o = decodeSvg(new DOMParser().parseFromString(`<img src="${orig[i]}">`, 'text/html').querySelector('img')!.getAttribute('src')!)!.svg
      expect(back.svg === o, `${ln.title} dessin ${i + 1}`).toBe(true)
      checked++
    }
  }
  console.log(`dessins vérifiés=${checked}`)

  // base Trame d'avant ce changement (dessins avec fond intégré) → migration → même résultat
  const old: Note[] = []
  for (const n of r.notes) {
    const walk = async (d: JSONContent): Promise<JSONContent> => ({
      ...d,
      ...(d.type === 'drawing' ? { attrs: { ...d.attrs, src: (await inlineSvg(d.attrs!.src, load)).src } } : {}),
      ...(d.content ? { content: await Promise.all(d.content.map(walk)) } : {}),
    })
    old.push({ ...n, doc: await walk(n.doc) })
  }
  await db.putMany([...r.assets.map((a: Asset) => ({ store: 'assets' as const, value: a })), ...old.map((n) => ({ store: 'notes' as const, value: n }))])
  const t = Date.now()
  const m = await migrateInlineFiles(true)
  console.log(`migration : notes=${m.notes} fichiers=${m.files} échecs=${m.failed.length} durée=${Date.now() - t}ms`)
  expect(m.failed).toEqual([])
  for (const n of r.notes) {
    const got = (await db.get<Note>('notes', n.id))!
    const a = drawings(got.doc), e = drawings(n.doc)
    for (let i = 0; i < e.length; i++) {
      const x = await inlineSvg(a[i], (id) => db.get<Asset>('assets', id))
      const y = await inlineSvg(e[i], load)
      expect(x.svg === y.svg, n.title).toBe(true)
    }
  }
}, 600000)
