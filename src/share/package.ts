/**
 * Paquet de partage chiffré (.trame) : des notes, avec leurs images, dessins et liens,
 * à ouvrir dans un autre Trame avec un mot de passe choisi pour l'occasion.
 * C'est un .zip : « partage.json » (format + réglages du mot de passe, rien d'autre en clair),
 * « contenu » (notes) et « a/<n> » (un fichier joint chacun), tous chiffrés (AES-256-GCM, Argon2id).
 */
import * as K from '../crypto/keys'
import * as envelope from '../crypto/envelope'
import { encode, decode } from '../crypto/codec'
import { fromUtf8, utf8 } from '../crypto/bytes'
import { writeZip, readZip } from '../store/zip'
import * as db from '../store/db'
import { prepare, type Asset } from '../store/assets'
import { uid } from '../model'
import type { Note } from '../model'

const FORMAT = 'trame-partage'
const REF = /asset:([0-9a-f]{40})/g

interface Head { format: typeof FORMAT; v: 1; kdf: K.Kdf; created: number }
export interface Shared { title: string; notes: Note[]; folders: string[]; assets: Asset[] }

/** Identifiants des fichiers joints utilisés par ces notes (images, PDF, et images rangées à part des dessins). */
export function assetIds(notes: Note[]): string[] {
  const s = new Set<string>()
  for (const m of JSON.stringify(notes.map((n) => n.doc)).matchAll(REF)) s.add(m[1])
  return [...s]
}

export async function makePackage(notes: Note[], title: string, password: string, kdfParams = K.KDF_DEFAULT, load: (id: string) => Promise<Asset | undefined> = (id) => db.get<Asset>('assets', id)): Promise<{ blob: Blob; missing: number }> {
  const kdf: K.Kdf = { alg: 'argon2id', salt: K.newSalt(), ...kdfParams }
  const key = await K.passwordKey(password, kdf)
  const head: Head = { format: FORMAT, v: 1, kdf, created: Date.now() }
  const folders = [...new Set(notes.map((n) => n.folder))]
  const files = [
    { name: 'partage.json', data: utf8.encode(JSON.stringify(head)) },
    { name: 'contenu', data: await envelope.seal(key, encode({ s: 'partage', k: '', v: { title, notes, folders } })) },
  ]
  let i = 0, missing = 0
  for (const id of assetIds(notes)) {
    const a = await load(id)
    if (!a) { missing++; continue }
    files.push({ name: `a/${i++}`, data: await envelope.seal(key, encode({ s: 'a', k: a.id, v: a })) })
  }
  return { blob: writeZip(files), missing }
}

/** Est-ce un paquet de partage Trame ? (sans mot de passe) */
export function isPackage(bytes: ArrayBuffer): boolean {
  try { return readHead(readZip(bytes)) !== null } catch { return false }
}

function readHead(files: { name: string; data: Uint8Array }[]): Head | null {
  const f = files.find((x) => x.name === 'partage.json')
  if (!f) return null
  try { const h = JSON.parse(fromUtf8(f.data)) as Head; return h.format === FORMAT ? h : null } catch { return null }
}

/** Ouvre un paquet. Rend 'bad-password' si le mot de passe ne va pas. Un fichier joint abîmé est ignoré (compté). */
export async function readPackage(bytes: ArrayBuffer, password: string): Promise<(Shared & { rejected: number }) | 'bad-password'> {
  const files = readZip(bytes)
  const head = readHead(files)
  if (!head) throw new Error('Ce fichier n’est pas un partage Trame')
  const key = await K.passwordKey(password, head.kdf)
  const main = files.find((f) => f.name === 'contenu')
  if (!main) throw new Error('Partage incomplet')
  let r
  try { r = decode(await envelope.open(key, main.data)) } catch { return 'bad-password' }
  if (r.s !== 'partage') throw new Error('Partage illisible')
  const v = r.v as Omit<Shared, 'assets'>
  const assets: Asset[] = []
  let rejected = 0
  for (const f of files) {
    if (!f.name.startsWith('a/')) continue
    try {
      const a = decode(await envelope.open(key, f.data))
      const asset = a.v as Asset
      // l'identifiant d'un fichier est son empreinte : on la recalcule (un fichier ne peut pas en remplacer un autre)
      if (a.s !== 'a' || a.k !== asset.id || (await prepare(asset.type, asset.data)).id !== asset.id) throw new Error()
      assets.push(asset)
    } catch { rejected++ }
  }
  return { title: v.title, notes: v.notes, folders: v.folders, assets, rejected }
}

/** Nouveaux identifiants pour des notes reçues (liens [[ ]] entre elles mis à jour) : rien d'existant n'est touché. */
export function withNewIds(notes: Note[]): Note[] {
  const map = new Map(notes.map((n) => [n.id, uid()]))
  const walk = (x: unknown): unknown => {
    if (Array.isArray(x)) return x.map(walk)
    if (!x || typeof x !== 'object') return x
    const o = x as { type?: string; attrs?: { id?: string } }
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(o)) out[k] = walk(v)
    if (o.type === 'noteLink' && o.attrs?.id && map.has(o.attrs.id)) out.attrs = { ...(out.attrs as object), id: map.get(o.attrs.id) }
    return out
  }
  return notes.map((n) => ({ ...n, id: map.get(n.id)!, doc: walk(n.doc) as Note['doc'] }))
}
