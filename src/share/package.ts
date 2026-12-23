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
import { writeZip, readZip, ZipReader } from '../store/zip'
import * as db from '../store/db'
import { prepare, type Asset } from '../store/assets'
import { uid } from '../model'
import type { Note, Version } from '../model'
import type { JSONContent } from '@tiptap/core'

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

/** Est-ce un paquet de partage Trame ? Sans mot de passe, et sans lire tout le fichier (il peut être énorme). */
export async function isPackage(file: Blob): Promise<boolean> {
  try {
    const data = await (await ZipReader.open(file)).get('partage.json')
    return !!data && readHead([{ name: 'partage.json', data }]) !== null
  } catch { return false }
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
  // réglages Argon2 choisis par l'expéditeur : bornes plus basses que pour notre propre coffre
  if (!K.kdfOk(head.kdf, K.KDF_RECU)) throw new Error('Partage refusé : réglages de chiffrement démesurés')
  const key = await K.passwordKey(password, head.kdf, K.KDF_RECU)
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
  if (!Array.isArray(v.notes)) throw new Error('Partage illisible')
  // identifiants sûrs, et aucune image chargée depuis Internet à l'ouverture (pisteur de l'expéditeur)
  // repères d'import de l'expéditeur (chemins de son disque) : jamais repris, même d'un paquet d'avant ce correctif ;
  // un origin / parts / imported fabriqué ferait sauter ou planter les imports de dossier du destinataire
  const notes = safeIds(v.notes).notes.map(({ origin: _o, parts: _p, imported: _i, ...n }) => ({ ...n, doc: webImagesToLinks(n.doc) }) as Note)
  return { title: String(v.title ?? ''), notes, folders: Array.isArray(v.folders) ? v.folders.map(String) : [], assets, rejected }
}

/** Identifiant de note acceptable dans un contenu reçu (il finit dans des attributs, des clés, le module de dessin…). */
export const ID_OK = /^[\w-]{1,64}$/

/**
 * Notes reçues (partage, sauvegarde) dont l'identifiant n'a pas la forme attendue : renommées (toujours de la même
 * façon, pour qu'une deuxième restauration retrouve la note), liens [[ ]] et historique suivis. Marche par
 * paquets : un identifiant est renommé pareil d'un paquet à l'autre.
 */
export class SafeIds {
  private map = new Map<unknown, string>()
  get renamed() { return this.map.size }
  private fix(id: unknown): string {
    if (typeof id === 'string' && ID_OK.test(id)) return id
    let out = this.map.get(id)
    if (!out) { out = (typeof id === 'string' ? id.replace(/[^\w-]/g, '_').slice(0, 64) : '') || uid(); this.map.set(id, out) }
    return out
  }
  /** Liens [[ ]] vers un identifiant renommé. Un document sans rien à changer est rendu tel quel. */
  private links<T>(x: T): T {
    if (Array.isArray(x)) {
      let out: unknown[] | null = null
      x.forEach((c, i) => { const y = this.links(c); if (y !== c) (out ??= [...x])[i] = y })
      return (out ?? x) as T
    }
    if (!x || typeof x !== 'object') return x
    const o = x as { type?: string; attrs?: { id?: unknown }; content?: unknown }
    if (o.type === 'noteLink' && o.attrs?.id != null && !(typeof o.attrs.id === 'string' && ID_OK.test(o.attrs.id))) return { ...o, attrs: { ...o.attrs, id: this.fix(o.attrs.id) } } as T
    const content = this.links(o.content)
    return content === o.content ? x : ({ ...o, content } as T)
  }
  notes(list: Note[]): Note[] { return list.map((n) => ({ ...n, id: this.fix(n.id), doc: this.links(n.doc) })) }
  versions(list: Version[]): Version[] { return list.map((v) => ({ ...v, noteId: this.fix(v.noteId), doc: this.links(v.doc) })) }
}
export function safeIds(notes: Note[], versions: Version[] = []): { notes: Note[]; versions: Version[]; renamed: number } {
  const s = new SafeIds()
  return { notes: s.notes(notes), versions: s.versions(versions), get renamed() { return s.renamed } }
}

const WEB = /^\s*https?:/i
const fileName = (u: string) => { try { return decodeURIComponent(new URL(u).pathname.split('/').pop() || '') || u } catch { return u } }
const linkPara = (src: string, label: string): JSONContent =>
  ({ type: 'paragraph', content: [{ type: 'text', text: `🖼 ${label} : ${fileName(src)}`, marks: [{ type: 'link', attrs: { href: src } }] }] })

/**
 * Comme le clipper : une image (ou vidéo, dessin) d'un contenu reçu qui viendrait d'Internet devient un lien.
 * Sinon l'expéditeur saurait quand et d'où la note est ouverte (pisteur). Idem pour les <img> des blocs « HTML brut ».
 */
export function webImagesToLinks(doc: JSONContent): JSONContent {
  const conv = (n: JSONContent): JSONContent | null => {
    const src = String(n.attrs?.src ?? '')
    if ((n.type === 'image' || n.type === 'drawing' || n.type === 'video') && WEB.test(src)) return linkPara(src.trim(), n.type === 'video' ? 'vidéo' : 'image')
    return null
  }
  const walk = (n: JSONContent): JSONContent => {
    if (!n || typeof n !== 'object') return n
    if (n.type === 'rawHtml' && typeof n.attrs?.html === 'string' && /<img|<video|<source|<input/i.test(n.attrs.html)) {
      const d = new DOMParser().parseFromString(`<body>${n.attrs.html}</body>`, 'text/html')
      for (const m of d.body.querySelectorAll('img, video, source, input[type=image]')) {
        const src = m.getAttribute('src') || ''
        if (!WEB.test(src)) continue
        const a = d.createElement('a')
        a.setAttribute('href', src.trim()); a.textContent = '🖼 image : ' + (m.getAttribute('alt') || fileName(src.trim()))
        m.replaceWith(a)
      }
      for (const m of d.body.querySelectorAll('[poster]')) if (WEB.test(m.getAttribute('poster') || '')) m.removeAttribute('poster')
      return { ...n, attrs: { ...n.attrs, html: d.body.innerHTML } }
    }
    if (!Array.isArray(n.content)) return n
    if (n.type === 'imageRow') {
      // une rangée d'images : les images web sortent de la rangée, en liens juste après
      const keep: JSONContent[] = [], links: JSONContent[] = []
      for (const c of n.content) { const l = conv(c); if (l) links.push(l); else keep.push(walk(c)) }
      return links.length ? { type: 'doc', content: [...(keep.length ? [{ ...n, content: keep }] : []), ...links] } : { ...n, content: keep }
    }
    const content: JSONContent[] = []
    for (const c of n.content) {
      const l = conv(c)
      const w = l ?? walk(c)
      // une rangée éclatée rend un « doc » provisoire : ses morceaux prennent sa place
      if (w.type === 'doc' && c.type === 'imageRow') content.push(...(w.content ?? []))
      else content.push(w)
    }
    return { ...n, content }
  }
  return walk(doc)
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
