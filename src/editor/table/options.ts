/**
 * Réglages d'un tableau, rangés en MOTS dans sa classe (attribut `cls`). Une ancienne version de Trame oublie les
 * attributs qu'elle ne connaît pas, mais garde la classe telle quelle : la note peut passer d'un appareil à jour à
 * un autre qui ne l'est pas sans rien perdre (tests/tableaux-format.test.ts).
 *   tr2                    tableau au nouvel aspect ; sans ce mot, rien n'est habillé ni deviné
 *   is-prix.cout           la colonne « Coût » est une colonne de prix, choisi à la main
 *   is-texte.etat          la colonne « État » reste en texte : Trame ne la devine plus
 *   cache.site.WyJMeW9uIl0 valeurs masquées par le filtre de la colonne « Site »
 *   tot-avg                calcul affiché sous le tableau
 */
import { fold } from './values'

export const ROLES = ['texte', 'prix', 'qte', 'date', 'fait', 'qui', 'etat', 'ip', 'port', 'vlan', 'nom'] as const
export type Role = (typeof ROLES)[number]
export type Total = 'sum' | 'avg' | 'min' | 'no'
export interface TableOptions {
  modern: boolean
  /** colonne (clé de son titre) → rôle choisi à la main */
  roles: Map<string, Role>
  /** colonne → valeurs masquées */
  hidden: Map<string, string[]>
  total: Total
  /** les autres mots de la classe, gardés tels quels (« inkplan », ou d'une version plus récente) */
  rest: string[]
}

const slug = (key: string) => encodeURIComponent(key).replace(/[.'()*!]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase())
const unslug = (s: string) => { try { return decodeURIComponent(s) } catch { return s } }
const pack = (v: string[]) => btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(v)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
function unpack(s: string): string[] {
  try {
    const v: unknown = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))))
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
  } catch { return [] } // mot abîmé : pas de filtre, toutes les lignes se voient
}

/** clé de chaque colonne : son titre, donc elle la suit quand on la déplace */
export function columnKeys(titles: string[]): string[] {
  const seen = new Map<string, number>()
  return titles.map((t, i) => {
    const base = fold(t).slice(0, 40) || `~${i}`, n = (seen.get(base) ?? 0) + 1
    seen.set(base, n)
    return n > 1 ? `${base}~${n}` : base
  })
}

export function readOptions(cls: unknown): TableOptions {
  const o: TableOptions = { modern: false, roles: new Map(), hidden: new Map(), total: 'sum', rest: [] }
  for (const w of typeof cls === 'string' ? cls.split(/\s+/) : []) {
    const role = /^is-([a-z]+)\.(.+)$/.exec(w), hidden = /^cache\.([^.]+)\.([\w-]+)$/.exec(w), total = /^tot-(sum|avg|min|no)$/.exec(w)
    if (w === 'tr2') o.modern = true
    else if (role && (ROLES as readonly string[]).includes(role[1])) o.roles.set(unslug(role[2]), role[1] as Role)
    else if (hidden) { const v = unpack(hidden[2]); if (v.length) o.hidden.set(unslug(hidden[1]), v) }
    else if (total) o.total = total[1] as Total
    else if (w) o.rest.push(w)
  }
  return o
}

export function writeOptions(o: TableOptions): string | null {
  const w = [...o.rest]
  if (o.modern) w.push('tr2')
  for (const [k, r] of o.roles) w.push(`is-${r}.${slug(k)}`)
  for (const [k, v] of o.hidden) if (v.length) w.push(`cache.${slug(k)}.${pack(v)}`)
  if (o.total !== 'sum') w.push('tot-' + o.total)
  return w.join(' ') || null
}

/** classe pour une page partagée ou un PDF : l'aspect seulement, jamais les valeurs masquées par un filtre */
export const publicClass = (cls: string) => { const o = readOptions(cls); return [...o.rest, ...(o.modern ? ['tr2'] : [])].join(' ') }
