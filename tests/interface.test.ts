/** Lot « Interface et accessibilité » : fenêtres, palettes, toast « Annuler », focus des dossiers, vignettes. */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { askNewPassword } from '../src/share/ui'
import { palette, buildToolbar, FG_COLORS, myColors, saveMyColors } from '../src/ui/toolbar'
import { readableOn, saveLink, savedLink } from '../src/ui/backdrop'
import { Editor } from '@tiptap/core'
import { schemaExtensions } from '../src/editor/schema'
import { toast, h, dialog } from '../src/ui/dom'
import { PRESETS, presetProblem } from '../src/sync/webdav-presets'
import { wireSideKeys, rekeyFocus } from '../src/ui/sidekeys'
import { keep, _cache } from '../src/ui/thumbs'
import { newNoteFolder } from '../src/ui/newfolder'
import { ACCENTS, BG_COLORS, accentVars, contrast, hexRgb, savedTextWidth, saveTextWidth, applyTextWidth } from '../src/ui/themes'
import { themePicker } from '../src/ui/apparence'

const key = (el: Element, k: string, init: KeyboardEventInit = {}) => {
  const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init })
  el.dispatchEvent(e)
  return e
}

beforeEach(() => { document.body.innerHTML = '' })
afterEach(() => { vi.restoreAllMocks(); document.body.innerHTML = '' })

describe('« Mot de passe du partage » : fenêtre modale', () => {
  it('nom accessible, champs étiquetés, focus sur le 1er champ', async () => {
    const p = askNewPassword()
    const box = document.querySelector('.dlg')!
    expect(box.getAttribute('role')).toBe('dialog')
    expect(box.getAttribute('aria-modal')).toBe('true')
    expect(document.getElementById(box.getAttribute('aria-labelledby')!)?.textContent).toContain('Mot de passe du partage')
    const [a, b] = box.querySelectorAll('input')
    expect(a.getAttribute('aria-label')).toBeTruthy(); expect(b.getAttribute('aria-label')).toBeTruthy()
    expect(document.activeElement).toBe(a)
    key(a, 'Escape')
    expect(await p).toBeNull()
    expect(document.querySelector('.overlay')).toBeNull()
  })

  it('Entrée sur « Annuler » ne crée JAMAIS le partage', async () => {
    const p = askNewPassword()
    const [a, b] = document.querySelectorAll<HTMLInputElement>('.dlg input')
    a.value = b.value = 'motdepasse-solide'
    const no = [...document.querySelectorAll<HTMLButtonElement>('.dlg button')].find((x) => x.textContent === 'Annuler')!
    no.focus()
    // le navigateur : keydown Entrée sur un bouton, puis click
    const e = key(no, 'Enter')
    if (!e.defaultPrevented) no.click()
    expect(await p).toBeNull()
  })

  it('Entrée dans le 2e champ = « Créer le partage » ; mots de passe différents : refusé', async () => {
    const p = askNewPassword()
    const [a, b] = document.querySelectorAll<HTMLInputElement>('.dlg input')
    a.value = 'motdepasse-solide'; b.value = 'autre-chose-123'
    key(b, 'Enter')
    expect(document.querySelector('.dlg [role=alert]')?.textContent).toMatch(/différents/)
    b.value = a.value
    key(b, 'Enter')
    expect(await p).toBe('motdepasse-solide')
  })
})

describe('palettes de couleur', () => {
  const make = () => {
    const apply = vi.fn()
    const w = palette('A', 'Couleur du texte', ['#dc2626', '#2563eb'], apply, 'fgpal')
    document.body.append(w)
    return { w, apply, main: w.querySelector<HTMLButtonElement>('button')!, pal: w.querySelector<HTMLElement>('.pal')! }
  }

  it('pastilles nommées en français (pas le code hexadécimal)', () => {
    const { pal } = make()
    const names = [...pal.querySelectorAll('button')].map((b) => b.getAttribute('aria-label'))
    expect(names).toEqual(['Rouge', 'Bleu', 'Aucune couleur'])
  })

  it('au clavier : Entrée sur une pastille applique la couleur (click sans souris)', () => {
    const { main, pal, apply } = make()
    main.click()
    expect(pal.classList.contains('open')).toBe(true)
    expect(main.getAttribute('aria-expanded')).toBe('true')
    const blue = pal.querySelectorAll('button')[1]
    blue.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }))
    expect(apply).toHaveBeenCalledWith('#2563eb')
    expect(pal.classList.contains('open')).toBe(false)
  })

  it('à la souris : appliquée une seule fois (mousedown), le click qui suit ne rejoue pas', () => {
    const { main, pal, apply } = make()
    main.click()
    const red = pal.querySelectorAll('button')[0]
    red.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
    red.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
    expect(apply).toHaveBeenCalledTimes(1)
  })

  it('Échap referme et rend le focus au bouton', () => {
    const { main, pal } = make()
    main.click()
    const b = pal.querySelector('button')!
    b.focus()
    key(b, 'Escape')
    expect(pal.classList.contains('open')).toBe(false)
    expect(document.activeElement).toBe(main)
  })

  it('placée en position fixe sous son bouton (hors de la rangée qui défile)', () => {
    const { main, pal } = make()
    vi.spyOn(main, 'getBoundingClientRect').mockReturnValue({ left: 50, right: 94, top: 100, bottom: 144, width: 44, height: 44, x: 50, y: 100, toJSON() {} } as DOMRect)
    main.click()
    expect(pal.style.left).toBe('50px')
    expect(pal.style.top).toBe('148px')
  })
})

describe('toast « Annuler » au clavier', () => {
  it('Ctrl+Z (hors zone de saisie) lance l’action, une seule fois', () => {
    const run = vi.fn()
    toast('Note mise à la corbeille', 8000, { label: 'Annuler', run })
    expect(document.querySelector('#toast button')?.textContent).toContain('Ctrl+Z')
    key(document.body, 'z', { ctrlKey: true })
    key(document.body, 'z', { ctrlKey: true })
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('dans un champ ou l’éditeur, Ctrl+Z garde son sens', () => {
    const run = vi.fn()
    const input = h('input')
    document.body.append(input)
    toast('Note mise à la corbeille', 8000, { label: 'Annuler', run })
    input.focus()
    key(input, 'z', { ctrlKey: true })
    expect(run).not.toHaveBeenCalled()
  })
})

describe('dossier renommé au clavier : le focus suit le nouveau nom', () => {
  it('rekeyFocus', async () => {
    document.body.innerHTML = '<div id="folders"></div><div id="notes"></div>'
    const fBox = document.getElementById('folders')!
    const render = (names: string[]) => {
      fBox.innerHTML = ''
      for (const n of names) fBox.append(h('div', { class: 'folder' + (n === 'all' ? ' active' : ''), title: n, textContent: n }))
    }
    wireSideKeys()
    render(['all', 'Général'])
    await new Promise((r) => setTimeout(r, 0))
    const g = fBox.querySelector<HTMLElement>('[title="Général"]')!
    g.focus()
    rekeyFocus((k) => (k === 'Général' ? 'Divers' : k))
    render(['all', 'Divers'])
    await new Promise((r) => setTimeout(r, 0))
    expect((document.activeElement as HTMLElement).title).toBe('Divers')
  })
})

describe('vignettes (cache plein, toutes affichées)', () => {
  it('la nouvelle vignette n’est pas rendue avant affichage, et pas de querySelector par vignette', () => {
    _cache.clear()
    const revoked: string[] = []
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation((u) => { revoked.push(u) })
    for (let i = 0; i < 300; i++) {
      keep('asset:' + i, 'blob:t/' + i)
      document.body.append(h('img', { src: 'blob:t/' + i }))
    }
    const qs = vi.spyOn(document, 'querySelector')
    keep('asset:new', 'blob:t/new')
    expect(revoked).toEqual([])
    expect(_cache.get('asset:new')).toBe('blob:t/new')
    expect(qs).not.toHaveBeenCalled()
    // une carte disparaît : la plus ancienne non affichée est rendue, le cache revient à 300
    // la carte affiche « new » ; une autre carte disparaît : seule son image (la plus ancienne) est rendue
    document.body.append(h('img', { src: 'blob:t/new' }))
    document.querySelector('img')!.remove()
    keep('asset:new2', 'blob:t/new2')
    expect(revoked).toEqual(['blob:t/0'])
    expect(_cache.size).toBe(301) // le reste est affiché (et new2 pas encore posée)
  })
})

describe('« Nouvelle note » : jamais dans « Modèles » par défaut', () => {
  const folders = ['Modèles', 'Modèles / Réseau', 'Réseau', 'Cours']
  it('modèle ouvert, « Toutes les notes » : premier dossier ordinaire', () => {
    expect(newNoteFolder(null, 'Modèles', folders)).toBe('Réseau')
    expect(newNoteFolder(null, 'Modèles / Réseau', folders)).toBe('Réseau')
  })
  it('note ordinaire ouverte : son dossier', () => { expect(newNoteFolder(null, 'Cours', folders)).toBe('Cours') })
  it('« Modèles » choisi dans la barre latérale : respecté', () => { expect(newNoteFolder('Modèles', 'Cours', folders)).toBe('Modèles') })
  it('aucun dossier ordinaire : « Général »', () => { expect(newNoteFolder(null, 'Modèles', ['Modèles'])).toBe('Général') })
})

describe('liens lisibles dans chaque thème de couleur', () => {
  it('accent calculé : ≥ 4,5:1 sur le fond, les fenêtres, l’accent pâle, les boutons et les bandeaux', () => {
    for (const t of Object.values(BG_COLORS)) {
      for (const [, , hex] of [...ACCENTS, ['x', 'x', '#facc15'], ['y', 'y', '#22d3ee']] as [string, string, string][]) {
        const v = accentVars(hex, t.base === 'dark', t.bg, t.panel, t.more)
        for (const surf of [t.bg, t.panel, v['--accent-soft'], ...t.more]) {
          expect(contrast(hexRgb(v['--link']), hexRgb(surf))).toBeGreaterThanOrEqual(4.5)
        }
      }
    }
  })
  it('indigo d’origine (couleurs écrites dans styles.css) : idem', () => {
    // clair : #4343bf ; sombre : --link #9393f6 sur fond, panneau, survol, accent pâle #2a2b4a, bandeaux
    for (const s of [BG_COLORS.light.bg, BG_COLORS.light.panel, '#e8e8fc', ...BG_COLORS.light.more]) expect(contrast(hexRgb('#4343bf'), hexRgb(s))).toBeGreaterThanOrEqual(4.5)
    for (const s of [BG_COLORS.dark.bg, BG_COLORS.dark.panel, '#2a2b4a', ...BG_COLORS.dark.more]) expect(contrast(hexRgb('#9393f6'), hexRgb(s))).toBeGreaterThanOrEqual(4.5)
  })
})

describe('formulaire WebDAV : messages et focus', () => {
  const kd = PRESETS.find((p) => p.id === 'kdrive')!
  it('les marques gardent leurs majuscules, et le champ fautif est désigné', () => {
    expect(presetProblem(kd, '', '')).toEqual({ msg: 'Indique : numéro du kDrive.', field: 'server' })
    expect(presetProblem(kd, '123', '')).toEqual({ msg: 'Indique : adresse e-mail Infomaniak.', field: 'user' })
  })
  it('dialog({ focus }) : le focus va sur le champ à corriger', () => {
    const inp = h('input', {})
    void dialog({ title: 'T', body: h('div', {}, inp), ok: 'Tester', focus: inp })
    expect(document.activeElement).toBe(inp)
  })
})

describe('barre de mise en forme : note non modifiable', () => {
  it('setOff(true) désactive tous les boutons ; setOff(false) rend leur état (Annuler reste grisé sans historique)', () => {
    const root = h('div', {}); document.body.append(root)
    const ed = new Editor({ extensions: schemaExtensions(), content: '<p>a</p>' })
    const tb = buildToolbar(root, ed)
    const bold = root.querySelector<HTMLButtonElement>('button[title^="Gras"]')!
    const undo = root.querySelector<HTMLButtonElement>('button[title^="Annuler"]')!
    expect(bold.disabled).toBe(false)
    tb.setOff(true)
    expect([...root.querySelectorAll<HTMLButtonElement>('button')].every((b) => b.disabled)).toBe(true)
    ed.commands.setContent('<p>b</p>') // une transaction ne réactive rien
    expect(undo.disabled).toBe(true)
    tb.setOff(false)
    expect(bold.disabled).toBe(false)
    expect(undo.disabled).toBe(!ed.can().undo())
    ed.destroy()
  })
})

describe('réglage « Largeur du texte »', () => {
  afterEach(() => { localStorage.removeItem('trame-textw'); delete document.documentElement.dataset.textw })
  it('confort par défaut (valeur inconnue ignorée), mémorisé sur l’appareil, posé sur <html>', () => {
    expect(savedTextWidth()).toBe('confort')
    localStorage.setItem('trame-textw', 'n’importe quoi')
    expect(savedTextWidth()).toBe('confort')
    saveTextWidth('plein')
    expect(localStorage.getItem('trame-textw')).toBe('plein')
    expect(document.documentElement.dataset.textw).toBe('plein')
    applyTextWidth('confort')
    expect(document.documentElement.dataset.textw).toBeUndefined()
  })
  it('dans le choix du thème : trois boutons radio, un clic change et garde la sélection', () => {
    const box = themePicker(); document.body.append(box)
    const group = box.querySelector('[aria-label="Largeur du texte des notes"]')!
    const radios = [...group.querySelectorAll<HTMLButtonElement>('[role=radio]')]
    expect(radios.map((r) => r.textContent)).toEqual(['Confort', 'Large', 'Pleine largeur'])
    expect(radios[0].getAttribute('aria-checked')).toBe('true')
    radios[1].focus(); radios[1].click()
    expect(savedTextWidth()).toBe('large')
    const again = box.querySelectorAll<HTMLButtonElement>('[aria-label="Largeur du texte des notes"] [role=radio]')
    expect(again[1].getAttribute('aria-checked')).toBe('true')
    expect(document.activeElement).toBe(again[1])
  })
})

describe('0.3.10 : couleurs du texte et des liens', () => {
  it('palette du texte : noir et blanc proposés, « Auto » écrit en toutes lettres', () => {
    const w = palette('A', 'Couleur du texte', FG_COLORS, vi.fn(), 'fgpal-essai', true, 'Auto')
    const labels = [...w.querySelectorAll('.pal button')].map((b) => b.getAttribute('aria-label'))
    expect(labels.slice(0, 2)).toEqual(['Noir', 'Blanc'])
    expect(w.querySelector('.pal-none')!.textContent).toBe('Auto')
  })

  it('« Autre couleur » est gardée dans « Mes couleurs », et se retire', () => {
    localStorage.removeItem('trame-mes-couleurs-essai2')
    const apply = vi.fn()
    const w = palette('A', 'Couleur du texte', FG_COLORS, apply, 'essai2', true, 'Auto')
    document.body.append(w)
    const input = w.querySelector<HTMLInputElement>('input[type=color]')!
    input.value = '#123456'; input.dispatchEvent(new Event('change'))
    expect(apply).toHaveBeenCalledWith('#123456')
    expect(myColors('essai2')).toEqual(['#123456'])
    expect(w.querySelector<HTMLElement>('.pal-mine')!.hidden).toBe(false)
    w.querySelector<HTMLButtonElement>('.pal-del')!.click()
    expect(myColors('essai2')).toEqual([])
    expect(w.querySelector<HTMLElement>('.pal-mine')!.hidden).toBe(true)
    saveMyColors('essai2', Array.from({ length: 14 }, (_, i) => '#0000' + String(i).padStart(2, '0')))
    expect(myColors('essai2').length).toBe(10)
  })

  it('couleur des liens : rapprochée juste assez pour se lire sur fond clair et sombre', () => {
    const light = readableOn('#ffd400', '#f6f7fb'), dark = readableOn('#1e3a8a', '#1c1e2b')
    expect(contrast(hexRgb(light), hexRgb('#f6f7fb'))).toBeGreaterThanOrEqual(4.5)
    expect(contrast(hexRgb(dark), hexRgb('#1c1e2b'))).toBeGreaterThanOrEqual(4.5)
    expect(readableOn('#2563eb', '#f6f7fb')).toBe('#2563eb') // déjà lisible : gardée telle quelle
    saveLink('#16a34a')
    expect(savedLink()).toBe('#16a34a')
    expect(document.documentElement.dataset.lookLink).toBe('1')
    saveLink('auto')
    expect(document.documentElement.dataset.lookLink).toBeUndefined()
  })
})
