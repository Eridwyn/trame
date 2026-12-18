/**
 * L'appareil de l'auteur SERT ses partages, en direct : il reste connecté au point de rendez-vous ;
 * quand un lecteur ouvre un lien, il répond à sa demande de connexion (WebRTC), vérifie qu'il a bien le lien
 * (défi), puis envoie la version complète, chiffrée. Rien ne passe par un serveur.
 */
import { ICE, gathered, addCandidates, privateHosts, sendBytes, wsUrl } from './peer'
import { b64u, fromB64u, proof } from './format'
import { random } from '../../crypto/bytes'

export interface Served {
  auth: Uint8Array
  /** version complète chiffrée, ou null si elle n'est pas (encore) disponible sur cet appareil */
  sealed(): Promise<Uint8Array | null>
  expires: number | null
}
export type HostState = 'off' | 'connecting' | 'online' | 'error'
export interface HostOpts {
  rdv: string
  secret: string
  hostId: string
  lookup(share: string): Promise<Served | null>
  /** Trame.exe : ouvre un port sur la box (UPnP) pour une adresse locale ; rend l'adresse vue d'Internet */
  openPort?(ip: string, port: number): Promise<{ ip: string; port: number } | null>
  onState?(s: HostState): void
  onServe?(share: string, ok: boolean): void
}

export class ShareHost {
  private ws: WebSocket | null = null
  private stopped = false
  private retry = 2000
  private timer: ReturnType<typeof setTimeout> | null = null
  private ping: ReturnType<typeof setInterval> | null = null
  private pcs = new Set<RTCPeerConnection>()
  state: HostState = 'off'

  constructor(private o: HostOpts) {}

  start() { this.stopped = false; this.connect() }
  stop() {
    this.stopped = true
    if (this.timer) clearTimeout(this.timer)
    if (this.ping) clearInterval(this.ping)
    this.ws?.close(); this.ws = null
    for (const pc of this.pcs) pc.close()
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
    ws.onopen = () => ws.send(JSON.stringify({ t: 'hello', secret: this.o.secret }))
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
    let m: { t?: string; sid?: string; share?: string; sdp?: string }
    try { m = JSON.parse(raw) } catch { return }
    if (m.t === 'ok') {
      this.retry = 2000; this.set('online')
      // garde la connexion vivante derrière les box qui coupent les connexions muettes
      this.ping = setInterval(() => this.ws?.readyState === WebSocket.OPEN && this.ws.send(JSON.stringify({ t: 'ping' })), 50_000)
    } else if (m.t === 'offer' && m.sid && m.share && m.sdp) await this.answer(m.sid, m.share, m.sdp)
  }

  private send(m: object) { if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m)) }

  private async answer(sid: string, share: string, sdp: string) {
    const served = await this.o.lookup(share).catch(() => null)
    if (!served || (served.expires !== null && served.expires < Date.now())) { this.send({ t: 'refuse', sid }); this.o.onServe?.(share, false); return }
    const pc = new RTCPeerConnection(ICE)
    this.pcs.add(pc)
    const end = setTimeout(() => close(), 120_000)
    const close = () => { clearTimeout(end); pc.close(); this.pcs.delete(pc) }
    pc.ondatachannel = (e) => this.serve(e.channel, share, served, close)
    pc.onconnectionstatechange = () => { if (pc.connectionState === 'failed' || pc.connectionState === 'closed') close() }
    try {
      await pc.setRemoteDescription({ type: 'offer', sdp })
      await pc.setLocalDescription(await pc.createAnswer())
      await gathered(pc)
      let out = pc.localDescription!.sdp
      if (this.o.openPort) {
        const extra: string[] = []
        for (const c of privateHosts(out).slice(0, 2)) {
          const pub = await this.o.openPort(c.ip, c.port).catch(() => null)
          if (pub) extra.push(`candidate:${c.foundation}9 ${c.component} udp 1677729535 ${pub.ip} ${pub.port} typ srflx raddr ${c.ip} rport ${c.port}`)
        }
        out = addCandidates(out, extra)
      }
      this.send({ t: 'answer', sid, sdp: out })
    } catch { close(); this.send({ t: 'refuse', sid }) }
  }

  private serve(ch: RTCDataChannel, share: string, served: Served, close: () => void) {
    ch.binaryType = 'arraybuffer'
    const nonce = random(32)
    ch.onopen = () => ch.send(JSON.stringify({ t: 'challenge', nonce: b64u(nonce) }))
    ch.onmessage = async (e) => {
      let m: { t?: string; p?: string }
      try { m = JSON.parse(String(e.data)) } catch { return close() }
      if (m.t !== 'proof' || typeof m.p !== 'string') return close()
      const want = await proof(served.auth, nonce, fromHex(share))
      if (!same(want, fromB64u(m.p))) { ch.send(JSON.stringify({ t: 'denied', why: 'proof' })); this.o.onServe?.(share, false); setTimeout(close, 500); return }
      const data = await served.sealed()
      if (!data) { ch.send(JSON.stringify({ t: 'denied', why: 'pending' })); setTimeout(close, 500); return }
      ch.send(JSON.stringify({ t: 'meta', size: data.length }))
      try { await sendBytes(ch, data); ch.send(JSON.stringify({ t: 'end' })); this.o.onServe?.(share, true) } catch { /* lecteur parti */ }
      setTimeout(close, 5000)
    }
  }
}

const fromHex = (h: string) => Uint8Array.from(h.match(/../g) ?? [], (x) => parseInt(x, 16))
function same(a: Uint8Array, b: Uint8Array) { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i]; return d === 0 }
