/**
 * Accolades qui ne sont PAS des variables Trame, dans un bloc de code d'une note (« ▶ Générer ») :
 *   ${HOME}  shell, JavaScript      %{REQUEST_FILENAME}  Apache (mod_rewrite), RPM
 *   @{tableau}  PowerShell, Perl     #{var}  Ruby, CoffeeScript
 *   {{ var }}  Jinja, Ansible, Helm, Go, Twig (gardé tel quel, accolades comprises)
 * Elles sont masquées avant de chercher les {variables}, puis remises telles quelles.
 * Sans dépendance : aussi chargé par la vue des blocs de code.
 */
const A = '\u0001', B = '\u0002'
const MARK = new RegExp(`${A}(\\d+)${B}`, 'g')
const FOREIGN = /\{\{[\s\S]*?\}\}|[$%@#]\{[^{}\n]*\}/g

/** Le texte avec ces accolades remplacées par des repères, et de quoi les remettre. */
export function maskForeign(code: string): { masked: string; unmask: (s: string) => string } {
  const kept: string[] = []
  const masked = code.replace(FOREIGN, (m) => { kept.push(m); return `${A}${kept.length - 1}${B}` })
  return { masked, unmask: (s) => s.replace(MARK, (_, i: string) => kept[Number(i)] ?? '') }
}

/** Une {variable} Trame : {nom}, {nom=défaut}, {nom=a|b}. */
export const TRAME_VAR = /\{[A-Za-zÀ-ÿ_][\wÀ-ÿ .-]*?(?:=[^{}]*)?\}/

/** Le bloc contient-il des {variables} à remplir ? */
export const hasVariables = (code: string): boolean => TRAME_VAR.test(maskForeign(code).masked)

// ------------------------------------------------------------------ choix de l'utilisateur (0.3.10)
/**
 * Ce que l'utilisateur a décidé pour un bloc (gardé dans la note, attribut data-vars du bloc) :
 *   off  : accolades repérées comme variables qu'il a décochées ({print} d'awk, par exemple)
 *   pick : textes dont il a fait des variables (une IP, un nom de serveur, un %{…} ou un {{ … }} à remplir)
 */
export interface VarPrefs { off: string[]; pick: { text: string; name: string }[] }
export const NO_PREFS: VarPrefs = { off: [], pick: [] }
export function readPrefs(raw: unknown): VarPrefs {
  let v: unknown = raw
  if (typeof raw === 'string') { try { v = JSON.parse(raw) } catch { return NO_PREFS } }
  if (!v || typeof v !== 'object') return NO_PREFS
  const o = v as { off?: unknown; pick?: unknown }
  const off = Array.isArray(o.off) ? o.off.filter((x): x is string => typeof x === 'string' && x.length <= 300).slice(0, 100) : []
  const pick = Array.isArray(o.pick) ? o.pick.filter((p): p is { text: string; name: string } => !!p && typeof p.text === 'string' && typeof p.name === 'string' && !!p.text && p.text.length <= 300 && /^[A-Za-zÀ-ÿ_][\wÀ-ÿ .-]{0,40}$/.test(p.name)).slice(0, 50) : []
  return { off, pick: pick.map((p) => ({ text: p.text, name: p.name.trim() })) }
}
export const prefsEmpty = (p: VarPrefs) => !p.off.length && !p.pick.length

/** Toutes les accolades d'un bloc : {…}, ${…}, %{…}, @{…}, #{…}, {{ … }}. */
const ANY_BRACE = /\{\{[\s\S]*?\}\}|[$%@#]?\{[^{}\n]*\}/g
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Une accolade du bloc et ce que Trame en ferait sans choix de l'utilisateur. */
export interface Brace { text: string; guess: boolean }
/** Les accolades distinctes du bloc, dans l'ordre ; guess = prise d'office pour une variable. */
export function braces(code: string): Brace[] {
  const seen = new Map<string, Brace>()
  for (const m of code.matchAll(ANY_BRACE)) {
    const t = m[0]
    if (!seen.has(t)) seen.set(t, { text: t, guess: !FOREIGN_ONE.test(t) && new RegExp(`^${TRAME_VAR.source}$`).test(t) })
  }
  return [...seen.values()]
}
const FOREIGN_ONE = /^(?:\{\{[\s\S]*\}\}|[$%@#]\{[^{}\n]*\})$/
/** Nom de variable tiré d'une accolade : %{REQUEST_FILENAME} → REQUEST_FILENAME, {{ port }} → port. */
export function braceName(t: string): string {
  const inner = t.replace(/^[$%@#]?\{+\s*|\s*\}+$/g, '').replace(/[^\wÀ-ÿ .-]/g, '').trim().slice(0, 40)
  return /^[A-Za-zÀ-ÿ_]/.test(inner) ? inner : 'valeur' + (inner ? '_' + inner.replace(/\W/g, '') : '')
}
/** Nom proposé pour un texte choisi : ip pour une adresse, sinon le texte en minuscules. */
export function suggestName(text: string): string {
  const t = text.trim()
  if (/^\d{1,3}(\.\d{1,3}){3}(\/\d{1,2})?$/.test(t)) return 'ip'
  if (/^[0-9a-f]{0,4}(:[0-9a-f]{0,4}){2,7}$/i.test(t)) return 'ipv6'
  if (/^\d+$/.test(t)) return 'nombre'
  const w = t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9_.-]+/g, '_').replace(/^[^a-z_]+|_+$/g, '').slice(0, 24)
  return w || 'valeur'
}

/** Un morceau du bloc : texte tel quel, ou variable (Trame {…} ou texte choisi). */
type Part = { text: string } | { text: string; trame: true } | { text: string; pick: string }

/** Le bloc découpé selon les choix : variables Trame repérées (moins celles décochées) et textes choisis. */
export function splitBlock(code: string, prefs: VarPrefs): Part[] {
  const picks = [...prefs.pick].sort((a, b) => b.text.length - a.text.length)
  const re = new RegExp([...picks.map((p) => esc(p.text)), ANY_BRACE.source].join('|'), 'g')
  const out: Part[] = []
  let last = 0
  for (const m of code.matchAll(re)) {
    const t = m[0], i = m.index ?? 0
    if (!t) continue
    if (i > last) out.push({ text: code.slice(last, i) })
    const p = picks.find((x) => x.text === t)
    if (p) out.push({ text: t, pick: p.name })
    else if (!prefs.off.includes(t) && !FOREIGN_ONE.test(t) && new RegExp(`^${TRAME_VAR.source}$`).test(t)) out.push({ text: t, trame: true })
    else out.push({ text: t })
    last = i + t.length
  }
  if (last < code.length) out.push({ text: code.slice(last) })
  return out
}
/** Y a-t-il quelque chose à remplir, compte tenu des choix ? */
export const hasVariablesWith = (code: string, prefs: VarPrefs): boolean => splitBlock(code, prefs).some((p) => 'trame' in p || 'pick' in p)

/** Empreinte courte d'un texte (FNV-1a) : savoir si un bloc lié à une commande a été retouché à la main. */
export function textSum(t: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < t.length; i++) { h ^= t.charCodeAt(i); h = Math.imul(h, 0x01000193) }
  return (h >>> 0).toString(36)
}
/** Commande de 🧩 → bloc de note : {{ et }} (accolade seule dans une commande) redeviennent { et }. */
export const noteFormOf = (body: string) => body.replace(/\{\{/g, '{').replace(/\}\}/g, '}')
