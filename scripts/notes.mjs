#!/usr/bin/env node
// Notes de version tirées de CHANGELOG.md : la section « ## X.Y.Z ».
//   node scripts/notes.mjs [X.Y.Z] [--bref] > notes.md
// --bref : seulement les parties « En bref » (fenêtre de mise à jour de Trame.exe, page d'accueil).
// Utilisé par bureau.yml (texte des versions GitHub, lu par Trame.exe) et par site.mjs (page d'accueil).
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

/** Texte de la section de `version` (sans son titre) ; '' si absente. */
export function section(changelog, version) {
  const lines = changelog.split(/\r?\n/)
  const start = lines.findIndex((l) => l.trim() === `## ${version}`)
  if (start < 0) return ''
  let end = lines.findIndex((l, i) => i > start && /^## /.test(l))
  if (end < 0) end = lines.length
  return lines.slice(start + 1, end).join('\n').trim()
}

/** Seulement les sous-parties dont le titre contient « en bref » (toute la section s'il n'y en a pas). */
export function bref(text) {
  const parts = text.split(/^(?=### )/m)
  const keep = parts.filter((p) => /^### .*en bref/i.test(p))
  return (keep.length ? keep.join('\n') : text).trim()
}

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
// typographie (comme releaseNotes dans src/ui/update.ts) : « et » insécables, apostrophe courbe ; pas dans le `code`
const typo = (s) => s.replace(/« /g, '«\u00a0').replace(/ »/g, '\u00a0»').replace(/(\p{L})'(?=[\p{L}«])/gu, '$1’')
const inline = (s) => esc(s).split(/(`[^`]+`)/).map((p, i) => (i % 2 ? p : typo(p))).join('').replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`(.+?)`/g, '<code>$1</code>')

/** Markdown très simple (### titres, listes « - », paragraphes, **gras**, `code`) vers HTML échappé. */
export function toHtml(md) {
  const out = []
  let list = false
  const close = () => { if (list) { out.push('</ul>'); list = false } }
  for (const raw of md.split('\n')) {
    const l = raw.trim()
    if (!l) { close(); continue }
    if (l.startsWith('### ')) { close(); out.push(`<h3>${inline(l.slice(4))}</h3>`); continue }
    if (l.startsWith('- ')) { if (!list) { out.push('<ul>'); list = true } out.push(`<li>${inline(l.slice(2))}</li>`); continue }
    close(); out.push(`<p>${inline(l)}</p>`)
  }
  close()
  return out.join('\n')
}

/**
 * Page « Nouveautés » du site : chaque version, ses parties « En bref » en clair, le reste (détails,
 * limites…) dans un bloc dépliable. HTML échappé (toHtml).
 */
export function historique(changelog) {
  const versions = [...changelog.matchAll(/^## (\d+\.\d+\.\d+)\s*$/gm)].map((m) => m[1])
  return versions.map((v) => {
    const text = section(changelog, v)
    const parts = text.split(/^(?=### )/m).map((p) => p.trim()).filter(Boolean)
    const main = parts.filter((p) => /^### .*en bref/i.test(p))
    const rest = parts.filter((p) => !/^### .*en bref/i.test(p))
    const head = (main.length ? main.join('\n\n') : rest.splice(0).join('\n\n')).replace(/^### .*en bref.*$/gim, '').trim()
    const more = rest.length ? `\n<details><summary>Détails</summary>\n${toHtml(rest.join('\n\n'))}\n</details>` : ''
    return `<article id="v${v.replace(/\./g, '-')}">\n<h2>Version ${v}</h2>\n${toHtml(head)}${more}\n</article>`
  }).join('\n')
}

export const readChangelog = () => readFileSync(join(root, 'CHANGELOG.md'), 'utf8')
export const currentVersion = () => JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = process.argv.slice(2)
  const v = args.find((a) => !a.startsWith('--')) ?? currentVersion()
  let t = section(readChangelog(), v)
  if (args.includes('--bref')) t = bref(t)
  process.stdout.write(t ? t + '\n' : '')
}
