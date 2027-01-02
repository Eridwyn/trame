/**
 * Réglages d'un tableau, rangés en MOTS dans sa classe (attribut `cls`). Une ancienne version de Trame oublie les
 * attributs qu'elle ne connaît pas, mais garde la classe telle quelle : la note peut passer d'un appareil à jour à
 * un autre qui ne l'est pas sans rien perdre (tests/tableaux-format.test.ts).
 *   tr2                    tableau au nouvel aspect ; sans ce mot, rien n'est habillé ni deviné
 *   is-prix.cout           la colonne « Coût » est une colonne de prix, choisi à la main
 *   is-texte.etat          la colonne « État » reste en texte : Trame ne la devine plus
 *   cache.site.WyJMeW9uIl0 valeurs masquées par le filtre de la colonne « Site »
 *   tot-avg                calcul affiché sous le tableau
 *   flou.mot%20de%20passe  colonne floutée à la main (secret/words.ts) ; clair.… : Trame ne la floute plus d'elle-même
 *   vue-etat               montré autrement qu'en tableau (shapes.ts) ; un ancien Trame montre le tableau
 *   graph.xy.prix.note     graphique croisé, et les deux colonnes choisies
 */
import { fold } from './values'

export const ROLES = ['texte', 'prix', 'qte', 'date', 'fait', 'qui', 'etat', 'ip', 'port', 'vlan', 'nom'] as const
export type Role = (typeof ROLES)[number]
export type Total = 'sum' | 'avg' | 'min' | 'no'
export const VIEWS = ['deux', 'sch', 'cfg', 'fic', 'etat', 'gr', 'cal', 'org'] as const
export type View = (typeof VIEWS)[number]
/** `kind` choisi à la main (null : Trame choisit) ; `axes` : colonnes en largeur et en hauteur */
export interface ChartChoice { kind: 'bar' | 'xy' | null; axes: [string, string] | null }
export interface TableOptions {
  modern: boolean
  /** colonne (clé de son titre) → rôle choisi à la main */
  roles: Map<string, Role>
  /** colonne → valeurs masquées */
  hidden: Map<string, string[]>
  /** colonnes floutées à la main */
  blur: Set<string>
  /** colonnes que leur titre ne doit pas flouter */
  clear: Set<string>
  total: Total
  /** lignes montrées et lignes en tout, quand celles qu'un filtre cache ont été retirées avant un partage */
  seen: [number, number] | null
  view: View | null
  chart: ChartChoice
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
  const o: TableOptions = { modern: false, roles: new Map(), hidden: new Map(), blur: new Set(), clear: new Set(), total: 'sum', seen: null, view: null, chart: { kind: null, axes: null }, rest: [] }
  for (const w of typeof cls === 'string' ? cls.split(/\s+/) : []) {
    const role = /^is-([a-z]+)\.(.+)$/.exec(w), hidden = /^cache\.([^.]+)\.([\w-]+)$/.exec(w), total = /^tot-(sum|avg|min|no)$/.exec(w), view = /^vue-([a-z]+)$/.exec(w), chart = /^graph\.(auto|bar|xy)(?:\.([^.]+)\.([^.]+))?$/.exec(w), blur = /^(flou|clair)\.([^.]+)$/.exec(w)
    if (w === 'tr2') o.modern = true
    else if (role && (ROLES as readonly string[]).includes(role[1])) o.roles.set(unslug(role[2]), role[1] as Role)
    else if (hidden) { const v = unpack(hidden[2]); if (v.length) o.hidden.set(unslug(hidden[1]), v) }
    else if (blur) o[blur[1] === 'flou' ? 'blur' : 'clear'].add(unslug(blur[2]))
    else if (/^vu\.\d+\.\d+$/.test(w)) o.seen = w.split('.').slice(1).map(Number) as [number, number]
    else if (view && (VIEWS as readonly string[]).includes(view[1])) o.view = view[1] as View
    else if (chart) o.chart = { kind: chart[1] === 'auto' ? null : chart[1] as 'bar' | 'xy', axes: chart[2] ? [unslug(chart[2]), unslug(chart[3])] : null }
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
  for (const k of o.blur) w.push(`flou.${slug(k)}`)
  for (const k of o.clear) w.push(`clair.${slug(k)}`)
  if (o.seen) w.push(`vu.${o.seen.join('.')}`)
  if (o.total !== 'sum') w.push('tot-' + o.total)
  if (o.view) w.push('vue-' + o.view)
  if (o.chart.kind || o.chart.axes) w.push(['graph', o.chart.kind ?? 'auto', ...(o.chart.axes ?? []).map(slug)].join('.'))
  return w.join(' ') || null
}

/** classe pour une page partagée ou un PDF : l'aspect seulement, jamais les valeurs masquées par un filtre */
export const publicClass = (cls: string) => { const o = readOptions(cls); return [...o.rest.filter((w) => !/^(cache|is|tot|vu|vue|graph|flou|clair)[.-]/.test(w)), ...(o.modern ? ['tr2'] : [])].join(' ') }

/** des réglages rangés par colonne : ils doivent la suivre */
export const keyed = (o: TableOptions) => o.roles.size + o.hidden.size + o.blur.size + o.clear.size > 0

/** les réglages suivent leur colonne quand son titre change ou qu'elle bouge ; `to(i)` = nouvelle clé de l'ancienne colonne i, null si elle n'est plus là */
export function followKeys(o: TableOptions, before: string[], to: (i: number) => string | null): boolean {
  let changed = false
  const move = <T>(m: Map<string, T>): Map<string, T> => {
    const out = new Map<string, T>()
    for (const [k, v] of m) { const i = before.indexOf(k), n = i < 0 ? k : to(i); if (n !== k) changed = true; if (n !== null) out.set(n, v) }
    return out
  }
  const moveSet = (s: Set<string>) => new Set(move(new Map([...s].map((k) => [k, true]))).keys())
  o.roles = move(o.roles); o.hidden = move(o.hidden); o.blur = moveSet(o.blur); o.clear = moveSet(o.clear)
  if (o.chart.axes) { const m = move(new Map(o.chart.axes.map((k) => [k, k]))), L = [...m.keys()]; o.chart.axes = L.length === 2 ? L as [string, string] : null }
  return changed
}
