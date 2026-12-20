/**
 * Point de rendez-vous de Trame Partage : il met en relation un lecteur (page du lien) et l'appareil de
 * l'auteur (Trame.exe ou un onglet Trame) pour qu'ils se parlent EN DIRECT (WebRTC). Il ne voit passer que
 * des messages de connexion (SDP : adresses réseau), jamais le contenu, et ne garde AUCUN contenu.
 * Ce qu'il écrit : l'adresse de notification d'un lecteur qui a demandé « Prévenez-moi » (effacée dès qu'elle a
 * servi, ou au bout de 7 jours) ; pour chaque lien, une MOITIÉ DE CLÉ (32 octets, aucun contenu, inutile sans le
 * lien) effacée à la révocation ou à l'échéance : le lien devient alors illisible, version allégée comprise ;
 * le numéro des liens révoqués, jusqu'à leur échéance.
 *
 * Un salon par auteur (identifiant d'hôte = 16 premiers octets de SHA-256 du secret d'hôte, gardé dans son coffre).
 * Ce fichier ne dépend de rien : le Durable Object Cloudflare (index.ts) et le serveur d'essai (tests) l'enveloppent.
 */
import { LIMITS, Window } from './limit'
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
  flag(s: Sock, key: 'offer' | 'notify' | 'key'): boolean
  subs: { list(): Promise<Sub[]>; add(s: Sub): Promise<void>; remove(ids: string[]): Promise<void> }
  /** partages révoqués par l'auteur (gardés jusqu'à leur échéance) : refusés même si un appareil en retard les sert encore */
  revoked: { list(): Promise<string[]>; has(share: string): Promise<boolean>; some(shares: string[]): Promise<Set<string>>; add(r: { share: string; until: number | null }[]): Promise<void> }
  /** moitiés de clé des liens (base64url, 32 octets), jusqu'à l'échéance du lien (null = sans limite) */
  halves: { get(share: string): Promise<{ k: string; until: number | null } | undefined>; getMany(shares: string[]): Promise<Map<string, { k: string; until: number | null }>>; put(r: { share: string; k: string; until: number | null }[]): Promise<void>; del(shares: string[]): Promise<void> }
  /** tampon de preuve de travail déjà vu ? (et le retient) */
  seen(stamp: string): Promise<boolean>
  push(endpoint: string): Promise<boolean>
  now(): number
  /** minuteur ; rend de quoi l'annuler (audit 0.3.8 : un minuteur en attente empêche le salon de s'endormir) */
  later(ms: number, f: () => void): (() => void) | void
  /**
   * lecteur et appareil de l'auteur derrière la même adresse publique (même box) ? Décidé ici, d'après les
   * adresses vues par le point de rendez-vous (audit 0.3.8 : le lecteur ne peut plus le faire croire)
   */
  near?(reader: Sock, host: Sock): boolean
  /** compteurs anonymes du jour (suivi du déploiement, aucune adresse ni identifiant) */
  count?(k: Stat, n?: number): void
}
/** ce que le suivi compte, par jour et en tout (voir stats.ts) */
export type Stat = 'lien_cree' | 'revoque' | 'ouverture' | 'complet' | 'auteur_absent' | 'sans_reponse' | 'notif_demandee' | 'limite_minute' | 'limite_jour' | 'req_worker' | 'req_salon' | 'msg_salon' | 'req_compteur' | 'appareil_connecte'

export const MAX_MSG = 24_000
export const MAX_SUBS = 200
/** adresse de notification : quelques centaines de caractères en vrai */
export const MAX_ENDPOINT = 1024
export const SUBS_PER_SHARE = 20
export const SUB_TTL = 7 * 864e5
export const ANSWER_WAIT = 20_000
/** plusieurs appareils de l'auteur : on attend un court instant les autres réponses pour garder la plus récente */
export const ANSWER_GRACE = 1500
/** notifications envoyées par réveil (limite de sous-requêtes Cloudflare) ; le reste au réveil suivant */
export const PUSH_BATCH = 40
/** services de notification des navigateurs (Chrome/Edge/Opera, Firefox, Safari, Windows) : rien d'autre */
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /^web\.push\.apple\.com$/, /\.notify\.windows\.com$/]
export const pushEndpointOk = (u: string) => { try { const x = new URL(u); return x.protocol === 'https:' && PUSH_HOSTS.some((r) => r.test(x.hostname)) } catch { return false } }

const ID = /^[0-9a-f]{32}$/
const HALF = /^[A-Za-z0-9_-]{43}$/
const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('')
export async function hostIdOf(secretB64u: string): Promise<string> {
  const raw = Uint8Array.from(atob(secretB64u.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', raw)).slice(0, 16))
}

type Msg = Record<string, unknown> & { t?: string }
const parse = (s: string): Msg | null => { if (s.length > MAX_MSG) return null; try { const m = JSON.parse(s); return m && typeof m === 'object' ? m as Msg : null } catch { return null } }
const send = (s: Sock, m: Msg) => { try { s.send(JSON.stringify(m)) } catch { /* fermé */ } }

interface Pending { reader: Sock; expect: number; replies: number; best?: { sdp: string; v: number; from: Sock }; losers: Sock[]; done: boolean; graced: boolean; timers: (() => void)[]; busy?: boolean }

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

  /** messages par connexion et par minute (audit 0.3.8) */
  private hostMsgs = new Window<Sock>(LIMITS.hostMsgs, 60_000, () => this.io.now())
  private readerMsgs = new Window<Sock>(LIMITS.readerMsgs, 60_000, () => this.io.now())
  /** connexion fermée : ses compteurs sont oubliés */
  closed(s: Sock) {
    this.hostMsgs.forget(s); this.readerMsgs.forget(s)
    // lecteur parti avant la réponse : sa demande et ses minuteurs disparaissent (le salon peut s'endormir)
    for (const [sid, p] of this.pending) if (p.reader === s) { p.done = true; this.pending.delete(sid); for (const c of p.timers.splice(0)) c(); for (const h of p.losers) send(h, { t: 'drop', sid }); if (p.best) send(p.best.from, { t: 'drop', sid }) }
  }
  private flood(s: Sock) { try { s.send(JSON.stringify({ t: 'error', e: 'limite', now: this.io.now() })) } catch { /* */ } s.close(4029, 'limite') }

  async onHostMessage(s: Sock, raw: string) {
    if (!this.hostMsgs.hit(s)) return this.flood(s)
    const m = parse(raw)
    if (!m) return s.close(4000, 'message')
    if (!this.io.isHost(s)) {
      if (m.t !== 'hello' || typeof m.secret !== 'string' || (await hostIdOf(m.secret).catch(() => '')) !== this.hostId) return s.close(4003, 'hote')
      const shares = Array.isArray(m.shares) ? m.shares.filter((x): x is string => typeof x === 'string' && ID.test(x)).slice(0, 500) : undefined
      this.io.setHost(s, shares)
      this.io.count?.('appareil_connecte')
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
        // lien sans limite : révocation retenue pour toujours (quelques octets) ; sinon jusqu'à son échéance
        const until = typeof r.until === 'number' && Number.isFinite(r.until) ? Math.max(r.until, now) : null
        return [{ share: r.share, until }]
      })
      if (!list.length) return
      await this.io.revoked.add(list)
      this.io.count?.('revoque', list.length)
      // la moitié de clé disparaît : le lien ne s'ouvre plus du tout, version allégée comprise
      await this.io.halves.del(list.map((x) => x.share))
      // les « Prévenez-moi » de ces liens ne serviront plus : effacés tout de suite (pas au bout de 7 jours)
      const ids = new Set(list.map((x) => x.share))
      const subs = (await this.io.subs.list()).filter((x) => ids.has(x.share))
      if (subs.length) await this.io.subs.remove(subs.map((x) => x.id))
      for (const h of this.io.hosts()) send(h, { t: 'revoked', shares: list.map((x) => x.share) })
      return
    }
    if (m.t === 'keys' && Array.isArray(m.list)) {
      // moitiés de clé de liens (à la création, puis à chaque connexion : un point de rendez-vous qui les aurait
      // perdues les retrouve) ; jamais pour un lien révoqué
      const now = this.io.now()
      const asked: { share: string; k: string; until: number | null }[] = []
      for (const x of (m.list as unknown[]).slice(0, 100)) {
        const r = x as { share?: unknown; k?: unknown; until?: unknown }
        if (typeof r?.share !== 'string' || !ID.test(r.share) || typeof r.k !== 'string' || !HALF.test(r.k)) continue
        if (r.until !== null && !(typeof r.until === 'number' && Number.isFinite(r.until))) continue
        const until = r.until as number | null
        if (until !== null && until <= now) continue
        asked.push({ share: r.share, k: r.k, until })
      }
      // lus d'un coup (une reconnexion d'appareil ne coûte que deux lectures), écrits seulement s'ils manquent
      const gone = await this.io.revoked.some(asked.map((x) => x.share))
      const have = await this.io.halves.getMany(asked.map((x) => x.share))
      const ok = asked.filter((x) => !gone.has(x.share))
      const write = ok.filter((x) => { const h = have.get(x.share); return !h || h.k !== x.k || h.until !== x.until })
      if (write.length) await this.io.halves.put(write)
      const fresh = ok.filter((x) => !have.has(x.share)).length
      if (fresh) this.io.count?.('lien_cree', fresh)
      return send(s, { t: 'stored', shares: ok.map((x) => x.share) })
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
      else if (!p.graced) { p.graced = true; const c = this.io.later(ANSWER_GRACE, () => this.finish(sid)); if (c) p.timers.push(c) }
    } else if (m.t === 'refuse') {
      p.replies++
      // audit 0.3.8 ter : lien déjà lu par trop de monde, ou place reprise : le lecteur saura qu'il faut réessayer
      if (m.why === 'busy') p.busy = true
      if (p.replies >= p.expect) this.finish(sid)
    }
  }

  /** Fin d'une demande : la réponse la plus récente part au lecteur, les autres appareils lâchent la leur. */
  private finish(sid: string, timedOut = false) {
    const p = this.pending.get(sid)
    if (!p || p.done) return
    p.done = true
    this.pending.delete(sid)
    for (const c of p.timers.splice(0)) c()
    if (p.best) { this.io.count?.('complet'); send(p.best.from, { t: 'won', sid }); send(p.reader, { t: 'answer', sdp: p.best.sdp, v: p.best.v }) }
    else { this.io.count?.('sans_reponse'); send(p.reader, p.busy ? { t: timedOut ? 'timeout' : 'unknown', why: 'busy' } : { t: timedOut ? 'timeout' : 'unknown' }) }
    for (const h of p.losers) send(h, { t: 'drop', sid })
  }

  async onReaderMessage(s: Sock, raw: string) {
    if (!this.readerMsgs.hit(s)) return this.flood(s)
    const m = parse(raw)
    if (!m) return s.close(4000, 'message')
    const share = String(m.share ?? '')
    if (!ID.test(share)) return s.close(4000, 'partage')
    if (m.t === 'key') {
      // la moitié de clé du lien : sans elle, la page ne peut rien lire (une seule demande par connexion)
      if (this.io.flag(s, 'key')) return s.close(4000, 'une seule demande')
      if (await this.io.revoked.has(share)) return send(s, { t: 'gone', why: 'revoked' })
      const h = await this.io.halves.get(share)
      // (le ménage garde quelques semaines une trace sans clé des liens échus : « expiré » plutôt que « introuvable »)
      if (h && h.until !== null && h.until <= this.io.now()) return send(s, { t: 'gone', why: 'expired' })
      if (h && !h.k) return send(s, { t: 'gone', why: 'expired' })
      // ni révoqué ni échu, mais pas de moitié ici (perdue, ou lien d'avant la clé coupée) : à l'appareil de l'auteur de la redonner
      if (!h) return send(s, { t: 'missing' })
      this.io.count?.('ouverture')
      return send(s, { t: 'key', k: h.k })
    }
    if (m.t === 'offer' && typeof m.sdp === 'string') {
      // une seule demande par connexion (la preuve de travail ne paie qu'une demande)
      if (this.io.flag(s, 'offer')) return s.close(4000, 'une seule demande')
      if (await this.io.revoked.has(share)) return send(s, { t: 'gone' })
      const hosts = this.io.hosts()
      if (!hosts.length) { this.io.count?.('auteur_absent'); return send(s, { t: 'absent' }) }
      const sid = `${this.io.now().toString(36)}-${(this.n++).toString(36)}`
      this.io.setReaderSid(s, sid)
      const pend: Pending = { reader: s, expect: hosts.length, replies: 0, losers: [], done: false, graced: false, timers: [] }
      this.pending.set(sid, pend)
      for (const h of hosts) send(h, { t: 'offer', sid, share, sdp: m.sdp, near: this.io.near?.(s, h) ?? false })
      const c = this.io.later(ANSWER_WAIT, () => this.finish(sid, true))
      if (c) pend.timers.push(c)
    } else if (m.t === 'notify') {
      const endpoint = String(m.endpoint ?? '')
      if (endpoint.length > MAX_ENDPOINT || !pushEndpointOk(endpoint)) return send(s, { t: 'error', e: 'notification' })
      if (this.io.flag(s, 'notify')) return s.close(4000, 'une seule demande')
      const list = await this.io.subs.list()
      const now = this.io.now()
      const old = list.filter((x) => now - x.at > SUB_TTL || x.endpoint === endpoint && x.share === share)
      if (old.length) await this.io.subs.remove(old.map((x) => x.id))
      const left = list.filter((x) => !old.includes(x))
      if (left.length >= MAX_SUBS || left.filter((x) => x.share === share).length >= SUBS_PER_SHARE) return send(s, { t: 'error', e: 'plein' })
      await this.io.subs.add({ id: `${now.toString(36)}-${(this.n++).toString(36)}`, share, endpoint, at: now })
      this.io.count?.('notif_demandee')
      send(s, { t: 'notified' })
      // l'auteur est peut-être déjà là
      if (this.io.hosts().length) await this.wake()
    } else s.close(4000, 'type') // audit 0.3.8 : une preuve de travail ne paie pas une suite de messages inconnus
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
