/**
 * Trame Partage, point de rendez-vous (Cloudflare Worker + Durable Object, offre gratuite).
 * Voir room.ts : il relaie seulement la mise en relation (WebRTC) et ne garde aucun contenu.
 *
 *   wss://<rdv>/h/<hôte>            un appareil de l'auteur (prouve qu'il connaît le secret d'hôte)
 *   wss://<rdv>/r/<hôte>?pow=<tampon>  un lecteur (preuve de travail obligatoire)
 */
import { DurableObject } from 'cloudflare:workers'
import { Room, type RoomIO, type Sock, type Sub } from './room'
import { vapidPush } from './vapid'

interface Env {
  SALON: DurableObjectNamespace<Salon>
  VAPID_PUBLIC?: string
  VAPID_PRIVATE_JWK?: string
}
type Att = { role: 'host' | 'reader'; hostId: string; ok?: boolean; sid?: string }

export class Salon extends DurableObject<Env> {
  private room: Room | null = null

  private roomFor(hostId: string): Room {
    if (this.room) return this.room
    const ctx = this.ctx
    const att = (ws: WebSocket) => (ws.deserializeAttachment() ?? {}) as Att
    const io: RoomIO = {
      hosts: () => ctx.getWebSockets('host').filter((ws) => att(ws).ok) as unknown as Sock[],
      reader: (sid) => ctx.getWebSockets('reader').find((ws) => att(ws).sid === sid) as unknown as Sock | undefined,
      setReaderSid: (s, sid) => { const ws = s as unknown as WebSocket; ws.serializeAttachment({ ...att(ws), sid }) },
      setHost: (s) => { const ws = s as unknown as WebSocket; ws.serializeAttachment({ ...att(ws), ok: true }) },
      isHost: (s) => !!att(s as unknown as WebSocket).ok,
      subs: {
        list: async () => (await ctx.storage.get<Sub[]>('subs')) ?? [],
        add: async (s) => {
          await ctx.storage.put('subs', [...((await ctx.storage.get<Sub[]>('subs')) ?? []), s])
          if (!(await ctx.storage.getAlarm())) await ctx.storage.setAlarm(Date.now() + 7 * 864e5 + 60_000)
        },
        remove: async (ids) => {
          const left = ((await ctx.storage.get<Sub[]>('subs')) ?? []).filter((x) => !ids.includes(x.id))
          if (left.length) await ctx.storage.put('subs', left)
          else await ctx.storage.delete('subs')
        },
      },
      push: (endpoint) => vapidPush(endpoint, this.env.VAPID_PUBLIC, this.env.VAPID_PRIVATE_JWK),
      now: () => Date.now(),
      later: (ms, f) => { setTimeout(f, ms) },
    }
    return (this.room = new Room(hostId, io))
  }

  async fetch(req: Request): Promise<Response> {
    const u = new URL(req.url)
    const [, role, hostId] = u.pathname.split('/')
    if (!Room.idOk(hostId ?? '')) return new Response('salon', { status: 400 })
    const room = this.roomFor(hostId)
    if (role === 'r' && !(await room.admitReader(u.searchParams.get('pow') ?? ''))) return new Response('preuve de travail', { status: 429 })
    const pair = new WebSocketPair()
    const r = role === 'h' ? 'host' : 'reader'
    this.ctx.acceptWebSocket(pair[1], [r])
    pair[1].serializeAttachment({ role: r, hostId } satisfies Att)
    return new Response(null, { status: 101, webSocket: pair[0] })
  }

  async webSocketMessage(ws: WebSocket, msg: string | ArrayBuffer) {
    const a = (ws.deserializeAttachment() ?? {}) as Att
    if (typeof msg !== 'string') { ws.close(4000, 'texte'); return }
    const room = this.roomFor(a.hostId)
    if (a.role === 'host') await room.onHostMessage(ws as unknown as Sock, msg)
    else await room.onReaderMessage(ws as unknown as Sock, msg)
  }

  async webSocketClose(ws: WebSocket, code: number) { try { ws.close(code === 1005 ? 1000 : code) } catch { /* déjà fermé */ } }

  async alarm() {
    const list = (await this.ctx.storage.get<Sub[]>('subs')) ?? []
    const left = list.filter((x) => Date.now() - x.at <= 7 * 864e5)
    if (left.length) { await this.ctx.storage.put('subs', left); await this.ctx.storage.setAlarm(Date.now() + 864e5) }
    else await this.ctx.storage.deleteAll()
  }
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const u = new URL(req.url)
    const m = /^\/([hr])\/([0-9a-f]{32})$/.exec(u.pathname)
    if (!m) return new Response('Trame Partage : point de rendez-vous. Aucun contenu ne passe ni ne reste ici.\n', { headers: { 'content-type': 'text/plain; charset=utf-8' } })
    if (req.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return new Response('websocket attendu', { status: 426 })
    return env.SALON.get(env.SALON.idFromName(m[2])).fetch(req)
  },
} satisfies ExportedHandler<Env>
