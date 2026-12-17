import { isTemplateFolder } from '../templates/templates'

/**
 * Dossier d'une nouvelle note : celui choisi dans la barre latérale (`picked`, même « Modèles » : c'est voulu),
 * sinon celui de la note ouverte, sinon le premier dossier. Jamais « Modèles » ni ses sous-dossiers par défaut :
 * une note rangée là deviendrait un modèle sans le dire (hors « À faire », calendrier et rangement).
 */
export function newNoteFolder(picked: string | null, current: string | undefined, folders: readonly string[]): string {
  if (picked) return picked
  if (current && !isTemplateFolder(current)) return current
  return folders.find((f) => !isTemplateFolder(f)) ?? 'Général'
}
