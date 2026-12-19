/// <reference types="node" />
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { section, bref, toHtml } from '../scripts/notes.mjs'
import { brief, releaseNotes, typo } from '../src/ui/update'

const log = readFileSync('CHANGELOG.md', 'utf8')
const version = JSON.parse(readFileSync('package.json', 'utf8')).version

describe('notes de version', () => {
  it('la version de package.json a sa section, avec un « En bref » court', () => {
    const s = section(log, version)
    expect(s).not.toBe('')
    const b = bref(s)
    expect(b).toMatch(/^### En bref/)
    expect(b).not.toMatch(/### Détails/)
    expect(b.length).toBeLessThan(2500)
    expect(brief(s)).toBe(b) // même découpe côté appli
  })
  it('section : s’arrête à la suivante ; absente = vide', () => {
    expect(section('## 1.0.0\n\n- a\n\n## 0.9.0\n\n- b', '1.0.0')).toBe('- a')
    expect(section('## 1.0.0\n- a', '2.0.0')).toBe('')
    expect(bref('- tout')).toBe('- tout')
  })
  it('HTML du site échappé', () => {
    const html = toHtml('### En bref\n\n- **Gras** <img src=x onerror=alert(1)> `{date}`')
    expect(html).toBe('<h3>En bref</h3>\n<ul>\n<li><b>Gras</b> &lt;img src=x onerror=alert(1)&gt; <code>{date}</code></li>\n</ul>')
  })
  it('fenêtre de mise à jour : éléments sans HTML interprété', () => {
    const div = document.createElement('div')
    div.append(...releaseNotes('### En bref\n\n- **A** <b onclick=x>b</b>\n\n### Détails\n\n- caché'))
    expect(div.querySelector('h4')?.textContent).toBe('En bref')
    expect(div.querySelectorAll('li')).toHaveLength(1)
    expect(div.querySelector('li b')?.textContent).toBe('A')
    expect(div.querySelector('[onclick]')).toBeNull()
    expect(div.textContent).not.toContain('caché')
  })

  it('typographie : « et » insécables, apostrophe courbe, le code intact (audit 0.3.8 v5, interface M4)', () => {
    expect(typo("à côté de « Trame » t'attend")).toBe('à côté de «\u00a0Trame\u00a0» t’attend')
    expect(typo("plutôt qu'« introuvable »")).toBe('plutôt qu’«\u00a0introuvable\u00a0»')
    const div = document.createElement('div')
    div.append(...releaseNotes("### En bref\n\n- **« Quoi »** l'aide `a' « b »`"))
    expect(div.querySelector('b')?.textContent).toBe('«\u00a0Quoi\u00a0»')
    expect(div.querySelector('li')?.textContent).toContain('l’aide')
    expect(div.querySelector('code')?.textContent).toBe("a' « b »")
    expect(toHtml("- l'aide « A » `l'x`")).toBe('<ul>\n<li>l’aide «\u00a0A\u00a0» <code>l\'x</code></li>\n</ul>')
  })
})
