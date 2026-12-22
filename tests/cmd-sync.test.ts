// 0.3.10 : bloc de note ↔ commande de 🧩 (« ⚡ En commande »), mise à jour proposée
import { describe, expect, it } from 'vitest'
import { linkedBlocks, relinkDoc } from '../src/ui/cmd-sync'
import { noteFormOf, textSum } from '../src/modules/braces'
import { detect, toTemplate } from '../src/modules/detect'

const block = (text: string, attrs: Record<string, unknown> = {}) => ({ type: 'codeBlock', attrs: { language: null, ...attrs }, content: [{ type: 'text', text }] })
const doc = (...content: object[]) => ({ type: 'doc', content })

describe('commande ↔ note', () => {
  it('forme « note » : mêmes variables, accolades du texte gardées telles quelles', () => {
    const code = 'ping 192.168.1.10 && echo ${HOME}'
    const c = detect(code)
    expect(toTemplate(code, c, true)).toContain('${{HOME}}')
    const note = toTemplate(code, c, true, false)
    expect(note).toContain('${HOME}')
    expect(note).toMatch(/\{\w+=192\.168\.1\.10\}/)
    expect(noteFormOf(toTemplate(code, c, true))).toBe(note)
  })
  it('repère les blocs liés et ceux retouchés à la main', () => {
    const t = 'ping {ip=1.2.3.4}'
    const d = doc(block(t, { cmd: 'A', cmdSum: textSum(t) }), block('ping {ip} -t', { cmd: 'A', cmdSum: textSum(t) }), block(t, { cmd: 'B', cmdSum: textSum(t) }), block('ls'))
    expect(linkedBlocks(d, 'A')).toEqual({ blocks: 2, edited: 1 })
    const n = relinkDoc(d, 'A', 'ping -c 4 {ip}') as ReturnType<typeof doc>
    const texts = (n.content as { content: { text: string }[]; attrs: { cmdSum: string } }[]).map((b) => b.content[0].text)
    expect(texts).toEqual(['ping -c 4 {ip}', 'ping -c 4 {ip}', t, 'ls'])
    expect(linkedBlocks(n, 'A')).toEqual({ blocks: 2, edited: 0 })
  })
})
