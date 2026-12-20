/** Audit 0.3.8 v6 (cible M4) et v4 (interface M7) : aperçu des versions, nom lisible du modèle d'IA. */
import { describe, it, expect, afterEach, vi } from 'vitest'
import { Editor } from '@tiptap/core'
import { schemaExtensions } from '../src/editor/schema'
import { ctx } from '../src/editor/context'
import { modelLabel } from '../src/ai/providers'

describe('nom lisible du modèle (interface M7)', () => {
  it('Claude : famille et version', () => {
    expect(modelLabel('claude-opus-5-5')).toBe('Claude Opus 5.5')
    expect(modelLabel('claude-sonnet-5-5')).toBe('Claude Sonnet 5.5')
    expect(modelLabel('claude-haiku-5-5')).toBe('Claude Haiku 5.5')
    expect(modelLabel('claude-fable-5-2')).toBe('Claude Fable 5.2')
  })
  it('repli lisible pour un identifiant inconnu, alias de Claude Code, autres fournisseurs tels quels', () => {
    expect(modelLabel('claude-3-5-sonnet-20241022')).toBe('Claude 3.5 Sonnet')
    expect(modelLabel('claude-opus-4-1-20250805')).toBe('Claude Opus 4.1')
    expect(modelLabel('claude-nouveau-7')).toBe('Claude Nouveau 7')
    expect(modelLabel('opus')).toBe('Claude Opus')
    expect(modelLabel('gpt-5')).toBe('gpt-5')
    expect(modelLabel('llama3.2:3b')).toBe('llama3.2:3b')
  })
})

describe('dessin dans un aperçu (cible M4)', () => {
  const saved = { ...ctx }
  afterEach(() => { Object.assign(ctx, saved); document.body.innerHTML = ''; vi.restoreAllMocks() })
  it('double-clic dans un éditeur qui n’est pas celui de la note : le dessin ne s’ouvre pas, la raison est dite', () => {
    const main = new Editor({ element: document.body.appendChild(document.createElement('div')), extensions: schemaExtensions(), content: { type: 'doc', content: [{ type: 'drawing', attrs: { src: 'data:image/png;base64,AA' } }] } })
    const prev = new Editor({ element: document.body.appendChild(document.createElement('div')), extensions: schemaExtensions(), editable: false, content: { type: 'doc', content: [{ type: 'drawing', attrs: { src: 'data:image/png;base64,AA' } }, { type: 'image', attrs: { src: 'data:image/png;base64,AA' } }] } })
    const opened: unknown[] = [], said: string[] = []
    ctx.isMainEditor = (e) => e === main
    ctx.editDrawing = (src) => { opened.push(src) }
    ctx.toast = (m) => { said.push(m) }
    prev.view.dom.querySelectorAll('img').forEach((i) => i.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })))
    expect(opened).toEqual([])
    expect(said.length).toBe(2)
    expect(said[0]).toMatch(/restaure d’abord cette version/)
    main.view.dom.querySelector('img')!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    expect(opened.length).toBe(1)
    main.destroy(); prev.destroy()
  })
})
