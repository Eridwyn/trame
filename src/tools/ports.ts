/**
 * « Mes ports » : les ports ajoutés à la main dans 🧰 Outils réseau, à côté de la liste fournie (PORTS).
 * Rangés dans le coffre (chiffrés), donc suivis par la synchro et les sauvegardes, fusionnés port par port.
 */
import * as db from '../store/db'
import { uid } from '../model'
import { fold } from '../ui/dom'
import { mergeById, type Dated } from './merge'
import { PORTS } from './reseau'

export interface MyPort extends Dated {
  /** « 8006 » ou une plage « 5000-5010 » */
  port: string
  proto: string; service: string; usage: string
}
export interface PortStore { list: MyPort[] }
export type PortFields = Pick<MyPort, 'port' | 'proto' | 'service' | 'usage'>

export const KEY = 'ports'
export const PROTOS = ['TCP', 'UDP', 'TCP/UDP']

/** « 8006 », « 5000-5010 » (espaces et tiret long acceptés) ; null si ce n'est pas un port. */
export function parsePort(s: string): string | null {
  const m = /^\s*(\d{1,5})(?:\s*[-–]\s*(\d{1,5}))?\s*$/.exec(s)
  if (!m) return null
  const a = +m[1], b = m[2] === undefined ? a : +m[2]
  if (a < 1 || b > 65535 || b < a) return null
  return a === b ? String(a) : `${a}-${b}`
}

/** Synchro et sauvegarde : port par port, la modification la plus récente l'emporte (suppressions comprises). */
export const mergePorts = (mine: PortStore | undefined, theirs: PortStore | undefined): PortStore => ({ list: mergeById(mine?.list ?? [], theirs?.list ?? []) })

const read = async (): Promise<PortStore> => (await db.get<PortStore>('meta', KEY)) ?? { list: [] }

export const loadPorts = async (): Promise<MyPort[]> => (await read()).list.filter((p) => !p.deleted)

// la liste est relue juste avant chaque écriture : la synchro a pu en ranger une plus récente entre-temps
async function put(p: MyPort): Promise<MyPort[]> {
  const s = mergePorts(await read(), { list: [p] })
  await db.put('meta', s, KEY)
  return s.list.filter((x) => !x.deleted)
}

/** Ajoute un port, ou modifie `old`. Rend la liste à jour. */
export const savePort = (f: PortFields, old?: MyPort) =>
  put({ id: old?.id ?? uid(), port: f.port, proto: f.proto, service: f.service, usage: f.usage, updated: Math.max(Date.now(), (old?.updated ?? 0) + 1) })

/** Suppression = marque datée, pour que la synchro la propage au lieu de faire revenir le port. */
export const deletePort = (p: MyPort) =>
  put({ id: p.id, port: p.port, proto: '', service: '', usage: '', updated: Math.max(Date.now(), p.updated + 1), deleted: true })

export interface PortRow extends PortFields { mine?: MyPort }
/** Liste fournie et ports ajoutés, par numéro, filtrés par le texte cherché. */
export function portRows(mine: MyPort[], q = ''): PortRow[] {
  const s = q.trim().toLowerCase()
  const all: PortRow[] = [
    ...PORTS.map(([port, proto, service, usage]) => ({ port: String(port), proto, service, usage })),
    ...mine.map((p) => ({ port: p.port, proto: p.proto, service: p.service, usage: p.usage, mine: p })),
  ]
  return all
    .filter((r) => !s || `${r.port} ${r.proto} ${r.service} ${r.usage}`.toLowerCase().includes(s))
    .sort((a, b) => parseInt(a.port) - parseInt(b.port))
}

/**
 * Réponse directe dans Ctrl+K : « 3389 », « 443/tcp », « port 22 », ou un service (« rdp », « proxmox »).
 * Un numéro doit être exact (ou dans une plage) ; un service, commencer pareil ou contenir le mot. Les siens d'abord.
 */
export function findPorts(mine: MyPort[], text: string, limit = 3): PortRow[] {
  const q = fold(text.trim()).replace(/^ports? +/, '')
  const num = /^:?(\d{1,5})(?:\/(tcp|udp))?$/.exec(q)
  const rank = (r: PortRow): number => {
    if (num) {
      const [a, b = a] = r.port.split('-').map(Number)
      return +num[1] >= a && +num[1] <= b && (!num[2] || fold(r.proto).includes(num[2])) ? 1 : 0
    }
    const name = fold(r.service)
    // « DHCP (serveur) » : le mot entre parenthèses ne suffit pas, « serveur » cherche une note
    const words = name.replace(/\(.*?\)/g, ' ').split(/[\s/]+/)
    if (q.length < 2) return 0
    return name === q || words[0] === q ? 3 : words.includes(q) ? 2 : q.length > 2 && name.startsWith(q) ? 1 : 0
  }
  return portRows(mine).map((r) => ({ r, n: rank(r) })).filter((x) => x.n)
    .sort((a, b) => b.n - a.n || +!!b.r.mine - +!!a.r.mine).slice(0, limit).map((x) => x.r)
}
