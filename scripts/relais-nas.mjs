/**
 * Relais Trame pour le NAS : permet à Trame ouvert sur un TÉLÉPHONE (ou sans serveur local) de
 * parler au WebDAV du NAS.
 *
 * Pourquoi : le navigateur n'accepte les réponses du NAS que si le NAS le dit explicitement
 * (en-têtes CORS) ; le serveur WebDAV de Synology ne sait pas le faire. Ce petit relais se place
 * devant lui, sur le NAS : il répond aux vérifications du navigateur pour l'adresse de Trame
 * SEULEMENT, puis transmet tel quel au WebDAV. Le contenu est déjà chiffré par Trame ; le relais
 * ne garde rien (ni fichiers, ni mot de passe). Aucune dépendance : Node 18 ou plus.
 *
 * Réglages (variables d'environnement) :
 *   TRAME_ORIGINS  adresses de Trame autorisées, séparées par des virgules (ex. https://trame.markcha.fr)
 *   TRAME_DAV      adresse du WebDAV du NAS vue depuis le NAS (défaut http://127.0.0.1:5005)
 *   PORT           port d'écoute du relais (défaut 5317)
 *   TRAME_INSECURE=1  accepter un certificat auto-signé sur TRAME_DAV (inutile en http local)
 */
import http from 'node:http'
import https from 'node:https'

export const METHODS = ['GET', 'PUT', 'DELETE', 'MKCOL', 'MOVE', 'PROPFIND']
const PASS = ['authorization', 'depth', 'overwrite', 'content-type', 'content-length', 'if-match']
const EXPOSE = ['etag', 'last-modified', 'content-length', 'content-type']

export function createRelay({ origins, dav, insecure = false }) {
  const allowed = new Set(origins.map((o) => o.trim().replace(/\/$/, '')).filter(Boolean))
  const target = new URL(dav.replace(/\/*$/, '/'))
  const lib = target.protocol === 'https:' ? https : http
  return http.createServer((req, res) => {
    const origin = req.headers.origin
    const cors = origin && allowed.has(origin)
      ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin', 'Access-Control-Expose-Headers': EXPOSE.join(', ') }
      : {}
    // vérification préalable du navigateur : on répond nous-mêmes, sans mot de passe
    if (req.method === 'OPTIONS') {
      if (!cors['Access-Control-Allow-Origin']) { res.writeHead(403).end(); return }
      res.writeHead(204, {
        ...cors,
        'Access-Control-Allow-Methods': METHODS.join(', '),
        'Access-Control-Allow-Headers': 'Authorization, Depth, Destination, Overwrite, Content-Type, If-Match',
        'Access-Control-Max-Age': '86400',
      }).end()
      return
    }
    // une page web étrangère n'a rien à faire ici
    if (origin && !cors['Access-Control-Allow-Origin']) { res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Adresse de Trame non autorisée (TRAME_ORIGINS)'); return }
    if (!METHODS.includes(req.method)) { res.writeHead(405, cors).end(); return }
    const path = (req.url || '/').replace(/^\/+/, '')
    const url = new URL(path, target)
    if (!url.pathname.startsWith(target.pathname)) { res.writeHead(400, cors).end(); return }
    const headers = {}
    for (const h of PASS) if (req.headers[h] !== undefined) headers[h] = req.headers[h]
    // MOVE : la destination désigne le relais, on la réécrit vers le WebDAV
    if (req.headers.destination) {
      try { const d = new URL(req.headers.destination); headers.destination = new URL(d.pathname.replace(/^\/+/, '') + d.search, target).href } catch { res.writeHead(400, cors).end(); return }
    }
    const up = lib.request(url, { method: req.method, headers, rejectUnauthorized: !insecure, timeout: 60000 }, (r) => {
      const out = { ...cors, 'Cache-Control': 'no-store' }
      for (const h of EXPOSE) if (r.headers[h]) out[h] = r.headers[h]
      // 401 sans « WWW-Authenticate » : pas de fenêtre de connexion du navigateur, Trame affiche son message
      res.writeHead(r.statusCode || 502, out)
      // les chemins renvoyés par PROPFIND restent ceux du WebDAV : Trame ne garde que le nom de fichier
      r.pipe(res)
    })
    up.on('timeout', () => up.destroy(new Error('le WebDAV ne répond pas')))
    up.on('error', (e) => { if (!res.headersSent) res.writeHead(502, { ...cors, 'Content-Type': 'text/plain; charset=utf-8' }); res.end('NAS injoignable : ' + e.message) })
    req.pipe(up)
  })
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const origins = (process.env.TRAME_ORIGINS || '').split(',')
  if (!origins.some((o) => o.trim())) { console.error('Indique l’adresse de Trame : TRAME_ORIGINS=https://trame.exemple.fr'); process.exit(1) }
  const port = Number(process.env.PORT || 5317)
  createRelay({ origins, dav: process.env.TRAME_DAV || 'http://127.0.0.1:5005', insecure: process.env.TRAME_INSECURE === '1' })
    // 127.0.0.1 : seulement le proxy inverse HTTPS du NAS (docs/telephone-nas.md) peut l'appeler ; jamais en
    // clair sur le réseau (l'identifiant WebDAV y passerait lisible). HOST=0.0.0.0 pour l'ouvrir exprès.
    .listen(port, process.env.HOST || '127.0.0.1', () => console.log(`Relais Trame prêt sur ${process.env.HOST || '127.0.0.1'}:${port} → ${process.env.TRAME_DAV || 'http://127.0.0.1:5005'} (autorisé : ${origins.join(', ')})`))
}
