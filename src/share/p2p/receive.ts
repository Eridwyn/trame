/**
 * Côté lecteur : demande la version complète à l'appareil de l'auteur, en direct (WebRTC).
 * Le point de rendez-vous ne sert qu'à se trouver ; il exige une preuve de travail (≈ 2 s).
 */
import { ICE, gathered, wsUrl } from './peer'
import { b64u, fromB64u, proof } from './format'
import { solvePow } from './pow-solve'
import { concat } from '../../crypto/bytes'

export type Fail = 'absent' | 'unknown' | 'timeout' | 'network' | 'denied' | 'rdv'
export class P2PError extends Error { constructor(readonly kind: Fail, msg: string = kind) { super(msg) } }
export type Step = 'pow' | 'rdv' | 'connect' | 'auth' | 'download'

export interface FetchOpts { rdv: string; host: string; share: string; auth: Uint8Array; onStep?(s: Step, done?: number, total?: number): void; timeout?: number }

function openRdv(rdv: string, host: string, stamp: string): Promise<WebSocket> {
  return new Promise((res, rej) => {
    let ws: WebSocket
    try { ws = new WebSocket(wsUrl(rdv, `/r/${host}?pow=${encodeURIComponent(stamp)}`)) } catch { rej(new P2PError('rdv')); return }
    const t = setTimeout(() => { ws.close(); rej(new P2PError('rdv')) }, 10_000)
    ws.onopen = () => { clearTimeout(t); res(ws) }
    ws.onerror = () => { clearTimeout(t); rej(new P2PError('rdv')) }
  })
}

export async function fetchFull(o: FetchOpts): Promise<Uint8Array> {
  o.onStep?.('pow')
  const stamp = await solvePow(o.host)
  o.onStep?.('rdv')
  const ws = await openRdv(o.rdv, o.host, stamp)
  const pc = new RTCPeerConnection(ICE)
  const ch = pc.createDataChannel('trame', { ordered: true })
  ch.binaryType = 'arraybuffer'
  const cleanup = () => { try { ws.close() } catch { /* */ } try { pc.close() } catch { /* */ } }
  try {
    await pc.setLocalDescription(await pc.createOffer())
    await gathered(pc)
    const answer = await new Promise<string>((res, rej) => {
      ws.onmessage = (e) => {
        let m: { t?: string; sdp?: string }
        try { m = JSON.parse(String(e.data)) } catch { return }
        if (m.t === 'answer' && m.sdp) res(m.sdp)
        else if (m.t === 'absent' || m.t === 'unknown' || m.t === 'timeout') rej(new P2PError(m.t))
      }
      ws.onclose = () => rej(new P2PError('rdv'))
      ws.send(JSON.stringify({ t: 'offer', share: o.share, sdp: pc.localDescription!.sdp }))
    })
    o.onStep?.('connect')
    await pc.setRemoteDescription({ type: 'answer', sdp: answer })
    return await new Promise<Uint8Array>((res, rej) => {
      const t = setTimeout(() => rej(new P2PError('network')), o.timeout ?? 20_000)
      pc.onconnectionstatechange = () => { if (pc.connectionState === 'failed') { clearTimeout(t); rej(new P2PError('network')) } }
      const parts: Uint8Array[] = []
      let size = 0, got = 0
      ch.onmessage = async (e) => {
        if (typeof e.data !== 'string') {
          const b = new Uint8Array(e.data as ArrayBuffer); parts.push(b); got += b.length
          o.onStep?.('download', got, size)
          return
        }
        let m: { t?: string; nonce?: string; size?: number; why?: string }
        try { m = JSON.parse(e.data) } catch { return }
        if (m.t === 'challenge' && m.nonce) {
          clearTimeout(t)
          o.onStep?.('auth')
          ch.send(JSON.stringify({ t: 'proof', p: b64u(await proof(o.auth, fromB64u(m.nonce), fromHex(o.share))) }))
        } else if (m.t === 'meta') { size = m.size ?? 0; o.onStep?.('download', 0, size) }
        else if (m.t === 'end') res(concat(...parts))
        else if (m.t === 'denied') rej(new P2PError(m.why === 'pending' ? 'unknown' : 'denied'))
      }
    })
  } finally { cleanup() }
}

/** « Prévenez-moi » : confie l'adresse de notification de ce navigateur au point de rendez-vous. */
export async function askNotify(o: { rdv: string; host: string; share: string; endpoint: string }): Promise<void> {
  const ws = await openRdv(o.rdv, o.host, await solvePow(o.host))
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

const fromHex = (h: string) => Uint8Array.from(h.match(/../g) ?? [], (x) => parseInt(x, 16))
