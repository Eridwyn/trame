/**
 * Raccourcis clavier : on reconnaît la LETTRE tapée, pas la place de la touche.
 * e.code donne la position sur un clavier QWERTY : sur un AZERTY, la touche M a le code « Semicolon »
 * et la touche A le code « KeyQ ». On lit donc e.key, et e.code seulement quand e.key n'est pas une lettre
 * (Alt+lettre sur Mac donne un caractère spécial).
 */
export function letter(e: KeyboardEvent): string {
  const k = e.key
  if (k && k.length === 1 && /[a-z]/i.test(k)) return k.toLowerCase()
  const m = /^Key([A-Z])$/.exec(e.code)
  return m ? m[1].toLowerCase() : ''
}

/** Ctrl (ou Cmd) seul avec cette lettre, Maj si demandé, jamais Alt (AltGr = Ctrl+Alt sous Windows). */
export const ctrlKey = (e: KeyboardEvent, l: string, shift = false) =>
  (e.ctrlKey || e.metaKey) && !e.altKey && e.shiftKey === shift && letter(e) === l

/** Alt seul avec cette lettre (pas AltGr). */
export const altKey = (e: KeyboardEvent, l: string) =>
  e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && letter(e) === l

/**
 * Ctrl+Maj+0…4 (titres) : lu sur la PLACE de la touche (e.code Digit0…4), donc pareil en AZERTY
 * (où la touche donne & é " ' à sans Maj) et en QWERTY. Complète Ctrl+Alt+chiffre, que Windows
 * prend pour AltGr (AltGr+3 = #, AltGr+0 = @ en AZERTY). Renvoie 0 (texte normal) à 4, ou null.
 */
export function headingKey(e: KeyboardEvent): number | null {
  if (!(e.ctrlKey || e.metaKey) || !e.shiftKey || e.altKey) return null
  const m = /^(?:Digit|Numpad)([0-4])$/.exec(e.code)
  return m ? Number(m[1]) : null
}

/**
 * 0.3.10 : supprimer la note ouverte. Ctrl+Maj+Suppr partout ; Ctrl+Suppr seulement hors d'un champ de texte
 * (dans le texte, Ctrl+Suppr efface le mot suivant, comme partout ailleurs). Sur Mac : Cmd à la place de Ctrl.
 */
export function deleteNoteKey(e: KeyboardEvent, inText: boolean): boolean {
  if (!(e.ctrlKey || e.metaKey) || e.altKey || e.key !== 'Delete') return false
  return e.shiftKey || !inText
}
