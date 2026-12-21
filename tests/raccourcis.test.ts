/** Raccourcis : on lit la lettre tapée (AZERTY compris) ; saisie rapide façon Obsidian. */
import { describe, it, expect } from 'vitest'
import { letter, ctrlKey, altKey, headingKey } from '../src/ui/keys'
import { calloutKind, tableCells, MARKDOWN_LINK } from '../src/editor/markdown'

const ev = (key: string, code: string, m: Partial<KeyboardEventInit> = {}) => new KeyboardEvent('keydown', { key, code, ...m })

describe('lettre du raccourci', () => {
  it('AZERTY : la touche M (code Semicolon) donne m, la touche A (code KeyQ) donne a', () => {
    expect(letter(ev('m', 'Semicolon'))).toBe('m')
    expect(letter(ev('a', 'KeyQ'))).toBe('a')
    expect(altKey(ev('m', 'Semicolon', { altKey: true }), 'm')).toBe(true)
    expect(ctrlKey(ev('a', 'KeyQ', { ctrlKey: true }), 'a')).toBe(true)
    expect(ctrlKey(ev('q', 'KeyA', { ctrlKey: true }), 'a')).toBe(false)
  })
  it('Maj donne une majuscule : même lettre', () => {
    expect(ctrlKey(ev('F', 'KeyF', { ctrlKey: true, shiftKey: true }), 'f', true)).toBe(true)
    expect(ctrlKey(ev('F', 'KeyF', { ctrlKey: true, shiftKey: true }), 'f')).toBe(false)
  })
  it('Alt+lettre sur Mac (caractère spécial) : retombe sur la place de la touche', () => {
    expect(letter(ev('∂', 'KeyD', { altKey: true }))).toBe('d')
  })
  it('AltGr (Ctrl+Alt) n’est ni un raccourci Ctrl ni un raccourci Alt', () => {
    const e = ev('€', 'KeyE', { ctrlKey: true, altKey: true })
    expect(ctrlKey(e, 'e')).toBe(false)
    expect(altKey(e, 'e')).toBe(false)
  })
})

describe('titres au clavier (Ctrl+Maj+chiffre)', () => {
  it('AZERTY : Ctrl+Maj+touche 1 (e.key « 1 ») donne le titre 1, Ctrl+Maj+touche 0 le texte normal', () => {
    expect(headingKey(ev('1', 'Digit1', { ctrlKey: true, shiftKey: true }))).toBe(1)
    expect(headingKey(ev('4', 'Digit4', { ctrlKey: true, shiftKey: true }))).toBe(4)
    expect(headingKey(ev('0', 'Digit0', { ctrlKey: true, shiftKey: true }))).toBe(0)
  })
  it('QWERTY : Ctrl+Maj+1 (e.key « ! ») marche aussi, par la place de la touche', () => {
    expect(headingKey(ev('!', 'Digit1', { ctrlKey: true, shiftKey: true }))).toBe(1)
    expect(headingKey(ev('#', 'Digit3', { metaKey: true, shiftKey: true }))).toBe(3)
  })
  it('ni sans Maj, ni avec AltGr, ni pour 5…9 (7, 8, 9 : listes)', () => {
    expect(headingKey(ev('&', 'Digit1', { ctrlKey: true }))).toBeNull()
    expect(headingKey(ev('#', 'Digit3', { ctrlKey: true, altKey: true, shiftKey: true }))).toBeNull()
    expect(headingKey(ev('8', 'Digit8', { ctrlKey: true, shiftKey: true }))).toBeNull()
    expect(headingKey(ev('1', 'Digit1', { shiftKey: true }))).toBeNull()
  })
})

describe('saisie rapide', () => {
  it('types d’encadrés d’Obsidian', () => {
    expect(calloutKind('warning')).toBe('warn')
    expect(calloutKind('DANGER')).toBe('warn')
    expect(calloutKind('success')).toBe('ok')
    expect(calloutKind('note')).toBe('info')
    expect(calloutKind('inconnu')).toBe('info')
  })
  it('ligne de tableau', () => {
    expect(tableCells('| Nom | IP |')).toEqual(['Nom', 'IP'])
    expect(tableCells('|a|b|c|')).toEqual(['a', 'b', 'c'])
    expect(tableCells('pas | un tableau')).toBeNull()
    expect(tableCells('||')).toBeNull()
  })
  it('lien Markdown, mais pas une image', () => {
    expect(MARKDOWN_LINK.exec('voir [le site](https://a.fr)')?.slice(1)).toEqual(['le site', 'https://a.fr'])
    expect(MARKDOWN_LINK.test('![img](https://a.fr/x.png)')).toBe(false)
    expect(MARKDOWN_LINK.test('[x](javascript:alert(1))')).toBe(false)
  })
})

describe('supprimer la note au clavier (0.3.10)', () => {
  it('Ctrl+Maj+Suppr partout, Ctrl+Suppr seulement hors du texte', async () => {
    const { deleteNoteKey } = await import('../src/ui/keys')
    const k = (o: Partial<KeyboardEvent>) => ({ key: 'Delete', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...o }) as KeyboardEvent
    expect(deleteNoteKey(k({ ctrlKey: true, shiftKey: true }), true)).toBe(true)
    expect(deleteNoteKey(k({ ctrlKey: true }), false)).toBe(true)
    expect(deleteNoteKey(k({ ctrlKey: true }), true)).toBe(false) // efface le mot suivant dans le texte
    expect(deleteNoteKey(k({}), false)).toBe(false)
    expect(deleteNoteKey(k({ ctrlKey: true, altKey: true }), false)).toBe(false)
    expect(deleteNoteKey(k({ ctrlKey: true, key: 'Backspace' }), false)).toBe(false)
  })
})
