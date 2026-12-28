/**
 * Trame.exe : le relais (WebDAV vers le NAS, capture de pages web) est dans l'exe, plus dans un petit
 * serveur Node. Pour ne rien changer au reste de l'appli, les appels à « __trame/… » sont simplement
 * détournés vers l'exe (commande Rust « relais », src-tauri/src/relais.rs) : mêmes adresses, mêmes
 * réponses que scripts/webdav-proxy.mjs.
 */

type Invoke = (cmd: string, args: Uint8Array, opts: { headers: Record<string, string> }) => Promise<ArrayBuffer>

const NULL_BODY = new Set([101, 204, 205, 304])

function headersOf(h: HeadersInit | undefined): Record<string, string> {
  const out: Record<string, string> = {}
  new Headers(h).forEach((v, k) => { out[k.toLowerCase()] = v })
  return out
}

async function bodyOf(b: BodyInit | null | undefined): Promise<Uint8Array> {
  if (b == null) return new Uint8Array(0)
  if (typeof b === 'string') return new TextEncoder().encode(b)
  if (b instanceof Uint8Array) return b
  if (b instanceof ArrayBuffer) return new Uint8Array(b)
  if (ArrayBuffer.isView(b)) return new Uint8Array(b.buffer, b.byteOffset, b.byteLength)
  return new Uint8Array(await new Response(b).arrayBuffer())
}

/** Réponse de l'exe : 4 octets (taille de l'en-tête JSON), l'en-tête {status, headers}, le corps. */
export function unpack(buf: ArrayBuffer): Response {
  const n = new DataView(buf).getUint32(0)
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, n))) as { status: number; headers: Record<string, string> }
  const body = NULL_BODY.has(head.status) ? null : new Uint8Array(buf, 4 + n)
  return new Response(body, { status: head.status, headers: head.headers })
}

/** Détourne fetch('…/__trame/ping|dav|clip') vers l'exe. */
export function installDesktopRelay(invoke: Invoke, win: { fetch: typeof fetch; location: { href: string; origin: string } } = window) {
  const orig = win.fetch.bind(win)
  win.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    let u: URL
    try { u = new URL(raw, win.location.href) } catch { return orig(input, init) }
    const m = u.origin === win.location.origin ? /\/__trame\/(ping|dav|clip)$/.exec(u.pathname) : null
    if (!m) return orig(input, init)
    if (m[1] === 'ping') return new Response('{"relais":1}', { headers: { 'Content-Type': 'application/json' } })
    const h = headersOf(init?.headers ?? (input instanceof Request ? input.headers : undefined))
    const demande = m[1] === 'dav'
      ? { mode: 'dav', method: (init?.method || 'GET').toUpperCase(), url: h['x-trame-target'] || '', insecure: h['x-trame-insecure'] === '1', headers: Object.fromEntries(Object.entries(h).filter(([k]) => !k.startsWith('x-trame'))) }
      : { mode: 'clip', method: 'GET', url: u.searchParams.get('url') || '', insecure: false, headers: {}, tapee: u.searchParams.get('tapee') === '1', depuis: u.searchParams.get('depuis') }
    const body = m[1] === 'dav' ? await bodyOf(init?.body) : new Uint8Array(0)
    try {
      return unpack(await invoke('relais', body, { headers: { 'x-demande': encodeURIComponent(JSON.stringify(demande)) } }))
    } catch (e) {
      throw new TypeError('Relais de Trame : ' + String(e), { cause: e })
    }
  }
}
