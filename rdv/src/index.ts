/**
 * Trame Partage, point de rendez-vous (Cloudflare Worker + Durable Object, offre gratuite).
 * Voir room.ts : il relaie seulement la mise en relation (WebRTC) et ne garde aucun contenu.
 *
 *   wss://<rdv>/h/<hôte>            un appareil de l'auteur (prouve qu'il connaît le secret d'hôte)
 *   wss://<rdv>/r/<hôte>?pow=<tampon>  un lecteur (preuve de travail obligatoire)
 */
import { DurableObject } from 'cloudflare:workers'
import { Room, type RoomIO, type Sock, type Sub } from './room'
import { powOk } from '../../src/share/p2p/pow'
import { vapidPush } from './vapid'
import { LIMITS, Window, countDay, ipKey, DAY_BATCH } from './limit'
import { Tally, ORDER, today } from './stats'

/** limite de débit Cloudflare (wrangler.toml [[ratelimits]]) : partagée entre les instances d'un même lieu */
interface Limiter { limit(o: { key: string }): Promise<{ success: boolean }> }
interface Env {
  SALON: DurableObjectNamespace<Salon>
  COMPTEUR?: DurableObjectNamespace<Compteur>
  /** suivi du déploiement : compteurs anonymes (Analytics Engine, lisibles seulement par l'API Cloudflare du compte) */
  SUIVI?: AnalyticsEngineDataset
  LIM_LECTEUR?: Limiter
  LIM_HOTE?: Limiter
  VAPID_PUBLIC?: string
  VAPID_PRIVATE_JWK?: string
}
type Att = { role: 'host' | 'reader'; hostId: string; at: number; ok?: boolean; closed?: boolean; ip?: string; sid?: string; shares?: string[]; offer?: boolean; notify?: boolean; key?: boolean }
type Half = { k: string; until: number | null }

/** le ping des appareils de l'auteur, répondu sans réveiller le salon (rien à payer) */
const PING = '{"t":"ping"}', PONG = '{"t":"pong"}'
/** un appareil de l'auteur muet depuis plus longtemps (veille, réseau changé) ne compte plus */
const HOST_STALE = 130_000
/** un appareil qui ne s'est pas présenté au bout de 5 s est mis dehors (Trame se présente dès l'ouverture) */
const HELLO_WAIT = 5_000
/** appareils de l'auteur vérifiés (secret d'hôte prouvé) */
const MAX_HOST_SOCKETS = 16
/**
 * connexions « hôte » pas encore présentées : au-delà, la plus ancienne est mise dehors (audit 0.3.8 : avant,
 * quelqu'un qui connaît le lien pouvait occuper les 16 places sans secret et bloquer l'auteur et ses révocations)
 */
const MAX_PENDING_HOSTS = 8
/** lien échu : une trace sans clé reste ce temps-là, pour dire « expiré » plutôt que « introuvable » */
const EXPIRED_KEEP = 30 * 864e5
const POW_KEEP = 6 * 60_000

/**
 * Connexion refusée avec une raison lisible (au lieu d'un 429 que le navigateur ne montre pas) :
 * `now` permet au lecteur de corriger une horloge décalée.
 */
function refused(e: string): Response {
  const pair = new WebSocketPair()
  pair[1].accept()
  pair[1].send(JSON.stringify({ t: 'error', e, now: Date.now() }))
  pair[1].close(4029, e)
  return new Response(null, { status: 101, webSocket: pair[0] })
}

export class Salon extends DurableObject<Env> {
  private room: Room | null = null
  private tally = new Tally()
  /** compteurs anonymes envoyés au suivi : événements tout de suite, simples demandes groupées (voir stats.ts) */
  private flush() { sendTally(this.env, this.tally) }

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(PING, PONG))
  }

  private att = (ws: WebSocket) => (ws.deserializeAttachment() ?? {}) as Att
  private setAtt = (ws: WebSocket, more: Partial<Att>) => ws.serializeAttachment({ ...this.att(ws), ...more })

  /** appareils de l'auteur vivants ; met dehors ceux qui ne se sont jamais présentés */
  /** audit 0.3.8 : une connexion fermée peut rester listée le temps de la poignée de main : marquée, elle ne compte plus */
  private kick(ws: WebSocket) { try { this.setAtt(ws, { closed: true }); ws.close(4008, 'hello') } catch { /* */ } }

  private liveHosts(): WebSocket[] {
    const now = Date.now()
    return this.ctx.getWebSockets('host').filter((ws) => {
      const a = this.att(ws)
      if (a.closed) return false
      if (!a.ok) { if (now - a.at > HELLO_WAIT) this.kick(ws); return false }
      const last = Math.max(a.at, this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? 0)
      return now - last < HOST_STALE
    })
  }

  private async ensureAlarm(at: number) {
    const cur = await this.ctx.storage.getAlarm()
    if (!cur || cur > at) await this.ctx.storage.setAlarm(at)
  }

  private roomFor(hostId: string): Room {
    if (this.room) return this.room
    const ctx = this.ctx
    const io: RoomIO = {
      hosts: () => this.liveHosts() as unknown as Sock[],
      reader: (sid) => ctx.getWebSockets('reader').find((ws) => this.att(ws).sid === sid) as unknown as Sock | undefined,
      setReaderSid: (s, sid) => this.setAtt(s as unknown as WebSocket, { sid }),
      setHost: (s, shares) => this.setAtt(s as unknown as WebSocket, { ok: true, at: Date.now(), shares }),
      isHost: (s) => !!this.att(s as unknown as WebSocket).ok,
      flag: (s, key) => { const ws = s as unknown as WebSocket; const was = !!this.att(ws)[key]; if (!was) this.setAtt(ws, { [key]: true }); return was },
      subs: {
        list: async () => [...(await ctx.storage.list<Sub>({ prefix: 'sub:' })).values()],
        add: async (s) => { await ctx.storage.put(`sub:${s.id}`, s); await this.ensureAlarm(Date.now() + 864e5) },
        remove: async (ids) => { for (let i = 0; i < ids.length; i += 128) await ctx.storage.delete(ids.slice(i, i + 128).map((id) => `sub:${id}`)) },
      },
      revoked: {
        list: async () => [...(await ctx.storage.list({ prefix: 'rv:' })).keys()].map((k) => k.slice(3)),
        has: async (share) => (await ctx.storage.get<number | null>(`rv:${share}`)) !== undefined,
        some: async (shares) => {
          const out = new Set<string>()
          for (let i = 0; i < shares.length; i += 128) for (const k of (await ctx.storage.get(shares.slice(i, i + 128).map((x) => `rv:${x}`))).keys()) out.add(k.slice(3))
          return out
        },
        add: async (r) => { await ctx.storage.put(Object.fromEntries(r.map((x) => [`rv:${x.share}`, x.until]))); await this.ensureAlarm(Date.now() + 864e5) },
      },
      halves: {
        get: async (share) => ctx.storage.get<Half>(`k:${share}`),
        getMany: async (shares) => {
          const out = new Map<string, Half>()
          for (let i = 0; i < shares.length; i += 128) for (const [k, v] of await ctx.storage.get<Half>(shares.slice(i, i + 128).map((x) => `k:${x}`))) out.set(k.slice(2), v)
          return out
        },
        put: async (r) => {
          await ctx.storage.put(Object.fromEntries(r.map((x) => [`k:${x.share}`, { k: x.k, until: x.until } satisfies Half])))
          await this.ensureAlarm(Date.now() + 864e5)
        },
        del: async (shares) => { for (let i = 0; i < shares.length; i += 128) await ctx.storage.delete(shares.slice(i, i + 128).map((x) => `k:${x}`)) },
      },
      seen: async (stamp) => {
        const k = `pw:${stamp}`
        if ((await ctx.storage.get(k)) !== undefined) return true
        await ctx.storage.put(k, Date.now())
        await this.ensureAlarm(Date.now() + POW_KEEP + 60_000)
        return false
      },
      push: (endpoint) => vapidPush(endpoint, this.env.VAPID_PUBLIC, this.env.VAPID_PRIVATE_JWK),
      now: () => Date.now(),
      later: (ms, f) => { const t = setTimeout(f, ms); return () => clearTimeout(t) },
      count: (k, n) => this.tally.add(k, n),
      // adresse gardée seulement le temps de la connexion (pièce jointe du WebSocket), jamais enregistrée
      near: (r, h) => { const a = this.att(r as unknown as WebSocket).ip, b = this.att(h as unknown as WebSocket).ip; return !!a && a === b },
    }
    return (this.room = new Room(hostId, io))
  }

  async fetch(req: Request): Promise<Response> {
    this.tally.add('req_salon')
    try { return await this.open(req) } finally { this.flush() }
  }

  private async open(req: Request): Promise<Response> {
    const u = new URL(req.url)
    const [, role, hostId] = u.pathname.split('/')
    if (!Room.idOk(hostId ?? '')) return new Response('salon', { status: 400 })
    const room = this.roomFor(hostId)
    if (role === 'r' && !(await room.admitReader(u.searchParams.get('pow') ?? ''))) return refused('pow')
    if (role === 'h') {
      this.liveHosts() // met dehors les muets
      const all = this.ctx.getWebSockets('host').filter((ws) => !this.att(ws).closed)
      const pending = all.filter((ws) => !this.att(ws).ok).sort((a, b) => this.att(a).at - this.att(b).at)
      if (all.length - pending.length >= MAX_HOST_SOCKETS) return new Response('trop d’appareils', { status: 429 })
      for (const ws of pending.slice(0, Math.max(0, pending.length - MAX_PENDING_HOSTS + 1))) this.kick(ws)
    }
    const pair = new WebSocketPair()
    const r = role === 'h' ? 'host' : 'reader'
    this.ctx.acceptWebSocket(pair[1], [r])
    const ip = req.headers.get('CF-Connecting-IP')
    pair[1].serializeAttachment({ role: r, hostId, at: Date.now(), ...(ip ? { ip: ipKey(ip) } : {}) } satisfies Att)
    if (r === 'reader') pair[1].send('{"t":"hi"}')
    return new Response(null, { status: 101, webSocket: pair[0] })
  }

  async webSocketMessage(ws: WebSocket, msg: string | ArrayBuffer) {
    this.tally.add('msg_salon')
    try { await this.onMessage(ws, msg) } finally { this.flush() }
  }

  private async onMessage(ws: WebSocket, msg: string | ArrayBuffer) {
    const a = this.att(ws)
    if (typeof msg !== 'string') { ws.close(4000, 'texte'); return }
    const room = this.roomFor(a.hostId)
    if (a.role === 'host') await room.onHostMessage(ws as unknown as Sock, msg)
    else await room.onReaderMessage(ws as unknown as Sock, msg)
  }

  async webSocketClose(ws: WebSocket, code: number) { this.room?.closed(ws as unknown as Sock); try { if (code === 1005 || code === 1006 || code === 1015) ws.close(); else ws.close(code) } catch { /* déjà fermé */ } }

  /** Ménage : notifications de plus de 7 jours, moitiés de clé et révocations échues, tampons de preuve de travail périmés. */
  async alarm() {
    this.tally.add('req_salon')
    this.flush()
    const now = Date.now()
    const st = this.ctx.storage
    const gone: string[] = []
    for (const [k, s] of await st.list<Sub>({ prefix: 'sub:' })) if (now - s.at > 7 * 864e5) gone.push(k)
    for (const [k, until] of await st.list<number | null>({ prefix: 'rv:' })) if (until !== null && until < now) gone.push(k)
    const traces: Record<string, Half> = {}
    for (const [k, h] of await st.list<Half>({ prefix: 'k:' })) {
      if (h.until === null || h.until >= now) continue
      // échu : la moitié de clé est effacée tout de suite ; une trace sans clé dit « expiré » pendant 30 jours
      if (now - h.until > EXPIRED_KEEP) gone.push(k)
      else if (h.k) traces[k] = { k: '', until: h.until }
    }
    if (Object.keys(traces).length) await st.put(traces)
    let stamps = 0
    for (const [k, t] of await st.list<number>({ prefix: 'pw:' })) { if (now - t > POW_KEEP) gone.push(k); else stamps++ }
    for (let i = 0; i < gone.length; i += 128) await st.delete(gone.slice(i, i + 128))
    // jamais deleteAll tant qu'il reste une moitié de clé (même sans limite) : les liens en dépendent
    const left = (await st.list({ prefix: 'sub:', limit: 1 })).size + (await st.list({ prefix: 'rv:', limit: 1 })).size + (await st.list({ prefix: 'k:', limit: 1 })).size
    if (stamps) await st.setAlarm(now + POW_KEEP)
    else if (left) await st.setAlarm(now + 864e5)
    else await st.deleteAll()
  }
}

function sendTally(env: Env, t: Tally, force = false) {
  if (!env.SUIVI) return
  const c = t.take(Date.now(), force)
  if (!c) return
  // un point de données = un paquet de nombres ; ni adresse, ni identifiant, ni horodatage plus fin que celui d'Analytics Engine
  try { env.SUIVI.writeDataPoint({ blobs: ['compteurs'], doubles: ORDER.map((k) => c[k] ?? 0) }) } catch { t.putBack(c) }
}

/**
 * Plafond du jour par adresse IP (audit 0.3.8) : un petit objet par adresse, qui ne garde qu'un compteur
 * (jour + nombre), effacé le lendemain. Rien d'autre n'y est rangé.
 */
export class Compteur extends DurableObject<Env> {
  /** ajoute `n` connexions (envoyées par paquets) ; rend false au-delà du plafond du jour */
  async hit(n = 1): Promise<boolean> {
    const now = Date.now()
    const c = countDay(await this.ctx.storage.get<{ day: string; n: number }>('c'), now, n)
    await this.ctx.storage.put('c', c)
    if (!(await this.ctx.storage.getAlarm())) await this.ctx.storage.setAlarm(Date.parse(c.day) + 864e5 + 60_000)
    return c.n <= LIMITS.day
  }
  async alarm() { await this.ctx.storage.deleteAll() }
}
/** adresses déjà au plafond (par instance) : refusées sans même réveiller leur compteur */
const overDay = new Map<string, string>()
/** connexions du jour vues par cette instance, pas encore envoyées au compteur (audit 0.3.8 : un réveil par paquet) */
const dayLocal = new Map<string, { day: string; n: number }>()

/** secours en mémoire si la limite Cloudflare n'est pas branchée (par instance seulement) */
const memReader = new Window<string>(LIMITS.reader)
const memHost = new Window<string>(LIMITS.host)

/** Audit 0.3.8 : connexions limitées par adresse IP, avant tout travail (quota gratuit protégé). */
async function allowed(env: Env, role: string, ip: string): Promise<true | 'limite_minute' | 'limite_jour'> {
  const lim = role === 'h' ? env.LIM_HOTE : env.LIM_LECTEUR
  const key = ipKey(ip)
  let ok: boolean | null = null
  if (lim) { try { ok = (await lim.limit({ key })).success } catch { /* limite indisponible : secours */ } }
  if (ok === null) ok = (role === 'h' ? memHost : memReader).hit(key)
  if (!ok) return 'limite_minute'
  // plafond du jour : lecteurs seulement (un réseau partagé plein de lecteurs ne coupe pas l'auteur)
  if (role === 'h' || !env.COMPTEUR) return true
  const day = today()
  if (overDay.get(key) === day) return 'limite_jour'
  const loc = dayLocal.get(key)?.day === day ? dayLocal.get(key)! : { day, n: 0 }
  loc.n++
  if (dayLocal.size > 10_000) dayLocal.clear()
  dayLocal.set(key, loc)
  if (loc.n < DAY_BATCH) return true
  dayLocal.delete(key)
  try {
    tally.add('req_compteur')
    if (await env.COMPTEUR.get(env.COMPTEUR.idFromName(key)).hit(loc.n)) return true
    if (overDay.size > 10_000) overDay.clear()
    overDay.set(key, day)
    return 'limite_jour'
  } catch { return true } // compteur indisponible : on ne bloque pas les vrais lecteurs
}

/** compteurs du Worker (cette instance) */
const tally = new Tally()

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    tally.add('req_worker')
    void ctx
    try { return await route(req, env) } finally { sendTally(env, tally) }
  },
} satisfies ExportedHandler<Env>

async function route(req: Request, env: Env): Promise<Response> {
    const u = new URL(req.url)
    const m = /^\/([hr])\/([0-9a-f]{32})$/.exec(u.pathname)
    // audit 0.3.8 : preuve de travail vérifiée AVANT les limites (une mauvaise preuve ne réveille aucun compteur)
    if (m?.[1] === 'r' && req.headers.get('Upgrade')?.toLowerCase() === 'websocket' && !(await powOk(u.searchParams.get('pow') ?? '', m[2]))) return refused('pow')
    const ip = req.headers.get('CF-Connecting-IP') ?? ''
    const ok = m && ip ? await allowed(env, m[1], ip) : true
    if (ok !== true) {
      tally.add(ok)
      return req.headers.get('Upgrade')?.toLowerCase() === 'websocket' ? refused('limite') : new Response('trop de demandes', { status: 429, headers: { 'retry-after': '60' } })
    }
    if (!m) return new Response('Trame Partage : point de rendez-vous. Aucun contenu ne passe ni ne reste ici.\n', { headers: { 'content-type': 'text/plain; charset=utf-8' } })
    if (req.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return new Response('websocket attendu', { status: 426 })
    return env.SALON.get(env.SALON.idFromName(m[2])).fetch(req)
}
