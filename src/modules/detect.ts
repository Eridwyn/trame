/**
 * Bloc de code → commande à variables : repère dans un texte ce qui change d'une fois à l'autre
 * (adresses IP, masques, passerelle, DNS, interfaces, VLAN, noms d'hôte, ports) et fabrique le modèle
 * avec des {variables} à la place.
 *
 * Chaque trouvaille est un ENDROIT précis du texte (pas une valeur remplacée partout) : le « 20 » d'un
 * « access vlan 20 » devient {vlan}, mais pas le « 20 » d'un « timeout 20 ».
 * Les accolades déjà présentes (PowerShell, JSON…) sont doublées pour rester telles quelles.
 */
export type Kind = 'ip' | 'masque' | 'wildcard' | 'passerelle' | 'dns' | 'interface' | 'vlan' | 'hôte' | 'port'

export interface Span { start: number; end: number }
export interface Candidate {
  /** texte trouvé (identique pour tous ses endroits) */
  value: string
  kind: Kind
  /** nom de variable proposé (ip, ip2, masque…) */
  name: string
  spans: Span[]
}

const OCT = '(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)'
const IPV4 = new RegExp(`(?<![\\w.])${OCT}(?:\\.${OCT}){3}(?![\\w.]|\\.\\d)`, 'g')
const IFACE = /(?<![\w/.-])(?:(?:TenGigabitEthernet|GigabitEthernet|FastEthernet|Ethernet|Serial|Port-channel|Loopback|Tunnel|Te|Gi|Fa|Eth|Et|Se|Po|Lo)\s?\d+(?:\/\d+){0,2}(?:\.\d+)?|(?:eth|ens|eno|enp\d+s|wlan|wlp\d+s)\d+)(?![\w/-])/gi
const VLAN = /\bvlan\s+(\d{1,4})\b(?![.,-]\d)/gi
const HOST = /\b(?:hostname|Rename-Computer\s+(?:-NewName\s+)?|-ComputerName|-NewName|ping(?:\s+-[a-z]+(?:\s+\d+)?)*|nslookup|Test-Connection(?:\s+-ComputerName)?|Enter-PSSession(?:\s+-ComputerName)?|ssh\s+(?:[\w.-]+@)?)\s*([A-Za-z][\w-]{1,62}(?:\.[A-Za-z][\w-]*)*)\b/g
const PORT = /(?:(?<!\w)(?:port|-Port|--dport|--sport|eq|LocalPort|RemotePort)[\s=]+)(\d{1,5})\b/g

/** Masque de sous-réseau valide (1 puis 0 contigus) : « 255.255.255.0 ». */
export function isMask(ip: string): boolean {
  const n = ip.split('.').reduce((a, o) => (a << 8) + Number(o), 0) >>> 0
  if (n === 0) return false
  const inv = ~n >>> 0
  return (inv & (inv + 1)) === 0 && ip.startsWith('255.')
}
/** Masque inverse (ACL, OSPF) : « 0.0.0.255 ». */
export function isWildcard(ip: string): boolean {
  if (!ip.startsWith('0.')) return false
  const n = ip.split('.').reduce((a, o) => (a << 8) + Number(o), 0) >>> 0
  return n !== 0 && (n & (n + 1)) === 0
}

/** Taille de texte examinée et nombre d'endroits au plus (un énorme bloc ne fige pas l'appli). */
export const MAX_SCAN = 50_000
export const MAX_FOUND = 400
/** Contexte regardé autour d'une adresse (même ligne, au plus WIN caractères de chaque côté). */
const WIN = 200

function lineAt(text: string, i: number) {
  const a = Math.max(text.lastIndexOf('\n', i - 1) + 1, i - WIN)
  const n = text.indexOf('\n', i)
  const b = Math.min(n < 0 ? text.length : n, i + WIN)
  return text.slice(a, b)
}

/** Ce qui précède sur la même ligne. */
function before(text: string, i: number) {
  const a = Math.max(text.lastIndexOf('\n', i - 1) + 1, i - WIN)
  return text.slice(a, i)
}

function ipKind(text: string, s: number, value: string, prevIsIp: boolean): Kind {
  if (isMask(value)) return 'masque'
  if (isWildcard(value)) return 'wildcard'
  const b = before(text, s).toLowerCase()
  const line = lineAt(text, s).toLowerCase()
  // « ip route 0.0.0.0 0.0.0.0 … » : le 0.0.0.0 qui suit une adresse est son masque (/0), pas la même variable
  // que le réseau (audit 0.3.0, M8) ; dans une ACL ou un « network » OSPF, c'est un masque inverse
  if (value === '0.0.0.0' && prevIsIp) return /\b(access-list|permit|deny|network|wildcard)\b/.test(line) ? 'wildcard' : 'masque'
  if (/(gateway|passerelle|default-router|defaultgateway|ip route 0\.0\.0\.0 0\.0\.0\.0\s*$|via\s*$|gw\s*$)/.test(b)) return 'passerelle'
  if (/(dns|name-server|nameserver|serveraddresses)/.test(line) && !prevIsIp) return 'dns'
  if (/(dns|name-server|nameserver|serveraddresses)/.test(b)) return 'dns'
  return 'ip'
}

/** Trouve les candidats d'un texte de code ; les endroits ne se chevauchent jamais. */
export function detect(full: string): Candidate[] {
  const text = full.length > MAX_SCAN ? full.slice(0, MAX_SCAN) : full
  const found: { start: number; end: number; value: string; kind: Kind }[] = []
  const taken = (s: number, e: number) => found.some((f) => s < f.end && e > f.start)
  const add = (start: number, end: number, kind: Kind) => { if (found.length < MAX_FOUND && end > start && !taken(start, end)) found.push({ start, end, value: text.slice(start, end), kind }) }

  for (const m of text.matchAll(IFACE)) add(m.index!, m.index! + m[0].length, 'interface')
  let lastIpEnd = -10
  for (const m of text.matchAll(IPV4)) {
    const s = m.index!, e = s + m[0].length
    if (found.length >= MAX_FOUND) break
    const gap = s - lastIpEnd <= WIN ? text.slice(Math.max(lastIpEnd, 0), s) : 'x'
    const prevIsIp = /^\s+$/.test(gap) || gap === ','
    add(s, e, ipKind(text, s, m[0], prevIsIp))
    lastIpEnd = e
  }
  for (const m of text.matchAll(VLAN)) { const s = m.index! + m[0].lastIndexOf(m[1]); add(s, s + m[1].length, 'vlan') }
  for (const m of text.matchAll(HOST)) {
    const v = m[1]
    if (/^(?:on|off|no|yes|-?\d+|localhost)$/i.test(v)) continue
    const s = m.index! + m[0].lastIndexOf(v); add(s, s + v.length, 'hôte')
  }
  for (const m of text.matchAll(PORT)) { const s = m.index! + m[0].lastIndexOf(m[1]); if (Number(m[1]) <= 65535) add(s, s + m[1].length, 'port') }

  // regroupement par (type, valeur) : une même IP à trois endroits = une seule variable
  const groups = new Map<string, Candidate>()
  for (const f of found.sort((a, b) => a.start - b.start)) {
    const key = f.kind + '\u0000' + (f.kind === 'interface' || f.kind === 'hôte' ? f.value.toLowerCase() : f.value)
    const g = groups.get(key)
    if (g) g.spans.push({ start: f.start, end: f.end })
    else groups.set(key, { value: f.value, kind: f.kind, name: '', spans: [{ start: f.start, end: f.end }] })
  }
  const list = [...groups.values()]
  const count = new Map<string, number>()
  for (const c of list) {
    const k = (count.get(c.kind) ?? 0) + 1
    count.set(c.kind, k)
    c.name = k === 1 ? c.kind : c.kind + k
  }
  return list
}

/** Double les accolades d'un morceau de texte (elles restent telles quelles dans la commande). */
const esc = (s: string) => s.replace(/\{/g, '{{').replace(/\}/g, '}}')

/** Nom de variable acceptable (lettres, chiffres, _ . - et espaces, commence par une lettre). */
export function validName(n: string): boolean {
  return /^[A-Za-zÀ-ÿ_][\wÀ-ÿ .-]*$/.test(n.trim()) && n.trim().length <= 40
}

/**
 * Le modèle de commande : les candidats choisis deviennent {nom=valeur d'origine} la première fois,
 * puis {nom} (la valeur d'origine reste proposée par défaut).
 */
/**
 * `escape` : accolades du texte doublées ({{ }}), comme le veut une commande de 🧩. Sans : forme « note »
 * (bloc de code à ▶ Générer, où ${HOME} et {{ x }} restent tels quels).
 */
export function toTemplate(text: string, chosen: Candidate[], withDefaults = true, escape = true): string {
  const keep = escape ? esc : (x: string) => x
  const marks = chosen.flatMap((c) => c.spans.map((s) => ({ ...s, c }))).sort((a, b) => a.start - b.start)
  let out = ''
  let at = 0
  const seen = new Set<string>()
  for (const m of marks) {
    if (m.start < at) continue
    out += keep(text.slice(at, m.start))
    const name = m.c.name.trim()
    const first = !seen.has(name)
    seen.add(name)
    out += first && withDefaults ? `{${name}=${m.c.value.replace(/[{}|]/g, '')}}` : `{${name}}`
    at = m.end
  }
  return out + keep(text.slice(at))
}
