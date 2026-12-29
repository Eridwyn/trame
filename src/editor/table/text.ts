/** Texte collé (Excel, CSV, Markdown, sortie de console, ipconfig) → lignes et cases, ou null si ce n'est pas un tableau. */
const square = (g: string[][]) => { const n = Math.max(...g.map((r) => r.length)); return g.map((r) => Array.from({ length: n }, (_, i) => r[i] ?? '')) }
/** `before` et `after` : les lignes autour du tableau, gardées en texte. Rien de ce qui est collé ne disparaît. */
export interface Read { rows: string[][]; before: string[]; after: string[] }
const only = (rows: string[][] | null): Read | null => (rows ? { rows, before: [], after: [] } : null)

/** texte séparé par des tabulations, avec les guillemets d'un tableur (une case peut contenir un retour à la ligne) */
function splitTabs(x: string): string[][] {
  const rows: string[][] = [[]], text = x.replace(/\r/g, '').replace(/\n+$/, ''), quoted = /"((?:[^"]|"")*)"(?=[\t\n]|$)/y, plain = /[^\t\n]*/y
  for (let i = 0; ;) {
    // guillemets d'un tableur : ils entourent TOUTE la case ; ceux d'une citation restent
    quoted.lastIndex = plain.lastIndex = i
    const q = text[i] === '"' ? quoted.exec(text) : null, m = q ?? plain.exec(text)!
    rows.at(-1)!.push(q ? q[1].replace(/""/g, '"') : m[0])
    i += m[0].length
    if (i >= text.length) return rows
    if (text[i++] === '\n') rows.push([])
  }
}
export const writeTabs = (g: string[][]) => g.map((r) => r.map((c) => (/[\t\n"]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join('\t')).join('\n')

/** « Adresse IPv4. . . . : 192.168.1.5 » (ipconfig) */
function readPairs(lines: string[]): Read | null {
  const full = lines.filter((l) => l.trim()), pair = (l: string) => /^\s*(\S.*?)[\s.]*\. ?:\s*(.*?)\s*$/.exec(l), n = full.filter(pair).length
  // phrases ordinaires : ni un réglage, ni un titre (« Carte Ethernet : »), ni la suite d'une ligne
  const prose = full.filter((l) => !pair(l) && !/:\s*$/.test(l) && !/^\s/.test(l)).length
  if (n < 2 || n < (n + prose) * 0.6) return null
  const rows = [['Réglage', 'Valeur']], before: string[] = []
  full.forEach((l, i) => {
    const m = pair(l), last = rows.at(-1)!
    if (m) rows.push([m[1], m[2]])
    else if (/:\s*$/.test(l) && !/^\s/.test(l)) rows.push([l.trim(), '']) // « Carte Ethernet Ethernet0 : »
    else if (rows.length === 1 && !i) before.push(l.trim())
    else if (/^\s/.test(l) && rows.length > 1) last[1] += (last[1] ? '\n' : '') + l.trim() // deuxième serveur DNS, sur sa propre ligne
    else rows.push([l.trim(), ''])
  })
  return { rows, before, after: [] }
}

const PROMPT = /^\S+[#>]/
/** colonnes alignées par des espaces (show ip interface brief, show vlan brief…), d'après la ligne des titres */
function readConsole(lines: string[]): Read | null {
  const kept = lines.filter((l) => l.trim() && !/^[\s-]+$/.test(l)), at = kept.findIndex((l) => /\S\s{2,}\S/.test(l) && !PROMPT.test(l))
  // du texte indenté ou du code n'a pas de ligne de titres au bord gauche ; une phrase finie par deux espaces non plus
  if (at < 0 || kept.length - at < 2 || /^\s/.test(kept[at]) || /[.!?]\s{2,}/.test(kept[at])) return null
  const next = kept.findIndex((l, i) => i > at && PROMPT.test(l)), stop = next < 0 ? kept.length : next, said = (l: string) => !/^\S+[#>]\s*$/.test(l)
  const body = kept.slice(at, stop), starts = [...body[0].matchAll(/\S+/g)].map((m) => m.index).filter((i) => !i || body.every((l) => i > l.length || l[i - 1] === ' '))
  if (starts.length < 2 || body.filter((l) => /\S\s{2,}\S/.test(l)).length < body.length * 0.6 || body.filter((l) => l.length > starts[1] && l[starts[1]] !== ' ').length < body.length * 0.6) return null
  const out: string[][] = []
  for (const l of body) {
    const r = starts.map((s, i) => l.slice(s, starts[i + 1]).trim())
    // suite de la ligne du dessus (liste de ports d'un VLAN)
    if (!r[0] && out.length > 1) r.forEach((c, i) => { if (c) out.at(-1)![i] += (out.at(-1)![i] ? ' ' : '') + c })
    else out.push(r)
  }
  return out.length > 1 ? { rows: out, before: kept.slice(0, at).filter(said), after: kept.slice(stop).filter(said) } : null
}

/** `inside` : collé dans un tableau ; là, seules les tabulations répartissent le texte dans les cases voisines */
export function readTable(text: string, inside = false): Read | null {
  const x = text.replace(/\r/g, '').replace(/\n+$/, ''), lines = x.split('\n')
  // chaque ligne a sa tabulation AU MILIEU : du code indenté ou commenté avec des tabulations n'est pas un tableau
  if (x.includes('\t') && (inside || lines.length > 1) && !lines.some((l) => /^\t+[^\t]*$/.test(l)) && !lines.every((l) => /;\t|\t(\/\/|#)/.test(l))) { const g = splitTabs(x); if (g.every((r) => r.length > 1)) return only(square(g)) }
  if (inside || lines.length < 2) return null
  if (lines.every((l) => /^\s*\|.*\|\s*$/.test(l))) {
    const rows = lines.filter((l, i) => i !== 1 || !/^\s*\|(\s*:?-{2,}:?\s*\|)+\s*$/.test(l)).map((l) => l.trim().slice(1, -1).split('|').map((c) => c.trim()))
    return only(square(rows))
  }
  const n = lines[0].split(';').length
  // « ; » en fin de ligne : du code ; « ; » suivi d'une espace : une phrase. Ni l'un ni l'autre n'est un CSV
  if (n > 1 && lines.every((l) => l.split(';').length === n && !/;\s+\S/.test(l)) && lines.some((l) => !/;\s*$/.test(l))) return only(lines.map((l) => l.split(';').map((c) => c.trim().replace(/^"(.*)"$/, '$1'))))
  return readPairs(lines) ?? readConsole(lines)
}
