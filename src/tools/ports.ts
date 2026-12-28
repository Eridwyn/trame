/**
 * « Mes ports » : les ports ajoutés à la main dans 🧰 Outils réseau, à côté de la liste fournie (PORTS).
 * Rangés dans le coffre (chiffrés), donc suivis par la synchro et les sauvegardes, fusionnés port par port.
 */
import * as db from '../store/db'
import { uid } from '../model'
import { PORTS } from './reseau'

export interface MyPort {
  id: string
  /** « 8006 » ou une plage « 5000-5010 » */
  port: string
  proto: string; service: string; usage: string
  updated: number; deleted?: boolean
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
export function mergePorts(mine: PortStore | undefined, theirs: PortStore | undefined): PortStore {
  const m = new Map<string, MyPort>()
  for (const p of [...(mine?.list ?? []), ...(theirs?.list ?? [])]) {
    const o = m.get(p.id)
    // même heure des deux côtés : choix identique sur chaque appareil, sinon ils se renverraient la liste sans fin
    if (!o || p.updated > o.updated || (p.updated === o.updated && JSON.stringify(p) > JSON.stringify(o))) m.set(p.id, p)
  }
  return { list: [...m.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)) }
}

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
