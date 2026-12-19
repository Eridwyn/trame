/**
 * audit 0.3.8 (sécurité n°5) : sur l'appareil de l'auteur, les demandes pas encore prouvées ont leur propre
 * plafond (3 par partage, 6 en tout), la plus ancienne part, et le délai de preuve est de 15 s.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { ShareHost, type Served } from '../src/share/p2p/host'

let pcs: FakePc[] = []
class FakePc extends EventTarget {
  iceGatheringState = 'complete'
  connectionState = 'new'
  closed = false
  localDescription: { sdp: string } | null = null
  ondatachannel: ((e: { channel: unknown }) => void) | null = null
  onconnectionstatechange: (() => void) | null = null
  constructor() { super(); pcs.push(this) }
  async setRemoteDescription() {}
  async createAnswer() { return { type: 'answer', sdp: 'v=0\r\na=mid:0\r\n' } }
  async setLocalDescription(d: { sdp: string }) { this.localDescription = d }
  async addIceCandidate() {}
  close() { this.closed = true }
}

const served: Served = { auth: new Uint8Array(32), sealed: async () => null, expires: null, v: 1 }
const SHARE_A = 'a'.repeat(32), SHARE_B = 'b'.repeat(32), SHARE_C = 'c'.repeat(32)

function host() {
  const sent: { t: string; sid: string }[] = []
  const h = new ShareHost({ rdv: 'http://x', secret: 's', hostId: 'h', lookup: async () => served })
  const any = h as unknown as { send(m: object): void; answer(sid: string, share: string, sdp: string): Promise<void>; pcs: Map<string, () => void> }
  any.send = (m) => sent.push(m as { t: string; sid: string })
  const offer = (sid: string, share: string) => any.answer(sid, share, 'v=0\r\na=mid:0\r\n')
  return { h, sent, offer, pcs: any.pcs }
}

beforeEach(() => { pcs = []; vi.stubGlobal('RTCPeerConnection', FakePc) })
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

describe('audit 0.3.8 : places de l’appareil de l’auteur', () => {
  it('un seul lien ne peut plus prendre les 8 places : 3 demandes non prouvées au plus, la plus ancienne part', async () => {
    const { sent, offer, pcs: open } = host()
    for (let i = 0; i < 8; i++) await offer('s' + i, SHARE_A)
    expect(open.size).toBe(3)
    expect([...open.keys()]).toEqual(['s5', 's6', 's7'])
    expect(sent.filter((m) => m.t === 'refuse')).toHaveLength(0)
    expect(pcs.slice(0, 5).every((p) => p.closed)).toBe(true)
    // un lecteur d'un autre lien a toujours une place
    await offer('autre', SHARE_B)
    expect(open.has('autre')).toBe(true)
    expect(sent.at(-1)).toMatchObject({ t: 'answer', sid: 'autre' })
  })

  it('6 non prouvées en tout : la plus ancienne du partage qui en a le plus part, pas celle d’un autre lien', async () => {
    const { offer, pcs: open } = host()
    for (let i = 0; i < 3; i++) await offer('a' + i, SHARE_A)
    await offer('b0', SHARE_B)
    for (let i = 0; i < 2; i++) await offer('c' + i, SHARE_C)
    expect(open.size).toBe(6)
    await offer('b1', SHARE_B)
    expect(open.size).toBe(6)
    expect(open.has('a0')).toBe(false)
    expect(open.has('b0') && open.has('c0') && open.has('b1')).toBe(true)
  })

  it('une demande non prouvée en 15 s perd sa place', async () => {
    vi.useFakeTimers()
    const { offer, pcs: open } = host()
    const p = offer('lent', SHARE_A)
    await vi.advanceTimersByTimeAsync(10)
    await p
    expect(open.has('lent')).toBe(true)
    await vi.advanceTimersByTimeAsync(14_000)
    expect(open.has('lent')).toBe(true)
    await vi.advanceTimersByTimeAsync(1_100)
    expect(open.has('lent')).toBe(false)
  })
})
