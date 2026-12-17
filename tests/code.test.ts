import { beforeAll, describe, it, expect } from 'vitest'
import { colorize, colorizeCached, langId, MAX_COLOR, MAX_AUTO, loadCodeColors } from '../src/editor/code'
import { noteBody } from '../src/share/render'

// couleurs chargées à la demande : chargées une fois avant les essais
beforeAll(() => loadCodeColors())

describe('blocs de code colorés', () => {
  it('reconnaît les noms usuels', () => {
    expect(langId('ps1')).toBe('powershell')
    expect(langId('Cisco-IOS')).toBe('cisco')
    expect(langId('cmd')).toBe('dos')
    expect(langId('sh')).toBe('bash')
    expect(langId('inconnu')).toBeNull()
    expect(langId(null)).toBeNull()
  })

  it('colore PowerShell et Cisco IOS', () => {
    const ps = colorize('Get-ChildItem -Path C:\\ | Where-Object { $_.Length -gt 10 }', 'powershell')
    expect(ps.spans.length).toBeGreaterThan(2)
    const ios = colorize('R1(config)# interface Gi0/1\n ip address 192.168.1.1 255.255.255.0\n no shutdown\n! commentaire', 'cisco')
    const cls = ios.spans.map((s) => s[2])
    expect(cls).toContain('hljs-meta')
    expect(cls).toContain('hljs-title')
    expect(cls).toContain('hljs-number')
    expect(cls).toContain('hljs-comment')
    expect(cls).toContain('hljs-keyword')
  })

  it('les morceaux colorés restent dans le texte et dans l’ordre', () => {
    const t = 'for i in $(seq 1 3); do echo "n°$i"; done'
    const { spans } = colorize(t, 'bash')
    let at = 0
    for (const [a, b] of spans) { expect(a).toBeGreaterThanOrEqual(0); expect(b).toBeLessThanOrEqual(t.length); expect(b).toBeGreaterThan(a); at = Math.max(at, a) }
    expect(at).toBeLessThan(t.length)
  })

  it('auto : devine un langage évident, laisse en brut une sortie de commande', () => {
    expect(colorize('def f(x):\n    return [i for i in range(x)]\n\nimport os\nprint(os.getcwd())', null).lang).toBe('python')
    expect(colorize('Réponse de 8.8.8.8 : octets=32 temps=12 ms', null).spans).toEqual([])
  })

  it('les très gros blocs ne sont pas colorés (frappe toujours fluide)', () => {
    expect(colorize('x'.repeat(MAX_COLOR + 1), 'bash').spans).toEqual([])
    expect(colorize('echo a\n'.repeat(MAX_AUTO), null).spans).toEqual([])
  })

  it('mémoire : même texte, même résultat sans recalcul', () => {
    const a = colorizeCached('echo hi', 'bash'), b = colorizeCached('echo hi', 'bash')
    expect(a).toBe(b)
  })

  it('page partagée : couleurs ajoutées sans HTML injecté', () => {
    const doc = { type: 'doc', content: [{ type: 'codeBlock', attrs: { language: 'bash' }, content: [{ type: 'text', text: 'echo "<img src=x onerror=alert(1)>"' }] }] }
    const html = noteBody(doc, new Set())
    expect(html).toContain('hljs-')
    expect(html).not.toContain('<img')
    expect(html).toContain('&lt;img')
  })
})
