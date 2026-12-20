/**
 * audit 0.3.8 ter (partage) : au plus 4 lecteurs prouvés par lien, refus « busy » à l'évincé et au 5e,
 * envoi borné (lecteur qui ne lit pas), refus pour limite groupés dans le suivi, noms à tirets gardés d'un bloc.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { ShareHost, MAX_PROVEN_SHARE, sendDeadline, type Served } from '../src/share/p2p/host'
import { sendBytes } from '../src/share/p2p/peer'
import { proof, fromB64u } from '../src/share/p2p/format'
import { Tally, FLUSH_EVERY } from '../rdv/src/stats'
import { Room, hostIdOf, type RoomIO, type Sock } from '../rdv/src/room'
import { keepHyphenated } from '../src/share/render'
import { random } from '../src/crypto/bytes'

let pcs: FakePc[] = []
/** collecte des adresses qui traîne (3 s) : la réponse n'est pas encore partie */
let slow = false
class FakePc extends EventTarget {
  iceGatheringState = slow ? 'new' : 'complete'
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
/** canal de données d'essai : la file d'attente reste pleine (lecteur qui ne lit pas) */
class FakeCh extends EventTarget {
  readyState = 'open'
  bufferedAmount = 2 * 1024 * 1024
  bufferedAmountLowThreshold = 0
  binaryType = ''
  got: unknown[] = []
  onopen: (() => void) | null = null
  onmessage: ((e: { data: string }) => Promise<void> | void) | null = null
  send(d: unknown) { this.got.push(typeof d === 'string' ? JSON.parse(d) : d) }
}

const SHARE_A = 'a'.repeat(32), SHARE_B = 'b'.repeat(32)
const auth = new Uint8Array(32).fill(7)
const served: Served = { auth, sealed: async () => new Uint8Array(100_000), expires: null, v: 1 }
const fromHex = (h: string) => Uint8Array.from(h.match(/../g) ?? [], (x) => parseInt(x, 16))

function host() {
  const sent: { t: string; sid: string; why?: string }[] = []
  const h = new ShareHost({ rdv: 'http://x', secret: 's', hostId: 'h', lookup: async () => served })
  const any = h as unknown as { send(m: object): void; answer(sid: string, share: string, sdp: string): Promise<void>; pcs: Map<string, () => void> }
  any.send = (m) => sent.push(m as { t: string; sid: string })
  const offer = (sid: string, share: string) => any.answer(sid, share, 'v=0\r\na=mid:0\r\n')
  /** le lecteur ouvre le canal et prouve qu'il a le lien */
  const prove = async (share: string, pc = pcs.at(-1)!) => {
    const ch = new FakeCh()
    pc.ondatachannel!({ channel: ch })
    ch.onopen!()
    const nonce = fromB64u((ch.got[0] as { nonce: string }).nonce)
    const p = await proof(auth, nonce, fromHex(share))
    // (pas d'await : l'envoi reste bloqué, le lecteur ne lit pas) ; on attend la taille ou le refus
    void ch.onmessage!({ data: JSON.stringify({ t: 'proof', p: btoa(String.fromCharCode(...p)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') }) })
    await vi.waitFor(() => expect(ch.got.length).toBeGreaterThan(1), { interval: 5 })
    return ch
  }
  return { sent, offer, prove, pcs: any.pcs }
}

beforeEach(() => { pcs = []; slow = false; vi.stubGlobal('RTCPeerConnection', FakePc) })
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

describe('audit 0.3.8 ter : places des lecteurs prouvés', () => {
  it('au plus 4 lecteurs prouvés par lien : le 5e reçoit « busy » sur le canal, un autre lien passe encore', async () => {
    const { offer, prove, pcs: open } = host()
    const chans: FakeCh[] = []
    for (let i = 0; i < MAX_PROVEN_SHARE - 1; i++) { await offer('p' + i, SHARE_A); chans.push(await prove(SHARE_A)) }
    // deux demandes encore à prouver : la 4e passe, la 5e arrive quand le lien a déjà 4 lecteurs prouvés
    await offer('p4', SHARE_A); const pc4 = pcs.at(-1)!
    await offer('p5', SHARE_A); const pc5 = pcs.at(-1)!
    chans.push(await prove(SHARE_A, pc4))
    // chacun reçoit la taille, puis l'envoi attend (lecteur qui ne lit pas)
    for (const c of chans) expect(c.got).toContainEqual({ t: 'meta', size: 100_000 })
    const fifth = await prove(SHARE_A, pc5)
    expect(fifth.got).toContainEqual({ t: 'denied', why: 'busy' })
    expect(fifth.got.some((m) => (m as { t?: string }).t === 'meta')).toBe(false)
    expect(open.size).toBe(MAX_PROVEN_SHARE + 1) // le 5e part 0,5 s plus tard
    await offer('b', SHARE_B)
    const other = await prove(SHARE_B)
    expect(other.got).toContainEqual({ t: 'meta', size: 100_000 })
  })

  it('lien déjà lu par 4 lecteurs : la demande suivante est refusée tout de suite au rendez-vous (« busy »)', async () => {
    const { sent, offer, prove } = host()
    for (let i = 0; i < MAX_PROVEN_SHARE; i++) { await offer('p' + i, SHARE_A); await prove(SHARE_A) }
    await offer('trop', SHARE_A)
    expect(sent.at(-1)).toEqual({ t: 'refuse', sid: 'trop', why: 'busy' })
  })

  it('un lecteur prouvé qui ne lit pas perd sa place : envoi borné (file bloquée 20 s, ou délai total)', async () => {
    vi.useFakeTimers()
    const { offer, prove, pcs: open } = host()
    const p = offer('lent', SHARE_A)
    await vi.advanceTimersByTimeAsync(10); await p
    const ch = await prove(SHARE_A)
    expect(open.has('lent')).toBe(true)
    // sendBytes échoue au bout de 20 s sans progrès : « error », puis fermeture 5 s après
    await vi.advanceTimersByTimeAsync(20_100)
    expect(ch.got).toContainEqual({ t: 'denied', why: 'error' })
    await vi.advanceTimersByTimeAsync(5_100)
    expect(open.has('lent')).toBe(false)
    expect(sendDeadline(50_000_000)).toBe(30_000 + 1_000_000) // 50 Mo : 30 s + 1 000 s à 50 ko/s
  })

  it('le délai total d’envoi ferme aussi un lecteur qui lit au compte-gouttes', async () => {
    vi.useFakeTimers()
    const { offer, prove, pcs: open } = host()
    const p = offer('goutte', SHARE_A)
    await vi.advanceTimersByTimeAsync(10); await p
    const ch = await prove(SHARE_A)
    // la file se vide juste assez souvent pour ne jamais rester bloquée 20 s
    const drip = setInterval(() => ch.dispatchEvent(new Event('bufferedamountlow')), 10_000)
    await vi.advanceTimersByTimeAsync(sendDeadline(100_000) + 100)
    expect(open.has('goutte')).toBe(false)
    clearInterval(drip)
  })

  it('une demande non prouvée évincée avant sa réponse reçoit un refus « busy » (pas 20 s d’attente)', async () => {
    vi.useFakeTimers()
    const { sent, offer, pcs: open } = host()
    slow = true
    const first = offer('vieux', SHARE_A) // pas encore répondu (attend la collecte)
    await vi.advanceTimersByTimeAsync(10)
    slow = false
    for (let i = 0; i < 3; i++) await offer('n' + i, SHARE_A)
    await vi.advanceTimersByTimeAsync(3100)
    await first
    expect(open.has('vieux')).toBe(false)
    expect(sent).toContainEqual({ t: 'refuse', sid: 'vieux', why: 'busy' })
    expect(sent.some((m) => m.t === 'answer' && m.sid === 'vieux')).toBe(false)
  })

  it('sendBytes : la file qui se vide laisse passer, la file bloquée échoue', async () => {
    vi.useFakeTimers()
    const ch = new FakeCh()
    const ok = sendBytes(ch as unknown as RTCDataChannel, new Uint8Array(40_000), 1000)
    setTimeout(() => { ch.bufferedAmount = 0; ch.dispatchEvent(new Event('bufferedamountlow')) }, 500)
    await vi.advanceTimersByTimeAsync(600)
    await expect(ok).resolves.toBeUndefined()
    const ch2 = new FakeCh()
    const ko = sendBytes(ch2 as unknown as RTCDataChannel, new Uint8Array(40_000), 1000)
    const caught = ko.catch((e: Error) => e.message)
    await vi.advanceTimersByTimeAsync(1100)
    expect(await caught).toBe('lecteur bloqué')
  })
})

describe('audit 0.3.8 ter : rendez-vous', () => {
  it('refus « busy » de l’appareil de l’auteur : le lecteur reçoit « unknown » avec why: busy', async () => {
    const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
    const secret = b64(random(32))
    const hosts = new Set<Sock>()
    const io: RoomIO = {
      hosts: () => [...hosts], reader: () => undefined, setReaderSid: () => undefined, setHost: (s) => hosts.add(s), isHost: (s) => hosts.has(s), flag: () => false,
      subs: { list: async () => [], add: async () => undefined, remove: async () => undefined },
      revoked: { list: async () => [], has: async () => false, some: async () => new Set(), add: async () => undefined },
      halves: { get: async () => undefined, getMany: async () => new Map(), put: async () => undefined, del: async () => undefined },
      seen: async () => false, push: async () => true, now: () => Date.now(), later: () => undefined,
    }
    const room = new Room(await hostIdOf(secret), io)
    const got: Record<string, unknown>[] = []
    const mk = (into: Record<string, unknown>[]): Sock => ({ send: (s) => into.push(JSON.parse(s)), close: () => undefined })
    const hgot: Record<string, unknown>[] = []
    const h = mk(hgot)
    await room.onHostMessage(h, JSON.stringify({ t: 'hello', secret }))
    const r = mk(got)
    await room.onReaderMessage(r, JSON.stringify({ t: 'offer', share: SHARE_A, sdp: 'v=0' }))
    await room.onHostMessage(h, JSON.stringify({ t: 'refuse', sid: (hgot.at(-1) as { sid: string }).sid, why: 'busy' }))
    expect(got.at(-1)).toEqual({ t: 'unknown', why: 'busy' })
  })
})

describe('audit 0.3.8 ter : suivi', () => {
  it('les refus pour limite sont groupés comme les demandes (pas un point chacun)', () => {
    const t = new Tally()
    t.add('req_worker')
    expect(t.take(FLUSH_EVERY + 1)).toEqual({ req_worker: 1 })
    for (let i = 0; i < 500; i++) { t.add('req_worker'); t.add(i % 2 ? 'limite_minute' : 'limite_jour') }
    expect(t.take(FLUSH_EVERY + 2)).toBeNull()
    expect(t.take(FLUSH_EVERY + 30_000)).toBeNull()
    expect(t.take(2 * FLUSH_EVERY + 2)).toEqual({ req_worker: 500, limite_minute: 250, limite_jour: 250 })
    // un vrai événement part toujours tout de suite, avec les refus en attente
    t.add('limite_minute'); t.add('ouverture')
    expect(t.take(2 * FLUSH_EVERY + 3)).toEqual({ limite_minute: 1, ouverture: 1 })
  })
})

describe('audit 0.3.8 ter : page partagée', () => {
  it('noms à tirets d’un tableau gardés d’un bloc, le reste intact', () => {
    const box = document.createElement('div')
    box.innerHTML = '<table><tr><td>RTR-EDGE-01 vers SW-CORE-01</td><td>192.168.1.1</td></tr></table><p>pas-dans-un-tableau</p><table><tr><td>une-très-longue-phrase-avec-des-tirets-partout</td></tr></table>'
    keepHyphenated(box)
    expect([...box.querySelectorAll('.nw')].map((s) => s.textContent)).toEqual(['RTR-EDGE-01', 'SW-CORE-01'])
    expect(box.querySelector('td')!.textContent).toBe('RTR-EDGE-01 vers SW-CORE-01')
    expect(box.querySelector('p')!.innerHTML).toBe('pas-dans-un-tableau')
  })
})
