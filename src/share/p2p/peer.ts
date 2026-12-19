/** WebRTC commun à l'auteur et au lecteur : connexion directe, sans relais (pas de TURN). */
export const ICE: RTCConfiguration = { iceServers: [{ urls: 'stun:stun.cloudflare.com:3478' }] }
export const CHUNK = 16 * 1024

/** Attend la fin de la collecte des adresses (ou au plus `ms`) : on envoie tout d'un bloc, sans échange au fil de l'eau. */
export function gathered(pc: RTCPeerConnection, ms = 3000): Promise<void> {
  if (pc.iceGatheringState === 'complete') return Promise.resolve()
  return new Promise((res) => {
    const t = setTimeout(done, ms)
    function done() { clearTimeout(t); pc.removeEventListener('icegatheringstatechange', on); res() }
    function on() { if (pc.iceGatheringState === 'complete') done() }
    pc.addEventListener('icegatheringstatechange', on)
  })
}

/** Ajoute des candidats (port ouvert sur la box par UPnP) à une description de session. */
export function addCandidates(sdp: string, lines: string[]): string {
  if (!lines.length) return sdp
  const i = sdp.indexOf('\r\na=end-of-candidates')
  const add = lines.map((l) => '\r\na=' + l).join('')
  if (i >= 0) return sdp.slice(0, i) + add + sdp.slice(i)
  // sinon : à la fin de la première section média
  const m = sdp.indexOf('\r\nm=', sdp.indexOf('m=') + 2)
  return m >= 0 ? sdp.slice(0, m) + add + sdp.slice(m) : sdp.replace(/\r\n$/, '') + add + '\r\n'
}

/** Candidats « hôte » IPv4 privés d'une description (adresse, port) : ceux qu'on peut ouvrir sur la box. */
export function privateHosts(sdp: string): { ip: string; port: number; foundation: string; component: string }[] {
  const out: { ip: string; port: number; foundation: string; component: string }[] = []
  for (const m of sdp.matchAll(/a=candidate:(\S+) (\d) udp \d+ (\d+\.\d+\.\d+\.\d+) (\d+) typ host/gi)) {
    const ip = m[3]
    if (/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip)) out.push({ ip, port: +m[4], foundation: m[1], component: m[2] })
  }
  return out
}

/** Envoi d'un gros bloc par le canal de données, en surveillant la file d'attente. */
export async function sendBytes(ch: RTCDataChannel, data: Uint8Array) {
  ch.bufferedAmountLowThreshold = 256 * 1024
  for (let i = 0; i < data.length; i += CHUNK) {
    if (ch.readyState !== 'open') throw new Error('canal fermé')
    if (ch.bufferedAmount > 1024 * 1024) await new Promise<void>((r) => ch.addEventListener('bufferedamountlow', () => r(), { once: true }))
    ch.send(data.subarray(i, i + CHUNK) as Uint8Array<ArrayBuffer>)
  }
}

export const wsUrl = (base: string, path: string) => base.replace(/^http/, 'ws').replace(/\/$/, '') + path

/**
 * Sépare les candidats (adresses) d'une offre. L'appareil de l'auteur ne vise les adresses du lecteur
 * qu'une fois choisi par le point de rendez-vous : plusieurs de ses appareils qui tenteraient la connexion
 * en même temps se gêneraient.
 */
export function splitCandidates(sdp: string): { sdp: string; cands: RTCIceCandidateInit[] } {
  const mid = /\r?\na=mid:(\S+)/.exec(sdp)?.[1] ?? '0'
  const cands: RTCIceCandidateInit[] = []
  const lines = sdp.split(/\r\n/).filter((l) => {
    if (l.startsWith('a=candidate:')) { cands.push({ candidate: l.slice(2), sdpMid: mid, sdpMLineIndex: 0 }); return false }
    return l !== 'a=end-of-candidates'
  })
  return { sdp: lines.join('\r\n'), cands }
}

const PRIVATE_V4 = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|127\.)/
/** Adresse du réseau local (IPv4 privée, IPv6 locale, nom mDNS) : à ne pas montrer à un lecteur d'ailleurs. */
export function isLocalAddr(ip: string): boolean {
  if (ip.endsWith('.local')) return true
  if (ip.includes(':')) return /^(f[cd]|fe[89ab])/i.test(ip) || ip === '::1'
  return PRIVATE_V4.test(ip)
}

type Cand = { ip: string; typ: string }
function candsOf(lines: string[]): Cand[] {
  const out: Cand[] = []
  for (const l of lines) {
    const m = /candidate:\S+ \d \S+ \d+ (\S+) \d+ typ (\S+)/i.exec(l)
    if (m) out.push({ ip: m[1].toLowerCase(), typ: m[2].toLowerCase() })
  }
  return out
}
const net24 = (ip: string) => ip.split('.').slice(0, 3).join('.')

/**
 * Même réseau que le lecteur ? Même adresse publique (même box) ou une adresse privée du même /24.
 * Dans ce cas seulement, l'auteur lui montre ses adresses locales (connexion directe dans la maison).
 */
export function sameNetwork(hostSdp: string, readerCands: string[]): boolean {
  const mine = candsOf(hostSdp.split(/\r?\n/))
  const theirs = candsOf(readerCands)
  const pub = (c: Cand[]) => new Set(c.filter((x) => !isLocalAddr(x.ip) && x.typ !== 'relay').map((x) => x.ip))
  const myPub = pub(mine)
  if ([...pub(theirs)].some((ip) => myPub.has(ip))) return true
  const myNets = new Set(mine.filter((x) => x.typ === 'host' && !x.ip.includes(':') && isLocalAddr(x.ip) && !x.ip.endsWith('.local')).map((x) => net24(x.ip)))
  return theirs.some((x) => x.typ === 'host' && !x.ip.includes(':') && !x.ip.endsWith('.local') && isLocalAddr(x.ip) && myNets.has(net24(x.ip)))
}

/**
 * Audit 0.3.8 : retire de la réponse les adresses locales de l'auteur (candidats « hôte » privés et
 * raddr des autres), sauf si le lecteur est sur le même réseau. L'adresse publique reste : sans elle,
 * pas de connexion directe.
 */
export function hideLocal(sdp: string, readerCands: string[]): string {
  if (sameNetwork(sdp, readerCands)) return sdp
  return sdp.split('\r\n').filter((l) => {
    const c = candsOf([l])[0]
    return !(l.startsWith('a=candidate:') && c && isLocalAddr(c.ip))
  }).map((l) => l.startsWith('a=candidate:') ? l.replace(/ raddr \S+ rport \d+/, ' raddr 0.0.0.0 rport 0') : l).join('\r\n')
}
