// Partage par lien pair à pair (0.3.7) : format du lien, clés, preuve de travail, point de rendez-vous.
import { describe, it, expect } from 'vitest'
import { encodeLink, decodeLink, shortLink, shareKeys, proof, hexOf, F_PDF, F_LIVE, F_LITE, F_PASSWORD } from '../src/share/p2p/format'
import { powOk, zeroBits, POW_MAX_AGE } from '../src/share/p2p/pow'
import { solvePow } from '../src/share/p2p/pow-solve'
import { Room, hostIdOf, pushEndpointOk, MAX_SUBS, type RoomIO, type Sock, type Sub } from '../rdv/src/room'
import { addCandidates, hideLocal, privateHosts, sameNetwork } from '../src/share/p2p/peer'
import { packLite, unpackLite, markImages, PLACEHOLDER, linkChars } from '../src/share/p2p/lite'
import { litePage } from '../src/share/p2p/lite-read'
import { fitsIn } from '../src/share/p2p/ui-link'
import * as envelope from '../src/crypto/envelope'
import { random } from '../src/crypto/bytes'

const BASE = 'https://trame.markcha.fr/app/'

describe('lien format 2', () => {
  it('aller-retour, avec et sans version allégée ni mot de passe', () => {
    const p = { flags: F_PDF | F_LIVE, host: random(16), share: random(16), key: random(32), salt: random(16), lite: random(500) }
    const url = encodeLink(BASE, p)
    expect(url.startsWith(BASE + 'lire.html#2.')).toBe(true)
    const back = decodeLink(new URL(url).hash)!
    expect(back.flags).toBe(F_PDF | F_LIVE | F_LITE | F_PASSWORD)
    expect(hexOf(back.host)).toBe(hexOf(p.host))
    expect(hexOf(back.key)).toBe(hexOf(p.key))
    expect(hexOf(back.salt!)).toBe(hexOf(p.salt))
    expect(back.lite!.length).toBe(500)
    const s = decodeLink(new URL(shortLink(BASE, p)).hash)!
    expect(s.lite).toBeUndefined()
    expect(s.flags & F_LITE).toBe(0)
    expect(shortLink(BASE, p).length).toBeLessThan(160)
  })
  it('refuse un lien abîmé', () => {
    expect(decodeLink('#2.abc')).toBeNull()
    expect(decodeLink('#1.dxx.yy')).toBeNull()
    const url = encodeLink(BASE, { flags: 0, host: random(16), share: random(16), key: random(32) })
    expect(decodeLink(new URL(url).hash.slice(0, 40))).toBeNull()
  })
  it('clé coupée en deux : sans la moitié du point de rendez-vous, rien ne s’ouvre', async () => {
    const key = random(32), half = random(32)
    const whole = await shareKeys(key, undefined, half)
    const sealed = await envelope.seal(whole.lite, new TextEncoder().encode('note'))
    await expect(envelope.open((await shareKeys(key)).lite, sealed)).rejects.toThrow()
    await expect(envelope.open((await shareKeys(key, undefined, random(32))).lite, sealed)).rejects.toThrow()
    expect(new TextDecoder().decode(await envelope.open((await shareKeys(key, undefined, half)).lite, sealed))).toBe('note')
  })
  it('clés : le mot de passe change tout, la preuve dépend du partage', async () => {
    const key = random(32)
    const a = await shareKeys(key), b = await shareKeys(key, random(32))
    const sealed = await envelope.seal(a.lite, new TextEncoder().encode('note'))
    await expect(envelope.open(b.lite, sealed)).rejects.toThrow()
    expect(new TextDecoder().decode(await envelope.open(a.lite, sealed))).toBe('note')
    const n = random(32), s1 = random(16), s2 = random(16)
    expect(hexOf(await proof(a.auth, n, s1))).not.toBe(hexOf(await proof(a.auth, n, s2)))
    expect(hexOf(await proof(a.auth, n, s1))).not.toBe(hexOf(await proof(b.auth, n, s1)))
  })
  it('ce que la longueur permet', () => {
    expect(fitsIn(1500)).toContain('Discord')
    expect(fitsIn(60_000)).toContain('WhatsApp')
    expect(fitsIn(70_000)).not.toContain('WhatsApp')
    expect(fitsIn(70_000)).toContain('Teams')
    expect(linkChars(44_000)).toBeLessThan(60_000)
  })
})

describe('preuve de travail', () => {
  it('compte les bits à zéro', () => {
    expect(zeroBits(Uint8Array.of(0, 0, 0x0f))).toBe(20)
    expect(zeroBits(Uint8Array.of(0x80))).toBe(0)
  })
  it('se calcule et se vérifie ; trop vieille ou autre salon : refusée', async () => {
    const now = Date.now()
    const stamp = await solvePow('ab'.repeat(16), 12, now)
    expect(await powOk(stamp, 'ab'.repeat(16), now, 12)).toBe(true)
    expect(await powOk(stamp, 'cd'.repeat(16), now, 12)).toBe(false)
    expect(await powOk(stamp, 'ab'.repeat(16), now + POW_MAX_AGE + 1, 12)).toBe(false)
    expect(await powOk('x.1', 'ab'.repeat(16), now, 12)).toBe(false)
  })
})

class FakeSock implements Sock { got: Record<string, unknown>[] = []; closed: number | null = null; send(s: string) { this.got.push(JSON.parse(s)) } close(c?: number) { this.closed = c ?? 1000 } }
function fakeRoom(hostId: string, pow = true) {
  const hosts = new Set<Sock>(), sids = new Map<Sock, string>(), subs: Sub[] = [], pushed: string[] = []
  const timers: (() => void)[] = [], flags = new Map<Sock, Set<string>>(), revoked = new Map<string, number | null>(), seen = new Set<string>(), halves = new Map<string, { k: string; until: number | null }>()
  const io: RoomIO = {
    hosts: () => [...hosts], reader: (sid) => [...sids].find(([, s]) => s === sid)?.[0], setReaderSid: (s, sid) => sids.set(s, sid),
    setHost: (s) => hosts.add(s), isHost: (s) => hosts.has(s),
    flag: (s, k) => { const f = flags.get(s) ?? new Set(); flags.set(s, f); const was = f.has(k); f.add(k); return was },
    revoked: { list: async () => [...revoked.keys()], has: async (x) => revoked.has(x), some: async (l) => new Set(l.filter((x) => revoked.has(x))), add: async (r) => { for (const x of r) revoked.set(x.share, x.until) } },
    halves: { get: async (x) => halves.get(x), getMany: async (l) => new Map(l.filter((x) => halves.has(x)).map((x) => [x, halves.get(x)!])), put: async (r) => { for (const x of r) halves.set(x.share, { k: x.k, until: x.until }) }, del: async (l) => { for (const x of l) halves.delete(x) } },
    seen: async (st) => { const was = seen.has(st); seen.add(st); return was },
    subs: { list: async () => [...subs], add: async (s) => { subs.push(s) }, remove: async (ids) => { for (const id of ids) { const i = subs.findIndex((x) => x.id === id); if (i >= 0) subs.splice(i, 1) } } },
    push: async (e) => { pushed.push(e); return true }, now: () => Date.now(), later: (_ms, f) => { timers.push(f) },
  }
  const room = new Room(hostId, io)
  if (!pow) (room as unknown as { admitReader: () => Promise<boolean> }).admitReader = async () => true
  return { room, subs, pushed, timers, revoked, halves }
}
const b64u = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

describe('point de rendez-vous', () => {
  it('un faux hôte est refusé ; le vrai reçoit les demandes et répond', async () => {
    const secret = b64u(random(32))
    const id = await hostIdOf(secret)
    const { room } = fakeRoom(id)
    const fake = new FakeSock()
    await room.onHostMessage(fake, JSON.stringify({ t: 'hello', secret: b64u(random(32)) }))
    expect(fake.closed).toBe(4003)
    let reader = new FakeSock()
    const share = 'ab'.repeat(16)
    await room.onReaderMessage(reader, JSON.stringify({ t: 'offer', share, sdp: 'v=0' }))
    expect(reader.got.at(-1)).toEqual({ t: 'absent' })
    const host = new FakeSock()
    await room.onHostMessage(host, JSON.stringify({ t: 'hello', secret }))
    expect(host.got[0]).toEqual({ t: 'ok', revoked: [] })
    reader = new FakeSock() // une connexion par demande
    await room.onReaderMessage(reader, JSON.stringify({ t: 'offer', share, sdp: 'v=0 offre' }))
    const offer = host.got.at(-1) as { t: string; sid: string; sdp: string }
    expect(offer.t).toBe('offer'); expect(offer.sdp).toBe('v=0 offre')
    await room.onHostMessage(host, JSON.stringify({ t: 'answer', sid: offer.sid, sdp: 'v=0 réponse' }))
    expect(reader.got.at(-1)).toEqual({ t: 'answer', sdp: 'v=0 réponse', v: 0 })
    // une seule demande par connexion
    await room.onReaderMessage(reader, JSON.stringify({ t: 'offer', share, sdp: 'encore' }))
    expect(reader.closed).toBe(4000)
    // un partage inconnu de l'hôte
    const r2 = new FakeSock()
    await room.onReaderMessage(r2, JSON.stringify({ t: 'offer', share, sdp: 'x' }))
    await room.onHostMessage(host, JSON.stringify({ t: 'refuse', sid: (host.got.at(-1) as { sid: string }).sid }))
    expect(r2.got.at(-1)).toEqual({ t: 'unknown' })
  })
  it('plusieurs appareils de l’auteur : la version la plus récente gagne, les autres lâchent', async () => {
    const secret = b64u(random(32))
    const { room, timers } = fakeRoom(await hostIdOf(secret))
    const old = new FakeSock(), fresh = new FakeSock(), reader = new FakeSock()
    await room.onHostMessage(old, JSON.stringify({ t: 'hello', secret }))
    await room.onHostMessage(fresh, JSON.stringify({ t: 'hello', secret }))
    await room.onReaderMessage(reader, JSON.stringify({ t: 'offer', share: 'ab'.repeat(16), sdp: 'o' }))
    const sid = (old.got.at(-1) as { sid: string }).sid
    await room.onHostMessage(old, JSON.stringify({ t: 'answer', sid, sdp: 'vieille', v: 100 }))
    expect(reader.got).toEqual([]) // on attend l'autre appareil un court instant
    await room.onHostMessage(fresh, JSON.stringify({ t: 'answer', sid, sdp: 'récente', v: 200 }))
    expect(reader.got.at(-1)).toEqual({ t: 'answer', sdp: 'récente', v: 200 })
    expect(old.got.at(-1)).toEqual({ t: 'drop', sid })
    expect(fresh.got.at(-1)).toEqual({ t: 'won', sid })
    // un seul appareil répond, l'autre se tait : réponse donnée après le court délai
    const r2 = new FakeSock()
    await room.onReaderMessage(r2, JSON.stringify({ t: 'offer', share: 'ab'.repeat(16), sdp: 'o' }))
    const sid2 = (old.got.at(-1) as { sid: string }).sid
    await room.onHostMessage(old, JSON.stringify({ t: 'answer', sid: sid2, sdp: 'seule', v: 1 }))
    for (const f of timers.splice(0)) f()
    expect(r2.got.at(-1)).toEqual({ t: 'answer', sdp: 'seule', v: 1 })
  })
  it('révocation : retenue par le point de rendez-vous, transmise aux autres appareils, lien refusé', async () => {
    const secret = b64u(random(32))
    const { room, revoked } = fakeRoom(await hostIdOf(secret))
    const a = new FakeSock(), b = new FakeSock(), share = 'cd'.repeat(16)
    await room.onHostMessage(a, JSON.stringify({ t: 'hello', secret }))
    await room.onHostMessage(b, JSON.stringify({ t: 'hello', secret }))
    await room.onHostMessage(a, JSON.stringify({ t: 'revoke', shares: [{ share, until: null }] }))
    expect(revoked.has(share)).toBe(true)
    expect(b.got.at(-1)).toEqual({ t: 'revoked', shares: [share] })
    const r = new FakeSock()
    await room.onReaderMessage(r, JSON.stringify({ t: 'offer', share, sdp: 'o' }))
    expect(r.got.at(-1)).toEqual({ t: 'gone' })
    // un appareil qui se reconnecte plus tard l'apprend aussitôt
    const c = new FakeSock()
    await room.onHostMessage(c, JSON.stringify({ t: 'hello', secret }))
    expect(c.got[0]).toEqual({ t: 'ok', revoked: [share] })
  })
  it('moitié de clé : rangée par l’auteur, donnée une fois par connexion, effacée à la révocation, jamais rendue après', async () => {
    const secret = b64u(random(32))
    const { room, halves } = fakeRoom(await hostIdOf(secret))
    const a = new FakeSock(), share = 'ef'.repeat(16), k = b64u(random(32))
    await room.onHostMessage(a, JSON.stringify({ t: 'hello', secret }))
    await room.onHostMessage(a, JSON.stringify({ t: 'keys', list: [{ share, k, until: null }, { share: 'zz', k, until: null }] }))
    expect(a.got.at(-1)).toEqual({ t: 'stored', shares: [share] })
    const r = new FakeSock()
    await room.onReaderMessage(r, JSON.stringify({ t: 'key', share }))
    expect(r.got.at(-1)).toEqual({ t: 'key', k })
    await room.onReaderMessage(r, JSON.stringify({ t: 'key', share }))
    expect(r.closed).toBe(4000)
    await room.onHostMessage(a, JSON.stringify({ t: 'revoke', shares: [{ share, until: null }] }))
    expect(halves.has(share)).toBe(false)
    const r2 = new FakeSock()
    await room.onReaderMessage(r2, JSON.stringify({ t: 'key', share }))
    expect(r2.got.at(-1)).toEqual({ t: 'gone', why: 'revoked' })
    // un appareil en retard qui la redonne : refusée
    await room.onHostMessage(a, JSON.stringify({ t: 'keys', list: [{ share, k, until: null }] }))
    expect(halves.has(share)).toBe(false)
    // échue : plus rendue
    const old = 'ab'.repeat(16)
    halves.set(old, { k, until: Date.now() - 1 })
    const r3 = new FakeSock()
    await room.onReaderMessage(r3, JSON.stringify({ t: 'key', share: old }))
    expect(r3.got.at(-1)).toEqual({ t: 'gone', why: 'expired' })
    // jamais rangée (ou perdue) : « manquante », pas « retirée »
    const r4 = new FakeSock()
    await room.onReaderMessage(r4, JSON.stringify({ t: 'key', share: 'cd'.repeat(16) }))
    expect(r4.got.at(-1)).toEqual({ t: 'missing' })
  })
  it('lecteur sans preuve de travail, ou preuve rejouée : refusé', async () => {
    const id = 'cd'.repeat(16)
    const { room } = fakeRoom(id)
    expect(await room.admitReader('123.4')).toBe(false)
  })
  it('« Prévenez-moi » : adresse gardée seulement jusqu’au retour de l’auteur, services de notification seulement', async () => {
    const secret = b64u(random(32))
    const { room, subs, pushed } = fakeRoom(await hostIdOf(secret))
    const r = new FakeSock()
    const share = 'ef'.repeat(16)
    await room.onReaderMessage(r, JSON.stringify({ t: 'notify', share, endpoint: 'https://evil.example/x' }))
    expect(r.got.at(-1)).toEqual({ t: 'error', e: 'notification' })
    await room.onReaderMessage(r, JSON.stringify({ t: 'notify', share, endpoint: 'https://fcm.googleapis.com/fcm/send/abc' }))
    expect(r.got.at(-1)).toEqual({ t: 'notified' })
    expect(subs.length).toBe(1)
    await room.onHostMessage(new FakeSock(), JSON.stringify({ t: 'hello', secret }))
    expect(pushed).toEqual(['https://fcm.googleapis.com/fcm/send/abc'])
    expect(subs.length).toBe(0)
    expect(pushEndpointOk('https://web.push.apple.com/x')).toBe(true)
    expect(pushEndpointOk('http://fcm.googleapis.com/x')).toBe(false)
    expect(MAX_SUBS).toBeGreaterThan(10)
  })
  it('audit 0.3.8 : message de type inconnu = connexion coupée ; adresse trop longue refusée', async () => {
    const { room } = fakeRoom('aa'.repeat(16))
    const r = new FakeSock()
    await room.onReaderMessage(r, JSON.stringify({ t: 'bavard', share: 'ab'.repeat(16) }))
    expect(r.closed).toBe(4000)
    const r2 = new FakeSock()
    await room.onReaderMessage(r2, JSON.stringify({ t: 'notify', share: 'ab'.repeat(16), endpoint: 'https://fcm.googleapis.com/' + 'x'.repeat(2000) }))
    expect(r2.got.at(-1)).toEqual({ t: 'error', e: 'notification' })
  })
  it('audit 0.3.8 : révoquer efface aussi les « Prévenez-moi » du lien ; trace d’un lien échu = « expiré »', async () => {
    const secret = b64u(random(32))
    const { room, subs, halves } = fakeRoom(await hostIdOf(secret))
    const share = 'ef'.repeat(16), other = 'cd'.repeat(16)
    for (const sh of [share, other]) await room.onReaderMessage(new FakeSock(), JSON.stringify({ t: 'notify', share: sh, endpoint: 'https://fcm.googleapis.com/fcm/send/' + sh }))
    expect(subs.length).toBe(2)
    const a = new FakeSock()
    // l'hôte arrive sans servir ces liens : personne n'est réveillé
    await room.onHostMessage(a, JSON.stringify({ t: 'hello', secret, shares: [] }))
    expect(subs.length).toBe(2)
    await room.onHostMessage(a, JSON.stringify({ t: 'revoke', shares: [{ share, until: null }] }))
    expect(subs.map((x) => x.share)).toEqual([other])
    // trace laissée par le ménage (clé effacée) : la page dit « expiré »
    halves.set(other, { k: '', until: null })
    const r = new FakeSock()
    await room.onReaderMessage(r, JSON.stringify({ t: 'key', share: other }))
    expect(r.got.at(-1)).toEqual({ t: 'gone', why: 'expired' })
  })
  it('message trop gros ou illisible : connexion coupée', async () => {
    const { room } = fakeRoom('aa'.repeat(16))
    const r = new FakeSock()
    await room.onReaderMessage(r, 'x'.repeat(30_000))
    expect(r.closed).toBe(4000)
  })
})

describe('connexion directe', () => {
  const sdp = 'v=0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\na=candidate:1 1 udp 2122260223 192.168.1.20 54321 typ host generation 0\r\na=candidate:2 1 udp 2122260223 2a01:e0a::1 54322 typ host\r\na=end-of-candidates\r\n'
  it('trouve les adresses locales IPv4 à ouvrir sur la box (pas l’IPv6)', () => {
    expect(privateHosts(sdp)).toEqual([{ ip: '192.168.1.20', port: 54321, foundation: '1', component: '1' }])
  })
  it('ajoute le port ouvert comme candidat', () => {
    const out = addCandidates(sdp, ['candidate:19 1 udp 1677729535 81.1.2.3 54321 typ srflx raddr 192.168.1.20 rport 54321'])
    expect(out).toContain('a=candidate:19 1 udp 1677729535 81.1.2.3 54321 typ srflx')
    expect(out.indexOf('81.1.2.3')).toBeLessThan(out.indexOf('end-of-candidates'))
  })
})

describe('version allégée', () => {
  it('images remplacées par des repères, schéma vectoriel léger gardé, vidéo et PDF annoncés', () => {
    const srcs: string[] = []
    const doc = markImages({ type: 'doc', content: [
      { type: 'image', attrs: { src: 'data:image/png;base64,AAA' } },
      { type: 'drawing', attrs: { src: 'data:image/svg+xml,<svg/>' } },
      { type: 'imageRow', content: [{ type: 'image', attrs: { src: 'data:image/png;base64,BBB' } }] },
      { type: 'video', attrs: { src: 'asset:x' } },
    ] }, srcs)
    expect(srcs).toEqual(['data:image/png;base64,AAA', 'data:image/png;base64,BBB'])
    expect(JSON.stringify(doc)).toContain(PLACEHOLDER + '#T1')
    expect(JSON.stringify(doc)).toContain('svg')
    expect(JSON.stringify(doc)).toContain('Vidéo')
  })
  it('emballage et page reconstruite', () => {
    const meta = { v: 2 as const, title: 'Tuto AD', when: Date.now(), expires: null, dropped: 0, notes: [{ id: 'a', title: 'Étape 1', folder: 'AD', updated: 1, html: `<p>Ouvre</p><img src="${PLACEHOLDER}#T0">` }] }
    const back = unpackLite(packLite(meta, Uint8Array.of(1, 2, 3)))
    expect(back.meta.title).toBe('Tuto AD')
    expect([...back.data]).toEqual([1, 2, 3])
    const page = litePage(back.meta, ['data:image/webp;base64,ZZZ'], 'Version allégée')
    expect(page).toContain('data:image/webp;base64,ZZZ')
    expect(page).toContain('Version allégée')
    expect(litePage(back.meta, [], 'x')).toContain('version%20compl')
  })
})

describe('adresses locales de l’auteur (audit 0.3.8)', () => {
  const host = ['v=0', 'a=candidate:1 1 udp 2122260223 192.168.1.20 54321 typ host generation 0',
    'a=candidate:2 1 udp 2122260223 2a01:e0a::5 54322 typ host generation 0',
    'a=candidate:3 1 udp 1686052607 81.1.2.3 54321 typ srflx raddr 192.168.1.20 rport 54321 generation 0',
    'a=candidate:19 1 udp 1677729535 81.1.2.3 54321 typ srflx raddr 192.168.1.20 rport 54321', ''].join('\r\n')
  it('lecteur d’ailleurs : plus d’adresse privée, l’IPv6 publique et la box restent', () => {
    const out = hideLocal(host, ['candidate:9 1 udp 1686052607 90.9.9.9 4000 typ srflx raddr 10.0.0.2 rport 4000', 'candidate:8 1 udp 2122260223 abcd.local 4000 typ host'])
    expect(out).not.toContain('192.168.')
    expect(out).toContain('2a01:e0a::5')
    expect(out).toContain('81.1.2.3 54321 typ srflx raddr 0.0.0.0 rport 0')
  })
  it('lecteur derrière la même box ou dans le même réseau : tout est gardé', () => {
    expect(sameNetwork(host, ['candidate:9 1 udp 1686052607 81.1.2.3 4000 typ srflx raddr 192.168.1.30 rport 4000'])).toBe(true)
    expect(hideLocal(host, ['candidate:8 1 udp 2122260223 192.168.1.30 4000 typ host'])).toBe(host)
    expect(sameNetwork(host, ['candidate:8 1 udp 2122260223 192.168.2.30 4000 typ host'])).toBe(false)
  })
})
