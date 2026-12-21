/**
 * Preuve de travail (façon Hashcash) demandée par le point de rendez-vous avant de relayer quoi que ce soit :
 * moins d'une seconde de calcul pour un lecteur (0.3.9 : 18 bits, tous les cœurs ; 20 bits sur un seul cœur avant,
 * jusqu'à 20 s sur téléphone), coûteux pour un robot qui voudrait inonder le point de rendez-vous, en plus des
 * limites par adresse. Pas de compte, pas de captcha. Le point de rendez-vous accepte tout tampon d'au moins BITS bits.
 *
 *   tampon = "<ms>.<nonce>"   valide si SHA-256("trame-rdv|<hôte>|<ms>|<nonce>") commence par BITS bits à zéro
 *
 * Ce fichier ne dépend que de WebCrypto : le point de rendez-vous (Cloudflare) l'utilise tel quel.
 */
export const POW_BITS = 18
export const POW_MAX_AGE = 5 * 60_000

export const powInput = (host: string, ms: number, nonce: number | string) => `trame-rdv|${host}|${ms}|${nonce}`

export function zeroBits(h: Uint8Array): number {
  let n = 0
  for (const b of h) {
    if (b === 0) { n += 8; continue }
    return n + Math.clz32(b) - 24
  }
  return n
}

/** Vérifie un tampon : bon calcul, assez récent (et pas dans le futur). */
export async function powOk(stamp: string, host: string, now = Date.now(), bits = POW_BITS): Promise<boolean> {
  const m = /^(\d{10,16})\.(\d{1,12})$/.exec(stamp)
  if (!m) return false
  const ms = Number(m[1])
  if (ms > now + 60_000 || now - ms > POW_MAX_AGE) return false
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(powInput(host, ms, m[2]))))
  return zeroBits(h) >= bits
}
