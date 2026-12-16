/**
 * Ouvre un .zip dans le navigateur (export Notion, dossier compressé…) et le donne à l'import de dossier.
 * Un zip qui ne contient que des zips (gros export Notion « Part-1.zip », « Part-2.zip ») est ouvert en entier.
 */
import { unzip, type Unzipped } from 'fflate'
import { MAX_FILE, type InFile } from './folder'

/** au-delà, on refuse (tout est décompressé en mémoire) */
export const MAX_ZIP = 1024 * 1024 * 1024

const open = (data: Uint8Array) => new Promise<Unzipped>((res, rej) => unzip(data, {
  // dossiers, fichiers système de macOS, trop gros : pas décompressés
  filter: (f) => !f.name.endsWith('/') && !/(^|\/)__MACOSX\//.test(f.name) && f.originalSize <= MAX_FILE,
}, (err, out) => (err ? rej(err) : res(out))))

export async function unzipFiles(zip: Blob, depth = 0): Promise<InFile[]> {
  if (zip.size > MAX_ZIP) throw new Error('fichier trop gros (plus de 1 Go)')
  const out = await open(new Uint8Array(await zip.arrayBuffer()))
  const names = Object.keys(out).filter((n) => !/(^|\/)\.\.(\/|$)/.test(n) && !n.startsWith('/'))
  // export en plusieurs morceaux : que des .zip dedans
  if (depth < 2 && names.length && names.every((n) => /\.zip$/i.test(n))) {
    const all: InFile[] = []
    for (const n of names) all.push(...await unzipFiles(new Blob([out[n] as BlobPart]), depth + 1))
    return all
  }
  return names.map((rel) => {
    const name = rel.split('/').pop() || rel
    return { rel, file: new File([out[rel] as BlobPart], name, { lastModified: Date.now() }) }
  })
}
