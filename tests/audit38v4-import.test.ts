/**
 * Audit 0.3.8 (4ᵉ relecture), import d'un dossier et de l'ancien carnet.
 *  I2 : les [[ ]] des blocs de code et du code en ligne ne sont plus touchés (scripts bash intacts).
 *  I3 : au réimport, les images / fichiers ajoutés depuis sont importés ; un fichier de même chemin mais
 *       différent (modifié, ou d'un autre dossier du même nom) est signalé, pas compté « déjà importé ».
 *       Les imports faits par la 0.3.7 (notes sans `parts`) ne donnent pas de doublon.
 *  M2 : l'import de l'ancien carnet garde les dossiers (même vides) déjà créés dans Trame.
 *  M6 : en-tête YAML gardé en bloc de code.
 */
import 'fake-indexeddb/auto'
import { describe, it, expect } from 'vitest'
import { planImport, Resolver, mdToHtml, htmlToDoc, groupDoc, groupTitle, makeNote, knownFrom, partOf, originOf, shieldCode, type InFile, type Plan } from '../src/clip/folder'
import type { Note } from '../src/model'

const T0 = 1_700_000_000_000
const f = (rel: string, body = 'x', lastModified = T0): InFile => ({ rel, file: new File([body], rel.split('/').pop()!, { lastModified }) })

async function md(src: string, extra: InFile[] = []) {
  const plan = planImport([f('Vault/Cours.md', src), f('Vault/Note.md', '# Note'), ...extra])
  const r = new Resolver(plan)
  const e = plan.singles.find((x) => x.name === 'Cours.md')!
  const { html, images } = await mdToHtml(src, e, r)
  return { html, images, plan, note: plan.singles.find((x) => x.name === 'Note.md')! }
}

describe('I2 : Markdown, le code reste tel quel', () => {
  it('bloc ```bash, ${arr[[0]]}, code en ligne : crochets gardés ; vrai lien [[Note]] hors code : lien', async () => {
    const src = 'Script :\n\n```bash\nif [[ -f "$f" ]]; then echo ok; fi\narr=(1 2); echo ${arr[[0]]}\n```\n\nEt en ligne : `[[ $a == b ]]` puis voir [[Note]].\n\n~~~sh\n[[ -d /tmp ]] && ls ![[x.png]]\n~~~\n'
    const { html, note } = await md(src)
    expect(html).toContain('if [[ -f &quot;$f&quot; ]]; then')
    expect(html).toContain('echo ${arr[[0]]}')
    expect(html).toContain('<code>[[ $a == b ]]</code>')
    expect(html).toContain('[[ -d /tmp ]] &amp;&amp; ls ![[x.png]]')
    expect(html).toContain(`href="trame-note:${note.id}"`)
    const doc = JSON.stringify(await htmlToDoc(html))
    expect(doc).toContain(`"type":"noteLink","attrs":{"id":"${note.id}"`)
    expect(doc).toContain('if [[ -f \\"$f\\" ]]; then')
  })

  it('code en ligne à plusieurs accents, bloc dans une citation, bloc non fermé', async () => {
    const src = '``a ` [[b]]`` et [[Note]]\n\n> ```\n> [[ x ]]\n> ```\n\n```\n[[ y ]] jusqu’à la fin'
    const { html, note } = await md(src)
    expect(html).toContain('<code>a ` [[b]]</code>')
    expect(html).toContain(`href="trame-note:${note.id}"`)
    expect(html).toContain('[[ x ]]')
    expect(html).toContain('[[ y ]] jusqu’à la fin')
  })

  it('image montrée hors code : rangée dans la note ; la même syntaxe dans du code : texte', async () => {
    const { html, images } = await md('![[s.png]]\n\n`![[s.png]]`', [f('Vault/s.png', 'PNG')])
    expect(images.size).toBe(1)
    expect(html).toContain('<code>![[s.png]]</code>')
  })

  it('shieldCode remet tout le texte à l’identique', () => {
    const src = 'a `b` c\n```js\nx\n```\n``d`e``\n~~~\ny'
    const s = shieldCode(src)
    expect(s.text).not.toContain('`')
    expect(s.back(s.text)).toBe(src)
  })

  it('M6 : en-tête YAML gardé en bloc de code « yaml »', async () => {
    const { html } = await md('---\ntags: [tssr, linux]\naliases: [cours]\n---\n# Titre\n')
    expect(html).toMatch(/<pre><code class="language-yaml">tags: \[tssr, linux\]\naliases: \[cours\]\n<\/code><\/pre>/)
    expect(html).toContain('<h1>Titre</h1>')
  })
})

/** Simule l'import d'un plan (comme folder-ui) : notes avec origine et parts. */
async function imported(plan: Plan, t = T0 + 1000, legacy = false): Promise<Note[]> {
  const out: Note[] = []
  const r = new Resolver(plan)
  const used = new Set<string>()
  for (const e of plan.singles) {
    let shown: InFile[] = []
    if (e.kind === 'md') shown = [...(await mdToHtml(await e.file.text(), e, r)).images.values()]
    for (const x of shown) used.add(x.rel)
    out.push(makeNote(e.id, e.name, e.dir.join(' / '), { type: 'doc' }, originOf(e.rel), t, legacy ? undefined : [e, ...shown].map(partOf)))
  }
  for (const g of plan.groups) {
    const rest = g.entries.filter((e) => !used.has(e.rel))
    if (!rest.length) continue
    const gg = { ...g, entries: rest }
    out.push(makeNote(g.id, groupTitle(gg), g.dir.join(' / '), await groupDoc(gg), g.origin, t, legacy ? undefined : rest.map(partOf)))
  }
  return out
}

describe('I3 : réimport d’un dossier', () => {
  const base = [f('Cours/TP1.md', 'Voir ![[montre.png]]'), f('Cours/a.png', 'A'), f('Cours/montre.png', 'M'), f('Cours/doc.zip', 'Z')]

  it('sans nouveauté : rien à importer (pas de doublon)', async () => {
    const notes = await imported(planImport(base))
    const again = planImport(base, knownFrom(notes))
    expect(again.singles.length + again.groups.length).toBe(0)
    expect(again.already).toBe(4)
    expect(again.changed).toBe(0)
  })

  it('images et fichiers ajoutés depuis : importés (et eux seuls), dans une 2ᵉ note du dossier', async () => {
    const notes = await imported(planImport(base))
    const again = planImport([...base, f('Cours/nouvelle.png', 'N', T0 + 5000), f('Cours/autre.png', 'O', T0 + 5000), f('Cours/plus.zip', 'P', T0 + 5000)], knownFrom(notes))
    expect(again.singles).toEqual([])
    const imgs = again.groups.find((g) => g.kind === 'images')!
    expect(imgs.entries.map((e) => e.name)).toEqual(['autre.png', 'nouvelle.png'])
    expect(groupTitle(imgs)).toBe('Images — Cours (2)')
    expect(again.groups.find((g) => g.kind === 'files')!.entries.map((e) => e.name)).toEqual(['plus.zip'])
    expect(again.already).toBe(4)
    // et au 3ᵉ passage, plus rien
    const notes2 = [...notes, ...(await imported(again))]
    const third = planImport([...base, f('Cours/nouvelle.png', 'N', T0 + 5000), f('Cours/autre.png', 'O', T0 + 5000), f('Cours/plus.zip', 'P', T0 + 5000)], knownFrom(notes2))
    expect(third.singles.length + third.groups.length).toBe(0)
  })

  it('autre dossier du même nom (TP1.md différent) : signalé « modifié », pas « déjà importé », et repris si demandé', async () => {
    const notes = await imported(planImport([f('Cours/TP1.md', 'réseau 2024')]))
    const files = [f('Cours/TP1.md', 'système 2025, autre contenu', T0 + 99_000)]
    const other = planImport(files, knownFrom(notes))
    expect(other.singles.length).toBe(0)
    expect(other.already).toBe(0)
    expect(other.changed).toBe(1)
    expect(planImport(files, knownFrom(notes), { withChanged: true }).singles.map((e) => e.rel)).toEqual(['Cours/TP1.md'])
  })

  it('une note mise à la corbeille ne compte pas', async () => {
    const notes = (await imported(planImport(base))).map((n) => ({ ...n, trashed: T0 + 2 }))
    expect(planImport(base, knownFrom(notes)).already).toBe(0)
  })

  describe('compatible avec les imports de la 0.3.7 (sans parts)', () => {
    it('réimport sans nouveauté : aucun doublon (image montrée par le .md comprise)', async () => {
      const notes = await imported(planImport(base), T0 + 1000, true)
      expect(notes.every((n) => !n.parts)).toBe(true)
      const again = planImport(base, knownFrom(notes))
      expect(again.singles.length + again.groups.length).toBe(0)
      expect(again.already).toBe(4)
    })
    it('image ajoutée après l’import : importée', async () => {
      const notes = await imported(planImport(base), T0 + 1000, true)
      const again = planImport([...base, f('Cours/capture.png', 'C', T0 + 9000)], knownFrom(notes))
      expect(again.groups.map((g) => g.entries.map((e) => e.name))).toEqual([['capture.png']])
      expect(again.already).toBe(4)
    })
    it('fichier modifié après l’import : signalé, pas sauté en silence', async () => {
      const notes = await imported(planImport(base), T0 + 1000, true)
      const again = planImport([f('Cours/TP1.md', 'Voir ![[montre.png]] et plus', T0 + 9000), ...base.slice(1)], knownFrom(notes))
      expect(again.changed).toBe(1)
      expect(again.already).toBe(3)
    })
    it('ancienne forme (ensemble d’origines) : tout est sauté comme avant', () => {
      const p = planImport(base)
      const again = planImport(base, new Set([...p.singles.map((e) => originOf(e.rel)), ...p.groups.map((g) => g.origin)]))
      expect(again.already).toBe(4)
    })
  })

  it('un nouveau .md peut montrer une image déjà importée', async () => {
    const notes = await imported(planImport(base))
    const plan = planImport([...base, f('Cours/TP2.md', '![[a.png]]', T0 + 9000)], knownFrom(notes))
    expect(plan.singles.map((e) => e.name)).toEqual(['TP2.md'])
    const m = await mdToHtml('![[a.png]]', plan.singles[0], new Resolver(plan))
    expect([...m.images.values()].map((e) => e.name)).toEqual(['a.png'])
  })
})

describe('M2 : import de l’ancien carnet', () => {
  it('les dossiers créés dans Trame (même vides) restent', async () => {
    const { NoteStore } = await import('../src/store/notes')
    const s = new NoteStore(); await s.load()
    await s.setFolders([...s.folders, 'Dossier vide créé dans Trame'])
    await s.importMany([makeNote('n1', 'x', 'Réseaux IP', { type: 'doc' }, 'legacy')], [], ['Général', 'Réseaux IP'])
    expect(s.folders).toContain('Dossier vide créé dans Trame')
    expect(s.folders).toContain('Réseaux IP')
    const s2 = new NoteStore(); await s2.load()
    expect(s2.folders).toContain('Dossier vide créé dans Trame')
  })
})

describe('audit v4 ciblé I1 : réimport d’un coffre Obsidian importé en 0.3.7', () => {
  const T0 = 1_700_000_000_000
  const f = (rel: string, body = 'x', lastModified = T0) => ({ rel, file: new File([body], rel.split('/').pop()!, { lastModified }) })
  it('les images montrées par les .md ne reviennent pas en double ; une image plus récente est nouvelle', () => {
    const n = makeNote('a', 'a', 'Vault', { type: 'doc', content: [] }, originOf('Vault/a.md'), T0 + 1000)
    const plan = planImport([f('Vault/a.md', '![[img.png]]'), f('Vault/attachments/img.png', 'PNG')], knownFrom([n]))
    expect(plan.groups.length).toBe(0)
    expect(plan.already).toBe(1)
    // audit v5 : la note (vide) ne nomme pas l'image : « peut-être déjà là », à part, jamais « modifiée »
    expect(plan.changed).toBe(0)
    expect(plan.unsure).toBe(1)
    expect(planImport([f('Vault/a.md', '![[img.png]]'), f('Vault/attachments/img.png', 'PNG')], knownFrom([n]), { withChanged: true }).groups.length).toBe(0)
    expect(planImport([f('Vault/a.md', '![[img.png]]'), f('Vault/attachments/img.png', 'PNG')], knownFrom([n]), { withUnsure: true }).groups.length).toBe(1)
    const plan2 = planImport([f('Vault/a.md', '![[img.png]]'), f('Vault/attachments/img.png', 'PNG'), f('Vault/attachments/new.png', 'N', T0 + 5000)], knownFrom([n]))
    expect(plan2.groups.map((g) => g.entries.map((e) => e.name))).toEqual([['new.png']])
  })
})
