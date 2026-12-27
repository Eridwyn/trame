/// <reference types="node" />
/**
 * Petit serveur WebDAV en mémoire pour les tests (se comporte comme celui d'un Synology sur ce
 * qu'on utilise : PROPFIND, GET, PUT, MKCOL, MOVE, DELETE, authentification Basic, ETag).
 */
export class FakeDav {
  files = new Map<string, { data: Uint8Array; etag: string; mtime: Date }>()
  dirs = new Set<string>(['/'])
  /** comme Apache/Synology : un dossier change d'ETag et de date quand un fichier y est ajouté, renommé ou supprimé */
  dirMeta = new Map<string, { etag: string; mtime: Date }>()
  private touch(dir: string) { this.dirMeta.set(dir, { etag: `"d${++this.n}"`, mtime: new Date() }) }
  requests: string[] = []
  private n = 0
  user: string
  pass: string
  /** comme Apache (mod_dav) : ETag rendu au PUT, gardé au renommage (MOVE) ; `weak` : ETag faible « W/ » */
  apache: false | 'strong' | 'weak' = false
  constructor(user = 'eridwyn', pass = 'nas-pw') { this.user = user; this.pass = pass }

  private parent(p: string) { const t = p.replace(/\/$/, ''); return t.slice(0, t.lastIndexOf('/') + 1) || '/' }

  handle(method: string, rawPath: string, headers: Record<string, string>, body: Uint8Array): { status: number; headers?: Record<string, string>; body?: Uint8Array | string } {
    const path = decodeURIComponent(rawPath)
    this.requests.push(`${method} ${path}`)
    const auth = headers.authorization || ''
    if (auth !== 'Basic ' + Buffer.from(`${this.user}:${this.pass}`).toString('base64')) return { status: 401 }
    const dirKey = path.endsWith('/') ? path : path + '/'
    switch (method) {
      case 'MKCOL':
        if (this.dirs.has(dirKey)) return { status: 405 }
        if (!this.dirs.has(this.parent(dirKey))) return { status: 409 }
        this.dirs.add(dirKey); this.touch(dirKey); this.touch(this.parent(dirKey)); return { status: 201 }
      case 'PUT':
        if (!this.dirs.has(this.parent(path))) return { status: 409 }
        this.files.set(path, { data: body.slice(), etag: `${this.apache === 'weak' ? 'W/' : ''}"e${++this.n}"`, mtime: new Date() }); this.touch(this.parent(path))
        return { status: 201, ...(this.apache ? { headers: { ETag: this.files.get(path)!.etag } } : {}) }
      case 'GET': {
        const f = this.files.get(path); return f ? { status: 200, body: f.data } : { status: 404 }
      }
      case 'DELETE':
        if (this.files.delete(path)) { this.touch(this.parent(path)); return { status: 204 } }
        return { status: 404 }
      case 'MOVE': {
        const f = this.files.get(path)
        if (!f) return { status: 404 }
        const dest = decodeURIComponent(new URL(headers.destination).pathname)
        if (this.files.has(dest) && headers.overwrite === 'F') return { status: 412 }
        this.files.delete(path); this.files.set(dest, this.apache ? f : { ...f, etag: `"e${++this.n}"` }); this.touch(this.parent(path)); this.touch(this.parent(dest)); return { status: 201, ...(this.apache ? { headers: { ETag: this.files.get(dest)!.etag } } : {}) }
      }
      case 'PROPFIND': {
        const depth = headers.depth ?? 'infinity'
        const dm = (href: string) => { const m = this.dirMeta.get(href); return m ? `<D:getetag>${m.etag}</D:getetag><D:getlastmodified>${m.mtime.toUTCString()}</D:getlastmodified>` : '' }
        const resp = (href: string, f?: { data: Uint8Array; etag: string; mtime: Date }) => `<D:response><D:href>${encodeURI(href)}</D:href><D:propstat><D:prop>${f ? `<D:getetag>${f.etag}</D:getetag><D:getlastmodified>${f.mtime.toUTCString()}</D:getlastmodified><D:getcontentlength>${f.data.length}</D:getcontentlength><D:resourcetype/>` : `${dm(href)}<D:resourcetype><D:collection/></D:resourcetype>`}</D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>`
        let xml: string
        if (this.files.has(path)) xml = resp(path, this.files.get(path))
        else if (this.dirs.has(dirKey)) {
          xml = resp(dirKey)
          if (depth === '1') {
            for (const [p, f] of this.files) if (this.parent(p) === dirKey) xml += resp(p, f)
            for (const d of this.dirs) if (d !== dirKey && this.parent(d) === dirKey) xml += resp(d)
          }
        } else return { status: 404 }
        return { status: 207, headers: { 'content-type': 'application/xml' }, body: `<?xml version="1.0" encoding="utf-8"?><D:multistatus xmlns:D="DAV:">${xml}</D:multistatus>` }
      }
      default: return { status: 405 }
    }
  }

  /** Un fetch qui appelle ce serveur directement (sans réseau). */
  fetch: typeof fetch = async (input, init = {}) => {
    const url = new URL(String(input))
    const headers: Record<string, string> = {}
    for (const [k, v] of Object.entries((init.headers ?? {}) as Record<string, string>)) headers[k.toLowerCase()] = v
    const body = init.body ? new Uint8Array(typeof init.body === 'string' ? new TextEncoder().encode(init.body) : (init.body as ArrayBuffer)) : new Uint8Array()
    const r = this.handle(init.method ?? 'GET', url.pathname, headers, body)
    return new Response(r.status === 204 || !r.body ? null : (typeof r.body === 'string' ? r.body : (r.body as Uint8Array<ArrayBuffer>)), { status: r.status, headers: r.headers })
  }
}
