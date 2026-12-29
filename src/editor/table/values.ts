/**
 * Ce que Trame comprend du contenu d'une case : nombres, prix, dates, adresses, états, noms de machines.
 * Aucune dépendance à l'éditeur : le même code sert à l'écran, au PDF et à la page partagée.
 */
const DAY = 864e5
const two = (n: number) => String(n).padStart(2, '0')

/** minuscules, sans accents ni espaces autour */
export const fold = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/’/g, "'").replace(/\s+/g, ' ').trim()

// ---------------------------------------------------------------- nombres et prix
/** premier nombre du texte (« 3 600 lumens » → 3600), ou null */
export function num(x: string): number | null {
  const t = x.trim()
  // « 1.150 » ou « 1.150,50 » : le point sépare les milliers
  const k = /^-?[1-9]\d{0,2}(?:\.\d{3})+(?:,\d+)?(?![\d.])/.exec(t)
  if (k) return +k[0].replace(/\./g, '').replace(',', '.')
  const m = /^-?\d[\d\s\u202f\u00a0]*(?:[.,]\d+)?/.exec(t)
  return m ? +m[0].replace(/[\s\u202f\u00a0]/g, '').replace(',', '.') : null
}
const formats = new Map<number, Intl.NumberFormat>()
const number = (n: number, digits: number) => {
  let f = formats.get(digits)
  if (!f) formats.set(digits, f = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: digits, maximumFractionDigits: digits }))
  return f.format(n).replace(/\u202f/g, '\u00a0')
}
/** `digits` : décimales écrites, toutes gardées (0,1952 € le kWh ne devient pas 0,20 €) */
export const eur = (n: number, digits = 0) => `${number(n, digits > 2 ? Math.min(digits, 8) : n % 1 !== 0 ? 2 : 0)}\u00a0€`
export const decimals = (x: string) => /[.,](\d+)\D*$/.exec(x.trim())?.[1].length ?? 0
/** un montant écrit à la française ; « 1,150.00 » ou « 12 14 » se liraient mal : ils restent tels quels */
export const isPrice = (x: string) => /^-?(?:\d+(?:[.,]\d+)?|\d{1,3}(?:[ \u202f\u00a0]\d{3})+(?:[.,]\d+)?|[1-9]\d{0,2}(?:\.\d{3})+(?:,\d+)?)\s*(?:€|eur|euros?)?$/i.test(x.trim())

// ---------------------------------------------------------------- dates (en jours depuis 1970)
const WEEK = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi']
const MONTHS = ['jan', 'fev', 'mar', 'avr', 'mai', 'juin', 'juil', 'aou', 'sep', 'oct', 'nov', 'dec']
export const today = (now = new Date()) => Math.round(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / DAY)
const dayOf = (y: number, m: number, d: number): number | null => {
  if (y < 1000) return null
  const n = Math.round(Date.UTC(y, m - 1, d) / DAY), back = new Date(n * DAY)
  return m >= 1 && m <= 12 && back.getUTCDate() === d && back.getUTCMonth() === m - 1 ? n : null
}
/** 14/01/2027 */
export const writeDate = (n: number) => { const d = new Date(n * DAY); return `${two(d.getUTCDate())}/${two(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}` }
const sayings = new Map<string, Intl.DateTimeFormat>()
export function sayDate(n: number, o: Intl.DateTimeFormatOptions): string {
  const key = JSON.stringify(o)
  let f = sayings.get(key)
  if (!f) sayings.set(key, f = new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', ...o }))
  return f.format(new Date(n * DAY))
}
/** « 85 » → 1985, « 27 » → 2027 : jamais plus de vingt ans d'avance */
const century = (y: number) => (2000 + y > new Date().getFullYear() + 20 ? 1900 + y : 2000 + y)

/** une date COMPLÈTE (avec son année) : elle veut dire la même chose quel que soit le jour où on la lit */
export function fullDate(x: string): number | null {
  const q = fold(x)
  let m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})$/.exec(q)
  if (m) return dayOf(m[3].length < 3 ? century(+m[3]) : +m[3], +m[2], +m[1])
  m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(q)
  if (m) return dayOf(+m[1], +m[2], +m[3])
  m = /^(?:[a-z]+\.? )?(\d{1,2})(?:er)? ([a-z]+)\.? (\d{4})$/.exec(q)
  if (m) { const w = m[2], i = MONTHS.findIndex((k) => w.startsWith(k)); return i < 0 ? null : dayOf(+m[3], i + 1, +m[1]) }
  return null
}
/** ce qu'on vient d'écrire : « vendredi », « demain », « dans 3 jours », « 14/1 », « 14 janvier » */
export function toDate(x: string, now = new Date()): number | null {
  const q = fold(x), t = today(now), whole = fullDate(x)
  if (whole !== null || !q) return whole
  if (/^aujourd'?hui$/.test(q)) return t
  if (q === 'demain') return t + 1
  if (/^apres[- ]demain$/.test(q)) return t + 2
  if (q === 'hier') return t - 1
  let m = /^dans (\d{1,3}) (jour|semaine)s?$/.exec(q)
  if (m) return t + +m[1] * (m[2] === 'jour' ? 1 : 7)
  const j = WEEK.findIndex((d) => q === d || q === d.slice(0, 3) || q === d + ' prochain')
  if (j >= 0) return t + ((j - now.getDay() + 7) % 7 || 7)
  // « 8.10 » ou « 9-11 » : une heure ou un créneau, pas une date
  m = /^(\d{1,2})(?:\/(\d{1,2})|(?:er)? ([a-z]{3,})\.?)$/.exec(q)
  if (!m) return null
  const word = m[3] ?? '', day = +m[1], month = m[2] ? +m[2] : MONTHS.findIndex((k) => word.startsWith(k)) + 1
  const near = dayOf(now.getFullYear(), month, day)
  // sans année : la prochaine fois, sauf si c'est passé depuis peu
  return near !== null && near < t - 60 ? dayOf(now.getFullYear() + 1, month, day) : near
}

// ---------------------------------------------------------------- réseau
export const isIp = (x: string) => /^\d{1,3}(\.\d{1,3}){3}(\/\d{1,2})?$/.test(x.trim())
export const isPort = (x: string) => /^(gi|fa|te|eth?|po|gigabitethernet|fastethernet|tengigabitethernet|ethernet|loopback|vlan)\s?[\d/.]+$/i.test(x.trim())
export type Device = 'pc' | 'server' | 'printer' | 'switch' | 'router' | 'phone' | 'ap' | 'camera'
const DEVICES: [Device, RegExp][] = [
  ['pc', /^(pc|poste|pt|portable|w1[01])/i], ['server', /^(srv|serv|nas|dc)/i], ['printer', /^(imp|prn)/i], ['switch', /^sw/i],
  ['router', /^(rtr|r\d)/i], ['phone', /^tel/i], ['ap', /^(ap|borne)/i], ['camera', /^cam/i],
]
/** « SRV-FIC01 » → server ; null si ce n'est pas un nom de machine */
export function device(name: string): Device | null {
  const n = name.trim()
  if (n.length > 40 || !/^([a-z]+\d*[-_ ]?[\w-]*\d|[a-z]+-[\w-]+)$/i.test(n)) return null
  return DEVICES.find(([, re]) => re.test(n))?.[0] ?? null
}

// ---------------------------------------------------------------- états, cases à cocher
export type Mood = 'ok' | 'go' | 'ko' | 'wait' | ''
export function mood(v: string): Mood {
  const q = fold(v)
  if (/^(fait|termine|livre|valide|ok|up|actif|en service|paye|recu|connected)(e?s?)\b/.test(q)) return 'ok'
  if (/^(en cours|en attente|commence|en preparation)\b/.test(q)) return 'go'
  if (/^(administratively down|down|notconnect|err-disabled|en panne|panne|hs|a remplacer|bloque|refuse|annule|perdu)(e?s?)\b/.test(q)) return 'ko'
  if (/^(a faire|a commander|a prevoir|a venir|prevu|planifie|nouveau)(e?s?)\b/.test(q)) return 'wait'
  return ''
}
export const isTick = (x: string) => /^(x|✓|✔|☑|oui|ok)$/i.test(x.trim())
export const isUntick = (x: string) => /^(non|no|-|☐)?$/i.test(x.trim())
export const initials = (v: string) => v.trim().split(/[\s-]+/).map((w) => w[0] ?? '').join('').slice(0, 2).toUpperCase()
/** même nom → même couleur, partout */
export function hue(v: string, count: number): number { let n = 0; for (const c of fold(v)) n = (n * 31 + c.charCodeAt(0)) % 997; return n % count }

// ---------------------------------------------------------------- suites
interface Part { kind: 'ip' | 'date' | 'n'; n: number; pre: string; suf: string; pad: number; mask: number; bare: boolean }
export const ipNumber = (s: string) => s.split('.').reduce((a, b) => a * 256 + +b, 0)
export const ipText = (n: number) => [24, 16, 8, 0].map((k) => Math.floor(n / 2 ** k) % 256).join('.')
export function readPart(s: string): Part | null {
  let m = /^((?:\d{1,3}\.){3}\d{1,3})(\/(\d{1,2}))?$/.exec(s)
  if (m && m[1].split('.').every((x) => +x < 256) && +(m[3] ?? 0) <= 32) return { kind: 'ip', n: ipNumber(m[1]), pre: '', suf: m[2] ?? '', pad: 0, mask: m[3] == null ? 24 : +m[3], bare: m[3] == null }
  const d = /^\d{2}\/\d{2}\/\d{4}$/.test(s) ? fullDate(s) : null
  if (d !== null) return { kind: 'date', n: d, pre: '', suf: '', pad: 0, mask: 0, bare: false }
  m = /^([\s\S]*?)(\d{1,12})(\D*)$/.exec(s)
  return m ? { kind: 'n', n: +m[2], pre: m[1], suf: m[3], pad: m[2][0] === '0' ? m[2].length : 0, mask: 0, bare: false } : null
}
/** la suite d'une liste : `at(k)` = la k-ième valeur après la dernière (null : hors du réseau) ; `same` : simple répétition */
export interface Series { same: boolean; at(k: number, back?: boolean): string | null }
export function series(list: string[], title = ''): Series {
  const parts = list.map((x) => readPart(x.trim())), first = parts[0], last = parts.at(-1)
  const repeat: Series = { same: true, at: (k) => list[k % list.length] }
  if (!first || !last || parts.some((p) => !p || p.kind !== first.kind || p.pre !== first.pre || p.suf !== first.suf)) return repeat
  // un prix ou une mesure seule (« 12,50 € ») se recopie : « 12,51 € » n'aurait pas de sens
  if (list.length === 1 && first.kind === 'n' && (/€/.test(first.suf) || /\d[.,]$/.test(first.pre))) return repeat
  let step = 1
  const size = 2 ** (32 - first.mask)
  // réseau entier (192.168.10.0/24) : la suite est le réseau suivant ; adresse d'une machine : la machine suivante
  const nets = first.kind === 'ip' && !first.bare && first.mask < 31 && parts.every((p) => p!.n % size === 0)
  if (parts.length > 1) {
    step = parts[1]!.n - first.n
    if (!step || parts.some((p, i) => i > 0 && p!.n - parts[i - 1]!.n !== step)) return repeat
  } else if (nets) step = size
  else if (first.kind === 'n' && first.n && first.n % 10 === 0 && /vlan/i.test(title + first.pre)) step = 10
  return {
    same: false,
    at: (k, back = false) => {
      const n = last.n + step * (k + 1) * (back ? -1 : 1)
      if (first.kind === 'ip') {
        const base = Math.floor(last.n / size) * size
        if (!nets && first.mask < 31 && (n <= base || n >= base + size - 1)) return null
        return n < 0 || n >= 2 ** 32 ? null : ipText(n) + last.suf
      }
      if (first.kind === 'date') return writeDate(n)
      return n < 0 ? null : last.pre + String(n).padStart(last.pad, '0') + last.suf
    },
  }
}

// ---------------------------------------------------------------- tri
const words = new Intl.Collator('fr', { numeric: true, sensitivity: 'base' })
/** ordre naturel : adresses par valeur, dates par jour, prix par montant, noms avec leurs numéros (PC2 avant PC10) */
export function compare(a: string, b: string, byNumber = false): number {
  if (byNumber) { const x = num(a), y = num(b); if (x !== null && y !== null) return x - y }
  const p = readPart(a.trim()), q = readPart(b.trim())
  if (p?.kind === 'ip' && q?.kind === 'ip') return p.n - q.n || words.compare(a, b)
  const d = fullDate(a), e = fullDate(b)
  if (d !== null && e !== null) return d - e
  return words.compare(a, b)
}
