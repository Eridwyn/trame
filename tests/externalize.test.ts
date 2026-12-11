import 'fake-indexeddb/auto'
import { describe, it, expect, beforeEach } from 'vitest'
import type { JSONContent } from '@tiptap/core'
import * as db from '../src/store/db'
import * as assets from '../src/store/assets'
import { NoteStore } from '../src/store/notes'
import { decodeSvg, docHasInline, docRefs, encodeSvg, externalizeDoc, externalizeSvg, inlineSvg, type Sink } from '../src/store/externalize'
import { migrateInlineFiles, MIGRATION_KEY } from '../src/store/migrate-assets'
import { convertBackup } from '../src/migration/legacy'
import { restoreBackup, type TrameBackup } from '../src/store/backup'
import type { Note, Version } from '../src/model'

/** Une « image » base64 de taille donnée, différente selon la graine. */
function png(seed: number, size = 6000): string {
  const b = new Uint8Array(size)
  for (let i = 0; i < size; i++) b[i] = (i * 31 + seed * 7) & 255
  return assets.bytesToDataUrl('image/png', b.buffer)
}
/** Dessin tel que le module de dessin l'écrit : données en <metadata>, fond intégré, texte accentué. */
function drawingSvg(bgs: string[], extra = ''): string {
  const imgs = bgs.map((u, i) => `<image id='inkbg${i}' href='${u}' x='0' y='0' width='100' height='50'/>`).join('')
  return `<svg xmlns='http://www.w3.org/2000/svg' width='100' height='50' viewBox='0 0 100 50'><metadata id='inkdata'>{"v":1,"els":[{"t":"text","tx":"Équipe réseau — VLAN 10 ✓ & <test>"}]}</metadata><rect width='100%' height='100%' fill='#ffffff'/>${imgs}<text x="5" y="20">R1 « été »\n\tligne</text>${extra}</svg>`
}
const drawingUrl = (bgs: string[], extra = '') => encodeSvg(drawingSvg(bgs, extra))
const loaderOf = (m: Sink) => async (id: string) => m.get(id)
const dbLoader = (id: string) => db.get<assets.Asset>('assets', id)

/** Le dessin ré-assemblé (références remplacées par les octets) est-il identique à l'original ? */
async function sameDrawing(after: string, before: string, load = dbLoader) {
  const r = await inlineSvg(after, load)
  expect(r.missing).toEqual([])
  expect(r.svg).toBe(decodeSvg(before)!.svg)
}

function docWith(...nodes: JSONContent[]): JSONContent {
  return { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'avant' }] }, ...nodes, { type: 'paragraph', content: [{ type: 'text', text: 'après' }] }] }
}
const drawingNode = (src: string): JSONContent => ({ type: 'drawing', attrs: { src, caption: 'Schéma', width: '80%', align: null, alt: null } })

beforeEach(async () => {
  await db.closeDB()
  await new Promise<void>((r) => { const q = indexedDB.deleteDatabase(db.DB_NAME); q.onsuccess = q.onerror = () => r() })
  localStorage.clear()
})

describe('dessins : fond rangé à part, sans perte', () => {
  it('le fond sort du dessin et le ré-assemblage redonne exactement le même SVG', async () => {
    const before = drawingUrl([png(1, 50_000)])
    const sink: Sink = new Map()
    const after = await externalizeSvg(before, sink)
    expect(sink.size).toBe(1)
    expect(after.length).toBeLessThan(2000)
    expect(after).toContain('asset:')
    expect(after).not.toContain('base64')
    await sameDrawing(after, before, loaderOf(sink))
  })

  it("la même image deux fois n'est rangée qu'une fois", async () => {
    const bg = png(2)
    const sink: Sink = new Map()
    const after = await externalizeSvg(drawingUrl([bg, bg, png(3)]), sink)
    expect(sink.size).toBe(2)
    await sameDrawing(after, drawingUrl([bg, bg, png(3)]), loaderOf(sink))
  })

  it('dessin encodé en base64, guillemets doubles et xlink:href : aussi sans perte', async () => {
    const svg = drawingSvg([]).replace('</svg>', `<image xlink:href="${png(4)}"/></svg>`)
    const before = 'data:image/svg+xml;base64,' + btoa(String.fromCharCode(...new TextEncoder().encode(svg)))
    const sink: Sink = new Map()
    const after = await externalizeSvg(before, sink)
    expect(sink.size).toBe(1)
    await sameDrawing(after, before, loaderOf(sink))
  })

  it('un dessin sans image intégrée (ou avec une toute petite icône) est laissé tel quel', async () => {
    const tiny = 'data:image/png;base64,iVBORw0KGgo='
    for (const u of [drawingUrl([]), drawingUrl([tiny])]) {
      const sink: Sink = new Map()
      expect(await externalizeSvg(u, sink)).toBe(u)
      expect(sink.size).toBe(0)
    }
  })

  it('fichier introuvable : la référence reste dans le dessin (rien n’est effacé) et c’est signalé', async () => {
    const sink: Sink = new Map()
    const after = await externalizeSvg(drawingUrl([png(5)]), sink)
    const r = await inlineSvg(after, async () => undefined)
    expect(r.missing).toHaveLength(1)
    expect(r.svg).toContain('asset:' + r.missing[0])
  })

  it("encodeSvg / decodeSvg : aller-retour exact, y compris %, #, accents, emoji, retours à la ligne", () => {
    const s = drawingSvg([]) + ' 100% #id <a&b> "x" é 🙂 \r\n\t fin'
    expect(decodeSvg(encodeSvg(s))!.svg).toBe(s)
  })
})

describe('documents de notes', () => {
  it('images, vidéos, PDF et fonds de dessins deviennent des références ; le document source est intact', async () => {
    const img = png(10), vid = 'data:video/mp4;base64,' + png(11).split(',')[1], pdf = 'data:application/pdf;base64,' + png(12).split(',')[1]
    const draw = drawingUrl([png(13)])
    const doc = docWith(
      { type: 'image', attrs: { src: img, alt: 'capture' } },
      { type: 'imageRow', content: [{ type: 'image', attrs: { src: img } }, drawingNode(draw)] },
      { type: 'video', attrs: { src: vid } },
      { type: 'pdfAttachment', attrs: { href: pdf, name: 'cours.pdf' } },
    )
    const copy = structuredClone(doc)
    const sink: Sink = new Map()
    const out = await externalizeDoc(doc, sink)
    expect(doc).toEqual(copy) // pas modifié
    expect(docHasInline(out)).toBe(false)
    expect(JSON.stringify(out)).not.toMatch(/base64/)
    expect(sink.size).toBe(4) // la même capture deux fois = un seul fichier
    expect(docRefs(out).size).toBe(4)
    // tout le reste du document est identique
    const strip = (d: JSONContent) => JSON.stringify(d).replace(/"(?:src|href)":"[^"]*"/g, '')
    expect(strip(out)).toBe(strip(doc))
  })

  it('un document sans fichier intégré est rendu tel quel (même objet)', async () => {
    const d = docWith({ type: 'image', attrs: { src: 'asset:abc' } })
    expect(await externalizeDoc(d, new Map())).toBe(d)
  })
})

describe('enregistrement : le texte des notes ne contient plus de gros fichier', () => {
  it('la note écrite référence le fond, rangé dans la même écriture ; relue, elle redonne le même dessin', async () => {
    const draw = drawingUrl([png(20, 80_000)])
    const s = new NoteStore(); await s.load()
    const n = s.create('Général', 'Schéma')
    s.update(n.id, { doc: docWith(drawingNode(draw)) })
    await s.flush()
    expect(s.state.kind).toBe('saved')
    const stored = (await db.get<Note>('notes', n.id))!
    expect(JSON.stringify(stored.doc).length).toBeLessThan(3000)
    const src = stored.doc.content![1].attrs!.src as string
    await sameDrawing(src, draw)
    expect(stored.doc.content![1].attrs!.caption).toBe('Schéma')
    // et les versions aussi
    s.update(n.id, { title: 'Schéma 2' })
    await s.snapshot(n.id, 'test')
    for (const v of await s.versions(n.id)) expect(docHasInline(v.doc)).toBe(false)
  })

  it("si l'écriture échoue, ni la note ni ses fichiers ne sont à moitié écrits", async () => {
    const s = new NoteStore(); await s.load()
    const n = s.create('Général', 'T')
    await s.flush()
    const { vi } = await import('vitest')
    const spy = vi.spyOn(db, 'putMany').mockRejectedValueOnce(new Error('QuotaExceededError'))
    s.update(n.id, { doc: docWith(drawingNode(drawingUrl([png(21)]))) })
    await s.flush()
    expect(s.state.kind).toBe('error')
    expect(await db.getAll('assets')).toHaveLength(0)
    expect(docHasInline(s.get(n.id)!.doc)).toBe(true) // la mémoire garde l'original
    spy.mockRestore()
    await s.flush()
    expect(s.state.kind).toBe('saved')
    expect(await db.getAll('assets')).toHaveLength(1)
  })
})

describe('migration des notes déjà dans Trame', () => {
  it('notes et versions : fonds rangés à part, ré-assemblage identique, une seule fois', async () => {
    const d1 = drawingUrl([png(30)]), d2 = drawingUrl([png(31)]), img = png(32)
    const note: Note = { id: 'n1', title: 'Réseau', folder: 'Général', doc: docWith(drawingNode(d1), { type: 'image', attrs: { src: img } }), created: 1, updated: 2, pinned: false }
    const plain: Note = { id: 'n2', title: 'Texte', folder: 'Général', doc: docWith(), created: 1, updated: 2, pinned: false }
    const vers: Version[] = [1, 2].map((t) => ({ noteId: 'n1', t, title: 'Réseau', doc: docWith(drawingNode(t === 1 ? d1 : d2)), why: 'x' }))
    await db.putMany([{ store: 'notes', value: note }, { store: 'notes', value: plain }, ...vers.map((v) => ({ store: 'versions' as const, value: v }))])

    const r = await migrateInlineFiles()
    expect(r).toMatchObject({ notes: 1, versions: 2, files: 3, failed: [] })
    const n1 = (await db.get<Note>('notes', 'n1'))!
    expect(docHasInline(n1.doc)).toBe(false)
    await sameDrawing(n1.doc.content![1].attrs!.src, d1)
    const a = await assets.load(n1.doc.content![2].attrs!.src)
    expect(assets.bytesToDataUrl(a!.type, a!.data)).toBe(img)
    const vs = await db.getAllByIndex<Version>('versions', 'byNote', 'n1')
    await sameDrawing(vs.find((v) => v.t === 2)!.doc.content![1].attrs!.src, d2)
    expect(await db.get<Note>('notes', 'n2')).toEqual(plain) // note sans fichier : pas touchée
    expect(await db.get('meta', MIGRATION_KEY)).toBeTruthy()
    expect(await migrateInlineFiles()).toMatchObject({ notes: 0, versions: 0 })
  })
})

describe('imports', () => {
  it("ancien carnet : le fond d'un dessin annoté sort aussi du texte", async () => {
    const draw = drawingUrl([png(40)])
    const r = await convertBackup({ notes: [{ id: 'a', title: 'Capture annotée', html: `<p>x</p><p><img class="ink" src="${draw}" alt="Dessin"></p>` }] })
    const d = r.notes[0].doc.content!.find((n) => n.type === 'drawing')!
    expect(docHasInline(r.notes[0].doc)).toBe(false)
    const m: Sink = new Map(r.assets.map((a) => [a.id, a]))
    await sameDrawing(d.attrs!.src, draw, loaderOf(m))
  })

  it('sauvegarde Trame ancienne (fichiers encore dans le texte) : rangés à part à la restauration', async () => {
    const draw = drawingUrl([png(50)])
    const b: TrameBackup = { format: 'trame-backup', version: 1, saved: 1, folders: ['Général'], meta: {}, assets: [],
      notes: [{ id: 'z', title: 'Z', folder: 'Général', doc: docWith(drawingNode(draw)), created: 1, updated: 1, pinned: false }],
      versions: [{ noteId: 'z', t: 1, title: 'Z', doc: docWith(drawingNode(draw)), why: 'x' }] }
    await restoreBackup(b)
    const z = (await db.get<Note>('notes', 'z'))!
    expect(docHasInline(z.doc)).toBe(false)
    await sameDrawing(z.doc.content![1].attrs!.src, draw)
    expect(docHasInline((await db.getAllByIndex<Version>('versions', 'byNote', 'z'))[0].doc)).toBe(false)
  })
})
