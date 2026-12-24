/** Recherche dans les fiches de l'aide (site et Trame) : sans accents ni mots vides, une faute de frappe tolérée. */
export interface Searchable { title: string; words: string; summary: string }

const flat = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
const EMPTY = new Set(('comment faire fait fais le la les un une des de du d l dans sur mon ma mes je j on peut changer mettre pour et ou a note notes meme avec par '
  + 'quand faut veux peux est ce que qu qui quoi son sa ses en au aux n ne pas trame').split(' '))
const root = (w: string) => w.replace(/(aux|s|x)$/, '').replace(/^comment(er|aire)$/, 'comment').replace(/(.{4})(er|e)$/, '$1')
const split = (s: string) => flat(s).split(/[^a-z0-9]+/).filter(Boolean)

/** Fiches qui répondent à `query`, les plus proches d'abord : le titre compte plus que les mots-clés et le résumé. */
export function findTopics<T extends Searchable>(list: readonly T[], query: string): T[] {
  const all = split(query)
  const useful = all.filter((w) => !EMPTY.has(w))
  const words = (useful.length ? useful : all).map(root)
  if (!words.length) return []
  const scored = list.map((t) => {
    const title = split(t.title), rest = split(t.words + ' ' + t.summary)
    let s = 0, found = 0
    for (const w of words) {
      const p = title.some((x) => x.startsWith(w)) ? 9 : rest.some((x) => x.startsWith(w)) ? 5 : title.some((x) => near(x, w)) ? 3 : rest.some((x) => near(x, w)) ? 2 : 0
      s += p
      if (p) found++
    }
    return { t, s, found }
  })
  // une phrase entière a souvent un mot de trop : on garde les fiches qui en reconnaissent le plus
  const best = Math.max(0, ...scored.map((x) => x.found))
  if (!best || best < words.length / 2) return []
  return scored.filter((x) => x.found === best).sort((a, b) => b.s - a.s).map((x) => x.t)
}

/** `word` commence comme `typed`, à une faute près (deux pour un mot long). */
function near(word: string, typed: string) {
  const max = typed.length >= 8 ? 2 : typed.length >= 5 ? 1 : 0
  if (!max || word[0] !== typed[0] || word.length < typed.length - max) return false
  // distance d'édition entre ce qui est tapé et le meilleur début du mot
  let row = Array.from({ length: word.length + 1 }, (_, j) => j)
  for (let i = 1; i <= typed.length; i++) {
    const next = [i]
    for (let j = 1; j <= word.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (typed[i - 1] === word[j - 1] ? 0 : 1))
    row = next
  }
  return Math.min(...row) <= max
}
