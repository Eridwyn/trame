/// <reference types="node" />
import { createHash } from 'node:crypto'
/** Faux Google Drive (API v3, ce que Trame utilise), en mémoire, pour les tests. */
interface F { id: string; name: string; parents: string[]; mime: string; data: Uint8Array; trashed: boolean; modifiedTime: string; createdTime: string }

export class FakeDrive {
  files = new Map<string, F>()
  token = 'jeton-ok'
  calls: string[] = []
  failNext: number[] = []
  /** fichiers lisibles par « toute personne ayant le lien » */
  anyone = new Set<string>()
  private n = 0
  private clock = 0
  /** journal des changements (API « changes ») */
  log: string[] = []
  private touch(id: string) { this.log.push(id) }
  private stamp() { return new Date(Date.UTC(2026, 11, 14) + ++this.clock * 1000).toISOString() }
  /** vrai md5, comme Google (la synchro le compare à celui de ses enveloppes) */
  private md5(d: Uint8Array) { return createHash('md5').update(d).digest('hex') + ':' + d.length }
  private meta(f: F) { return { id: f.id, name: f.name, md5Checksum: f.mime === 'folder' ? undefined : this.md5(f.data).split(':')[0], size: String(f.data.length), modifiedTime: f.modifiedTime, trashed: f.trashed } }
  private resp(status: number, body?: unknown) { return new Response(body === undefined ? null : body instanceof Uint8Array ? (body as Uint8Array<ArrayBuffer>) : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }) }

  fetch: typeof fetch = async (input, init = {}) => {
    const url = new URL(String(input))
    const method = init.method ?? 'GET'
    this.calls.push(`${method} ${url.pathname}`)
    const fail = this.failNext.shift()
    if (fail) return this.resp(fail, { error: { message: fail === 403 ? 'userRateLimitExceeded' : 'x' } })
    const pub = /\/files\/([^/]+)$/.exec(url.pathname)
    if (method === 'GET' && pub && url.searchParams.get('alt') === 'media' && url.searchParams.get('key') && !(init.headers as Record<string, string>)?.Authorization) {
      const f = this.files.get(pub[1]); return f && !f.trashed && this.anyone.has(f.id) ? this.resp(200, f.data) : this.resp(404)
    }
    if ((init.headers as Record<string, string>)?.Authorization !== `Bearer ${this.token}`) return this.resp(401, { error: 'invalid' })
    const body = init.body ? new Uint8Array(typeof init.body === 'string' ? new TextEncoder().encode(init.body) : (init.body as ArrayBuffer)) : new Uint8Array()
    const idm = /\/files\/([^/]+)$/.exec(url.pathname)
    if (url.pathname.startsWith('/upload/')) {
      if (method === 'PATCH' && idm) {
        const f = this.files.get(idm[1]); if (!f) return this.resp(404)
        f.data = body; f.modifiedTime = this.stamp(); this.touch(f.id); return this.resp(200, this.meta(f))
      }
      // multipart : [json][binaire]
      const ct = (init.headers as Record<string, string>)['Content-Type']
      const boundary = /boundary=(.+)$/.exec(ct)![1]
      const txt = new TextDecoder('latin1').decode(body)
      const parts = txt.split('--' + boundary)
      const json = JSON.parse(parts[1].split('\r\n\r\n')[1].trim())
      const start = txt.indexOf('\r\n\r\n', txt.indexOf('application/octet-stream')) + 4
      const end = txt.lastIndexOf('\r\n--' + boundary + '--')
      const id = 'f' + ++this.n
      const t = this.stamp()
      this.files.set(id, { id, name: json.name, parents: json.parents, mime: 'bin', data: body.slice(start, end), trashed: false, modifiedTime: t, createdTime: t })
      this.touch(id)
      return this.resp(200, this.meta(this.files.get(id)!))
    }
    if (method === 'GET' && idm && url.searchParams.get('alt') === 'media') {
      const f = this.files.get(idm[1]); return f && !f.trashed ? this.resp(200, f.data) : this.resp(404)
    }
    if (method === 'PATCH' && idm) {
      const f = this.files.get(idm[1]); if (!f) return this.resp(404)
      Object.assign(f, JSON.parse(new TextDecoder().decode(body))); this.touch(f.id); return this.resp(200, this.meta(f))
    }
    const perm = /\/files\/([^/]+)\/permissions$/.exec(url.pathname)
    if (method === 'POST' && perm) {
      const j = JSON.parse(new TextDecoder().decode(body))
      if (!this.files.has(perm[1])) return this.resp(404)
      if (j.type === 'anyone' && j.role === 'reader') this.anyone.add(perm[1])
      return this.resp(200, { id: 'p' + ++this.n })
    }
    if (method === 'GET' && url.pathname.endsWith('/changes/startPageToken')) return this.resp(200, { startPageToken: String(this.log.length) })
    if (method === 'GET' && url.pathname.endsWith('/changes')) {
      const from = Number(url.searchParams.get('pageToken'))
      const ids = [...new Set(this.log.slice(from))]
      return this.resp(200, {
        newStartPageToken: String(this.log.length),
        changes: ids.map((id) => { const f = this.files.get(id); return f ? { fileId: id, file: { id, parents: f.parents, md5Checksum: this.meta(f).md5Checksum, trashed: f.trashed } } : { fileId: id, removed: true } }),
      })
    }
    if (method === 'DELETE' && idm) { this.touch(idm[1]); const ok = this.files.delete(idm[1]); this.anyone.delete(idm[1]); return this.resp(ok ? 204 : 404) }
    if (method === 'POST') {
      const j = JSON.parse(new TextDecoder().decode(body)); const id = 'd' + ++this.n; const t = this.stamp()
      this.files.set(id, { id, name: j.name, parents: (j.parents ?? ['root']).map((p: string) => (p === 'root' ? 'root' : p)), mime: 'folder', data: new Uint8Array(), trashed: false, modifiedTime: t, createdTime: t })
      return this.resp(200, { id })
    }
    if (method === 'GET') {
      const q = url.searchParams.get('q') ?? ''
      let list = [...this.files.values()].filter((f) => !f.trashed)
      const par = /'([^']+)' in parents/.exec(q); if (par) list = list.filter((f) => f.parents.includes(par[1]))
      const nm = /name='([^']+)'/.exec(q); if (nm) list = list.filter((f) => f.name === nm[1])
      if (q.includes('vnd.google-apps.folder')) list = list.filter((f) => f.mime === 'folder')
      const size = Number(url.searchParams.get('pageSize') ?? 100), from = Number(url.searchParams.get('pageToken') ?? 0)
      const page = list.slice(from, from + Math.min(size, 3)) // petites pages pour tester la pagination
      return this.resp(200, { files: page.map((f) => this.meta(f)), nextPageToken: from + page.length < list.length ? String(from + page.length) : undefined })
    }
    return this.resp(400)
  }
}
