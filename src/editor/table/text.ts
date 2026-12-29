/** Texte collé (Excel, CSV, Markdown, sortie de console, ipconfig) → lignes et cases, ou null si ce n'est pas un tableau. */
const square = (g: string[][]) => { const n = Math.max(...g.map((r) => r.length)); return g.map((r) => Array.from({ length: n }, (_, i) => r[i] ?? '')) }

/** texte séparé par des tabulations, avec les guillemets d'un tableur (une case peut contenir un retour à la ligne) */
function splitTabs(x: string): string[][] {
  const rows: string[][] = [[]]
  let cell = '', quoted = false
  const text = x.replace(/\r/g, '').replace(/\n+$/, '')
  for (let i = 0; i < text.length; i++) {
    const k = text[i]
    if (quoted) { if (k !== '"') cell += k; else if (text[i + 1] === '"') { cell += '"'; i++ } else quoted = false }
    else if (k === '"' && !cell && /"(?=[\t\n]|$)/.test(text.slice(i + 1))) quoted = true
    else if (k === '\t') { rows.at(-1)!.push(cell); cell = '' }
    else if (k === '\n') { rows.at(-1)!.push(cell); cell = ''; rows.push([]) }
    else cell += k
  }
  rows.at(-1)!.push(cell)
  return rows
}
export const writeTabs = (g: string[][]) => g.map((r) => r.map((c) => (/[\t\n"]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join('\t')).join('\n')

/** « Adresse IPv4. . . . : 192.168.1.5 » (ipconfig) */
function readPairs(lines: string[]): string[][] | null {
  const full = lines.filter((l) => l.trim()), pairs = full.map((l) => /^\s*(\S.*?)[\s.]*\. ?:\s*(.*?)\s*$/.exec(l)).filter((m) => m !== null)
  return pairs.length > 1 && pairs.length >= full.length * 0.6 ? [['Réglage', 'Valeur'], ...pairs.map((m) => [m[1], m[2]])] : null
}

/** colonnes alignées par des espaces (show ip interface brief, show vlan brief…), d'après la ligne des titres */
function readConsole(lines: string[]): string[][] | null {
  const kept = lines.filter((l) => l.trim() && !/^[\s-]+$/.test(l) && !/^\S+[#>]/.test(l)), at = kept.findIndex((l) => /\S\s{2,}\S/.test(l))
  // du texte indenté ou du code n'a pas de ligne de titres au bord gauche
  if (at < 0 || kept.length - at < 2 || /^\s/.test(kept[at])) return null
  const body = kept.slice(at), starts = [...body[0].matchAll(/\S+/g)].map((m) => m.index).filter((i) => !i || body.every((l) => i > l.length || l[i - 1] === ' '))
  if (starts.length < 2 || body.filter((l) => /\S\s{2,}\S/.test(l)).length < body.length * 0.6 || body.filter((l) => l.length > starts[1] && l[starts[1]] !== ' ').length < body.length * 0.6) return null
  const out: string[][] = []
  for (const l of body) {
    const r = starts.map((s, i) => l.slice(s, starts[i + 1]).trim())
    // suite de la ligne du dessus (liste de ports d'un VLAN)
    if (!r[0] && out.length > 1) r.forEach((c, i) => { if (c) out.at(-1)![i] += (out.at(-1)![i] ? ' ' : '') + c })
    else out.push(r)
  }
  return out.length > 1 ? out : null
}

export function readTable(text: string): string[][] | null {
  const x = text.replace(/\r/g, '').replace(/\n+$/, ''), lines = x.split('\n')
  // chaque ligne a sa tabulation AU MILIEU : du code indenté par des tabulations n'est pas un tableau
  if (x.includes('\t') && !lines.some((l) => /^\t+[^\t]*$/.test(l))) { const g = splitTabs(x); if (g.every((r) => r.length > 1)) return square(g) }
  if (lines.length < 2) return null
  if (lines.every((l) => /^\s*\|.*\|\s*$/.test(l))) {
    const rows = lines.filter((l) => !/^[\s|:-]+$/.test(l)).map((l) => l.trim().slice(1, -1).split('|').map((c) => c.trim()))
    return rows.length ? square(rows) : null
  }
  const n = lines[0].split(';').length
  // « ; » en fin de ligne : du code, pas un CSV
  if (n > 1 && lines.every((l) => l.split(';').length === n) && lines.some((l) => !/;\s*$/.test(l))) return lines.map((l) => l.split(';').map((c) => c.trim().replace(/^"|"$/g, '')))
  return readPairs(lines) ?? readConsole(lines)
}
