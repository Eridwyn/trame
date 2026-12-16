/** Raccourcis : on lit la lettre tapée (AZERTY compris) ; saisie rapide façon Obsidian. */
import { describe, it, expect } from 'vitest'
import { letter, ctrlKey, altKey } from '../src/ui/keys'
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
