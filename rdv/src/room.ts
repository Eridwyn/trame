/**
 * Point de rendez-vous de Trame Partage : il met en relation un lecteur (page du lien) et l'appareil de
 * l'auteur (Trame.exe ou un onglet Trame) pour qu'ils se parlent EN DIRECT (WebRTC). Il ne voit passer que
 * des messages de connexion (SDP : adresses réseau), jamais le contenu, et ne garde AUCUN contenu.
 * La seule chose écrite : l'adresse de notification d'un lecteur qui a demandé « Prévenez-moi »,
 * effacée dès qu'elle a servi (ou au bout de 7 jours).
 *
 * Un salon par auteur (identifiant d'hôte = 16 premiers octets de SHA-256 du secret d'hôte, gardé dans son coffre).
 * Ce fichier ne dépend de rien : le Durable Object Cloudflare (index.ts) et le serveur d'essai (tests) l'enveloppent.
 */
import { powOk } from '../../src/share/p2p/pow'

export interface Sock { send(s: string): void; close(code?: number, reason?: string): void }
export interface Sub { id: string; share: string; endpoint: string; at: number }
export interface RoomIO {
  /** appareils de l'auteur connectés (hello vérifié) */
  hosts(): Sock[]
  /** lecteur en attente d'une réponse pour ce numéro de session */
  reader(sid: string): Sock | undefined
  /** marque un lecteur (numéro de session) */
  setReaderSid(s: Sock, sid: string): void
  /** marque un appareil comme hôte vérifié */
  setHost(s: Sock): void
  isHost(s: Sock): boolean
  subs: { list(): Promise<Sub[]>; add(s: Sub): Promise<void>; remove(ids: string[]): Promise<void> }
  push(endpoint: string): Promise<boolean>
  now(): number
  later(ms: number, f: () => void): void
}

export const MAX_MSG = 24_000
export const MAX_SUBS = 200
export const SUB_TTL = 7 * 864e5
export const ANSWER_WAIT = 20_000
/** services de notification des navigateurs (Chrome/Edge/Opera, Firefox, Safari, Windows) : rien d'autre */
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /^web\.push\.apple\.com$/, /\.notify\.windows\.com$/]
export const pushEndpointOk = (u: string) => { try { const x = new URL(u); return x.protocol === 'https:' && PUSH_HOSTS.some((r) => r.test(x.hostname)) } catch { return false } }

const ID = /^[0-9a-f]{32}$/
const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('')
export async function hostIdOf(secretB64u: string): Promise<string> {
  const raw = Uint8Array.from(atob(secretB64u.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', raw)).slice(0, 16))
}

type Msg = Record<string, unknown> & { t?: string }
const parse = (s: string): Msg | null => { if (s.length > MAX_MSG) return null; try { const m = JSON.parse(s); return m && typeof m === 'object' ? m as Msg : null } catch { return null } }
const send = (s: Sock, m: Msg) => { try { s.send(JSON.stringify(m)) } catch { /* fermé */ } }

export class Room {
  private seen = new Map<string, number>() // tampons de preuve de travail déjà servis (rejeu)
  private answered = new Set<string>()
  private waiting = new Map<string, number>() // sid -> hôtes qui n'ont pas encore répondu
  private n = 0
  constructor(readonly hostId: string, private io: RoomIO) {}

  static idOk = (id: string) => ID.test(id)

  /** Un lecteur veut entrer : preuve de travail valable et jamais vue. */
  async admitReader(stamp: string): Promise<boolean> {
    const now = this.io.now()
    for (const [k, t] of this.seen) if (now - t > 6 * 60_000) this.seen.delete(k)
    if (this.seen.has(stamp) || !(await powOk(stamp, this.hostId, now))) return false
    this.seen.set(stamp, now)
    return true
  }

  async onHostMessage(s: Sock, raw: string) {
    const m = parse(raw)
    if (!m) return s.close(4000, 'message')
    if (!this.io.isHost(s)) {
      if (m.t !== 'hello' || typeof m.secret !== 'string' || (await hostIdOf(m.secret).catch(() => '')) !== this.hostId) return s.close(4003, 'hote')
      this.io.setHost(s)
      send(s, { t: 'ok' })
      await this.wake()
      return
    }
    const sid = String(m.sid ?? '')
    const r = this.io.reader(sid)
    if (m.t === 'answer' && typeof m.sdp === 'string') {
      if (!r || this.answered.has(sid)) return
      this.answered.add(sid)
      send(r, { t: 'answer', sdp: m.sdp })
    } else if (m.t === 'refuse') {
      const left = (this.waiting.get(sid) ?? 1) - 1
      this.waiting.set(sid, left)
      if (left <= 0 && r && !this.answered.has(sid)) send(r, { t: 'unknown' })
    } else if (m.t === 'ping') send(s, { t: 'pong' })
  }

  async onReaderMessage(s: Sock, raw: string) {
    const m = parse(raw)
    if (!m) return s.close(4000, 'message')
    const share = String(m.share ?? '')
    if (!ID.test(share)) return s.close(4000, 'partage')
    if (m.t === 'offer' && typeof m.sdp === 'string') {
      const hosts = this.io.hosts()
      if (!hosts.length) return send(s, { t: 'absent' })
      const sid = `${this.io.now().toString(36)}-${(this.n++).toString(36)}`
      this.io.setReaderSid(s, sid)
      this.waiting.set(sid, hosts.length)
      for (const h of hosts) send(h, { t: 'offer', sid, share, sdp: m.sdp })
      this.io.later(ANSWER_WAIT, () => {
        if (!this.answered.has(sid)) send(s, { t: 'timeout' })
        this.waiting.delete(sid); this.answered.delete(sid)
      })
    } else if (m.t === 'notify') {
      const endpoint = String(m.endpoint ?? '')
      if (!pushEndpointOk(endpoint)) return send(s, { t: 'error', e: 'notification' })
      const list = await this.io.subs.list()
      const now = this.io.now()
      const old = list.filter((x) => now - x.at > SUB_TTL || x.endpoint === endpoint && x.share === share)
      if (old.length) await this.io.subs.remove(old.map((x) => x.id))
      if (list.length - old.length >= MAX_SUBS) return send(s, { t: 'error', e: 'plein' })
      await this.io.subs.add({ id: `${now.toString(36)}-${(this.n++).toString(36)}`, share, endpoint, at: now })
      send(s, { t: 'notified' })
      // l'auteur est peut-être déjà là
      if (this.io.hosts().length) await this.wake()
    }
  }

  /** Un appareil de l'auteur est en ligne : on réveille les lecteurs qui attendaient, et on oublie leur adresse. */
  async wake() {
    const list = await this.io.subs.list()
    if (!list.length) return
    const now = this.io.now()
    await this.io.subs.remove(list.map((x) => x.id))
    const fresh = list.filter((x) => now - x.at <= SUB_TTL)
    await Promise.all([...new Set(fresh.map((x) => x.endpoint))].map((e) => this.io.push(e).catch(() => false)))
  }
}
