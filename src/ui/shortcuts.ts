/** Liste de tous les raccourcis (F1 ou Ctrl+/), selon les modules allumés. */
import { h, dialog } from './dom'
import { isOn, type ModuleId } from '../modules/modules'
import { isDesktop } from '../platform/desktop'

type Row = [keys: string, what: string, mod?: ModuleId]
const SECTIONS: [string, Row[]][] = [
  ['Partout', [
    ['F1 · Ctrl+/', 'Cette liste des raccourcis'],
    ['Ctrl+K · Ctrl+P', 'Palette : chercher une note, ou « / » pour une commande (/synchro, /theme sombre, /graphe…). Dans le texte d’une note, Ctrl+K reste « lien web »'],
    ['Ctrl+Alt+N', 'Nouvelle note'],
    ['Ctrl+Maj+Suppr', 'Supprimer la note ouverte : elle va à la corbeille, après confirmation, et Ctrl+Z la remet. Hors du texte, Ctrl+Suppr suffit'],
    ['Alt+← · Alt+→', 'Note précédente · suivante (aussi les boutons ← → en haut et les boutons latéraux de la souris)'],
    ['Ctrl+^ · Ctrl+$', 'Pareil (Ctrl+[ · Ctrl+] sur un clavier QWERTY, comme Notion)'],
    ['Ctrl+Maj+F', 'Rechercher dans toutes les notes'],
    ['Alt+E', 'Explorateur pleine page (ouvrir / fermer)'],
    ['Alt+G', 'Graphe des liens (ouvrir / fermer)', 'graphe'],
    ['Clic sur « Trame »', 'Tableau de bord (accueil)', 'tableau'],
    ['Ctrl+²', 'Masquer / montrer la barre latérale'],
    ['Ctrl+S', 'Enregistrer tout de suite (Trame enregistre déjà tout seul)'],
    ['Ctrl+L', 'Verrouiller le coffre'],
    ['Échap', 'Fermer la fenêtre ou le panneau ouvert'],
  ]],
  ['Dans la note', [
    ['Ctrl+F', 'Chercher dans la note (2e fois : dans toutes les notes)'],
    ['Ctrl+H', 'Chercher et remplacer'],
    ['Entrée · Maj+Entrée', 'Résultat suivant · précédent'],
    ['Ctrl+Alt+Entrée', 'Tout remplacer'],
    ['Ctrl+K', 'Lien web sur le texte choisi'],
    ['Ctrl+V', 'Coller du texte, une capture d’écran, une image'],
    ['Ctrl+Z · Ctrl+Y', 'Annuler · rétablir'],
    ['Alt+D', 'Nouveau dessin / schéma', 'dessin'],
    ['Alt+M', 'Commandes à variables', 'commandes'],
    ['Alt+O', 'Outils réseau', 'reseau'],
    ['Alt+I', 'Assistant IA (ouvrir / fermer)', 'ia'],
  ]],
  ['Mise en forme', [
    ['Ctrl+B · Ctrl+I · Ctrl+U', 'Gras · italique · souligné'],
    ['Ctrl+Maj+S', 'Barré'],
    ['Ctrl+E', 'Code dans le texte'],
    ['Ctrl+Maj+H', 'Surligner'],
    ['Ctrl+Maj+X', 'Flouter une donnée confidentielle, une colonne choisie, une zone d’image ou de dessin (ou retirer le flou)'],
    ['Ctrl+Maj+1 … 4 · Ctrl+Alt+1 … 4', 'Titre 1 à 4 (chiffres de la rangée du haut ; Ctrl+Alt peut être pris par AltGr sous Windows)'],
    ['Ctrl+Maj+0 · Ctrl+Alt+0', 'Texte normal'],
    ['Ctrl+Alt+C', 'Bloc de code'],
    ['Ctrl+Maj+8 · Ctrl+Maj+7 · Ctrl+Maj+9', 'Puces · numéros · tâches'],
    ['Ctrl+Maj+B', 'Citation'],
    ['Ctrl+Maj+L · E · R · J', 'Aligner à gauche · centrer · à droite · justifier'],
    ['Tab · Maj+Tab', 'Indenter · désindenter une liste'],
    ['Maj+Entrée', 'Retour à la ligne sans nouveau paragraphe'],
  ]],
  ['Dans un tableau', [
    ['Entrée', 'Case du dessous (sur la dernière ligne : une ligne de plus)'],
    ['Maj+Entrée', 'À la ligne, dans la même case'],
    ['Tab · Maj+Tab', 'Case suivante · précédente'],
    ['Alt+Maj+flèches', 'Déplacer la ligne ou la colonne'],
    ['Espace', 'Cocher ou décocher, dans une colonne de cases'],
    ['Ctrl+Maj+V', 'Coller en texte, sans en faire un tableau'],
  ]],
  ['Saisie rapide (comme Markdown / Obsidian), en début de ligne', [
    ['# · ## · ### · ####  puis espace', 'Titre 1 à 4'],
    ['-  ou  *  puis espace', 'Liste à puces'],
    ['1.  puis espace', 'Liste numérotée'],
    ['[]  ou  - [ ]  puis espace', 'Liste de tâches ([x] : déjà cochée)'],
    ['>  puis espace', 'Citation'],
    ['> [!info] · > [!warning] · > [!success]', 'Encadré info · attention · validé'],
    ['```  puis Entrée', 'Bloc de code (```powershell, ```bash, ```cisco-ios… pour la couleur)'],
    ['---', 'Ligne de séparation'],
    ['| Nom | IP |  puis Entrée', 'Tableau avec ces colonnes'],
    ['/', 'Insérer : tableau, image, encadré, titre… (en début de ligne ou après une espace)'],
    ['Alt+F10', 'Aller à la barre d’écriture au clavier'],
    ['[[', 'Lien vers une autre note'],
  ]],
  ['Saisie rapide dans le texte', [
    ['**gras**', 'Gras'],
    ['*italique*  ou  _italique_', 'Italique'],
    ['`code`', 'Code dans le texte'],
    ['~~barré~~', 'Barré'],
    ['==surligné==', 'Surligné'],
    ['[texte](https://…)', 'Lien web'],
  ]],
  ['Explorateur pleine page', [
    ['Ctrl+F', 'Chercher'],
    ['Flèches · Entrée', 'Se déplacer · ouvrir'],
    ['Ctrl+clic · Maj+clic · Ctrl+A', 'Sélection multiple · tout'],
    ['Suppr', 'Mettre à la corbeille'],
  ]],
]

const kbd = (s: string) => {
  const span = h('span', { class: 'sc-keys' })
  // découpe « Ctrl+Maj+F · F1 » en touches
  s.split(/( · | {2}ou {2}| {2}puis | {2})/).forEach((part) => {
    if (/^( · | {2}ou {2}| {2}puis | {2})$/.test(part)) span.append(h('span', { class: 'sc-sep', textContent: part.trim() === '·' ? ' ou ' : ' ' + part.trim() + ' ' }))
    else if (part) span.append(h('kbd', { textContent: part }))
  })
  return span
}

export function openShortcuts() {
  if (document.querySelector('.sc-list')) return
  const body = h('div', { class: 'sc-list' })
  for (const [title, rows] of SECTIONS) {
    const list = rows.filter(([, , mod]) => !mod || isOn(mod))
    if (!list.length) continue
    body.append(h('h4', { textContent: title }), h('div', { class: 'sc-grid' }, ...list.flatMap(([k, w]) => [kbd(k), h('span', { textContent: w })])))
  }
  if (!isDesktop()) {
    body.append(h('p', { class: 'sc-note', innerHTML:
      'Un raccourci ouvre un outil du navigateur au lieu d’agir dans Trame ? Certains navigateurs (Vivaldi surtout) gardent pour eux ' +
      '<kbd>Ctrl+K</kbd>, <kbd>Ctrl+H</kbd>, <kbd>Ctrl+E</kbd>, <kbd>Ctrl+L</kbd> ou <kbd>Ctrl+Maj+E</kbd>. Dans Vivaldi : ' +
      'dans les autorisations du site (icône à gauche de l’adresse, ou Réglages › Confidentialité et sécurité), autorise Trame à « prioriser les raccourcis du site » (Vivaldi 7.4 et plus).' }))
  }
  void dialog({ title: '⌨ Raccourcis clavier', body, ok: 'Fermer', cancel: false, wide: true })
  requestAnimationFrame(() => { const d = body.closest('.dlg'); if (d) d.scrollTop = 0 }) // le bouton Fermer a le focus : on garde le haut de la liste visible
}

/** F1, Ctrl+/ (Ctrl+Maj+: en AZERTY) ou Ctrl+/ du pavé numérique. */
export function wireShortcuts() {
  document.addEventListener('keydown', (e) => {
    const slash = (e.ctrlKey || e.metaKey) && !e.altKey && (e.key === '/' || e.code === 'NumpadDivide' || e.code === 'Slash')
    const f1 = e.key === 'F1' && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey
    if (!slash && !f1) return
    e.preventDefault(); e.stopPropagation()
    openShortcuts()
  }, true)
}
