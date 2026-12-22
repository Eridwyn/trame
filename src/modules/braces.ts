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
