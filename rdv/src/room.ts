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
  /** appareils de l'auteur connectés (hello vérifié, encore vivants) */
  hosts(): Sock[]
  /** lecteur en attente d'une réponse pour ce numéro de session */
  reader(sid: string): Sock | undefined
  /** marque un lecteur (numéro de session) */
  setReaderSid(s: Sock, sid: string): void
  /** marque un appareil comme hôte vérifié (avec les partages qu'il sert) */
  setHost(s: Sock, shares?: string[]): void
  isHost(s: Sock): boolean
  /** drapeau d'une connexion : rend true s'il était déjà posé (et le pose) */
  flag(s: Sock, key: 'offer' | 'notify'): boolean
  subs: { list(): Promise<Sub[]>; add(s: Sub): Promise<void>; remove(ids: string[]): Promise<void> }
  /** partages révoqués par l'auteur (gardés jusqu'à leur échéance) : refusés même si un appareil en retard les sert encore */
  revoked: { list(): Promise<string[]>; has(share: string): Promise<boolean>; add(r: { share: string; until: number }[]): Promise<void> }
  /** tampon de preuve de travail déjà vu ? (et le retient) */
  seen(stamp: string): Promise<boolean>
  push(endpoint: string): Promise<boolean>
  now(): number
  later(ms: number, f: () => void): void
}

export const MAX_MSG = 24_000
export const MAX_SUBS = 200
export const SUBS_PER_SHARE = 20
export const SUB_TTL = 7 * 864e5
export const ANSWER_WAIT = 20_000
/** plusieurs appareils de l'auteur : on attend un court instant les autres réponses pour garder la plus récente */
export const ANSWER_GRACE = 1500
/** révocation d'un lien « sans limite » : retenue un peu plus d'un an */
export const REVOKE_KEEP = 400 * 864e5
/** notifications envoyées par réveil (limite de sous-requêtes Cloudflare) ; le reste au réveil suivant */
export const PUSH_BATCH = 40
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

interface Pending { reader: Sock; expect: number; replies: number; best?: { sdp: string; v: number; from: Sock }; losers: Sock[]; done: boolean; graced: boolean }

export class Room {
  private pending = new Map<string, Pending>()
  private n = 0
  constructor(readonly hostId: string, private io: RoomIO) {}

  static idOk = (id: string) => ID.test(id)

  /** Un lecteur veut entrer : preuve de travail valable et jamais vue. */
  async admitReader(stamp: string): Promise<boolean> {
    if (!(await powOk(stamp, this.hostId, this.io.now()))) return false
    return !(await this.io.seen(stamp))
  }

  async onHostMessage(s: Sock, raw: string) {
    const m = parse(raw)
    if (!m) return s.close(4000, 'message')
    if (!this.io.isHost(s)) {
      if (m.t !== 'hello' || typeof m.secret !== 'string' || (await hostIdOf(m.secret).catch(() => '')) !== this.hostId) return s.close(4003, 'hote')
      const shares = Array.isArray(m.shares) ? m.shares.filter((x): x is string => typeof x === 'string' && ID.test(x)).slice(0, 500) : undefined
      this.io.setHost(s, shares)
      // les révocations faites ailleurs : cet appareil (peut-être resté verrouillé) cesse de les servir
      send(s, { t: 'ok', revoked: await this.io.revoked.list() })
      await this.wake(shares)
      return
    }
    if (m.t === 'ping') return send(s, { t: 'pong' })
    if (m.t === 'revoke' && Array.isArray(m.shares)) {
      const now = this.io.now()
      const list = (m.shares as unknown[]).slice(0, 100).flatMap((x) => {
        const r = x as { share?: unknown; until?: unknown }
        if (typeof r?.share !== 'string' || !ID.test(r.share)) return []
        const until = typeof r.until === 'number' && r.until > now ? Math.min(r.until, now + REVOKE_KEEP) : now + REVOKE_KEEP
        return [{ share: r.share, until }]
      })
      if (!list.length) return
      await this.io.revoked.add(list)
      for (const h of this.io.hosts()) send(h, { t: 'revoked', shares: list.map((x) => x.share) })
      return
    }
    const sid = String(m.sid ?? '')
    const p = this.pending.get(sid)
    if (!p || p.done) { if (m.t === 'answer') send(s, { t: 'drop', sid }); return }
    if (m.t === 'answer' && typeof m.sdp === 'string') {
      p.replies++
      const v = typeof m.v === 'number' && Number.isFinite(m.v) ? m.v : 0
      if (!p.best || v > p.best.v) { if (p.best) p.losers.push(p.best.from); p.best = { sdp: m.sdp, v, from: s } }
      else p.losers.push(s)
      if (p.replies >= p.expect) this.finish(sid)
      else if (!p.graced) { p.graced = true; this.io.later(ANSWER_GRACE, () => this.finish(sid)) }
    } else if (m.t === 'refuse') {
      p.replies++
      if (p.replies >= p.expect) this.finish(sid)
    }
  }

  /** Fin d'une demande : la réponse la plus récente part au lecteur, les autres appareils lâchent la leur. */
  private finish(sid: string, timedOut = false) {
    const p = this.pending.get(sid)
    if (!p || p.done) return
    p.done = true
    this.pending.delete(sid)
    if (p.best) { send(p.best.from, { t: 'won', sid }); send(p.reader, { t: 'answer', sdp: p.best.sdp, v: p.best.v }) }
    else send(p.reader, { t: timedOut ? 'timeout' : 'unknown' })
    for (const h of p.losers) send(h, { t: 'drop', sid })
  }

  async onReaderMessage(s: Sock, raw: string) {
    const m = parse(raw)
    if (!m) return s.close(4000, 'message')
    const share = String(m.share ?? '')
    if (!ID.test(share)) return s.close(4000, 'partage')
    if (m.t === 'offer' && typeof m.sdp === 'string') {
      // une seule demande par connexion (la preuve de travail ne paie qu'une demande)
      if (this.io.flag(s, 'offer')) return s.close(4000, 'une seule demande')
      if (await this.io.revoked.has(share)) return send(s, { t: 'unknown' })
      const hosts = this.io.hosts()
      if (!hosts.length) return send(s, { t: 'absent' })
      const sid = `${this.io.now().toString(36)}-${(this.n++).toString(36)}`
      this.io.setReaderSid(s, sid)
      this.pending.set(sid, { reader: s, expect: hosts.length, replies: 0, losers: [], done: false, graced: false })
      for (const h of hosts) send(h, { t: 'offer', sid, share, sdp: m.sdp })
      this.io.later(ANSWER_WAIT, () => this.finish(sid, true))
    } else if (m.t === 'notify') {
      const endpoint = String(m.endpoint ?? '')
      if (!pushEndpointOk(endpoint)) return send(s, { t: 'error', e: 'notification' })
      if (this.io.flag(s, 'notify')) return s.close(4000, 'une seule demande')
      const list = await this.io.subs.list()
      const now = this.io.now()
      const old = list.filter((x) => now - x.at > SUB_TTL || x.endpoint === endpoint && x.share === share)
      if (old.length) await this.io.subs.remove(old.map((x) => x.id))
      const left = list.filter((x) => !old.includes(x))
      if (left.length >= MAX_SUBS || left.filter((x) => x.share === share).length >= SUBS_PER_SHARE) return send(s, { t: 'error', e: 'plein' })
      await this.io.subs.add({ id: `${now.toString(36)}-${(this.n++).toString(36)}`, share, endpoint, at: now })
      send(s, { t: 'notified' })
      // l'auteur est peut-être déjà là
      if (this.io.hosts().length) await this.wake()
    }
  }

  /**
   * Un appareil de l'auteur est en ligne : on réveille les lecteurs qui attendaient un partage qu'il sert,
   * et on oublie leur adresse (par paquets : le reste au réveil suivant).
   */
  async wake(shares?: string[]) {
    const list = await this.io.subs.list()
    if (!list.length) return
    const now = this.io.now()
    const old = list.filter((x) => now - x.at > SUB_TTL)
    const want = list.filter((x) => now - x.at <= SUB_TTL && (!shares || shares.includes(x.share)))
    const endpoints = [...new Set(want.map((x) => x.endpoint))].slice(0, PUSH_BATCH)
    const sent = want.filter((x) => endpoints.includes(x.endpoint))
    if (old.length || sent.length) await this.io.subs.remove([...old, ...sent].map((x) => x.id))
    await Promise.all(endpoints.map((e) => this.io.push(e).catch(() => false)))
  }
}
