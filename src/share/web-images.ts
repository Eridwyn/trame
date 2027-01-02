/** Page de lecture d'un lien refaite (images du web, ↻ Actualiser) : la note ouverte (#…) dans l'ancienne, à rouvrir. */
export const openedNote = (f: HTMLIFrameElement | null): string => f?.contentWindow?.location.hash ?? ''
/** libère une page remplacée */
export const forget = (src: string) => { if (src.startsWith('blob:')) URL.revokeObjectURL(src.split('#')[0]) }

/** Le bouton qui affiche les images gardées sur d'autres sites (retenues par cleanPage). */
export const webLabel = (n: number) => `🖼 Images du web (${n})`
export const WEB_TITLE = 'Afficher les images gardées sur d’autres sites. Ces sites verront ton adresse IP, comme quand tu les visites.'
