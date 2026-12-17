/** Ce dont les éléments de l'éditeur ont besoin du reste de l'appli (rempli par l'appli au démarrage). */
export interface NoteHit { id: string; title: string; folder: string }

export const ctx = {
  noteTitle: (_id: string): string | null => null,
  openNote: (_id: string): void => {},
  searchNotes: (_q: string): NoteHit[] => [],
  createNote: async (_title: string): Promise<NoteHit | null> => null,
  displayUrl: async (src: string): Promise<string> => src,
  editDrawing: (_src: string | null, _done: (newSrc: string, plan: string | null) => void): void => {},
  toast: (_msg: string): void => {},
  openAI: (): void => {},
  /** Bloc de code → commande à variables (null : module des commandes coupé) */
  codeToCommand: null as ((code: string) => void) | null,
}

/** Les liens de notes affichés se redessinent quand un titre change. */
export const linkPainters = new Set<() => void>()
export const repaintNoteLinks = () => linkPainters.forEach((f) => f())
