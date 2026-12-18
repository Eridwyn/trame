/**
 * Lecture des réponses en flux des fournisseurs d'IA (OpenAI : SSE, Ollama : une ligne JSON par ligne).
 * Claude passe par le SDK officiel, qui lit lui-même son flux SSE.
 *
 * Un paquet réseau peut couper n'importe où : au milieu d'une ligne, d'un caractère UTF-8 (é = 2 octets)
 * ou entre « \r » et « \n ». Tout ce qui n'est pas fini attend le paquet suivant.
 */

/** Découpe un flux d'octets en lignes complètes (sans le saut de ligne ; les lignes vides sont gardées). */
export async function* lines(body: ReadableStream<Uint8Array>, signal?: AbortSignal): AsyncGenerator<string> {
  const rd = body.getReader()
  const dec = new TextDecoder()
  let buf = ''
  // Arrêter : on coupe la lecture tout de suite, même si le serveur se tait
  const stop = () => { void rd.cancel().catch(() => { /* flux déjà fermé : rien à faire */ }) }
  signal?.addEventListener('abort', stop)
  try {
    for (;;) {
      if (signal?.aborted) throw new DOMException('Demande arrêtée', 'AbortError')
      const { done, value } = await rd.read()
      if (done) break
      buf += dec.decode(value, { stream: true })
      let i
      while ((i = buf.indexOf('\n')) >= 0) {
        yield buf.slice(0, i).replace(/\r$/, '')
        buf = buf.slice(i + 1)
      }
    }
    if (signal?.aborted) throw new DOMException('Demande arrêtée', 'AbortError')
    buf += dec.decode()
    if (buf) yield buf.replace(/\r$/, '')
  } finally {
    signal?.removeEventListener('abort', stop)
    rd.releaseLock()
  }
}

export interface SseEvent { event: string; data: string }

/** Lignes → événements SSE (plusieurs « data: » d'un même événement sont joints par « \n »). */
export async function* sse(src: AsyncIterable<string>): AsyncGenerator<SseEvent> {
  let event = '', data: string[] = []
  for await (const l of src) {
    if (l === '') {
      if (data.length) yield { event: event || 'message', data: data.join('\n') }
      event = ''; data = []
      continue
    }
    if (l.startsWith(':')) continue // commentaire (« : keep-alive »)
    const k = l.indexOf(':')
    const field = k < 0 ? l : l.slice(0, k)
    const value = k < 0 ? '' : l.slice(k + 1).replace(/^ /, '')
    if (field === 'data') data.push(value)
    else if (field === 'event') event = value
  }
  if (data.length) yield { event: event || 'message', data: data.join('\n') }
}

/** Texte ajouté par un événement OpenAI (chat/completions en flux) ; null = fin du flux. */
export function openAIDelta(data: string): string | null {
  if (data.trim() === '[DONE]') return null
  let j: { error?: { message?: string }; choices?: { delta?: { content?: string } }[] }
  try { j = JSON.parse(data) } catch { return '' } // événement illisible : ignoré, le suivant compte
  if (j.error) throw new StreamError(j.error.message || 'erreur du fournisseur')
  return j.choices?.[0]?.delta?.content ?? ''
}

/** Texte ajouté par une ligne Ollama (/api/chat en flux) ; null = fin du flux. */
export function ollamaDelta(line: string): string | null {
  if (!line.trim()) return ''
  let j: { error?: string; done?: boolean; message?: { content?: string } }
  try { j = JSON.parse(line) } catch { return '' } // ligne illisible : ignorée
  if (j.error) throw new StreamError('Ollama : ' + j.error)
  const t = j.message?.content ?? ''
  return j.done && !t ? null : t
}

export class StreamError extends Error {}

/** Le serveur a-t-il répondu d'un bloc (JSON) au lieu d'un flux ? (proxy, ancien serveur…) */
export const isWhole = (r: Response) => /application\/json/i.test(r.headers.get('content-type') ?? '') && !/ndjson/i.test(r.headers.get('content-type') ?? '')

/** Réponse entière (sans flux) : le texte, OpenAI ou Ollama. */
export function wholeText(j: { choices?: { message?: { content?: string } }[]; message?: { content?: string }; error?: unknown }): string {
  if (j.error) throw new StreamError(typeof j.error === 'string' ? j.error : (j.error as { message?: string }).message || 'erreur du fournisseur')
  return j.choices?.[0]?.message?.content ?? j.message?.content ?? ''
}
