/**
 * L'appareil de l'auteur SERT ses partages, en direct : il reste connecté au point de rendez-vous ;
 * quand un lecteur ouvre un lien, il répond à sa demande de connexion (WebRTC), vérifie qu'il a bien le lien
 * (défi), puis envoie la version complète, chiffrée. Rien ne passe par un serveur.
 */
import { ICE, gathered, addCandidates, hideLocal, privateHosts, sendBytes, splitCandidates, wsUrl } from './peer'
import { b64u, fromB64u, proof } from './format'
import { random } from '../../crypto/bytes'

export interface Served {
  auth: Uint8Array
  /** version complète chiffrée, ou null si elle n'est pas (encore) disponible sur cet appareil */
  sealed(): Promise<Uint8Array | null>
  expires: number | null
  /** version servie (date de la dernière modification des notes) : plusieurs appareils, la plus récente gagne */
  v: number
}
/** moitié de clé d'un lien, gardée par le point de rendez-vous jusqu'à la révocation ou l'échéance */
export interface HalfRec { share: string; k: string; until: number | null }
export type HostState = 'off' | 'connecting' | 'online' | 'error'
export interface HostOpts {
  rdv: string
  secret: string
  hostId: string
  lookup(share: string): Promise<Served | null>
  /** partages servis (le point de rendez-vous ne réveille que les lecteurs qui attendent l'un d'eux) */
  shares?(): Promise<string[]>
  /** moitiés de clé des liens servis : redonnées au point de rendez-vous à chaque connexion (s'il les avait perdues) */
  halves?(): Promise<HalfRec[]>
  /** révoqués (ici ou sur un autre de mes appareils) : ne plus les servir */
  onRevoked?(shares: string[]): void
  /** Trame.exe : ouvre un port sur la box (UPnP) pour une adresse locale ; rend l'adresse vue d'Internet */
  openPort?(ip: string, port: number): Promise<{ ip: string; port: number } | null>
  /** Trame.exe : referme ce port sur la box */
  closePort?(port: number): Promise<void>
  onState?(s: HostState): void
  onServe?(share: string, ok: boolean): void
}

export class ShareHost {
  private ws: WebSocket | null = null
  private stopped = false
  private retry = 2000
  private timer: ReturnType<typeof setTimeout> | null = null
  private ping: ReturnType<typeof setInterval> | null = null
  private pcs = new Map<string, () => void>()
  /** audit 0.3.8 : demandes pas encore prouvées (défi), de la plus ancienne à la plus récente */
  private unproven = new Map<string, { share: string; evict: () => void }>()
  /** audit 0.3.8 ter : lecteurs prouvés en cours d'envoi, et leur partage (au plus MAX_PROVEN_SHARE par partage) */
  private proven = new Map<string, string>()
  /** demandes en attente du choix du point de rendez-vous : ajoute les adresses du lecteur */
  private wins = new Map<string, () => void>()
  state: HostState = 'off'

  constructor(private o: HostOpts) {}

  start() { this.stopped = false; this.connect() }
  stop() {
    this.stopped = true
    if (this.timer) clearTimeout(this.timer)
    if (this.ping) clearInterval(this.ping)
    this.ws?.close(); this.ws = null
    for (const close of [...this.pcs.values()]) close()
    this.pcs.clear()
    this.set('off')
  }

  private set(s: HostState) { if (this.state !== s) { this.state = s; this.o.onState?.(s) } }

  private connect() {
    if (this.stopped) return
    this.set('connecting')
    let ws: WebSocket
    try { ws = new WebSocket(wsUrl(this.o.rdv, `/h/${this.o.hostId}`)) } catch { this.later(); return }
    this.ws = ws
    ws.onopen = async () => {
      const shares = await this.o.shares?.().catch(() => undefined)
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ t: 'hello', secret: this.o.secret, shares }))
    }
    ws.onmessage = (e) => void this.onMessage(String(e.data))
    ws.onclose = () => { if (this.ping) clearInterval(this.ping); if (this.ws === ws) { this.ws = null; this.later() } }
    ws.onerror = () => this.set('error')
  }

  private later() {
    if (this.stopped) return
    this.set('error')
    this.timer = setTimeout(() => this.connect(), this.retry)
    this.retry = Math.min(this.retry * 2, 120_000)
  }

  private async onMessage(raw: string) {
    let m: { t?: string; sid?: string; share?: string; sdp?: string; near?: boolean; revoked?: string[]; shares?: string[] }
    try { m = JSON.parse(raw) } catch { return }
    if (m.t === 'ok') {
      this.retry = 2000; this.set('online')
      if (m.revoked?.length) this.o.onRevoked?.(m.revoked)
      void this.o.halves?.().then((list) => { for (let i = 0; i < list.length; i += 100) this.send({ t: 'keys', list: list.slice(i, i + 100) }) }).catch(() => undefined)
      // garde la connexion vivante derrière les box qui coupent les connexions muettes
      this.ping = setInterval(() => this.ws?.readyState === WebSocket.OPEN && this.ws.send(JSON.stringify({ t: 'ping' })), 50_000)
    } else if (m.t === 'offer' && m.sid && m.share && m.sdp) await this.answer(m.sid, m.share, m.sdp, m.near === true)
    else if (m.t === 'revoked' && Array.isArray(m.shares)) this.o.onRevoked?.(m.shares)
    // un autre de mes appareils a une version plus récente : il répond, celui-ci lâche
    else if (m.t === 'drop' && m.sid) this.pcs.get(m.sid)?.()
    // choisi : on tente maintenant la connexion vers les adresses du lecteur
    else if (m.t === 'won' && m.sid) this.wins.get(m.sid)?.()
  }

  private send(m: object) { if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m)) }

  private async answer(sid: string, share: string, sdp: string, near = false) {
    const served = await this.o.lookup(share).catch(() => null)
    const live = !!served && !(served.expires !== null && served.expires < Date.now())
    if (live) this.makeRoom(share) // audit 0.3.8 : place prise aux demandes pas prouvées les plus anciennes
    // audit 0.3.8 ter : « busy » (lien déjà lu par MAX_PROVEN_SHARE personnes, ou appareil plein) : le lecteur
    // l'apprend tout de suite au lieu d'un « version complète pas servie ici » trompeur
    const full = this.pcs.size >= MAX_PEERS || !!served && this.provenOf(share) >= MAX_PROVEN_SHARE
    if (!served || !live || full) { this.send(full && served && live ? { t: 'refuse', sid, why: 'busy' } : { t: 'refuse', sid }); this.o.onServe?.(share, false); return }
    const pc = new RTCPeerConnection(ICE)
    const ports: number[] = []
    // limite de sûreté avant la preuve ; après, délai d'envoi borné (voir deadline)
    let end = setTimeout(() => close(), 600_000)
    const close = () => {
      clearTimeout(end); clearTimeout(unproven); pc.close(); this.pcs.delete(sid); this.wins.delete(sid); this.unproven.delete(sid); this.proven.delete(sid)
      for (const p of ports.splice(0)) void this.o.closePort?.(p).catch(() => undefined)
    }
    /** réponse déjà partie au point de rendez-vous, et canal ouvert par le lecteur */
    let answered = false
    let chan: RTCDataChannel | null = null
    // évincée (place reprise) : le lecteur est prévenu (refus au point de rendez-vous, ou sur le canal), sans
    // attendre les 20 s du rendez-vous (audit 0.3.8 bis n°2)
    const evict = () => {
      if (!answered) this.send({ t: 'refuse', sid, why: 'busy' })
      else try { chan?.send(BUSY) } catch { /* lecteur parti */ }
      close()
    }
    this.pcs.set(sid, close)
    this.unproven.set(sid, { share, evict })
    // audit 0.3.8 : une demande qui ne prouve pas vite qu'elle a le lien ne garde ni sa place (MAX_PEERS)
    // ni les ports de la box ouverts pour elle (sinon 8 fausses demandes bloquaient le partage 10 min)
    let proven = false
    const unproven = setTimeout(() => { if (!proven) close() }, PROVE_WITHIN)
    pc.ondatachannel = (e) => {
      chan = e.channel
      this.serve(e.channel, share, served, {
        close,
        prove: () => {
          proven = true; clearTimeout(unproven); this.unproven.delete(sid)
          // audit 0.3.8 ter : au plus MAX_PROVEN_SHARE lecteurs prouvés par lien (un lecteur prouvé qui ne lit pas
          // gardait sa place 10 min : quelques-uns suffisaient à bloquer toutes les versions complètes)
          if (this.provenOf(share) >= MAX_PROVEN_SHARE) return false
          this.proven.set(sid, share)
          return true
        },
        deadline: (ms) => { clearTimeout(end); end = setTimeout(() => close(), ms) },
      })
    }
    pc.onconnectionstatechange = () => { if (pc.connectionState === 'failed' || pc.connectionState === 'closed') close() }
    try {
      // adresses du lecteur mises de côté jusqu'au choix (voir splitCandidates)
      const offer = splitCandidates(sdp)
      await pc.setRemoteDescription({ type: 'offer', sdp: offer.sdp })
      let added = false
      const addReader = () => {
        if (added || !this.pcs.has(sid)) return
        added = true; this.wins.delete(sid)
        for (const c of offer.cands) void pc.addIceCandidate(c).catch(() => undefined)
      }
      this.wins.set(sid, addReader)
      await pc.setLocalDescription(await pc.createAnswer())
      await gathered(pc)
      let out = pc.localDescription!.sdp
      if (this.o.openPort) {
        // box : ports ouverts en parallèle, 4 s au plus (sans UPnP, on ne fait pas attendre le lecteur)
        const open = this.o.openPort
        const tries = preferHome(privateHosts(out)).slice(0, 2).map(async (c) => {
          const pub = await open(c.ip, c.port).catch(() => null)
          if (!pub) return null
          // lecture lâchée pendant que la box répondait : port refermé tout de suite (pas au bout du bail)
          if (!this.pcs.has(sid)) { void this.o.closePort?.(c.port).catch(() => undefined); return null }
          ports.push(c.port)
          return `candidate:${c.foundation}9 ${c.component} udp 1677729535 ${pub.ip} ${pub.port} typ srflx raddr ${c.ip} rport ${c.port}`
        })
        const extra: (string | null)[] = await Promise.race([Promise.all(tries), new Promise<null[]>((r) => setTimeout(() => r([]), 4000))])
        out = addCandidates(out, extra.filter((x): x is string => !!x))
      }
      if (!this.pcs.has(sid)) return // lâché entre-temps
      // adresses locales gardées pour un lecteur de la même maison seulement (dit par le point de rendez-vous)
      out = hideLocal(out, near)
      this.send({ t: 'answer', sid, sdp: out, v: served.v })
      answered = true
      // point de rendez-vous ancien (sans « won ») : on n'attend pas indéfiniment
      setTimeout(addReader, 4000)
    } catch { close(); this.send({ t: 'refuse', sid }) }
  }

  /**
   * audit 0.3.8 (sécurité n°5) : quelqu'un qui a UN lien pouvait occuper les 8 places de cet appareil avec des
   * demandes jamais prouvées, et plus aucun lien ne partait en version complète. Les demandes pas encore
   * prouvées ont donc leur propre plafond : 3 par partage, 6 en tout. Au-delà, c'est la PLUS ANCIENNE qui part
   * (celle du même partage d'abord, sinon celle du partage qui en a le plus), pas la nouvelle : un vrai lecteur
   * prouve en 1 à 5 s, les fausses demandes ne tiennent plus la place.
   */
  private makeRoom(share: string) {
    const mine = [...this.unproven.values()].filter((u) => u.share === share)
    if (mine.length >= MAX_UNPROVEN_SHARE) mine[0].evict()
    // (appareil plein : une demande pas prouvée cède aussi sa place, plutôt que de refuser la nouvelle)
    if (this.unproven.size < MAX_UNPROVEN && this.pcs.size < MAX_PEERS) return
    if (!this.unproven.size) return
    const count = new Map<string, number>()
    for (const u of this.unproven.values()) count.set(u.share, (count.get(u.share) ?? 0) + 1)
    const most = Math.max(...count.values())
    ;[...this.unproven.values()].find((u) => count.get(u.share) === most)?.evict()
  }

  private provenOf(share: string) { let n = 0; for (const s of this.proven.values()) if (s === share) n++; return n }

  private serve(ch: RTCDataChannel, share: string, served: Served, o: { close: () => void; prove: () => boolean; deadline: (ms: number) => void }) {
    const close = o.close
    ch.binaryType = 'arraybuffer'
    const nonce = random(32)
    ch.onopen = () => ch.send(JSON.stringify({ t: 'challenge', nonce: b64u(nonce) }))
    // audit 0.3.8 bis : une seule preuve par canal (sinon chaque preuve renvoyait une copie complète : mémoire saturée)
    let asked = false
    ch.onmessage = async (e) => {
      if (asked) return close()
      asked = true
      let m: { t?: string; p?: string }
      try { m = JSON.parse(String(e.data)) } catch { return close() }
      if (m.t !== 'proof' || typeof m.p !== 'string') return close()
      const want = await proof(served.auth, nonce, fromHex(share))
      if (!same(want, fromB64u(m.p))) { ch.send(JSON.stringify({ t: 'denied', why: 'proof' })); this.o.onServe?.(share, false); setTimeout(close, 500); return }
      if (!o.prove()) { ch.send(BUSY); this.o.onServe?.(share, false); setTimeout(close, 500); return }
      o.deadline(SEND_MIN)
      const data = await served.sealed().catch(() => null)
      if (!data) { ch.send(JSON.stringify({ t: 'denied', why: 'pending' })); setTimeout(close, 500); return }
      // audit 0.3.8 ter : envoi borné (au moins SEND_RATE octets/s, en plus de SEND_MIN) : un lecteur qui ne lit
      // pas ne garde plus sa place 10 min
      o.deadline(sendDeadline(data.length))
      ch.send(JSON.stringify({ t: 'meta', size: data.length }))
      try { await sendBytes(ch, data); ch.send(JSON.stringify({ t: 'end' })); this.o.onServe?.(share, true) } catch {
        try { ch.send(JSON.stringify({ t: 'denied', why: 'error' })) } catch { /* lecteur parti */ }
      }
      setTimeout(close, 5000)
    }
  }
}

/** au plus autant de lecteurs servis en même temps par cet appareil */
const MAX_PEERS = 8
/** au plus autant de lecteurs prouvés en même temps par lien (audit 0.3.8 ter) : un lien ne prend pas tout */
export const MAX_PROVEN_SHARE = 4
/** délai d'envoi après la preuve : SEND_MIN, plus la taille à SEND_RATE octets/s au moins */
export const SEND_MIN = 30_000
export const SEND_RATE = 50_000
export const sendDeadline = (size: number) => SEND_MIN + Math.ceil(size / SEND_RATE * 1000)
const BUSY = JSON.stringify({ t: 'denied', why: 'busy' })
/** demandes pas encore prouvées gardées en même temps, par partage et en tout (audit 0.3.8) */
const MAX_UNPROVEN_SHARE = 3
const MAX_UNPROVEN = 6
/** délai pour se connecter ET prouver qu'on a le lien (défi), après la réponse de cet appareil
 *  (audit 0.3.8 : 15 s au lieu de 30 ; une connexion directe s'établit en 1 à 5 s) */
const PROVE_WITHIN = 15_000
/** adresses de la box d'abord (192.168.x, puis 10.x) : les cartes virtuelles (Hyper-V, WSL : 172.x) en dernier */
const preferHome = <T extends { ip: string }>(l: T[]) => [...l].sort((a, b) => rank(a.ip) - rank(b.ip))
const rank = (ip: string) => ip.startsWith('192.168.') ? 0 : ip.startsWith('10.') ? 1 : 2

const fromHex = (h: string) => Uint8Array.from(h.match(/../g) ?? [], (x) => parseInt(x, 16))
function same(a: Uint8Array, b: Uint8Array) { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i]; return d === 0 }

/**
 * Annonce une révocation au point de rendez-vous, par une connexion d'auteur à part (le service peut être
 * arrêté si plus rien n'est partagé). Rend true quand le point de rendez-vous l'a reçue.
 */
export function announceRevoke(rdv: string, hostId: string, secret: string, shares: { share: string; until: number | null }[]): Promise<boolean> {
  return new Promise((res) => {
    let ws: WebSocket
    try { ws = new WebSocket(wsUrl(rdv, `/h/${hostId}`)) } catch { res(false); return }
    const t = setTimeout(() => { ws.close(); res(false) }, 15_000)
    ws.onopen = () => ws.send(JSON.stringify({ t: 'hello', secret, shares: [] }))
    ws.onmessage = (e) => {
      let m: { t?: string }
      try { m = JSON.parse(String(e.data)) } catch { return }
      if (m.t === 'ok') ws.send(JSON.stringify({ t: 'revoke', shares }))
      // le point de rendez-vous renvoie la révocation à tous mes appareils, celui-ci compris : c'est l'accusé de réception
      else if (m.t === 'revoked') { clearTimeout(t); ws.close(); res(true) }
    }
    ws.onerror = () => { clearTimeout(t); res(false) }
    ws.onclose = () => { clearTimeout(t); res(false) }
  })
}

/**
 * Confie au point de rendez-vous les moitiés de clé de nouveaux liens (création). Rend la liste des partages
 * qu'il a bien rangés : un lien n'est donné que si sa moitié y est (sinon il ne s'ouvrirait pas).
 */
export function storeHalves(rdv: string, hostId: string, secret: string, list: HalfRec[]): Promise<string[]> {
  return new Promise((res, rej) => {
    let ws: WebSocket
    const fail = () => rej(new Error('Point de rendez-vous injoignable : le lien ne peut pas être créé pour l’instant (connexion ?). Réessaie dans un moment.'))
    try { ws = new WebSocket(wsUrl(rdv, `/h/${hostId}`)) } catch { fail(); return }
    let done = false
    const t = setTimeout(() => { if (!done) { done = true; ws.close(); fail() } }, 15_000)
    ws.onopen = () => ws.send(JSON.stringify({ t: 'hello', secret, shares: [] }))
    ws.onmessage = (e) => {
      let m: { t?: string; e?: string; shares?: string[] }
      try { m = JSON.parse(String(e.data)) } catch { return }
      // limite de débit du point de rendez-vous (audit 0.3.8)
      if (m.t === 'error' && m.e === 'limite' && !done) { done = true; clearTimeout(t); rej(new Error('Trop de liens créés ou retirés en une minute depuis ta connexion : attends une minute, puis réessaie.')); return }
      if (m.t === 'ok') ws.send(JSON.stringify({ t: 'keys', list }))
      else if (m.t === 'stored' && !done) { done = true; clearTimeout(t); ws.close(); res(m.shares ?? []) }
    }
    ws.onclose = () => { if (!done) { done = true; clearTimeout(t); fail() } }
  })
}
