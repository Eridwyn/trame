// @vitest-environment node
/// <reference types="node" />
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
// @ts-expect-error module JS sans types
import { handleProxy } from '../scripts/webdav-proxy.mjs'
import { FakeDav } from './fake-webdav'
import { WebDavStorage } from '../src/sync/webdav'

const dav = new FakeDav()
dav.dirs.add('/home/')
let nas: http.Server, relais: http.Server, nasUrl = '', relaisUrl = ''

function listen(s: http.Server) { return new Promise<string>((r) => s.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${(s.address() as AddressInfo).port}`))) }

beforeAll(async () => {
  nas = http.createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (c) => chunks.push(c)).on('end', () => {
      const h: Record<string, string> = {}
      for (const [k, v] of Object.entries(req.headers)) h[k] = String(v)
      const r = dav.handle(req.method!, req.url!, h, new Uint8Array(Buffer.concat(chunks)))
      res.writeHead(r.status, r.headers).end(r.body ?? undefined)
    })
  })
  relais = http.createServer((req, res) => { if (!handleProxy(req, res)) res.writeHead(404).end() })
  nasUrl = await listen(nas); relaisUrl = (await listen(relais)).replace('127.0.0.1', 'localhost')
})
afterAll(() => { nas.close(); relais.close() })

describe('relais WebDAV du serveur local', () => {
  it('répond au test de présence', async () => {
    expect(await (await fetch(relaisUrl + '/__trame/ping')).json()).toEqual({ relais: 1 })
  })

  it('transmet tout le dialogue WebDAV (le stockage complet fonctionne à travers lui)', async () => {
    const viaRelais: typeof fetch = (input, init) => fetch(String(input).startsWith('/') ? relaisUrl + input : input, init)
    const st = new WebDavStorage({ url: nasUrl + '/home/Trame', user: 'eridwyn', pass: 'nas-pw', via: 'relais' }, viaRelais)
    await st.check()
    await st.write('a/f1', new Uint8Array([9, 8, 7]))
    expect((await st.list()).map((f) => f.name)).toEqual(['a/f1'])
    expect([...(await st.read('a/f1'))!]).toEqual([9, 8, 7])
    await st.remove('a/f1')
    expect(await st.read('a/f1')).toBeNull()
  })

  it('refuse une autre page web (Origin étrangère), un Host qui n’est pas localhost, ou sans en-tête X-Trame', async () => {
    const target = { 'X-Trame-Target': nasUrl + '/home/' }
    const go = (headers: Record<string, string>) => new Promise<number>((r) => {
      const u = new URL(relaisUrl + '/__trame/dav')
      http.request({ host: '127.0.0.1', port: u.port, path: u.pathname, method: 'PROPFIND', headers }, (res) => { res.resume(); r(res.statusCode!) }).end()
    })
    expect(await go({ ...target, 'X-Trame': '1', Host: 'localhost' })).not.toBe(403)
    expect(await go({ ...target, Host: 'localhost' })).toBe(403)
    expect(await go({ ...target, 'X-Trame': '1', Host: 'localhost', Origin: 'https://site-pirate.example' })).toBe(403)
    expect(await go({ ...target, 'X-Trame': '1', Host: 'pirate.example' })).toBe(403)
  })
})
