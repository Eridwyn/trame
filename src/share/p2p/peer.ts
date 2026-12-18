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
