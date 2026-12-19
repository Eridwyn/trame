/**
 * Côté lecteur : demande la version complète à l'appareil de l'auteur, en direct (WebRTC).
 * Le point de rendez-vous ne sert qu'à se trouver ; il exige une preuve de travail (≈ 2 s).
 */
import { ICE, gathered, wsUrl } from './peer'
import { b64u, fromB64u, proof } from './format'
import { solvePow } from './pow-solve'
import { concat } from '../../crypto/bytes'

export type Fail = 'absent' | 'unknown' | 'gone' | 'timeout' | 'network' | 'denied' | 'rdv' | 'clock' | 'limite' | 'busy'
export class P2PError extends Error { constructor(readonly kind: Fail, msg: string = kind) { super(msg) } }
export type Step = 'pow' | 'rdv' | 'connect' | 'auth' | 'download'

export interface FetchOpts {
  rdv: string; host: string; share: string; auth: Uint8Array; onStep?(s: Step, done?: number, total?: number): void; timeout?: number
  /** connexion au point de rendez-vous déjà ouverte (celle qui a servi à demander la moitié de clé) */
  ws?: WebSocket
}

/** décalage entre l'horloge de cet appareil et celle du point de rendez-vous (appris après un refus) */
let skew = 0

function connectRdv(rdv: string, host: string, stamp: string): Promise<WebSocket> {
  return new Promise((res, rej) => {
    let ws: WebSocket
    try { ws = new WebSocket(wsUrl(rdv, `/r/${host}?pow=${encodeURIComponent(stamp)}`)) } catch { rej(new P2PError('rdv')); return }
    const t = setTimeout(() => { ws.close(); rej(new P2PError('rdv')) }, 10_000)
    // le point de rendez-vous dit « hi » quand il accepte, ou explique son refus
    ws.onmessage = (e) => {
      let m: { t?: string; e?: string; now?: number }
      try { m = JSON.parse(String(e.data)) } catch { return }
      clearTimeout(t)
      if (m.t === 'hi') { ws.onmessage = null; res(ws) }
      else if (m.t === 'error' && m.e === 'pow') {
        if (typeof m.now === 'number') skew = m.now - Date.now()
        rej(new P2PError('clock'))
      } else rej(new P2PError(m.t === 'error' && m.e === 'limite' ? 'limite' : 'rdv'))
    }
    ws.onerror = () => { clearTimeout(t); rej(new P2PError('rdv')) }
    ws.onclose = () => { clearTimeout(t); rej(new P2PError('rdv')) }
  })
}

/** Preuve de travail + entrée au point de rendez-vous ; horloge décalée : on recalcule une fois à l'heure du serveur. */
export async function openRdv(rdv: string, host: string, onStep?: (s: Step) => void): Promise<WebSocket> {
  onStep?.('pow')
  let stamp = await solvePow(host, undefined, Date.now() + skew)
  onStep?.('rdv')
  try { return await connectRdv(rdv, host, stamp) } catch (e) {
    if (!(e instanceof P2PError) || e.kind !== 'clock' || Math.abs(skew) < 30_000) throw e
    onStep?.('pow')
    stamp = await solvePow(host, undefined, Date.now() + skew)
    onStep?.('rdv')
    return connectRdv(rdv, host, stamp)
  }
}

/** Sans nouvelles pendant ce temps (rien reçu) : on abandonne, au lieu de rester bloqué. */
const STALL = 20_000

/**
 * La moitié de clé du lien, gardée par le point de rendez-vous. 'revoked' / 'expired' : effacée, le lien ne se lit
 * plus ; 'missing' : pas (encore) là (un appareil de l'auteur la redonnera en se connectant).
 * La connexion reste ouverte pour la suite (version complète).
 */
export type Half = Uint8Array | 'revoked' | 'expired' | 'missing'
export function fetchHalf(ws: WebSocket, share: string): Promise<Half> {
  return new Promise((res, rej) => {
    const t = setTimeout(() => { done(); rej(new P2PError('rdv')) }, 15_000)
    const done = () => { clearTimeout(t); ws.onmessage = null; ws.onclose = null }
    ws.onmessage = (e) => {
      let m: { t?: string; k?: string; why?: string }
      try { m = JSON.parse(String(e.data)) } catch { return }
      if (m.t === 'key' && m.k) { done(); res(fromB64u(m.k)) }
      else if (m.t === 'gone') { done(); res(m.why === 'expired' ? 'expired' : 'revoked') }
      else if (m.t === 'missing') { done(); res('missing') }
    }
    ws.onclose = () => { done(); rej(new P2PError('rdv')) }
    ws.send(JSON.stringify({ t: 'key', share }))
  })
}

export async function fetchFull(o: FetchOpts): Promise<Uint8Array> {
  const ws = o.ws && o.ws.readyState === WebSocket.OPEN ? o.ws : await openRdv(o.rdv, o.host, o.onStep)
  const pc = new RTCPeerConnection(ICE)
  const ch = pc.createDataChannel('trame', { ordered: true })
  ch.binaryType = 'arraybuffer'
  const cleanup = () => { try { ws.close() } catch { /* */ } try { pc.close() } catch { /* */ } }
  try {
    await pc.setLocalDescription(await pc.createOffer())
    await gathered(pc)
    const answer = await new Promise<string>((res, rej) => {
      const t = setTimeout(() => rej(new P2PError('timeout')), 30_000)
      ws.onmessage = (e) => {
        let m: { t?: string; sdp?: string; why?: string }
        try { m = JSON.parse(String(e.data)) } catch { return }
        if (m.t === 'answer' && m.sdp) { clearTimeout(t); res(m.sdp) }
        // audit 0.3.8 ter : « busy » = trop de lecteurs sur ce lien en ce moment (refus de l'appareil de l'auteur)
        else if ((m.t === 'unknown' || m.t === 'timeout') && m.why === 'busy') { clearTimeout(t); rej(new P2PError('busy')) }
        else if (m.t === 'absent' || m.t === 'unknown' || m.t === 'timeout' || m.t === 'gone') { clearTimeout(t); rej(new P2PError(m.t)) }
      }
      ws.onclose = () => { clearTimeout(t); rej(new P2PError('rdv')) }
      ws.send(JSON.stringify({ t: 'offer', share: o.share, sdp: pc.localDescription!.sdp }))
    })
    ws.onclose = null
    try { ws.close() } catch { /* plus besoin du point de rendez-vous */ }
    o.onStep?.('connect')
    await pc.setRemoteDescription({ type: 'answer', sdp: answer })
    return await new Promise<Uint8Array>((res, rej) => {
      let finished = false
      let t = setTimeout(() => fail('network'), o.timeout ?? STALL)
      // chaque morceau reçu repousse l'échéance : un gros transfert lent passe, un transfert bloqué échoue
      const alive = () => { clearTimeout(t); t = setTimeout(() => fail('network'), STALL) }
      const fail = (k: Fail) => { if (finished) return; finished = true; clearTimeout(t); rej(new P2PError(k)) }
      pc.onconnectionstatechange = () => { if (pc.connectionState === 'failed' || pc.connectionState === 'closed') fail('network') }
      ch.onclose = () => fail('network')
      ch.onerror = () => fail('network')
      const parts: Uint8Array[] = []
      let size = 0, got = 0
      ch.onmessage = async (e) => {
        if (finished) return
        alive()
        if (typeof e.data !== 'string') {
          const b = new Uint8Array(e.data as ArrayBuffer); parts.push(b); got += b.length
          // plus que la taille annoncée (ou que le plafond) : pair défaillant ou malveillant, on arrête là
          if (got > (size || MAX_FULL) || got > MAX_FULL) { parts.length = 0; return fail('network') }
          o.onStep?.('download', got, size)
          return
        }
        let m: { t?: string; nonce?: string; size?: number; why?: string }
        try { m = JSON.parse(e.data) } catch { return }
        if (m.t === 'challenge' && m.nonce) {
          o.onStep?.('auth')
          ch.send(JSON.stringify({ t: 'proof', p: b64u(await proof(o.auth, fromB64u(m.nonce), fromHex(o.share))) }))
        } else if (m.t === 'meta') {
          size = typeof m.size === 'number' && m.size > 0 ? m.size : 0
          if (size > MAX_FULL) return fail('network')
          o.onStep?.('download', 0, size)
        }
        else if (m.t === 'end') { finished = true; clearTimeout(t); res(concat(...parts)) }
        else if (m.t === 'denied') fail(m.why === 'busy' ? 'busy' : m.why === 'pending' || m.why === 'gone' ? 'unknown' : m.why === 'error' ? 'network' : 'denied')
      }
    })
  } finally { cleanup() }
}

/** « Prévenez-moi » : confie l'adresse de notification de ce navigateur au point de rendez-vous. */
export async function askNotify(o: { rdv: string; host: string; share: string; endpoint: string }): Promise<void> {
  const ws = await openRdv(o.rdv, o.host)
  try {
    await new Promise<void>((res, rej) => {
      const t = setTimeout(() => rej(new P2PError('rdv')), 10_000)
      ws.onmessage = (e) => {
        let m: { t?: string; e?: string }
        try { m = JSON.parse(String(e.data)) } catch { return }
        if (m.t === 'notified') { clearTimeout(t); res() } else if (m.t === 'error') { clearTimeout(t); rej(new P2PError('rdv', String(m.e))) }
      }
      ws.send(JSON.stringify({ t: 'notify', share: o.share, endpoint: o.endpoint }))
    })
  } finally { ws.close() }
}

/** plafond de la version complète reçue (comme la décompression : 200 Mo) */
const MAX_FULL = 200 * 1024 * 1024

const fromHex = (h: string) => Uint8Array.from(h.match(/../g) ?? [], (x) => parseInt(x, 16))
