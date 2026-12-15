// Téléphone : une seule colonne (liste OU note), lecture par défaut, ✏️ pour modifier.
export const phoneQuery = typeof matchMedia === 'function' ? matchMedia('(max-width:760px)') : null
export const isPhone = () => !!phoneQuery?.matches

export type View = 'list' | 'note'
export const setView = (v: View) => { document.body.dataset.view = v }
export const view = (): View => (document.body.dataset.view as View) || 'note'
