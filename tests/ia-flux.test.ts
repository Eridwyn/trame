import { describe, it, expect, vi, afterEach } from 'vitest'
import { lines, sse, openAIDelta, ollamaDelta } from '../src/ai/stream'
import { ask, AiStopped, type AiConfig } from '../src/ai/providers'
import { NotesIndex } from '../src/ai/notes-index'
import { isSendKey, settled, patchChildren, autoGrow } from '../src/ai/render'
import type { Note } from '../src/model'

/** Flux d'octets découpé en paquets de `size` octets (coupe au milieu des lignes et des caractères UTF-8). */
function chunked(text: string, size: number, opts: { pause?: number; signal?: AbortSignal } = {}): ReadableStream<Uint8Array> {
  const bytes = new TextEncoder().encode(text)
  let i = 0
  return new ReadableStream({
    async pull(c) {
      if (opts.pause) await new Promise((r) => setTimeout(r, opts.pause))
      if (i >= bytes.length) { c.close(); return }
      c.enqueue(bytes.slice(i, i + size))
      i += size
    },
  })
}
const collect = async <T>(it: AsyncIterable<T>) => { const out: T[] = []; for await (const x of it) out.push(x); return out }

// ------------------------------------------------------------------ formats des fournisseurs

const ev = (type: string, data: object) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`
/** flux SSE de l'API Messages d'Anthropic, comme le serveur l'envoie */
function anthropicSse(parts: string[]): string {
  const msg = { id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 5, output_tokens: 1 } }
  let s = ev('message_start', { message: msg }) + ': ping\n\n' + ev('content_block_start', { index: 0, content_block: { type: 'text', text: '' } })
  for (const t of parts) s += ev('content_block_delta', { index: 0, delta: { type: 'text_delta', text: t } })
  return s + ev('content_block_stop', { index: 0 }) + ev('message_delta', { delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 9 } }) + ev('message_stop', {})
}
const openAISse = (parts: string[]) => parts.map((t) => `data: ${JSON.stringify({ choices: [{ delta: { content: t } }] })}\r\n\r\n`).join('') + 'data: [DONE]\r\n\r\n'
const ollamaNd = (parts: string[]) => parts.map((t) => JSON.stringify({ message: { content: t }, done: false })).join('\n') + '\n' + JSON.stringify({ done: true }) + '\n'

const PARTS = ['<p>Le serveur ', '<b>DHCP</b> est en ', '192.168.50.10 — été, ça marche ', '✓</p>']
const FULL = PARTS.join('')

describe('lecture des flux', () => {
  it('lignes : coupures au milieu d’une ligne, d’un caractère UTF-8 et entre \\r et \\n', async () => {
    const txt = 'été\r\nça va\n\nfin sans saut'
    for (const size of [1, 2, 3, 5, 64]) expect(await collect(lines(chunked(txt, size)))).toEqual(['été', 'ça va', '', 'fin sans saut'])
  })

  it('SSE : événements, plusieurs data, commentaires', async () => {
    const txt = ': ping\nevent: a\ndata: un\ndata: deux\n\ndata:trois\n\n'
    const evs = await collect(sse(lines(chunked(txt, 4))))
    expect(evs).toEqual([{ event: 'a', data: 'un\ndeux' }, { event: 'message', data: 'trois' }])
  })

  it('OpenAI (SSE) : texte recollé quelle que soit la taille des paquets, [DONE] arrête', async () => {
    for (const size of [1, 7, 13, 1000]) {
      let out = ''
      for await (const e of sse(lines(chunked(openAISse(PARTS), size)))) { const t = openAIDelta(e.data); if (t === null) break; out += t }
      expect(out).toBe(FULL)
    }
    expect(() => openAIDelta(JSON.stringify({ error: { message: 'quota' } }))).toThrow('quota')
  })

  it('Ollama (NDJSON) : texte recollé, done arrête, erreur remontée', async () => {
    for (const size of [1, 9, 1000]) {
      let out = ''
      for await (const l of lines(chunked(ollamaNd(PARTS), size))) { const t = ollamaDelta(l); if (t === null) break; out += t }
      expect(out).toBe(FULL)
    }
    expect(() => ollamaDelta('{"error":"model not found"}')).toThrow('Ollama : model not found')
  })

  it('lines : l’arrêt coupe la lecture tout de suite', async () => {
    const ctrl = new AbortController()
    const got: string[] = []
    const run = (async () => { for await (const l of lines(chunked('a\nb\nc\nd\ne\n', 2, { pause: 20 }), ctrl.signal)) { got.push(l); if (got.length === 2) ctrl.abort() } })()
    await expect(run).rejects.toThrow(/arrêtée/)
    expect(got).toEqual(['a', 'b'])
  })
})

// ------------------------------------------------------------------ fournisseurs complets (fetch simulé)

const cfg = (provider: AiConfig['provider']): AiConfig => ({ provider, key: { claude: 'sk-ant-test', openai: 'sk-test' }, model: { ollama: 'llama3.2' }, t: 0 })
function fakeFetch(body: () => ReadableStream<Uint8Array> | string, type: string) {
  return vi.fn(async (_u: unknown, init?: RequestInit) => {
    const b = body()
    const stream = typeof b === 'string' ? b : new ReadableStream<Uint8Array>({
      start(c) {
        const rd = b.getReader()
        init?.signal?.addEventListener('abort', () => c.error(new DOMException('arrêté', 'AbortError')))
        const pump = (): Promise<void> => rd.read().then(({ done, value }) => { if (done) { c.close(); return } c.enqueue(value); return pump() }).catch(() => { /* flux arrêté : erreur déjà transmise */ })
        void pump()
      },
    })
    return new Response(stream, { status: 200, headers: { 'content-type': type, 'request-id': 'req_1' } })
  })
}

describe('ask : réponses au fil de l’eau', () => {
  afterEach(() => { vi.unstubAllGlobals() })

  it('Claude (SDK officiel, flux SSE coupé n’importe où) : onText reçoit le texte qui grandit', async () => {
    vi.stubGlobal('fetch', fakeFetch(() => chunked(anthropicSse(PARTS), 11), 'text/event-stream'))
    const seen: string[] = []
    const text = await ask(cfg('claude'), { system: 's', messages: [{ role: 'user', text: 'q' }], onText: (s) => seen.push(s) })
    expect(text).toBe(FULL)
    expect(seen.length).toBeGreaterThanOrEqual(PARTS.length)
    expect(seen[0]).toBe(PARTS[0])
    seen.reduce((a, b) => { expect(b.startsWith(a)).toBe(true); return b })
  })

  it('OpenAI et Ollama en flux', async () => {
    vi.stubGlobal('fetch', fakeFetch(() => chunked(openAISse(PARTS), 5), 'text/event-stream'))
    const a: string[] = []
    expect(await ask(cfg('openai'), { system: 's', messages: [{ role: 'user', text: 'q' }], onText: (s) => a.push(s) })).toBe(FULL)
    expect(a.length).toBe(PARTS.length)
    vi.stubGlobal('fetch', fakeFetch(() => chunked(ollamaNd(PARTS), 5), 'application/x-ndjson'))
    const b: string[] = []
    expect(await ask(cfg('ollama'), { system: 's', messages: [{ role: 'user', text: 'q' }], onText: (s) => b.push(s) })).toBe(FULL)
    expect(b.length).toBe(PARTS.length)
  })

  it('repli sans flux : un serveur qui répond d’un bloc (JSON) donne la réponse entière', async () => {
    vi.stubGlobal('fetch', fakeFetch(() => JSON.stringify({ choices: [{ message: { content: FULL } }] }), 'application/json'))
    const a: string[] = []
    expect(await ask(cfg('openai'), { system: 's', messages: [{ role: 'user', text: 'q' }], onText: (s) => a.push(s) })).toBe(FULL)
    expect(a).toEqual([FULL])
    vi.stubGlobal('fetch', fakeFetch(() => JSON.stringify({ message: { content: FULL }, done: true }), 'application/json'))
    expect(await ask(cfg('ollama'), { system: 's', messages: [{ role: 'user', text: 'q' }] })).toBe(FULL)
  })

  for (const p of ['claude', 'openai', 'ollama'] as const) {
    it(`${p} : ⏹ Arrêter interrompt et garde le début de la réponse`, async () => {
      const body = p === 'claude' ? anthropicSse(PARTS) : p === 'openai' ? openAISse(PARTS) : ollamaNd(PARTS)
      vi.stubGlobal('fetch', fakeFetch(() => chunked(body, 16, { pause: 5 }), p === 'ollama' ? 'application/x-ndjson' : 'text/event-stream'))
      const ctrl = new AbortController()
      const err = await ask(cfg(p), { system: 's', messages: [{ role: 'user', text: 'q' }], signal: ctrl.signal, onText: (s) => { if (s.length >= PARTS[0].length) ctrl.abort() } }).then(() => null, (e) => e)
      expect(err).toBeInstanceOf(AiStopped)
      expect((err as AiStopped).partial.startsWith(PARTS[0])).toBe(true)
      expect((err as AiStopped).partial.length).toBeLessThan(FULL.length)
    })
  }
})

// ------------------------------------------------------------------ index incrémental

const note = (id: string, title: string, updated = 1): Note => ({ id, title, folder: 'Labo', doc: { type: 'doc', content: [] }, created: 0, updated, pinned: false } as Note)

describe('index des passages tenu à jour note par note', () => {
  it('ne relit que la note modifiée, ajoute et retire sans tout reconstruire', async () => {
    const notes = Array.from({ length: 50 }, (_, i) => note('n' + i, 'Fiche ' + i))
    const texts = new Map(notes.map((n, i) => [n.id, `Fiche ${i} : le routeur ${i} sert de passerelle.`]))
    const read = vi.fn((id: string) => texts.get(id) ?? '')
    const idx = new NotesIndex({ notes: () => notes, text: read, tags: () => [] })
    const p = await idx.warm()
    expect(read).toHaveBeenCalledTimes(50)
    read.mockClear()
    // une note change
    notes[7] = { ...notes[7], updated: 2 }
    texts.set('n7', 'Fiche 7 : le serveur DHCP du labo est en 192.168.50.10.')
    await idx.warm()
    expect(read.mock.calls.map((c) => c[0])).toEqual(['n7'])
    expect(p.find('serveur dhcp')[0].id).toBe('n7')
    // une note arrive, une autre part
    read.mockClear()
    notes.push(note('n50', 'Nouvelle'))
    texts.set('n50', 'Le pare-feu filtre le trafic.')
    notes.splice(3, 1)
    await idx.warm()
    expect(read.mock.calls.map((c) => c[0])).toEqual(['n50'])
    expect(p.find('pare-feu')[0].id).toBe('n50')
    expect(p.find('routeur 3').some((f) => f.id === 'n3')).toBe(false)
  })

  it('warm pendant une mise à jour : une seule passe de plus, la même promesse', async () => {
    const notes = [note('a', 'A')]
    const idx = new NotesIndex({ notes: () => notes, text: () => 'texte', tags: () => [] })
    const a = idx.warm(), b = idx.warm()
    expect(a).toBe(b)
    await a
    expect(idx.busy).toBe(false)
  })

  it('changed() relit plus tard ; releaseLater() libère la mémoire si le panneau reste fermé', async () => {
    vi.useFakeTimers()
    try {
      const notes = [note('a', 'A')]
      const read = vi.fn(() => 'texte')
      const idx = new NotesIndex({ notes: () => notes, text: read, tags: () => [] }, 60_000)
      idx.changed()
      expect(idx.alive).toBe(false) // rien en mémoire : rien à tenir à jour
      await idx.warm()
      read.mockClear()
      notes[0] = { ...notes[0], updated: 5 }
      idx.changed(); idx.changed()
      await vi.advanceTimersByTimeAsync(2000)
      expect(read).toHaveBeenCalledTimes(1)
      idx.releaseLater()
      await vi.advanceTimersByTimeAsync(30_000)
      expect(idx.alive).toBe(true)
      void idx.warm() // rouvert avant le délai : gardé
      await vi.advanceTimersByTimeAsync(60_000)
      expect(idx.alive).toBe(true)
      idx.releaseLater()
      await vi.advanceTimersByTimeAsync(60_001)
      expect(idx.alive).toBe(false)
    } finally { vi.useRealTimers() }
  })
})

// ------------------------------------------------------------------ saisie et affichage

describe('zone de saisie et rendu au fil de l’eau', () => {
  const k = (o: Partial<KeyboardEvent> & { keyCode?: number }) => ({ key: 'Enter', shiftKey: false, isComposing: false, ...o })
  it('Entrée envoie, Maj+Entrée va à la ligne, rien pendant la composition (IME)', () => {
    expect(isSendKey(k({}))).toBe(true)
    expect(isSendKey(k({ shiftKey: true }))).toBe(false)
    expect(isSendKey(k({ isComposing: true }))).toBe(false)
    expect(isSendKey(k({ keyCode: 229 }))).toBe(false)
    expect(isSendKey(k({ key: 'a' }))).toBe(false)
    expect(isSendKey(k({ altKey: true }))).toBe(false)
  })

  it('autoGrow : hauteur au contenu, plafonnée, puis défilement', () => {
    const ta = document.createElement('textarea')
    Object.defineProperty(ta, 'scrollHeight', { get: () => 120, configurable: true })
    autoGrow(ta, 300)
    expect(ta.style.height).toBe('122px')
    expect(ta.style.overflowY).toBe('hidden')
    Object.defineProperty(ta, 'scrollHeight', { get: () => 900, configurable: true })
    autoGrow(ta, 300)
    expect(ta.style.height).toBe('300px')
    expect(ta.style.overflowY).toBe('auto')
  })

  it('settled : balise, entité ou marqueur coupés à la fin ne s’affichent pas', () => {
    expect(settled('<p>Bonjour</p><ta')).toBe('<p>Bonjour</p>')
    expect(settled('<p>a &am')).toBe('<p>a ')
    expect(settled('voir [lien:1')).toBe('voir ')
    expect(settled('<p>a</p>```schema\n{"equipements":[')).toContain('Schéma en préparation')
    expect(settled('<p>fini</p>')).toBe('<p>fini</p>')
  })

  it('patchChildren : les blocs déjà affichés restent les mêmes éléments (pas de clignotement)', () => {
    const box = document.createElement('div')
    const frag = (html: string) => { const t = document.createElement('template'); t.innerHTML = html; return t.content }
    patchChildren(box, frag('<p>un</p><p>de'))
    const first = box.firstChild
    patchChildren(box, frag('<p>un</p><p>deux</p><p>trois</p>'))
    expect(box.firstChild).toBe(first)
    expect(box.innerHTML).toBe('<p>un</p><p>deux</p><p>trois</p>')
  })
})
