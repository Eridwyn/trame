/** Petits calculs d'adresses pour le modèle réseau (tolérants : rendent null si invalide). */
export function ipNum(s: unknown): number | null {
  const m = /^\s*(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\s*$/.exec(String(s ?? ''))
  if (!m) return null
  const o = m.slice(1).map(Number)
  if (o.some((x) => x > 255)) return null
  return ((o[0] << 24) | (o[1] << 16) | (o[2] << 8) | o[3]) >>> 0
}
/** « 192.168.10.254/24 » là où seule l'adresse compte (passerelle, DNS, adresse partagée) → 192.168.10.254 ; le reste est rendu tel quel */
export const bareIp = (s: string) => { const m = /^\s*((?:\d{1,3}\.){3}\d{1,3})\s*(?:\/\s*|\s)(\S+)\s*$/.exec(s); return m && ipNum(m[1]) != null && maskBits(m[2]) != null ? m[1] : s }
/** pareil pour une liste ; ses séparateurs restent */
export const bareIps = (s: string) => s.replace(/((?:\d{1,3}\.){3}\d{1,3})\/\d{1,2}(?![\d.])/g, (x) => bareIp(x))
export const ipStr = (n: number) => [24, 16, 8, 0].map((b) => (n >>> b) & 255).join('.')
export const maskOfBits = (b: number) => (b <= 0 ? 0 : (0xffffffff << (32 - b)) >>> 0)
/** « /24 », « 24 » ou « 255.255.255.0 » → 24 */
export function maskBits(s: unknown): number | null {
  const t = String(s ?? '').trim()
  if (!t) return null
  const m = /^\/?\s*(\d{1,2})$/.exec(t)
  if (m) return +m[1] <= 32 ? +m[1] : null
  const n = ipNum(t)
  if (n == null) return null
  let b = 0
  while (b < 32 && (n >>> (31 - b)) & 1) b++
  return maskOfBits(b) === n ? b : null
}
export const netOf = (ip: number, bits: number) => (ip & maskOfBits(bits)) >>> 0
export const bcOf = (ip: number, bits: number) => (netOf(ip, bits) | (~maskOfBits(bits) >>> 0)) >>> 0
export const cidr = (ip: number, bits: number) => ipStr(netOf(ip, bits)) + '/' + bits
