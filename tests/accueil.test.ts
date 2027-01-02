import { describe, it, expect } from 'vitest'
import { buildGraph, filterGraph, colorOf, folderIndex, folderLegend, autoColor, equipmentOfSvg, factsOf, DEFAULT_FILTERS } from '../src/graph/data'
import { openTasks, checkTask, uncheckTask, loadDash, defaultBoard, dayTitle } from '../src/ui/dashboard'
import { matchCommands, cmdMode, setCommands, type Command } from '../src/ui/palette'
import { accentVars, contrast, hexRgb } from '../src/ui/themes'
import type { Note } from '../src/model'
import type { JSONContent } from '@tiptap/core'

const p = (...content: JSONContent[]): JSONContent => ({ type: 'paragraph', content })
const t = (text: string): JSONContent => ({ type: 'text', text })
const link = (id: string): JSONContent => ({ type: 'noteLink', attrs: { id, title: id } })
const note = (id: string, folder: string, ...content: JSONContent[]): Note => ({ id, title: id.toUpperCase(), folder, doc: { type: 'doc', content }, created: 0, updated: 0, pinned: false })

describe('graphe des liens', () => {
  const notes = [
    note('a', 'Réseau', p(t('voir '), link('b'), t(' #vlan'))),
    note('b', 'Réseau / VLAN', p(link('a'), link('c'))),
    note('c', 'Cours', p(t('rien'))),
    note('d', 'Cours', p(t('seule'))),
    { ...note('e', 'Cours', p(link('a'))), trashed: 1 },
  ]
  const text = (id: string) => ({ a: 'voir B #vlan', b: '', c: 'rien', d: 'seule SW1 ici', e: '' } as Record<string, string>)[id] ?? ''
  const src = { notes, text }

  it('liens [[ ]] sans doublon ni lien vers la corbeille', () => {
    const g = buildGraph(src, { showTags: false, attachments: false, equipment: false })
    expect(g.nodes.map((n) => n.id).sort()).toEqual(['a', 'b', 'c', 'd'])
    expect(g.links.length).toBe(2) // a–b (une seule fois), b–c
  })
  it('tags en points', () => {
    const g = buildGraph(src, { showTags: true, attachments: false, equipment: false })
    expect(g.nodes.find((n) => n.id === 'tag:vlan')?.label).toBe('#vlan')
  })
  it('filtres : dossier avec sous-dossiers, orphelines, recherche, graphe local', () => {
    const g = buildGraph(src, { showTags: false, attachments: false, equipment: false })
    expect(filterGraph(g, { ...DEFAULT_FILTERS, folders: ['Réseau'] }, null).nodes.map((n) => n.id).sort()).toEqual(['a', 'b'])
    expect(filterGraph(g, { ...DEFAULT_FILTERS, orphans: false }, null).nodes.map((n) => n.id).sort()).toEqual(['a', 'b', 'c'])
    expect(filterGraph(g, { ...DEFAULT_FILTERS, search: 'c' }, null).nodes.map((n) => n.id).sort()).toEqual(['b', 'c'])
    expect(filterGraph(g, { ...DEFAULT_FILTERS, depth: 1 }, 'a').nodes.map((n) => n.id).sort()).toEqual(['a', 'b'])
    expect(filterGraph(g, { ...DEFAULT_FILTERS, depth: 2 }, 'a').nodes.map((n) => n.id).sort()).toEqual(['a', 'b', 'c'])
  })
  it('équipements des schémas : reliés à la note du schéma et aux notes qui les citent', () => {
    const withDrawing = [...notes, note('s', 'Labo', { type: 'drawing', attrs: { src: 'asset:x' } })]
    const g = buildGraph({ notes: withDrawing, text, equipment: (s) => (s === 'asset:x' ? ['SW1', 'R'] : undefined) }, { showTags: false, attachments: false, equipment: true })
    const eq = g.nodes.find((n) => n.id === 'eq:sw1')!
    expect(eq.kind).toBe('eq')
    const linked = g.links.filter((l) => l.t === 'eq:sw1' || l.s === 'eq:sw1').map((l) => (l.s === 'eq:sw1' ? l.t : l.s)).sort()
    expect(linked).toEqual(['d', 's']) // le schéma, et la note qui cite « SW1 »
  })
  it('lit les équipements dans le SVG d’un dessin', () => {
    const data = { els: [{ t: 'stamp', k: 'switch', p: { name: 'SW-Core' } }, { t: 'stamp', lb: 'R1\n10.0.0.1' }, { t: 'line' }, { t: 'stamp', lb: '<img src=x>' }] }
    const svg = `<svg><metadata id='inkdata'>${JSON.stringify(data).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</metadata></svg>`
    expect(equipmentOfSvg(svg)).toEqual(['SW-Core', 'R1', '<img src=x>'])
    expect(equipmentOfSvg('<svg></svg>')).toEqual([])
    expect(equipmentOfSvg("<svg><metadata id='inkdata'>{abîmé</metadata></svg>")).toEqual([])
    expect(equipmentOfSvg('<metadata x'.repeat(5000) + svg)).toEqual(['SW-Core', 'R1', '<img src=x>'])
  })
  it('couleurs : groupes d’abord, sinon une couleur par dossier (sous-dossiers compris)', () => {
    const g = buildGraph(src, { showTags: false, attachments: false, equipment: false })
    const idx = folderIndex(g.nodes)
    const pal = ['#1', '#2', '#3', '#tag']
    const col = (id: string, groups = [] as { kind: 'folder' | 'tag' | 'title'; value: string; color: string }[]) => colorOf(g.nodes.find((n) => n.id === id)!, groups, () => [], idx, pal, '#x')
    expect(col('a')).not.toBe(col('b')) // Réseau et Réseau / VLAN : deux couleurs
    expect(col('a')).not.toBe(col('c'))
    expect(col('c')).toBe(col('d')) // même dossier
    expect(col('c', [{ kind: 'title', value: 'C', color: '#f00' }])).toBe('#f00')
    expect(col('b', [{ kind: 'folder', value: 'réseau', color: '#0f0' }])).toBe('#0f0')
    expect(colorOf(g.nodes.find((n) => n.id === 'a')!, [], () => [], null, pal, '#x')).toBe('#x') // case décochée
  })
  it('couleur automatique : tout rangé sous un même dossier → quand même une couleur par sous-dossier', () => {
    const ns = ['Linux', 'Windows', 'Réseau / VLAN', 'Réseau / Switch', 'Cours / IA'].map((f, i) => note('n' + i, 'Formation TSSR / ' + f, p(t('x'))))
    const g = buildGraph({ notes: [...ns, note('g', 'Général', p(t('y')))], text: () => '' }, { showTags: false, attachments: false, equipment: false })
    const idx = folderIndex(g.nodes)
    const pal = ['#1', '#2', '#3', '#tag']
    const cols = g.nodes.map((n) => colorOf(n, [], () => [], idx, pal, '#x'))
    expect(new Set(cols).size).toBe(6)
    expect(cols).not.toContain('#tag')
    expect(folderLegend(g.nodes, idx, pal).map((l) => l.count)).toEqual([1, 1, 1, 1, 1, 1])
  })
  it('couleurs calculées au-delà de la palette : distinctes, plus claires en sombre', () => {
    const pal = ['#1', '#2', '#tag']
    const many = Array.from({ length: 40 }, (_, i) => autoColor(i, pal))
    expect(new Set(many).size).toBe(40)
    expect(many).not.toContain('#tag')
    const light = (c: string) => Number(/ (\d+)%\)$/.exec(c)![1])
    expect(light(autoColor(5, pal, true))).toBeGreaterThan(light(autoColor(5, pal, false)))
  })
  it('faits d’une note mémorisés par version du document', () => {
    const n = notes[0]
    expect(factsOf(n.doc, 'x')).toBe(factsOf(n.doc, 'x'))
  })
})

describe('tableau de bord', () => {
  const doc: JSONContent = { type: 'doc', content: [{ type: 'taskList', content: [
    { type: 'taskItem', attrs: { checked: false }, content: [p(t('Faire A')), { type: 'taskList', content: [{ type: 'taskItem', attrs: { checked: false }, content: [p(t('Sous B'))] }] }] },
    { type: 'taskItem', attrs: { checked: true }, content: [p(t('Déjà fait'))] },
  ] }] }
  it('liste les cases non cochées (sans le texte des sous-tâches)', () => {
    expect(openTasks(doc).map((x) => x.text)).toEqual(['Faire A', 'Sous B'])
  })
  it('coche une case sur une copie ; refuse si la note a changé', () => {
    const [a] = openTasks(doc)
    const out = checkTask(doc, a.path, a.text)!
    expect(openTasks(out).map((x) => x.text)).toEqual(['Sous B'])
    expect(openTasks(doc).length).toBe(2) // l'original n'a pas bougé
    expect(checkTask(doc, a.path, 'Autre texte')).toBeNull()
    expect(checkTask(doc, [9, 9], 'Faire A')).toBeNull()
    // « Annuler » : seulement la même case, toujours cochée
    expect(openTasks(uncheckTask(out, a.path, a.text)!).length).toBe(2)
    expect(uncheckTask(out, a.path, 'Autre texte')).toBeNull()
    expect(uncheckTask(doc, a.path, a.text)).toBeNull() // pas cochée
  })
  it('disposition abîmée ou inconnue : jamais d’écran vide', () => {
    expect(loadDash('{pas du json').boards[0].widgets.length).toBe(defaultBoard().widgets.length)
    const s = loadDash(JSON.stringify({ boards: [{ id: 'x', name: 'Cours', widgets: [{ id: '1', type: 'inconnu' }, { id: '2', type: 'ip', w: 99, h: -3 }] }], cur: 'zz', start: 'last', v: 2 }))
    expect(s.boards[0].widgets).toEqual([{ id: '2', type: 'ip', w: 4, h: 1 }])
    expect(s.cur).toBe('x')
    expect(s.start).toBe('last')
  })
  it('disposition d’avant la 0.3.0 : le calendrier est ajouté une seule fois, après « À faire »', () => {
    const old = JSON.stringify({ boards: [{ id: 'a', name: 'Accueil', widgets: [{ id: '1', type: 'taches' }, { id: '2', type: 'ip' }] }, { id: 'b', name: 'Cours', widgets: [] }], cur: 'a' })
    const s = loadDash(old)
    expect(s.boards[0].widgets.map((w) => w.type)).toEqual(['taches', 'calendrier', 'ip'])
    expect(s.boards[1].widgets).toEqual([])
    expect(s.v).toBe(2)
    // retiré ensuite par la personne : il ne revient pas
    const again = loadDash(JSON.stringify({ ...JSON.parse(old), v: 2 }))
    expect(again.boards[0].widgets.map((w) => w.type)).toEqual(['taches', 'ip'])
  })
  it('titre de la note du jour, triable', () => {
    expect(dayTitle(new Date(2026, 11, 17))).toMatch(/^2026-12-17 · jeudi 17 décembre$/)
  })
})

describe('palette', () => {
  const run = () => {}
  const cmds: Command[] = [
    { name: 'synchro', icon: '', label: 'Synchronisation', also: ['drive'], run },
    { name: 'theme', icon: '', label: 'Thème : fond et couleur', run },
    { name: 'graphe', icon: '', label: 'Graphe des liens', run },
  ]
  it('début du nom d’abord, puis libellé et synonymes ; accents ignorés', () => {
    expect(matchCommands(cmds, 'th').map((c) => c.name)).toEqual(['theme'])
    expect(matchCommands(cmds, 'dri').map((c) => c.name)).toEqual(['synchro'])
    expect(matchCommands(cmds, 'thème').map((c) => c.name)).toEqual(['theme'])
    expect(matchCommands(cmds, 'liens').map((c) => c.name)).toEqual(['graphe'])
    expect(matchCommands(cmds, '').length).toBe(3)
  })
  it('le nom entier passe avant une commande voisine : /ranger puis Entrée range les notes', () => {
    const l: Command[] = [{ name: 'texte-en-tableau', icon: '', label: 'Ranger du texte', also: ['ranger-texte'], run }, { name: 'ranger', icon: '', label: 'Ranger mes notes', run }]
    expect(matchCommands(l, 'ranger').map((c) => c.name)).toEqual(['ranger', 'texte-en-tableau'])
  })
  it('« / » + commande ; un chemin reste une recherche', () => {
    setCommands(cmds)
    const app = {} as never
    expect(cmdMode(app, '/')).toBe(true)
    expect(cmdMode(app, '/th')).toBe(true)
    expect(cmdMode(app, '/theme sombre')).toBe(true)
    expect(cmdMode(app, '/etc/hosts')).toBe(false)
    expect(cmdMode(app, '/var/log')).toBe(false)
    expect(cmdMode(app, '/zzz')).toBe(false)
    expect(cmdMode(app, 'theme')).toBe(false)
  })
})

describe('thèmes', () => {
  it('accent : texte lisible sur le fond, boutons lisibles en blanc, sur clair comme sur sombre', () => {
    for (const hex of ['#7c3aed', '#facc15', '#22d3ee', '#111111', '#ffffff']) {
      for (const [dark, bg] of [[false, '#f6f7fb'], [true, '#14161f'], [true, '#000000'], [false, '#f4efe4']] as [boolean, string][]) {
        const v = accentVars(hex, dark, bg, bg)
        expect(contrast(hexRgb(v['--accent']), hexRgb(bg))).toBeGreaterThanOrEqual(4.5)
        expect(contrast(hexRgb(v['--accent-fill']), [255, 255, 255])).toBeGreaterThanOrEqual(4.5)
      }
    }
  })
})
