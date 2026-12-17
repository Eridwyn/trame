// Empreintes des scripts du dessin (CSP) : identiques que le fichier soit en fins de ligne Unix ou Windows.
// Trame.exe est fabriqué sous Windows (fichiers extraits en CRLF) ; le navigateur, lui, lit toujours des LF.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { dessinCsp } from '../vite.config'

const sha = (s: string) => `'sha256-${createHash('sha256').update(s, 'utf8').digest('base64')}'`

describe('CSP du module de dessin', () => {
  it('calcule l’empreinte sur le texte tel que le navigateur le lit (CRLF → LF)', () => {
    const lf = 'let a=1\nlet b=2\n'
    const policy = dessinCsp(`<script>${lf.replace(/\n/g, '\r\n')}</script><script src="x.js"></script>`)
    expect(policy).toContain(sha(lf))
    expect(policy).not.toContain(sha(lf.replace(/\n/g, '\r\n')))
  })
  it('legacy/dessin.html : même politique en LF et en CRLF', () => {
    const html = readFileSync(join(process.cwd(), 'legacy/dessin.html'), 'utf8').replace(/\r\n?/g, '\n')
    expect(dessinCsp(html.replace(/\n/g, '\r\n'))).toBe(dessinCsp(html))
  })
})
