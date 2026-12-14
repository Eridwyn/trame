/**
 * Trame.exe : les appels « __trame/… » détournés vers l'exe (le côté Rust a ses essais : cargo test).
 * Ici l'exe est simulé par le faux NAS : on vérifie l'aller (demande + corps) et le retour (réponse emballée).
 */
import { describe, it, expect } from 'vitest'
import { installDesktopRelay, unpack } from '../src/platform/relay'
import { WebDavStorage } from '../src/sync/webdav'
import { FakeDav } from './fake-webdav'

function pack(status: number, headers: Record<string, string>, body: Uint8Array): ArrayBuffer {
  const head = new TextEncoder().encode(JSON.stringify({ status, headers }))
  const out = new Uint8Array(4 + head.length + body.length)
  new DataView(out.buffer).setUint32(0, head.length)
  out.set(head, 4); out.set(body, 4 + head.length)
  return out.buffer
}

function fakeWindow(dav: FakeDav, seen: unknown[]) {
  const win = { fetch: (async () => new Response('autre')) as typeof fetch, location: { href: 'http://tauri.localhost/index.html', origin: 'http://tauri.localhost' } }
  installDesktopRelay(async (cmd, body, opts) => {
    expect(cmd).toBe('relais')
    const d = JSON.parse(decodeURIComponent(opts.headers['x-demande']))
    seen.push(d)
    if (d.mode === 'clip') return pack(200, { 'content-type': 'text/html', 'x-trame-final-url': d.url + '#fin' }, new TextEncoder().encode('<p>page</p>'))
    const r = dav.handle(d.method, new URL(d.url).pathname, d.headers, body)
    return pack(r.status, r.headers ?? {}, typeof r.body === 'string' ? new TextEncoder().encode(r.body) : r.body ?? new Uint8Array(0))
  }, win)
  return win
}

describe('Trame.exe : relais dans l’exe', () => {
  it('le stockage WebDAV « via le relais » marche à travers l’exe, mot de passe et certificat transmis', async () => {
    const dav = new FakeDav(); dav.dirs.add('/home/')
    const seen: { insecure: boolean; headers: Record<string, string> }[] = []
    const win = fakeWindow(dav, seen)
    const st = new WebDavStorage({ url: 'https://192.168.1.10:5006/home/Trame', user: 'eridwyn', pass: 'nas-pw', via: 'relais', insecure: true }, win.fetch)
    await st.check()
    await st.write('n/abc', new Uint8Array([4, 5, 6]))
    expect((await st.list()).map((f) => f.name)).toEqual(['n/abc'])
    expect([...(await st.read('n/abc'))!]).toEqual([4, 5, 6])
    await st.remove('n/abc')
    expect(await st.read('n/abc')).toBeNull()
    expect(seen.every((d) => d.insecure)).toBe(true)
    expect(seen.some((d) => Object.keys(d.headers).some((k) => k.startsWith('x-trame')))).toBe(false)
  })

  it('ping, capture de page, et le reste du réseau non touché', async () => {
    const seen: unknown[] = []
    const win = fakeWindow(new FakeDav(), seen)
    expect(await (await win.fetch('/__trame/ping')).json()).toEqual({ relais: 1 })
    const r = await win.fetch('__trame/clip?url=' + encodeURIComponent('https://exemple.fr/a?b=1'), { headers: { 'X-Trame': '1' } })
    expect(await r.text()).toBe('<p>page</p>')
    expect(r.headers.get('x-trame-final-url')).toBe('https://exemple.fr/a?b=1#fin')
    expect(await (await win.fetch('https://ailleurs.fr/__trame/dav')).text()).toBe('autre')
    expect(await (await win.fetch('assets/x.js')).text()).toBe('autre')
    expect(seen).toHaveLength(1)
  })

  it('réponse sans corps (204) acceptée', () => {
    expect(unpack(pack(204, {}, new Uint8Array(0))).status).toBe(204)
  })
})
