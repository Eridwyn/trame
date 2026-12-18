// Crée une paire de clés VAPID (notifications « Prévenez-moi » du partage direct).
// La clé publique va dans VITE_VAPID_PUBLIC (fabrication) et dans le secret VAPID_PUBLIC du Worker rdv ;
// la clé privée (JWK) seulement dans le secret VAPID_PRIVATE_JWK du Worker. Rien n'est écrit sur le disque.
const { webcrypto: c } = await import('node:crypto')
const pair = await c.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
const raw = new Uint8Array(await c.subtle.exportKey('raw', pair.publicKey))
const jwk = await c.subtle.exportKey('jwk', pair.privateKey)
console.log('VAPID_PUBLIC      =', Buffer.from(raw).toString('base64url'))
console.log('VAPID_PRIVATE_JWK =', JSON.stringify(jwk))
