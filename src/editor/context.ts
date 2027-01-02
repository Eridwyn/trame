/** Ce dont les éléments de l'éditeur ont besoin du reste de l'appli (rempli par l'appli au démarrage). */
export interface NoteHit { id: string; title: string; folder: string }

export const ctx = {
  noteTitle: (_id: string): string | null => null,
  openNote: (_id: string): void => {},
  searchNotes: (_q: string): NoteHit[] => [],
  createNote: async (_title: string): Promise<NoteHit | null> => null,
  displayUrl: async (src: string): Promise<string> => src,
  /** L'éditeur de la note ouverte (et pas un aperçu, comme celui des « Versions ») : seul lui modifie un dessin. */
  isMainEditor: (_editor: unknown): boolean => true,
  /** Aller au titre n° i de la note ouverte (comme un clic dans le panneau Sommaire). */
  goToHeading: (_i: number): boolean => false,
  editDrawing: (_src: string | null, _done: (newSrc: string, plan: string | null) => void | Promise<void>, _view?: 'way' | 'dossier' | 'flou'): void => {},
  /** Le fil : cette case (position) contenait `old`, un geste de Trame vient de la changer */
  valueChanged: null as ((at: number, old: string) => void) | null,
  /** Le fil : un schéma de la note vient d'être refait par l'outil */
  drawingChanged: null as ((before: string, after: string) => void) | null,
  /** Garde la note telle qu'elle est dans « Versions », avec cette raison. */
  keepVersion: async (_why: string): Promise<void> => {},
  toast: (_msg: string, _ms?: number, _action?: { label: string; run: () => void; anywhere?: boolean; valid?: () => boolean; keys?: boolean }): void => {},
  openAI: (): void => {},
  /** Rend le focus à l'éditeur, curseur où il était (après la fermeture du dessin). */
  focusEditor: (): void => {},
  /** Onglet en lecture seule (un autre onglet de Trame écrit) : le dessin n'enregistre pas ses réglages. */
  readOnly: (): boolean => false,
  /** Bloc de code → commande à variables (null : module des commandes coupé) */
  codeToCommand: null as ((code: string, update: (text: string, id: string) => void) => void) | null,
  /** 0.3.10 : commande de 🧩 modifiée : proposer de mettre à jour les notes qui la contiennent */
  syncCommandNotes: null as ((id: string, body: string) => Promise<void>) | null,
  /** 0.3.10 : « ▶ Générer » sur un bloc de code à {variables} : remplir puis copier la commande complète */
  generateCommand: null as ((code: string, prefs: import('../modules/braces').VarPrefs, save: (p: import('../modules/braces').VarPrefs) => void) => void) | null,
  /** Petite question avec un champ (nom d'une variable…) : null si annulée */
  ask: async (_title: string, _value: string): Promise<string | null> => null,
}

/** Les liens de notes affichés se redessinent quand un titre change. */
export const linkPainters = new Set<() => void>()
export const repaintNoteLinks = () => linkPainters.forEach((f) => f())
