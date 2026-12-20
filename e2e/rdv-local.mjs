// Point de rendez-vous du partage direct, en local pour les essais : même logique (rdv/src/room.ts) que le
// Worker Cloudflare, servie par un petit serveur WebSocket Node. Aucune notification réelle n'est envoyée.
import { createServer } from 'node:http'
import { WebSocketServer } from 'ws'

const PING = '{"t":"ping"}'

/** Démarre le rendez-vous sur `port` ; `vite` sert à charger room.ts (TypeScript). */
export async function startRdv(port, vite) {
  const { Room } = await vite.ssrLoadModule('/rdv/src/room.ts')
  const { powOk } = await vite.ssrLoadModule('/src/share/p2p/pow.ts')
  const rooms = new Map()
  const pushes = []
  /** décalage d'horloge du serveur (essai « horloge du lecteur fausse ») */
  const skew = { ms: 0 }
  const http = createServer((_q, r) => { r.writeHead(200); r.end('rdv local') })
  const wss = new WebSocketServer({ noServer: true })
  const roomFor = (id) => {
    if (rooms.has(id)) return rooms.get(id)
    const socks = new Set()
    let subs = []
    const revoked = new Map()
    const seen = new Set()
    const halves = new Map()
    const io = {
      hosts: () => [...socks].filter((s) => s.role === 'host' && s.ok),
      reader: (sid) => [...socks].find((s) => s.role === 'reader' && s.sid === sid),
      setReaderSid: (s, sid) => { s.sid = sid },
      setHost: (s, shares) => { s.ok = true; s.shares = shares },
      isHost: (s) => !!s.ok,
      flag: (s, k) => { const was = !!s[k]; s[k] = true; return was },
      revoked: { list: async () => [...revoked.keys()], has: async (x) => revoked.has(x), some: async (l) => new Set(l.filter((x) => revoked.has(x))), add: async (r) => { for (const x of r) revoked.set(x.share, x.until) } },
      halves: { get: async (x) => halves.get(x), getMany: async (l) => new Map(l.filter((x) => halves.has(x)).map((x) => [x, halves.get(x)])), put: async (r) => { for (const x of r) halves.set(x.share, { k: x.k, until: x.until }) }, del: async (l) => { for (const x of l) halves.delete(x) } },
      seen: async (stamp) => { if (seen.has(stamp)) return true; seen.add(stamp); return false },
      subs: { list: async () => subs, add: async (x) => { subs = [...subs, x] }, remove: async (ids) => { subs = subs.filter((x) => !ids.includes(x.id)) } },
      push: async (endpoint) => { pushes.push(endpoint); return true },
      now: () => Date.now() + skew.ms,
      later: (ms, f) => { const t = setTimeout(f, ms); return () => clearTimeout(t) },
      near: (a, b) => !!a.ip && a.ip === b.ip,
    }
    const room = { room: new Room(id, io), socks, halves }
    rooms.set(id, room)
    return room
  }
  http.on('upgrade', async (req, sock, head) => {
    const u = new URL(req.url, 'http://x')
    const m = /^\/([hr])\/([0-9a-f]{32})$/.exec(u.pathname)
    if (!m) return sock.destroy()
    const r = roomFor(m[2])
    const pow = u.searchParams.get('pow') ?? ''
    // même chose que le Worker : preuve vérifiée, refus expliqué (avec l'heure du serveur)
    const refused = m[1] === 'r' && !((await powOk(pow, m[2], Date.now() + skew.ms)) && (await r.room.admitReader(pow)))
    wss.handleUpgrade(req, sock, head, (ws) => {
      if (refused) { ws.send(JSON.stringify({ t: 'error', e: 'pow', now: Date.now() + skew.ms })); ws.close(4029, 'pow'); return }
      if (m[1] === 'r') ws.send('{"t":"hi"}')
      const s = { role: m[1] === 'h' ? 'host' : 'reader', ip: req.socket.remoteAddress, send: (t) => ws.send(t), close: (c, why) => ws.close(c, why) }
      r.socks.add(s)
      ws.on('message', (d, bin) => {
        if (bin) return ws.close(4000, 'texte')
        if (s.role === 'host' && d.toString() === PING) return ws.send('{"t":"pong"}')
        void (s.role === 'host' ? r.room.onHostMessage(s, d.toString()) : r.room.onReaderMessage(s, d.toString()))
      })
      ws.on('close', () => { r.socks.delete(s); r.room.closed?.(s) })
    })
  })
  await new Promise((res) => http.listen(port, res))
  return { pushes, skew, halves: (id) => rooms.get(id)?.halves, debug: () => [...rooms.values()].map((r) => [...r.socks].map((s) => s.role + (s.ok ? '+' : '')).join(',')), close: () => { for (const c of wss.clients) c.terminate(); http.close() } }
}
