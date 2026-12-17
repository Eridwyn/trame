import { beforeAll, describe, it, expect, afterEach, vi } from 'vitest'
import { Editor } from '@tiptap/core'
import { schemaExtensions } from '../src/editor/schema'
import { colorKey, guessed, IDLE_MS, LIVE_MAX , loadCodeColors } from '../src/editor/code'

// couleurs chargées à la demande : chargées une fois avant les essais
beforeAll(() => loadCodeColors())

const open: Editor[] = []
afterEach(() => { open.splice(0).forEach((e) => e.destroy()); vi.useRealTimers() })
const make = (html: string) => { const e = new Editor({ extensions: schemaExtensions(), content: html }); open.push(e); return e }
const decos = (e: Editor) => colorKey.getState(e.state)!.set.find().length
const codeEnd = (e: Editor) => { let end = 0; e.state.doc.descendants((n, p) => { if (n.type.name === 'codeBlock') end = p + n.nodeSize - 1; return true }); return end }

describe('couleurs des blocs de code dans l’éditeur', () => {
  it('colore au chargement, puis seulement le bloc modifié', () => {
    const e = make('<pre><code class="language-bash">echo a</code></pre><pre><code class="language-bash">ls -la /tmp</code></pre>')
    const before = decos(e)
    expect(before).toBeGreaterThan(0)
    e.view.dispatch(e.state.tr.insertText(' | grep x', codeEnd(e)))
    expect(decos(e)).toBeGreaterThanOrEqual(before)
  })

  it('auto : garde le langage deviné pendant la frappe, redevine au repos', () => {
    vi.useFakeTimers()
    const ps = 'Get-ChildItem -Path C:\\Temp | Where-Object { $_.Length -gt 10 } | Select-Object Name\nGet-Service | Where-Object { $_.Status -eq "Running" }'
    const e = make(`<pre><code>${ps}</code></pre>`)
    const node = () => e.state.doc.firstChild!
    expect(guessed.get(node())).toBe('powershell')
    e.view.dispatch(e.state.tr.insertText('\nGet-Process', codeEnd(e)))
    expect(guessed.get(node())).toBe('powershell')
    expect(colorKey.getState(e.state)!.pending).toBe(true)
    vi.advanceTimersByTime(IDLE_MS + 10)
    expect(colorKey.getState(e.state)!.pending).toBe(false)
    expect(guessed.get(node())).toBe('powershell')
    expect(decos(e)).toBeGreaterThan(3)
  })

  it('gros bloc : couleurs gardées pendant la frappe, recalculées au repos', () => {
    vi.useFakeTimers()
    const big = 'echo "ligne"\n'.repeat(Math.ceil(LIVE_MAX / 13) + 10)
    const e = make(`<pre><code class="language-bash">${big}</code></pre>`)
    const n0 = decos(e)
    e.view.dispatch(e.state.tr.insertText('echo fin\n', codeEnd(e)))
    expect(colorKey.getState(e.state)!.pending).toBe(true)
    expect(decos(e)).toBe(n0) // anciennes couleurs, décalées
    vi.advanceTimersByTime(IDLE_MS + 10)
    expect(decos(e)).toBeGreaterThan(n0)
  })

  it('annuler remet les couleurs', () => {
    const e = make('<p>a</p><pre><code class="language-bash">echo a</code></pre>')
    const n0 = decos(e)
    const from = 3, to = e.state.doc.content.size
    e.view.dispatch(e.state.tr.delete(from, to))
    expect(decos(e)).toBe(0)
    e.commands.undo()
    expect(decos(e)).toBe(n0)
  })
})
