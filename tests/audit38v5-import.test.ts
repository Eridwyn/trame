/**
 * Audit 0.3.8 v5, import d'un dossier.
 *  I1 (données / CI / interface) : réimporter tel quel un coffre Obsidian importé par la 0.3.7 n'annonce plus
 *     « N fichier(s) ont changé depuis… Les réimporter ? » (qui mettait les images en double) ; une image que Trame
 *     ne peut pas reconnaître est « peut-être déjà là », à part, jamais reprise sans le demander.
 *     Notes 0.3.7 figées dans obsidian-037/notes.json, faites par le vrai folder.ts de v0.3.7.
 *  M1 (perfs) : la date du dernier import est calculée une fois par dossier, pas pour chaque image.
 *  M2 (interface) : « Importer N note(s) » ne compte pas une note « Images » dont toutes les images vont dans un .md.
 *  n°3 (sécurité) : origin / parts ne partent pas dans un paquet .trame et n'en sont pas repris ; parts abîmé ignoré.
 */
import 'fake-indexeddb/auto'
import { describe, it, expect } from 'vitest'
import { planImport, knownFrom, firstStep, notesToCreate, makeNote, originOf, type InFile, type Plan } from '../src/clip/folder'
import { cleanForShare } from '../src/share/collect'
import { makePackage, readPackage } from '../src/share/package'
import { vault037, T0 } from './obsidian-037/files'
import frozen from './obsidian-037/notes.json'
import type { Note } from '../src/model'

const notes037 = frozen as unknown as Record<keyof typeof vault037, Note[]>
const f = (rel: string, body = 'x', lastModified = T0): InFile => ({ rel, file: new File([body], rel.split('/').pop()!, { lastModified }) })
const nNotes = (p: Plan) => p.singles.length + p.groups.length

describe('I1 : réimport sans changement d’un coffre Obsidian importé en 0.3.7', () => {
  it('les notes figées sont bien celles de la 0.3.7 (sans parts, pas de note « Images »)', () => {
    expect(notes037.Vault.length).toBe(2)
    expect(notes037.Vault.every((n) => !n.parts && n.origin && n.imported)).toBe(true)
    expect(JSON.stringify(notes037.Vault)).toContain('"alt":"capture 1"')
  })

  it('rien de nouveau : 0 note, 0 groupe, aucune question (une seule fenêtre « Fermer »)', () => {
    const plan = planImport(vault037.Vault(), knownFrom(notes037.Vault))
    expect(nNotes(plan)).toBe(0)
    expect(plan.groups.length).toBe(0)
    expect(plan.changed).toBe(0)
    expect(plan.unsure).toBe(0)
    expect(plan.already).toBe(5)
    const s = firstStep(plan)
    expect(s.kind).toBe('close')
    expect(s.kind === 'close' && s.body).toBe('Tout ce dossier est déjà importé (5 fichier(s)). Rien de nouveau.')
    // même en demandant les fichiers modifiés : rien à reprendre
    expect(nNotes(planImport(vault037.Vault(), knownFrom(notes037.Vault), { withChanged: true }))).toBe(0)
  })

  it('image montrée sous un autre nom : « sans doute déjà dans tes notes », jamais « ont changé »', () => {
    const plan = planImport(vault037.Vault2(), knownFrom(notes037.Vault2))
    expect(nNotes(plan)).toBe(0)
    expect(plan.changed).toBe(0)
    expect(plan.unsure).toBe(1)
    expect(plan.already).toBe(2)
    const s = firstStep(plan)
    expect(s).toEqual({ kind: 'close', body: 'Tout ce dossier est déjà importé (2 fichier(s) ; 1 image(s) sans doute déjà dans tes notes). Rien de nouveau.' })
    expect(JSON.stringify(s)).not.toMatch(/ont changé|réimporter/i)
    expect(nNotes(planImport(vault037.Vault2(), knownFrom(notes037.Vault2), { withChanged: true }))).toBe(0)
    // reprise seulement si on coche la case à part
    const all = planImport(vault037.Vault2(), knownFrom(notes037.Vault2), { withUnsure: true })
    expect(all.groups.map((g) => g.entries.map((e) => e.name))).toEqual([['topo.png']])
  })

  it('avec une nouvelle note : résumé, « peut-être déjà là » compté à part (case décochée), pas dans « changé »', () => {
    const plan = planImport([...vault037.Vault2(), f('Vault2/Nouveau.md', '# neuf', T0 + 120_000)], knownFrom(notes037.Vault2))
    expect(plan.singles.map((e) => e.name)).toEqual(['Nouveau.md'])
    expect(plan.groups.length).toBe(0)
    expect(plan.changed).toBe(0)
    expect(plan.unsure).toBe(1)
    expect(firstStep(plan)).toEqual({ kind: 'summary' })
  })

  it('image ajoutée après l’import 0.3.7 : nouvelle ; .md modifié depuis : « changé »', () => {
    const plan = planImport([...vault037.Vault(), f('Vault/attachments/neuve.png', 'N', T0 + 120_000)], knownFrom(notes037.Vault))
    expect(plan.groups.map((g) => g.entries.map((e) => e.name))).toEqual([['neuve.png']])
    expect(plan.unsure + plan.changed).toBe(0)
    const files = vault037.Vault().map((x) => x.rel === 'Vault/TP.md' ? f('Vault/TP.md', 'voir ![](attachments/capture%201.png) et plus', T0 + 120_000) : x)
    const p2 = planImport(files, knownFrom(notes037.Vault))
    expect(p2.changed).toBe(1)
    expect(firstStep(p2).kind).toBe('changed')
  })

  it('Known construit à la main (sans roots) : même règle, sans planter', () => {
    const k = knownFrom(notes037.Vault)
    const plan = planImport(vault037.Vault(), { parts: k.parts, legacy: k.legacy, groups: k.groups })
    expect(nNotes(plan)).toBe(0)
    expect(plan.unsure).toBe(3) // sans les noms montrés : pas sûr, mais jamais « changé »
    expect(plan.changed).toBe(0)
  })
})

describe('firstStep : ce que dit la fenêtre', () => {
  const p = (o: Partial<Plan>) => ({ singles: [], groups: [], already: 0, changed: 0, unsure: 0, ...o }) as unknown as Plan
  it('les cas', () => {
    expect(firstStep(p({}))).toEqual({ kind: 'close', body: 'Je ne trouve aucun fichier à importer dans ce dossier.' })
    expect(firstStep(p({ unsure: 4 }))).toEqual({ kind: 'close', body: 'Tout ce dossier est déjà importé (4 image(s) sans doute déjà dans tes notes). Rien de nouveau.' })
    const c = firstStep(p({ already: 2, changed: 1, unsure: 4 }))
    expect(c.kind).toBe('changed')
    expect(c.kind === 'changed' && c.body).toContain('1 fichier(s) ont changé depuis')
    expect(firstStep(p({ singles: [{}] as never, unsure: 3 }))).toEqual({ kind: 'summary' })
  })
})

describe('M1 : gros coffre importé en 0.3.7', () => {
  it('5 000 .md + 15 000 images : préparation rapide (était 7,6 s)', () => {
    const notes: Note[] = []
    const files: InFile[] = []
    for (let i = 0; i < 5000; i++) {
      files.push(f(`Vault/d${i % 50}/n${i}.md`, 'x'))
      notes.push(makeNote('n' + i, 'n' + i, 'Vault', { type: 'doc', content: [] }, originOf(`Vault/d${i % 50}/n${i}.md`), T0 + 1000))
    }
    for (let i = 0; i < 15000; i++) files.push(f(`Vault/attachments/i${i}.png`, 'P'))
    const t = performance.now()
    const plan = planImport(files, knownFrom(notes))
    const ms = performance.now() - t
    expect(plan.unsure).toBe(15000)
    expect(nNotes(plan)).toBe(0)
    expect(ms).toBeLessThan(2000)
  })
})

describe('M2 : nombre de notes annoncé', () => {
  it('note « Images » dont toutes les images sont montrées par un .md : pas comptée', async () => {
    const files = [
      f('C/a.md', '![[x.png]]'), f('C/b.md', '![y](img/y.png)\n\n`![[z.png]]`'),
      f('C/x.png', 'X'), f('C/img/y.png', 'Y'), f('C/img/z.png', 'Z'), f('C/d/w.png', 'W'),
    ]
    const plan = planImport(files)
    expect(nNotes(plan)).toBe(5) // a, b, « Images » de C, C/img, C/d
    // C : x montrée ; C/img : z dans du code, pas montrée ; C/d : w pas montrée
    expect(await notesToCreate(plan)).toBe(4)
    expect(await notesToCreate(planImport([f('C/a.md', '![[x.png]]'), f('C/x.png', 'X')]))).toBe(1)
    expect(await notesToCreate(planImport([f('C/x.png', 'X')]))).toBe(1)
  })
})

describe('sécurité n°3 : repères d’import et paquet .trame', () => {
  const n = makeNote('a', 'Accès VPN', 'Clients', { type: 'doc', content: [] }, originOf('Clients/Banque X/Acces VPN.md'), T0, ['Clients/Banque X/Acces VPN.md|1200|1734000000000'])
  it('cleanForShare retire origin et parts', () => {
    const c = cleanForShare(n)
    expect(c.origin).toBeUndefined()
    expect(c.parts).toBeUndefined()
    expect(c.title).toBe('Accès VPN')
  })
  it('readPackage ne reprend ni origin, ni parts, ni imported (paquets déjà envoyés)', async () => {
    const { blob } = await makePackage([{ ...n, imported: Date.now() + 1e9 }], 'P', 'motdepasse1', { m: 64, t: 1, p: 1 }, async () => undefined)
    const r = await readPackage(await blob.arrayBuffer(), 'motdepasse1')
    if (r === 'bad-password') throw new Error()
    expect(r.notes[0]).not.toHaveProperty('origin')
    expect(r.notes[0]).not.toHaveProperty('parts')
    expect(r.notes[0]).not.toHaveProperty('imported')
    expect(JSON.stringify(r)).not.toContain('Banque X')
  })
  it('knownFrom : parts abîmé ignoré, sans planter', () => {
    const bad = [{ ...n, parts: {} }, { ...n, parts: [1, null, 'C/a.md|1|' + T0] }, { ...n, parts: 'x' }] as unknown as Note[]
    const k = knownFrom(bad)
    expect([...k.parts.keys()]).toEqual(['C/a.md'])
    expect(planImport([f('C/a.md', 'x')], k).already).toBe(1)
  })
})

