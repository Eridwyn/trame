/**
 * Export Notion (« Markdown & CSV ») : reconnu automatiquement dans un dossier ou un .zip importé.
 *
 * Ce que Notion produit, et ce qu'on en fait :
 *  - noms « Ma page 3f2a…(32 hex).md », dossiers « Ma page 3f2a… » → identifiants retirés
 *    (deux pages au même nom dans un dossier : « Ma page (2) ») ; dossier racine « Export-<uuid> » → « Notion » ;
 *  - « # Titre » en tête de page → retiré (c'est déjà le titre de la note) ;
 *  - propriétés « Clé: valeur » sous le titre (lignes de base de données) → lignes « **Clé :** valeur » ;
 *  - liens [texte](Autre%20page%20<id>.md) ou https://www.notion.so/…<id> → liens entre notes ;
 *  - bases de données : « Base <id>_all.csv » (toutes les lignes) et parfois « Base <id>.csv » (la vue) →
 *    un seul vrai tableau, placé dans la page de la base (« Base <id>.md », qui pointe vers le CSV) ;
 *    la description de la vue (« filters: … sort: … ») est retirée ; la colonne du titre renvoie
 *    vers la note de chaque ligne (rangées dans le sous-dossier « Base ») ;
 *  - encadrés <aside> → encadrés Trame.
 */
import type { InFile } from './folder'

/** « Ma page 3f2a….md », « Base 3f2a…_all.csv », « Ma page 3f2a… » (dossier) */
const SEG = /^(.*?)\s+([0-9a-f]{32})(_all)?(\.[a-z0-9]+)?$/i

export interface NotionMeta {
  /** identifiant Notion de la page / de la base (32 hex), s'il est dans le nom */
  id?: string
  /** chemin d'origine dans l'export (avec les identifiants) : sert à retrouver les liens */
  orig: string
  /** CSV montrés dans ce .md (chemin d'origine décodé → fichier), remplacés par un tableau */
  tables?: Map<string, File>
}

/** Chemin découpé, sans morceaux vides. */
const split = (rel: string) => rel.split(/[\\/]/).map((s) => s.trim()).filter(Boolean)

/** Un export Notion ? (la plupart des .md / .csv portent un identifiant de 32 caractères hexadécimaux) */
export function isNotionExport(files: InFile[]): boolean {
  const docs = files.filter((f) => /\.(md|csv)$/i.test(f.rel))
  if (!docs.length) return false
  const withId = docs.filter((f) => SEG.test(split(f.rel).pop() || ''))
  return withId.length >= Math.max(1, docs.length / 2)
}

/** Nom sans l'identifiant Notion (« Base 3f2a…_all.csv » → « Base.csv »). */
export function cleanName(seg: string): string {
  const m = SEG.exec(seg)
  if (!m) return seg
  return (m[1].trim() || 'Sans titre') + (m[4] || '')
}

export const idOf = (seg: string) => SEG.exec(seg)?.[2]?.toLowerCase()

/** Dossier racine « Export-9d383c70-… » → « Notion ». */
const cleanRoot = (seg: string) => (/^export-[0-9a-f-]{8,}$/i.test(seg) || /^[0-9a-f-]{36}_export/i.test(seg) ? 'Notion' : cleanName(seg))

/** Chemin décodé et normalisé, pour comparer un lien à un fichier. */
export const pathKey = (p: string) => {
  let t = p
  try { t = decodeURIComponent(p) } catch { /* tel quel */ }
  return t.normalize('NFC').replace(/\\/g, '/').toLowerCase()
}

/** Résout un lien relatif depuis le dossier d'un fichier. */
export function joinRel(fromRel: string, target: string): string {
  const parts = split(fromRel).slice(0, -1)
  let t = target.split('#')[0].split('?')[0]
  try { t = decodeURIComponent(t) } catch { /* tel quel */ }
  for (const p of t.replace(/^\.\//, '').split('/')) { if (p === '..') parts.pop(); else if (p && p !== '.') parts.push(p) }
  return parts.join('/')
}

export interface Prepared { files: InFile[]; bases: number; renamed: number }

/**
 * Prépare un export Notion pour l'import de dossier : noms nettoyés, CSV rattachés à la page de leur
 * base (et vue en double retirée). Rien n'est écrit.
 */
export async function prepareNotion(files: InFile[]): Promise<Prepared> {
  // 1. noms propres. Une page « X <id>.md » et son dossier « X <id> » (ou « X ») gardent le même nom ;
  //    deux pages différentes au même nom dans un dossier : « X », « X (2) ».
  const byKey = new Map<string, string>() // parent propre + id (ou nom d'origine) → nom propre
  const usedNames = new Map<string, string>() // parent propre + type + nom propre → clé
  let renamed = 0
  const cleanPath = (rel: string): string => {
    const parts = split(rel)
    const out: string[] = []
    parts.forEach((seg, i) => {
      const parent = out.join('/')
      const isFile = i === parts.length - 1
      const ext = isFile ? (/(\.[a-z0-9]+)$/i.exec(seg)?.[1] || '') : ''
      const stem = isFile ? seg.replace(/(_all)?\.[a-z0-9]+$/i, '') : seg
      const id = idOf(stem)
      const key = parent + '|' + (id || (isFile ? 'f:' : 'd:') + stem.toLowerCase())
      let name = byKey.get(key)
      if (!name) {
        const base = i === 0 && parts.length > 1 ? cleanRoot(seg) : cleanName(stem)
        const kind = parent + '|' + (isFile ? 'f' + ext.toLowerCase() : 'd') + '|'
        name = base
        for (let k = 2; usedNames.has(kind + name.toLowerCase()) && usedNames.get(kind + name.toLowerCase()) !== key; k++) name = `${base} (${k})`
        usedNames.set(kind + name.toLowerCase(), key)
        byKey.set(key, name)
      }
      if (name + ext !== seg) renamed++
      out.push(name + ext)
    })
    return out.join('/')
  }

  // 2. bases de données : « X <id>_all.csv » prime sur la vue « X <id>.csv »
  const csvs = new Map<string, InFile>() // id (ou chemin) → csv gardé
  const csvAlias = new Map<string, string>() // chemin d'origine (clé) → id du csv gardé
  for (const f of files) {
    if (!/\.csv$/i.test(f.rel)) continue
    const seg = split(f.rel).pop()!
    const id = idOf(seg.replace(/(_all)?\.csv$/i, '')) || pathKey(f.rel.replace(/(_all)?\.csv$/i, ''))
    csvAlias.set(pathKey(f.rel), id)
    const prev = csvs.get(id)
    if (!prev || /_all\.csv$/i.test(f.rel)) csvs.set(id, f)
  }

  // 3. CSV montrés dans une page (lien seul sur sa ligne) : rattachés à cette page
  const embedded = new Set<string>()
  const tablesOf = new Map<InFile, Map<string, File>>()
  for (const f of files) {
    if (!/\.md$/i.test(f.rel)) continue
    const txt = await f.file.text()
    for (const m of txt.matchAll(/^\s*\[[^\]\n]*\]\(<?([^)>\n]+?\.csv)>?\)\s*$/gim)) {
      const id = csvAlias.get(pathKey(joinRel(f.rel, m[1])))
      const csv = id ? csvs.get(id) : undefined
      if (!csv) continue
      let t = tablesOf.get(f)
      if (!t) tablesOf.set(f, (t = new Map()))
      t.set(pathKey(joinRel(f.rel, m[1])), csv.file)
      embedded.add(id!)
    }
  }

  // 4. liste finale : chemins propres + ce qu'il faut pour refaire les liens
  const keep = new Set([...csvs.entries()].filter(([id]) => !embedded.has(id)).map(([, f]) => f))
  const names = new Map<InFile, string>()
  for (const f of files) names.set(f, cleanPath(f.rel))
  const out: InFile[] = []
  for (const f of files) {
    if (/\.csv$/i.test(f.rel) && !keep.has(f)) continue
    const seg = split(f.rel).pop()!
    out.push({ file: f.file, rel: names.get(f)!, notion: { orig: f.rel, id: idOf(seg.replace(/(_all)?\.[a-z0-9]+$/i, '')), tables: tablesOf.get(f) } })
  }
  return { files: out, bases: csvs.size, renamed }
}

// ------------------------------------------------------------------ CSV → tableau

/** CSV (RFC 4180 : guillemets, retours à la ligne dans une cellule, séparateur , ou ;) → lignes. */
export function parseCsv(text: string): string[][] {
  const t = text.replace(/^﻿/, '')
  const firstLine = t.split(/\r?\n/, 1)[0] || ''
  const sep = (firstLine.match(/;/g)?.length || 0) > (firstLine.match(/,/g)?.length || 0) ? ';' : ','
  const rows: string[][] = []
  let row: string[] = [], cell = '', q = false
  for (let i = 0; i < t.length; i++) {
    const c = t[i]
    if (q) {
      if (c === '"') { if (t[i + 1] === '"') { cell += '"'; i++ } else q = false } else cell += c
    } else if (c === '"' && cell === '') q = true
    else if (c === sep) { row.push(cell); cell = '' }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && t[i + 1] === '\n') i++
      row.push(cell); rows.push(row); row = []; cell = ''
    } else cell += c
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row) }
  return rows.filter((r) => r.some((x) => x.trim()))
}

export const MAX_ROWS = 2000

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

/**
 * Lignes CSV → tableau HTML. link(texte, cible?) renvoie l'identifiant d'une note pour faire un lien :
 * la 1re colonne (titre de la ligne) et les relations « Page (Page%20<id>.md) ».
 */
export function csvToHtml(rows: string[][], link: (title: string, target?: string) => { id: string; title: string } | undefined): string {
  if (!rows.length) return ''
  const width = Math.max(...rows.map((r) => r.length))
  const head = rows[0]
  const body = rows.slice(1, MAX_ROWS + 1)
  const a = (n: { id: string; title: string }, txt: string) => `<a href="trame-note:${n.id}">${esc(txt || n.title)}</a>`
  const cell = (v: string, first: boolean) => {
    const s = v.trim()
    if (!s) return ''
    if (first) { const n = link(s); return n ? a(n, s) : esc(s) }
    // relations : « Page A (Page%20A%20<id>.md), Page B (https://www.notion.so/…) »
    const rel = /([^,]+?) \(([^()\s]+?\.md|https:\/\/www\.notion\.so\/[^()\s]+)\)/g
    if (rel.test(s)) {
      rel.lastIndex = 0
      let out = '', last = 0
      for (const m of s.matchAll(rel)) {
        const n = link(m[1].trim(), m[2])
        out += esc(s.slice(last, m.index)) + (n ? a(n, m[1].trim()) : esc(m[1].trim()))
        last = m.index! + m[0].length
      }
      return out + esc(s.slice(last))
    }
    if (/^https?:\/\/\S+$/.test(s)) return `<a href="${esc(s)}">${esc(s)}</a>`
    return esc(s).replace(/\n/g, '<br>')
  }
  const tr = (r: string[], th: boolean) => '<tr>' + Array.from({ length: width }, (_, i) => th ? `<th>${esc(r[i] ?? '')}</th>` : `<td>${cell(r[i] ?? '', i === 0)}</td>`).join('') + '</tr>'
  let html = '<table><tbody>' + tr(head, true) + body.map((r) => tr(r, false)).join('') + '</tbody></table>'
  if (rows.length - 1 > MAX_ROWS) html += `<p><em>${rows.length - 1 - MAX_ROWS} ligne(s) de plus non affichée(s) (tableau limité à ${MAX_ROWS} lignes).</em></p>`
  return html
}

// ------------------------------------------------------------------ Markdown de Notion

/** Lignes de description d'une vue (« filters: », « sort: »…) et ce qui les suit, jusqu'à une ligne vide. */
const VIEW = /^(filters?|sorts?|group(?:\s*by)?|groups?|filtres?|tri)\s*:/i

/**
 * Nettoie le Markdown d'une page Notion avant la conversion : titre en double retiré, propriétés lisibles,
 * description des vues retirée, liens vers les CSV remplacés par la marque `table` (remplie ensuite).
 */
export function notionMd(md: string, title: string, tableMark: (target: string) => string | null): string {
  const lines = md.replace(/^﻿/, '').replace(/\r\n?/g, '\n').split('\n')
  let i = 0
  while (i < lines.length && !lines[i].trim()) i++
  // « # Titre » : déjà le titre de la note
  if (/^#\s+/.test(lines[i] || '') && lines[i].replace(/^#\s+/, '').trim().toLowerCase() === title.trim().toLowerCase()) {
    lines.splice(i, 1)
    while (i < lines.length && !lines[i].trim()) lines.splice(i, 1)
  }
  // propriétés « Clé: valeur » juste sous le titre
  let j = i
  while (j < lines.length && /^[^\s:#>*\-|`![][^:\n]{0,60}:\s\S/.test(lines[j]) && !VIEW.test(lines[j])) j++
  if (j - i >= 1 && (j === lines.length || !lines[j].trim())) {
    for (let k = i; k < j; k++) {
      const p = lines[k].indexOf(':')
      lines[k] = `**${lines[k].slice(0, p).trim()} :** ${lines[k].slice(p + 1).trim()}` + (k < j - 1 ? '\\' : '')
    }
  }
  // liens vers un CSV seuls sur leur ligne → tableau ; description de vue qui suit → retirée
  const out: string[] = []
  for (let k = 0; k < lines.length; k++) {
    const m = /^\s*\[[^\]]*\]\(<?([^)>]+?\.csv)>?\)\s*$/i.exec(lines[k])
    const mark = m ? tableMark(m[1]) : null
    if (mark) { out.push('', mark, ''); continue }
    if (VIEW.test(lines[k].trim())) {
      while (k < lines.length && lines[k].trim()) k++
      continue
    }
    out.push(lines[k])
  }
  return out.join('\n')
}

/** Identifiant Notion d'un lien notion.so (…-<32 hex> ou ?p=<32 hex>). */
export function notionUrlId(url: string): string | undefined {
  if (!/^https?:\/\/(www\.)?notion\.(so|site)\//i.test(url) && !/^https?:\/\/[^/]+\.notion\.site\//i.test(url)) return undefined
  const path = url.split('#')[0]
  const uuid = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.exec(path)?.[0]
  if (uuid) return uuid.replace(/-/g, '').toLowerCase()
  const ids = [...path.matchAll(/(?:^|[^0-9a-f])([0-9a-f]{32})(?![0-9a-f])/gi)]
  return ids.length ? ids[ids.length - 1][1].toLowerCase() : undefined
}
