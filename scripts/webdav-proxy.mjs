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
