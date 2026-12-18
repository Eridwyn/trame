/**
 * Notification « Prévenez-moi » : un message push SANS contenu (aucune donnée chiffrée à transporter),
 * signé VAPID (RFC 8292). Le service de notification du navigateur réveille la page de lecture,
 * qui affiche « Le partage est disponible ».
 */
const b64u = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

export async function vapidJwt(aud: string, privateJwk: string, now = Date.now()): Promise<string> {
  const key = await crypto.subtle.importKey('jwk', JSON.parse(privateJwk), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign'])
  const enc = new TextEncoder()
  const head = b64u(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })))
  const body = b64u(enc.encode(JSON.stringify({ aud, exp: Math.floor(now / 1000) + 12 * 3600, sub: 'https://trame.markcha.fr/' })))
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(`${head}.${body}`))
  return `${head}.${body}.${b64u(sig)}`
}

export async function vapidPush(endpoint: string, pub?: string, privateJwk?: string): Promise<boolean> {
  if (!pub || !privateJwk) return false
  const jwt = await vapidJwt(new URL(endpoint).origin, privateJwk)
  const r = await fetch(endpoint, { method: 'POST', headers: { TTL: '86400', Urgency: 'high', Authorization: `vapid t=${jwt}, k=${pub}`, 'Content-Length': '0' } })
  return r.ok
}
