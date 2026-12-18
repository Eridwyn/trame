// Point de rendez-vous du partage direct, en local pour les essais : même logique (rdv/src/room.ts) que le
// Worker Cloudflare, servie par un petit serveur WebSocket Node. Aucune notification réelle n'est envoyée.
import { createServer } from 'node:http'
import { WebSocketServer } from 'ws'

/** Démarre le rendez-vous sur `port` ; `vite` sert à charger room.ts (TypeScript). */
export async function startRdv(port, vite) {
  const { Room } = await vite.ssrLoadModule('/rdv/src/room.ts')
  const rooms = new Map()
  const pushes = []
  const http = createServer((_q, r) => { r.writeHead(200); r.end('rdv local') })
  const wss = new WebSocketServer({ noServer: true })
  const roomFor = (id) => {
    if (rooms.has(id)) return rooms.get(id)
    const socks = new Set()
    let subs = []
    const io = {
      hosts: () => [...socks].filter((s) => s.role === 'host' && s.ok),
      reader: (sid) => [...socks].find((s) => s.role === 'reader' && s.sid === sid),
      setReaderSid: (s, sid) => { s.sid = sid },
      setHost: (s) => { s.ok = true },
      isHost: (s) => !!s.ok,
      subs: { list: async () => subs, add: async (x) => { subs = [...subs, x] }, remove: async (ids) => { subs = subs.filter((x) => !ids.includes(x.id)) } },
      push: async (endpoint) => { pushes.push(endpoint); return true },
      now: () => Date.now(),
      later: (ms, f) => { setTimeout(f, ms) },
    }
    const room = { room: new Room(id, io), socks }
    rooms.set(id, room)
    return room
  }
  http.on('upgrade', async (req, sock, head) => {
    const u = new URL(req.url, 'http://x')
    const m = /^\/([hr])\/([0-9a-f]{32})$/.exec(u.pathname)
    if (!m) return sock.destroy()
    const r = roomFor(m[2])
    if (m[1] === 'r' && !(await r.room.admitReader(u.searchParams.get('pow') ?? ''))) {
      sock.end('HTTP/1.1 429 Too Many Requests\r\n\r\n'); return
    }
    wss.handleUpgrade(req, sock, head, (ws) => {
      const s = { role: m[1] === 'h' ? 'host' : 'reader', send: (t) => ws.send(t), close: (c, why) => ws.close(c, why) }
      r.socks.add(s)
      ws.on('message', (d, bin) => {
        if (bin) return ws.close(4000, 'texte')
        void (s.role === 'host' ? r.room.onHostMessage(s, d.toString()) : r.room.onReaderMessage(s, d.toString()))
      })
      ws.on('close', () => r.socks.delete(s))
    })
  })
  await new Promise((res) => http.listen(port, res))
  return { pushes, debug: () => [...rooms.values()].map((r) => [...r.socks].map((s) => s.role + (s.ok ? '+' : '')).join(',')), close: () => { for (const c of wss.clients) c.terminate(); http.close() } }
}
