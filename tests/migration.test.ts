import { describe, it, expect } from 'vitest'
import { convertBackup, htmlToDoc } from '../src/migration/legacy'
import { RICH, backup } from './fixtures'

describe("conversion de l'ancien carnet", () => {
  it('note riche : aucune perte (texte + chaque type d’objet)', async () => {
    const r = await convertBackup(backup([{ id: 'n1', title: 'VLAN', html: RICH }]))
    const rep = r.reports[0]
    expect(rep.problems).toEqual([])
    expect(rep.ok).toBe(true)
    expect(rep.before.images).toBe(4)
    expect(rep.before.drawings).toBe(1)
    expect(rep.before.cells).toBe(11)
    expect(rep.after.raw).toBe(1)
  })

  it('les notes supprimées ne sont pas importées, les dossiers sont repris', async () => {
    const r = await convertBackup(backup([{ id: 'n1', title: 'A', html: '<p>a</p>' }]))
    expect(r.notes.map((n) => n.id)).toEqual(['n1'])
    expect(r.folders).toContain('Réseaux IP')
    expect(r.notes[0].folder).toBe('Réseaux IP')
  })

  it('les images intégrées partent dans le magasin de fichiers (une seule fois si identiques)', async () => {
    const r = await convertBackup(backup([{ id: 'n1', title: 'A', html: RICH }]))
    const json = JSON.stringify(r.notes[0].doc)
    expect(json).not.toMatch(/data:image\/png/)
    expect(json).toMatch(/asset:/)
    expect(r.assets.length).toBe(3) // 1 image (×4), 1 PDF, 1 vidéo
    expect(json).toMatch(/data:image\/svg\+xml/) // le dessin garde ses données
  })

  it('tableaux : fusion de cellules, couleur de fond, classe nw', async () => {
    const { doc } = await htmlToDoc(RICH, new Map())
    const s = JSON.stringify(doc)
    expect(s).toMatch(/"colspan":2/)
    expect(s).toMatch(/"rowspan":2/)
    expect(s).toMatch(/"background":"rgb\(220, 252, 231\)"/)
    expect(s).toMatch(/"nowrap":true/)
    expect(s).toMatch(/"cls":"inkplan"/)
  })

  it('alignement : justifié, centré, et div aligné à droite', async () => {
    const { doc } = await htmlToDoc(RICH, new Map())
    const aligns = (doc.content || []).map((b) => b.attrs?.textAlign).filter(Boolean)
    expect(aligns).toEqual(expect.arrayContaining(['justify', 'center', 'right']))
  })

  it('liens entre notes : id décodé, titre gardé', async () => {
    const { doc } = await htmlToDoc(RICH, new Map())
    const s = JSON.stringify(doc)
    expect(s).toMatch(/"type":"noteLink","attrs":\{"id":"abc 123","title":"Ancien titre"\}/)
  })

  it('liste de tâches : état coché conservé', async () => {
    const { doc } = await htmlToDoc(RICH, new Map())
    const tl = doc.content!.find((b) => b.type === 'taskList')!
    expect(tl.content!.map((i) => i.attrs!.checked)).toEqual([true, false])
  })

  it('légendes, alignement et largeur des images', async () => {
    const { doc } = await htmlToDoc(RICH, new Map())
    const img = doc.content!.find((b) => b.type === 'image')!
    expect(img.attrs).toMatchObject({ caption: 'Légende de la capture', align: 'center', width: '60%' })
    const row = doc.content!.find((b) => b.type === 'imageRow')!
    expect(row.attrs).toMatchObject({ size: 'md', center: true })
    expect(row.content!.length).toBe(2)
  })

  it('réimport : une note modifiée dans Trame est gardée, l’ancienne va dans l’historique', async () => {
    const first = await convertBackup(backup([{ id: 'n1', title: 'A', html: '<p>v1</p>' }]))
    const n = first.notes[0]
    const edited = { ...n, updated: n.imported! + 5000 }
    const again = await convertBackup(backup([{ id: 'n1', title: 'A', html: '<p>v2</p>' }]), { existing: new Map([[n.id, edited]]) })
    expect(again.notes).toEqual([])
    expect(again.versions[0].why).toMatch(/réimport/)
    const untouched = await convertBackup(backup([{ id: 'n1', title: 'A', html: '<p>v2</p>' }]), { existing: new Map([[n.id, n]]) })
    expect(untouched.notes.length).toBe(1)
    expect(untouched.versions[0].why).toBe('Avant réimport')
  })
})
