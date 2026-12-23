// Téléphone : une seule colonne (liste OU note), lecture par défaut, ✏️ pour modifier.
export const phoneQuery = typeof matchMedia === 'function' ? matchMedia('(max-width:760px)') : null
/** Fenêtre séparée étroite (Trame.exe) : elle garde la présentation d'ordinateur. */
let desktopLayout = false
export const isPhone = () => !desktopLayout && !!phoneQuery?.matches

/** Neutralise les règles « téléphone » de la feuille de style : une fenêtre de 500 px sur un PC n'est pas un téléphone. */
export function keepDesktopLayout() {
  desktopLayout = true
  for (const sheet of document.styleSheets) {
    let rules: CSSRuleList
    try { rules = sheet.cssRules } catch { continue }
    for (const r of rules) {
      if (!(r instanceof CSSMediaRule)) continue
      const m = r.media.mediaText
      const next = m.replace(/(max-width: ?|width ?<= ?)760px/g, '$11px').replace(/(min-width: ?|width ?>= ?)761px/g, '$11px') // les deux écritures (fabrication, développement)
      if (next !== m) r.media.mediaText = next
    }
  }
}

export type View = 'list' | 'note'
export const setView = (v: View) => {
  document.body.dataset.view = v
  // liste seule à l'écran (la zone <main> est cachée) : la barre latérale (une div, pour pouvoir changer
  // de rôle) devient le repère principal
  const side = typeof document !== 'undefined' ? document.querySelector('.side') : null
  side?.setAttribute('role', v === 'list' && isPhone() ? 'main' : 'complementary')
}
export const view = (): View => (document.body.dataset.view as View) || 'note'
