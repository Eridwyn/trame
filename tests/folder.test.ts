import 'fake-indexeddb/auto'
import { describe, it, expect } from 'vitest'
import { planImport, Resolver, mdToHtml, htmlToDoc, folderTree, classify, codeToDoc, groupDoc, groupTitle, type InFile } from '../src/clip/folder'

const f = (rel: string, body = 'x', type = ''): InFile => ({ rel, file: new File([body], rel.split('/').pop()!, { type }) })
const text = (d: unknown) => JSON.stringify(d)

const TREE: InFile[] = [
  f('Formation TSSR/Linux/01_Commandes.md', '# Commandes\n\nVoir [[Réseau IP]] et ![[schema.png]].\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n- [ ] tâche'),
  f('Formation TSSR/Linux/schema.png', 'PNG'),
  f('Formation TSSR/Linux/autre.png', 'PNG2'),
  f('Formation TSSR/Réseau/Réseau IP.md', '---\ntags: x\n---\nRetour vers [Commandes](../Linux/01_Commandes.md)'),
  f('Formation TSSR/Réseau/Cours VLAN.pdf', '%PDF'),
  f('Formation TSSR/Réseau/TP/tp.docx', 'PK'),
  f('Formation TSSR/files.zip', 'PK'),
  f('Formation TSSR/script.ps1', 'Get-Process'),
  f('Formation TSSR/.obsidian/workspace.json', '{}'),
  f('Formation TSSR/Thumbs.db', 'x'),
  f('Formation TSSR/~$brouillon.docx', 'x'),
  f('Formation TSSR/vide.txt', ''),
]

describe('import d’un dossier', () => {
  it('reconnaît les types de fichiers', () => {
    expect(classify('a.PDF')).toBe('pdf')
    expect(classify('a.docx')).toBe('word')
    expect(classify('a.doc')).toBe('other')
    expect(classify('a.md')).toBe('md')
    expect(classify('a.jpeg')).toBe('image')
    expect(classify('a.zip')).toBe('other')
    expect(classify('a.ps1')).toBe('code')
  })

  it('plan : arborescence, regroupements, fichiers cachés et système ignorés', () => {
    const p = planImport(TREE)
    expect(p.root).toBe('Formation TSSR')
    expect(p.folders.sort()).toEqual(['Formation TSSR', 'Formation TSSR / Linux', 'Formation TSSR / Réseau', 'Formation TSSR / Réseau / TP'])
    expect(p.singles.map((e) => e.name).sort()).toEqual(['01_Commandes.md', 'Cours VLAN.pdf', 'Réseau IP.md', 'script.ps1', 'tp.docx'])
    expect(p.groups.map((g) => `${g.dir.join('/')}#${g.kind}:${g.entries.length}`).sort()).toEqual(['Formation TSSR#files:1', 'Formation TSSR/Linux#images:2'])
    expect(p.skipped).toEqual([{ rel: 'Formation TSSR/vide.txt', why: 'fichier vide' }])
    expect(text(p)).not.toMatch(/obsidian|Thumbs|brouillon/)
  })

  it('réimport : ce qui est déjà importé est sauté (pas de doublon)', () => {
    const first = planImport(TREE)
    const origins = new Set([...first.singles.map((e) => 'dossier:' + e.rel), ...first.groups.map((g) => g.origin)])
    const again = planImport(TREE, origins)
    expect(again.singles.length + again.groups.length).toBe(0)
    expect(again.already).toBe(8)
  })

  it('Markdown d’Obsidian : liens [[ ]] → liens entre notes, image montrée dans la note, tableau, en-tête YAML retiré', async () => {
    const p = planImport(TREE)
    const r = new Resolver(p)
    const cmd = p.singles.find((e) => e.name === '01_Commandes.md')!
    const ip = p.singles.find((e) => e.name === 'Réseau IP.md')!
    const used = new Map()
    const m = await mdToHtml(await cmd.file.text(), cmd, r, used)
    const doc = await htmlToDoc(m.html, m.images)
    const t = text(doc)
    expect(t).toContain(`"type":"noteLink","attrs":{"id":"${ip.id}"`)
    expect(t).toMatch(/"type":"image","attrs":\{"src":"asset:/)
    expect(t).toContain('"type":"table"')
    expect(t).toContain('☐')
    expect([...used.keys()]).toEqual(['Formation TSSR/Linux/schema.png'])

    const m2 = await mdToHtml(await ip.file.text(), ip, r, used)
    const t2 = text(await htmlToDoc(m2.html, m2.images))
    expect(t2).not.toContain('tags')
    expect(t2).toContain(`"id":"${cmd.id}"`)
  })

  it('notes « Images » et « Fichiers » : images en légende, autres fichiers en pièces jointes', async () => {
    const p = planImport(TREE)
    const img = p.groups.find((g) => g.kind === 'images')!
    expect(groupTitle(img)).toBe('Images — Linux')
    const d = await groupDoc(img)
    expect(d.content!.filter((n) => n.type === 'image').length).toBe(2)
    const files = p.groups.find((g) => g.kind === 'files')!
    expect(text(await groupDoc(files))).toMatch(/"type":"pdfAttachment","attrs":\{"href":"asset:[^"]+","name":"files.zip"/)
  })

  it('script → bloc de code', () => {
    expect(codeToDoc('Get-Process\r\n', 'a.ps1').content![0]).toEqual({ type: 'codeBlock', attrs: { language: 'ps1' }, content: [{ type: 'text', text: 'Get-Process\n' }] })
  })

  it('dossiers en arbre : sous-dossiers sous leur parent', () => {
    const rows = folderTree(['Général', 'TSSR / Réseau', 'TSSR', 'TSSR / Linux', 'TSSR / Réseau / TP', 'A / B'])
    expect(rows.map((r) => '  '.repeat(r.depth) + r.label)).toEqual(['Général', 'TSSR', '  Linux', '  Réseau', '    TP', 'A / B'])
    expect(rows.find((r) => r.key === 'TSSR')!.hasChildren).toBe(true)
  })
})
