/** Ce dont les éléments de l'éditeur ont besoin du reste de l'appli (rempli par l'appli au démarrage). */
export const ctx = {
  noteTitle: (_id: string): string | null => null,
  openNote: (_id: string): void => {},
  displayUrl: async (src: string): Promise<string> => src,
  editDrawing: (_src: string, _done: (newSrc: string) => void): void => {},
  toast: (_msg: string): void => {},
}
