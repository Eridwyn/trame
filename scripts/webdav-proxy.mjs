/**
 * Relais WebDAV du petit serveur local de Trame.
 *
 * Pourquoi : un NAS (Synology…) ne répond pas aux appels d'une page web venue d'une autre adresse
 * (règle CORS des navigateurs). Le serveur local, lui, n'a pas cette limite : la page lui confie la
 * requête, il la transmet au NAS et rend la réponse. Le contenu est déjà chiffré par la page ; le
 * relais ne garde rien (ni fichiers, ni mot de passe).
 *
 * Sécurité : n'écoute que sur 127.0.0.1 ; refuse toute requête venue d'une autre page web
 * (en-tête Origin étranger, Host qui n'est pas localhost, en-tête X-Trame absent) ; seulement
 * des URL http(s) et des méthodes WebDAV.
 */
import http from 'node:http'
import https from 'node:https'
import dns from 'node:dns'
import net from 'node:net'

const METHODS = new Set(['GET', 'PUT', 'DELETE', 'MKCOL', 'MOVE', 'PROPFIND', 'OPTIONS'])
const PASS = ['authorization', 'depth', 'destination', 'overwrite', 'content-type', 'content-length', 'if-match']

function localOnly(req) {
  const host = (req.headers.host || '').replace(/:\d+$/, '')
  if (host !== 'localhost' && host !== '127.0.0.1') return false
  const o = req.headers.origin
  if (o) { try { const u = new URL(o); if (u.hostname !== 'localhost' && u.hostname !== '127.0.0.1') return false } catch { return false } }
  return req.headers['x-trame'] === '1'
}

/** Rend true si la requête était pour le relais (et y a répondu). */
export function handleProxy(req, res) {
  const path = (req.url || '').split('?')[0]
  if (path === '/__trame/ping') {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end('{"relais":1}')
    return true
  }
  if (path === '/__trame/clip') { handleClip(req, res); return true }
  if (path !== '/__trame/dav') return false
  if (!localOnly(req)) { res.writeHead(403).end('Relais réservé à Trame'); return true }
  let target
  try { target = new URL(String(req.headers['x-trame-target'])) } catch { res.writeHead(400).end('Adresse invalide'); return true }
  if (!/^https?:$/.test(target.protocol) || !METHODS.has(req.method)) { res.writeHead(400).end('Requête refusée'); return true }
  const headers = {}
  for (const h of PASS) if (req.headers[h] !== undefined) headers[h] = req.headers[h]
  const lib = target.protocol === 'https:' ? https : http
  const up = lib.request(target, {
    method: req.method, headers,
    // NAS avec certificat « auto-signé » : accepté seulement si l'utilisateur l'a demandé
    rejectUnauthorized: req.headers['x-trame-insecure'] !== '1',
    timeout: 60000,
  }, (r) => {
    const out = { 'Cache-Control': 'no-store' }
    for (const h of ['content-type', 'content-length', 'etag', 'last-modified']) if (r.headers[h]) out[h] = r.headers[h]
    res.writeHead(r.statusCode || 502, out)
    r.pipe(res)
  })
  up.on('timeout', () => up.destroy(new Error('Le NAS ne répond pas')))
  up.on('error', (e) => { if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('NAS injoignable : ' + e.message) })
  req.pipe(up)
  return true
}

// ---------------------------------------------------------------- capture de pages web
const CLIP_MAX = 25 * 1024 * 1024
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36'

/**
 * Récupère une page web (ou une image) pour le clipper : le navigateur ne peut pas lire une page
 * d'un autre site (CORS), le serveur local si. Lecture seule (GET), redirections suivies (5 max),
 * 25 Mo max ; mêmes protections que le relais (localhost + en-tête X-Trame).
 */
function handleClip(req, res) {
  if (!localOnly(req) || req.method !== 'GET') { res.writeHead(403).end('Relais réservé à Trame'); return }
  let target, typed
  try {
    const q = new URL(req.url, 'http://x').searchParams
    target = new URL(q.get('url') || '')
    // image d'une page elle-même prise sur le réseau local (NAS, intranet) : traitée comme une adresse tapée
    let fromLocal = false
    try { fromLocal = !!q.get('depuis') && localAddress(new URL(q.get('depuis')).hostname) } catch { /* ignorée */ }
    typed = q.get('tapee') === '1' || fromLocal
  } catch { res.writeHead(400).end('Adresse invalide'); return }
  // une adresse que la personne n'a pas tapée (image d'une page capturée) ne vise jamais le réseau local
  if (!typed && localAddress(target.hostname)) { res.writeHead(403).end('Adresse du réseau local refusée'); return }
  const startHost = target.hostname
  const go = (url, left) => {
    if (!/^https?:$/.test(url.protocol)) { res.writeHead(400).end('Adresse refusée'); return }
    // redirection : jamais vers le réseau local (sauf depuis une adresse locale tapée), ni par le nom ni par l'IP résolue
    const localOk = typed && url.hostname === startHost
    if (url.hostname !== startHost && localAddress(url.hostname) && !(typed && localAddress(startHost))) { res.writeHead(508).end('Redirection refusée : réseau local'); return }
    const lib = url.protocol === 'https:' ? https : http
    const up = lib.get(url, { headers: { 'user-agent': UA, accept: 'text/html,application/xhtml+xml,image/*,*/*;q=0.8', 'accept-language': 'fr-FR,fr;q=0.9,en;q=0.7' }, timeout: 30000, lookup: localOk || (typed && localAddress(startHost)) ? undefined : publicLookup }, (r) => {
      if (r.statusCode >= 300 && r.statusCode < 400 && r.headers.location) {
        r.resume()
        if (left <= 0) { res.writeHead(508).end('Trop de redirections'); return }
        let next
        try { next = new URL(r.headers.location, url) } catch { res.writeHead(502).end('Redirection invalide'); return }
        go(next, left - 1); return
      }
      const len = Number(r.headers['content-length'] || 0)
      if (len > CLIP_MAX) { r.resume(); res.writeHead(413).end('Trop gros'); return }
      res.writeHead(r.statusCode || 502, { 'Content-Type': r.headers['content-type'] || 'application/octet-stream', 'Cache-Control': 'no-store', 'X-Trame-Final-Url': encodeURI(url.href) })
      let n = 0
      r.on('data', (c) => { n += c.length; if (n > CLIP_MAX) { r.destroy(); res.end() } })
      r.pipe(res)
    })
    up.on('timeout', () => up.destroy(new Error('Le site ne répond pas')))
    up.on('error', (e) => { if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Site injoignable : ' + e.message) })
  }
  go(target, 5)
}

/** Adresse du réseau local ou de ce PC, d'après le nom ou l'IP écrite (même règle que relais.rs). */
export function localAddress(host) {
  const h = String(host).replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase()
  if (net.isIP(h)) return localIp(h)
  return !h.includes('.') || h === 'localhost' || ['.localhost', '.local', '.lan', '.home', '.internal', '.home.arpa'].some((s) => h.endsWith(s))
}

/** IP privée, de boucle, de lien local, non spécifiée, CGNAT, ULA… */
export function localIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number)
    return a === 10 || a === 127 || a === 0 || (a === 172 && b >= 16 && b < 32) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b < 128) || ip === '255.255.255.255'
  }
  const v = ip.toLowerCase()
  const m = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(v)
  if (m) return localIp(m[1])
  return v === '::1' || v === '::' || /^f[cd]/.test(v) || /^fe[89ab]/.test(v)
}

/** Résolution DNS qui refuse les IP locales : un nom public qui pointe vers 192.168.x.x ne passe pas. */
function publicLookup(hostname, options, cb) {
  dns.lookup(hostname, { ...options, all: true }, (err, addrs) => {
    if (err) return cb(err)
    const ok = addrs.filter((a) => !localIp(a.address))
    if (!ok.length) return cb(Object.assign(new Error('adresse du réseau local refusée'), { code: 'EACCES' }))
    if (options && options.all) cb(null, ok)
    else cb(null, ok[0].address, ok[0].family)
  })
}
