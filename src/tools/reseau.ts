/**
 * Outils réseau (repris de l'ancien carnet, en TypeScript) : calcul IP, découpage, VLSM, mémo.
 * Fonctions pures : testées dans tests/reseau.test.ts.
 */
export const ip2i = (s: string) => s.split('.').reduce((a, o) => a * 256 + +o, 0) >>> 0
export const i2ip = (n: number) => [24, 16, 8, 0].map((b) => (n >>> b) & 255).join('.')
export const validIp = (s: string) => /^(\d{1,3}\.){3}\d{1,3}$/.test(s) && s.split('.').every((o) => +o <= 255)
export const maskOf = (p: number) => (p === 0 ? 0 : (0xffffffff << (32 - p)) >>> 0)

export function prefixOfMask(m: string): number | null {
  if (!validIp(m)) return null
  const b = ip2i(m).toString(2).padStart(32, '0')
  return /^1*0*$/.test(b) ? (b.indexOf('0') < 0 ? 32 : b.indexOf('0')) : null
}
export function ipClass(n: number) { const o = n >>> 24; return o < 128 ? 'A' : o < 192 ? 'B' : o < 224 ? 'C' : o < 240 ? 'D (multicast)' : 'E (réservée)' }
export function ipType(n: number) {
  const o = n >>> 24, o2 = (n >>> 16) & 255
  if (o === 10 || (o === 172 && o2 >= 16 && o2 <= 31) || (o === 192 && o2 === 168)) return 'Privée (RFC 1918)'
  if (o === 127) return 'Bouclage (loopback)'
  if (o === 169 && o2 === 254) return 'APIPA — pas de réponse DHCP !'
  if (o === 100 && o2 >= 64 && o2 <= 127) return 'CGNAT (100.64.0.0/10)'
  if (o >= 224 && o <= 239) return 'Multicast'
  if (o >= 240) return 'Réservée'
  if (o === 0) return 'Spéciale (0.0.0.0/8)'
  return 'Publique'
}
export const binTxt = (n: number) => n.toString(2).padStart(32, '0').match(/.{8}/g)!.join('.')

export interface Net { m: number; net: number; bc: number; hosts: number; first: number; last: number; wild: number }
export function calcNet(ipN: number, p: number): Net {
  const m = maskOf(p), net = (ipN & m) >>> 0, bc = (net | (~m >>> 0)) >>> 0
  const hosts = p === 32 ? 1 : p === 31 ? 2 : 2 ** (32 - p) - 2
  return { m, net, bc, hosts, first: p >= 31 ? net : net + 1, last: p >= 31 ? bc : bc - 1, wild: ~m >>> 0 }
}

export type Parsed = { ipN: number; p: number; note: string } | { err: string }
export function parseIp(s: string): Parsed {
  s = s.trim().replace(/\s+/g, ' ')
  if (s.includes(':')) return { err: 'C’est une adresse IPv6 : elle se calcule dans l’onglet « IPv6 » des Outils réseau.' }
  const m = s.match(/^([\d.]+)\s*(?:\/\s*(\d{1,2})|\s([\d.]+))?$/)
  if (!m || !validIp(m[1])) return { err: 'Adresse IP invalide.' }
  const ipN = ip2i(m[1])
  let p: number, note = ''
  if (m[2] !== undefined) { p = +m[2]; if (p > 32) return { err: 'Le préfixe doit être entre /0 et /32.' } }
  else if (m[3]) { const q = prefixOfMask(m[3]); if (q === null) return { err: 'Masque invalide (les 1 doivent être contigus).' }; p = q }
  else { const o = ipN >>> 24; p = o < 128 ? 8 : o < 192 ? 16 : 24; note = `Pas de masque indiqué : masque par défaut de la classe (/${p}).` }
  return { ipN, p, note }
}

export interface SubnetRow { n: number; name?: string; need?: number; net: string; prefix: number; mask: string; first: string; last: string; bc: string; hosts: number }

/** Découpage en parts égales : count sous-réseaux, ou hôtes minimum par sous-réseau. */
export function splitEqual(netN: number, p: number, n: number, mode: 's' | 'h'): { np: number; count: number; rows: SubnetRow[] } | { err: string } {
  n = Math.max(1, Math.floor(n) || 1)
  const np = mode === 's' ? p + Math.ceil(Math.log2(n)) : 32 - Math.ceil(Math.log2(n + 2))
  if (np < p) return { err: `Impossible : le réseau /${p} n'a que ${calcNet(netN, p).hosts} hôtes.` }
  if (np > 30) return { err: `Impossible : il faudrait un /${np} (trop petit pour des hôtes).` }
  const count = 2 ** (np - p), size = 2 ** (32 - np), rows: SubnetRow[] = []
  for (let i = 0; i < Math.min(count, 256); i++) rows.push(row(i + 1, (netN + i * size) >>> 0, np))
  return { np, count, rows }
}

function row(n: number, net: number, np: number, extra: Partial<SubnetRow> = {}): SubnetRow {
  const c = calcNet(net, np)
  return { n, net: `${i2ip(c.net)}/${np}`, prefix: np, mask: i2ip(c.m), first: i2ip(c.first), last: i2ip(c.last), bc: i2ip(c.bc), hosts: c.hosts, ...extra }
}

/**
 * VLSM : un sous-réseau par besoin (nom + nombre d'hôtes), du plus grand au plus petit, sans chevauchement.
 * Les besoins s'écrivent « Admin 50, Compta 20, WAN 2 » (ou un par ligne).
 */
export function vlsm(netN: number, p: number, needs: { name: string; hosts: number }[]): { rows: SubnetRow[]; used: number; free: number } | { err: string } {
  if (!needs.length) return { err: 'Indique au moins un besoin, ex : « Admin 50, Compta 20 ».' }
  const base = calcNet(netN, p)
  const sorted = needs.map((x, i) => ({ ...x, i })).sort((a, b) => b.hosts - a.hosts || a.i - b.i)
  let cur = base.net
  const end = base.bc + 1
  const rows: SubnetRow[] = []
  for (const nd of sorted) {
    const np = nd.hosts <= 2 ? 30 : 32 - Math.ceil(Math.log2(nd.hosts + 2))
    if (np < p) return { err: `« ${nd.name} » (${nd.hosts} hôtes) ne tient pas dans un /${p}.` }
    const size = 2 ** (32 - np)
    cur = Math.ceil(cur / size) * size // alignement
    if (cur + size > end) return { err: `Plus de place pour « ${nd.name} » (${nd.hosts} hôtes) : le /${p} est trop petit pour tous les besoins.` }
    rows.push(row(rows.length + 1, cur >>> 0, np, { name: nd.name, need: nd.hosts }))
    cur += size
  }
  const total = end - base.net
  return { rows, used: cur - base.net, free: total - (cur - base.net) }
}

export function parseNeeds(s: string): { name: string; hosts: number }[] {
  return s.split(/[,;\n]+/).map((x) => x.trim()).filter(Boolean).map((x, i) => {
    const m = /^(.*?)[\s:=]*(\d+)\s*(?:h(?:ôtes?|otes?)?)?$/i.exec(x)
    return m ? { name: m[1].trim() || `Réseau ${i + 1}`, hosts: +m[2] } : null
  }).filter((x): x is { name: string; hosts: number } => !!x && x.hosts > 0)
}

export const PORTS: [number, string, string, string][] = [[20,'TCP','FTP (données)','Transfert de fichiers'],[21,'TCP','FTP (contrôle)','Transfert de fichiers'],[22,'TCP','SSH / SFTP / SCP','Accès distant sécurisé'],
[23,'TCP','Telnet','Accès distant NON chiffré'],[25,'TCP','SMTP','Envoi de mails entre serveurs'],[53,'UDP/TCP','DNS','Résolution de noms'],
[67,'UDP','DHCP (serveur)','Attribution d\'adresses IP'],[68,'UDP','DHCP (client)','Attribution d\'adresses IP'],[69,'UDP','TFTP','Transfert simple (boot PXE, config Cisco)'],
[80,'TCP','HTTP','Web non chiffré'],[88,'TCP/UDP','Kerberos','Authentification Active Directory'],[110,'TCP','POP3','Réception de mails'],
[123,'UDP','NTP','Synchronisation de l\'heure'],[135,'TCP','RPC','Appels de procédure Windows'],[137,'UDP','NetBIOS (noms)','Partages Windows (ancien)'],[139,'TCP','NetBIOS (session)','Partages Windows (ancien)'],
[143,'TCP','IMAP','Réception de mails'],[161,'UDP','SNMP','Supervision'],[162,'UDP','SNMP Trap','Alertes de supervision'],
[389,'TCP/UDP','LDAP','Annuaire (Active Directory)'],[443,'TCP','HTTPS','Web chiffré (TLS)'],[445,'TCP','SMB','Partages de fichiers Windows'],
[465,'TCP','SMTPS','Envoi de mails chiffré'],[500,'UDP','IKE (IPsec)','VPN IPsec'],[514,'UDP','Syslog','Centralisation des journaux'],
[587,'TCP','SMTP (submission)','Envoi de mails par un client'],[636,'TCP','LDAPS','Annuaire chiffré'],[993,'TCP','IMAPS','IMAP chiffré'],
[995,'TCP','POP3S','POP3 chiffré'],[1194,'UDP','OpenVPN','VPN'],[1433,'TCP','MS SQL Server','Base de données'],[1723,'TCP','PPTP','VPN (obsolète)'],
[1812,'UDP','RADIUS (auth)','Authentification Wi-Fi 802.1X / VPN'],[1813,'UDP','RADIUS (accounting)','Traçabilité'],[3268,'TCP','Catalogue global','Recherche AD multi-domaines'],
[3306,'TCP','MySQL / MariaDB','Base de données'],[3389,'TCP','RDP','Bureau à distance Windows'],[4500,'UDP','IPsec NAT-T','VPN IPsec derrière NAT'],
[5060,'UDP/TCP','SIP','Téléphonie IP'],[5900,'TCP','VNC','Prise en main à distance'],[5985,'TCP','WinRM (HTTP)','PowerShell à distance'],[5986,'TCP','WinRM (HTTPS)','PowerShell à distance chiffré'],
[8080,'TCP','HTTP alternatif','Proxy / applis web'],[9100,'TCP','Impression RAW','Imprimantes réseau'],[10050,'TCP','Zabbix agent','Supervision'],[51820,'UDP','WireGuard','VPN']]

export const OSI: [number, string, string, string, string, string][] = [[7,'Application','Application','Données','HTTP(S), DNS, DHCP, FTP, SMTP, SSH, SNMP, LDAP','Proxy, pare-feu applicatif'],
[6,'Présentation','Application','Données','TLS/SSL (chiffrement), encodage, compression','—'],
[5,'Session','Application','Données','RPC, NetBIOS, ouverture/fermeture de sessions','—'],
[4,'Transport','Transport','Segment (TCP) / Datagramme (UDP)','TCP, UDP — ports','Pare-feu (filtrage par port)'],
[3,'Réseau','Internet','Paquet','IPv4, IPv6, ICMP, OSPF, RIP, IPsec — adresse IP','Routeur, switch niveau 3'],
[2,'Liaison de données','Accès réseau','Trame','Ethernet, 802.1Q (VLAN), 802.11 (Wi-Fi), STP, ARP — adresse MAC','Switch, point d\'accès, carte réseau'],
[1,'Physique','Accès réseau','Bit','Câble RJ45, fibre, ondes radio','Câbles, hub, répéteur']]
