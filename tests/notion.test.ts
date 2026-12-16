import 'fake-indexeddb/auto'
import { describe, it, expect } from 'vitest'
import { zipSync, strToU8 } from 'fflate'
import { planImport, Resolver, mdToHtml, htmlToDoc, entryOrigin, type InFile } from '../src/clip/folder'
import { isNotionExport, prepareNotion, cleanName, parseCsv, csvToHtml, notionUrlId, notionMd } from '../src/clip/notion'
import { unzipFiles } from '../src/clip/zip'

const f = (rel: string, body = 'x'): InFile => ({ rel, file: new File([body], rel.split('/').pop()!) })
const text = (d: unknown) => JSON.stringify(d)

const R = 'Export-9d383c70-5c85-41c0-8bfb-7fb1794241e7'
const ACC = '1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d'
const SUB = 'aaaabbbbccccddddeeeeffff00001111'
const DB = 'd3ddd37d044c82dfb0d8014512d331ec'
const ROW = 'd97dd37d044c8347b128016d215cd003'
const OLD = '0123456789abcdef0123456789abcdef'
const U1 = '11111111111111111111111111111111'
const U2 = '22222222222222222222222222222222'

/** Export fabriqué : format actuel (base = .md + _all.csv, lignes dans « People/ ») et ancien (vue .csv + _all, dossier avec id). */
const EXPORT: InFile[] = [
  f(`${R}/Accueil ${ACC}.md`, `# Accueil\n\nVoir [Sous page](Accueil%20${ACC}/Sous%20page%20${SUB}.md) et [la base](People%20${DB}_all.csv).\n\nAussi [mention](https://www.notion.so/Sous-page-${SUB}?pvs=21).\n\n<aside>\n<img src="https://www.notion.so/icons/token_blue.svg" alt="i" width="40px" />\nAttention au VLAN\n\n</aside>\n\n![capture.png](Accueil%20${ACC}/capture.png)\n`),
  f(`${R}/Accueil ${ACC}/Sous page ${SUB}.md`, `# Sous page\n\nRetour à [Accueil](../Accueil%20${ACC}.md)`),
  f(`${R}/Accueil ${ACC}/capture.png`, 'PNG'),
  f(`${R}/People ${DB}.md`, `# People\n\n[People](People%20${DB}_all.csv)\n\nfilters: \nMembership Type\nsort: \nName: ascending`),
  f(`${R}/People ${DB}_all.csv`, '﻿Name,About,Membership Type,Person\r\nDylan Rodriguez,,Workspace owner,\n"Alice, B",Dit "bonjour",Membre,\n'),
  f(`${R}/People/Dylan Rodriguez ${ROW}.md`, '# Dylan Rodriguez\n\nMembership Type: Workspace owner\nPerson: Dylan Rodriguez'),
  // ancien format : vue + _all, dossier des lignes avec identifiant, base sans page .md
  f(`${R}/Tâches ${OLD}.csv`, 'Nom,Projet\nT1,Accueil (Accueil%20' + ACC + '.md)\n'),
  f(`${R}/Tâches ${OLD}_all.csv`, 'Nom,Projet\nT1,Accueil (Accueil%20' + ACC + '.md)\nT2,\n'),
  f(`${R}/Tâches ${OLD}/T1 ${'f'.repeat(32)}.md`, '# T1\n\nProjet: Accueil'),
  // deux pages « Sans titre »
  f(`${R}/Untitled ${U1}.md`, '# Untitled\n\nun'),
  f(`${R}/Untitled ${U2}.md`, '# Untitled\n\ndeux'),
]

describe('import Notion', () => {
  it('reconnaît un export Notion, pas un dossier ordinaire', () => {
    expect(isNotionExport(EXPORT)).toBe(true)
    expect(isNotionExport([f('Cours/Réseau.md'), f('Cours/VLAN.md')])).toBe(false)
    expect(cleanName(`Ma page ${ACC}.md`)).toBe('Ma page.md')
    expect(cleanName(`People ${DB}_all.csv`)).toBe('People.csv')
    expect(cleanName('Réseau')).toBe('Réseau')
  })

  it('noms propres, sous-pages en sous-dossiers, une seule base par CSV, doublons de noms', async () => {
    const p = await prepareNotion(EXPORT)
    const rels = p.files.map((x) => x.rel).sort()
    expect(rels).toEqual([
      'Notion/Accueil.md', 'Notion/Accueil/Sous page.md', 'Notion/Accueil/capture.png',
      'Notion/People.md', 'Notion/People/Dylan Rodriguez.md',
      'Notion/Tâches.csv', 'Notion/Tâches/T1.md',
      'Notion/Untitled (2).md', 'Notion/Untitled.md',
    ])
    expect(p.bases).toBe(2)
    // le CSV de People est rattaché à sa page ; celui de Tâches (vue + _all) garde _all
    const people = p.files.find((x) => x.rel === 'Notion/People.md')!
    expect([...people.notion!.tables!.values()][0].name).toMatch(/_all\.csv$/)
    expect(await p.files.find((x) => x.rel === 'Notion/Tâches.csv')!.file.text()).toContain('T2')
    const plan = planImport(p.files)
    expect(plan.root).toBe('Notion')
    expect(plan.folders.sort()).toEqual(['Notion', 'Notion / Accueil', 'Notion / People', 'Notion / Tâches'])
    // l'identifiant Notion sert d'origine : un nouvel export ne crée pas de doublons
    expect(entryOrigin(plan.singles.find((e) => e.name === 'Accueil.md')!)).toBe('notion:' + ACC)
    const again = planImport((await prepareNotion(EXPORT.map((x) => ({ ...x, rel: x.rel.replace(R, 'Export-autre-1234-5678') })))).files, new Set(plan.singles.map(entryOrigin)))
    expect(again.singles.length).toBe(0)
  })

  it('page : titre en double retiré, liens entre pages, lien notion.so, image, encadré, lien vers la base', async () => {
    const plan = planImport((await prepareNotion(EXPORT)).files)
    const r = new Resolver(plan)
    const by = (n: string) => plan.singles.find((e) => e.rel === n)!
    const acc = by('Notion/Accueil.md'), sub = by('Notion/Accueil/Sous page.md'), people = by('Notion/People.md')
    const m = await mdToHtml(await acc.file.text(), acc, r, new Map())
    const t = text(await htmlToDoc(m.html, m.images))
    expect(t).not.toMatch(/"type":"heading"/)
    expect(t).toContain(`"type":"noteLink","attrs":{"id":"${sub.id}","title":"Sous page"}`)
    expect(t).toContain(`"type":"noteLink","attrs":{"id":"${sub.id}","title":"mention"}`)
    expect(t).toContain(`"type":"noteLink","attrs":{"id":"${people.id}","title":"la base"}`)
    expect(t).toMatch(/"type":"image","attrs":\{"src":"asset:/)
    expect(t).toContain('"type":"blockquote"')
    expect(t).toContain('Attention au VLAN')
    expect(t).not.toContain('notion.so/icons')
    const back = await mdToHtml(await sub.file.text(), sub, r, new Map())
    expect(text(await htmlToDoc(back.html))).toContain(`"id":"${acc.id}"`)
  })

  it('base de données : vrai tableau, vue retirée, la 1re colonne renvoie à la note de la ligne', async () => {
    const plan = planImport((await prepareNotion(EXPORT)).files)
    const r = new Resolver(plan)
    const people = plan.singles.find((e) => e.rel === 'Notion/People.md')!
    const row = plan.singles.find((e) => e.rel === 'Notion/People/Dylan Rodriguez.md')!
    const m = await mdToHtml(await people.file.text(), people, r, new Map())
    const t = text(await htmlToDoc(m.html))
    expect(t).toContain('"type":"table"')
    expect(t).toContain('"type":"tableHeader"')
    expect(t).toContain(`"type":"noteLink","attrs":{"id":"${row.id}","title":"Dylan Rodriguez"}`)
    expect(t).toContain('Alice, B')
    expect(t).toContain('Dit \\"bonjour\\"')
    expect(t).not.toMatch(/filters|ascending|\.csv/)
    // propriétés de la ligne : « Clé : valeur » en gras, titre retiré
    const rm = await mdToHtml(await row.file.text(), row, r, new Map())
    expect(rm.html).toContain('<strong>Membership Type :</strong> Workspace owner<br>')
    expect(rm.html).not.toContain('<h1')
  })

  it('CSV seul (ancien format) : tableau avec relations en liens', async () => {
    const plan = planImport((await prepareNotion(EXPORT)).files)
    const r = new Resolver(plan)
    const acc = plan.singles.find((e) => e.rel === 'Notion/Accueil.md')!
    const t1 = plan.singles.find((e) => e.rel === 'Notion/Tâches/T1.md')!
    const csv = plan.singles.find((e) => e.kind === 'table')!
    const html = csvToHtml(parseCsv(await csv.file.text()), (title, tg) => {
      const e = tg ? r.file(tg, csv) : r.row(title, [...csv.dir, 'Tâches'])
      return e && { id: e.id, title }
    })
    expect(html).toContain(`<a href="trame-note:${t1.id}">T1</a>`)
    expect(html).toContain(`<a href="trame-note:${acc.id}">Accueil</a>`)
  })

  it('CSV : guillemets, retours à la ligne, point-virgule', () => {
    expect(parseCsv('a,b\r\n"x\ny","z ""q"""\n')).toEqual([['a', 'b'], ['x\ny', 'z "q"']])
    expect(parseCsv('a;b\n1;2')).toEqual([['a', 'b'], ['1', '2']])
  })

  it('liens notion.so → identifiant', () => {
    expect(notionUrlId(`https://www.notion.so/Face-${SUB}?pvs=21`)).toBe(SUB)
    expect(notionUrlId('https://www.notion.so/ws/9d383c70-5c85-41c0-8bfb-7fb1794241e7')).toBe('9d383c705c8541c08bfb7fb1794241e7')
    expect(notionUrlId('https://example.com/' + SUB)).toBeUndefined()
  })

  it('Markdown : la description d’une vue est retirée, pas le reste', () => {
    const md = notionMd('# Base\n\n[Base](Base.csv)\n\nfilters: \nType\nsort: \nName: ascending\n\nTexte après', 'Base', () => '<div data-trame-table="0"></div>')
    expect(md).toContain('<div data-trame-table="0"></div>')
    expect(md).toContain('Texte après')
    expect(md).not.toMatch(/filters|ascending|# Base/)
  })

  it('.zip : ouvert comme un dossier, export en plusieurs morceaux compris', async () => {
    const part = (n: string, body: string) => zipSync({ [`${R}/${n}`]: strToU8(body) })
    const outer = zipSync({ 'Export-Part-1.zip': part(`Accueil ${ACC}.md`, '# Accueil'), 'Export-Part-2.zip': part(`People ${DB}.md`, '# People') })
    const files = await unzipFiles(new Blob([outer]))
    expect(files.map((x) => x.rel).sort()).toEqual([`${R}/Accueil ${ACC}.md`, `${R}/People ${DB}.md`])
    expect(await files[0].file.text()).toMatch(/^# /)
    const flat = await unzipFiles(new Blob([zipSync({ 'a.md': strToU8('x'), '__MACOSX/._a.md': strToU8('y'), 'dir/': new Uint8Array() })]))
    expect(flat.map((x) => x.rel)).toEqual(['a.md'])
  })
})
