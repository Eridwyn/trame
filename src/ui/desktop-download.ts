/**
 * « Télécharger la version bureau » : proposé dans l'appli web seulement (jamais dans Trame.exe).
 * Les fichiers de la dernière version publiée gardent toujours le même nom sur GitHub.
 */
import { h, dialog } from './dom'

export const REPO = 'https://github.com/Eridwyn/trame'
export const SETUP_URL = `${REPO}/releases/latest/download/Trame-setup.exe`
export const PORTABLE_URL = `${REPO}/releases/latest/download/Trame-windows.zip`

export function openDesktopDownload(): void {
  const link = (href: string, text: string, cls = 'btn') => h('a', { class: cls, href, target: '_blank', rel: 'noopener', textContent: text })
  const body = h('div', { class: 'dl-desk' },
    h('p', { textContent: 'Trame existe aussi en application pour Windows : elle s’ouvre sans navigateur, se met à jour toute seule et peut ranger ton coffre où tu veux (dossier, clé USB, NAS, Google Drive).' }),
    h('div', { class: 'dl-desk-btns' },
      link(SETUP_URL, '⬇ Installer pour Windows', 'btn primary'),
      link(PORTABLE_URL, 'Version portable (.zip, sans installation)')),
    h('p', { class: 'muted', textContent: 'Pour retrouver tes notes dans l’appli bureau, synchronise d’abord ce coffre (☁ : Google Drive, NAS ou dossier), puis choisis « J’ai déjà un coffre » au premier lancement. Windows peut afficher un avertissement SmartScreen : clique « Informations complémentaires » puis « Exécuter quand même ».' }),
    h('p', { class: 'muted' }, 'Toutes les versions et le code source : ', link(`${REPO}/releases`, 'GitHub', 'link-inline')))
  void dialog({ title: 'Version bureau de Trame', body, ok: 'Fermer', cancel: false })
}
