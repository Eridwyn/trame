// Téléphone : une seule colonne (liste OU note), lecture par défaut, ✏️ pour modifier.
export const phoneQuery = typeof matchMedia === 'function' ? matchMedia('(max-width:760px)') : null
export const isPhone = () => !!phoneQuery?.matches

export type View = 'list' | 'note'
export const setView = (v: View) => {
  document.body.dataset.view = v
  // liste seule à l'écran (la zone <main> est cachée) : la barre latérale (une div, pour pouvoir changer
  // de rôle) devient le repère principal
  const side = typeof document !== 'undefined' ? document.querySelector('.side') : null
  side?.setAttribute('role', v === 'list' && isPhone() ? 'main' : 'complementary')
}
export const view = (): View => (document.body.dataset.view as View) || 'note'
