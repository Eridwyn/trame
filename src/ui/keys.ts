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
