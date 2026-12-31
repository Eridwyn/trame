/** Commandes de Trame (palette « / », boutons du tableau de bord). */
import type { App } from './app'
import type { Command } from './palette'
import { h, toast, dialog } from './dom'
import { openImport, exportBackup } from './import'
import { openVaultSettings, lockNow } from './lock'
import { openModules, openCommandes } from '../modules/ui'
import { openDesktopDownload, REPO } from './desktop-download'
import { FONTS, TEXT_SIZES, saveFonts, savedFont, savedSize } from './fonts'
import { openThemes } from './apparence'
import { BAR_MODES, saveBar, savedBar } from './bar'
import { saveTheme, savedAccent, savedBg, saveTextWidth, BGS, ACCENTS, TEXT_WIDTHS, type Bg } from './themes'
import { openShortcuts } from './shortcuts'
import { openClipper } from '../clip/ui'
import { openExplorer } from './explorer'
import { askProject, undoFiling } from '../projets/offer'
import { active, inbox } from '../projets/projets'
import { lastFiling } from '../projets/undo'
import { canUndoThread, undoThread } from '../thread/watch'
import { openOrganize, undoOrganize, canUndoOrganize, openTemplatePicker, saveAsTemplate, openAI, openHelp } from './lazy'
import { chosen, turnChosen } from '../editor/table/rough'
import { openTools } from '../tools/panel'
import { calendarWidget, addTask, TODO_TITLE, gcalTrial, setGcalTrial } from '../calendar/ui'

/** Le calendrier dans une fenêtre (téléphone, ou tableau de bord coupé). */
function openCalendar(a: App) {
  const body = h('div', { class: 'cal-big' })
  const stop = calendarWidget(a, body)
  void dialog({ title: '📆 Calendrier', body, ok: 'Fermer', cancel: false, wide: true }).then(stop)
}
/** Le graphe est chargé à la demande (il n'alourdit pas le démarrage). */
const openGraph = (a: App, o?: { local?: boolean }) => void import('../graph/page').then((m) => m.openGraph(a, o)).catch((e) => toast('Graphe indisponible : ' + (e instanceof Error ? e.message : String(e))))
import { ctx } from '../editor/context'
import { insertNewDrawing } from '../editor/place-drawing'
import { isPhone } from './phone'
import { isDesktop, lieux } from '../platform/desktop'
import { manualUpdateCheck } from './update'
import { fold } from './dom'
import { version } from '../../package.json'
import { showWhatsNew } from './whatsnew'

const BG_ARGS: Record<string, Bg> = { systeme: 'auto', auto: 'auto', clair: 'light', sombre: 'dark', papier: 'sepia', nuit: 'black' }
const note = (app: App) => !!app.current && !app.atHome
const click = (sel: string) => () => (document.querySelector(sel) as HTMLButtonElement | null)?.click()

/** Une note où écrire : celle qui est ouverte, sinon une nouvelle. */
function noteToWrite(app: App): boolean {
  if (app.readOnly) { toast('Lecture seule'); return false }
  if (!note(app) || !app.canEdit()) { if (note(app) && isPhone()) app.setEditing(true); else app.newNote() }
  return app.canEdit()
}

let list: Command[] | null = null
export function appCommands(): Command[] {
  return (list ??= [
    { name: 'nouvelle', icon: '＋', label: 'Nouvelle note (Ctrl+Alt+N)', also: ['note', 'creer'], when: (a) => !a.readOnly, run: (a, arg) => a.newNote(arg) },
    { name: 'modele', icon: '📋', label: 'Nouvelle note depuis un modèle', also: ['template', 'gabarit'], mod: 'modeles', when: (a) => !a.readOnly, run: (a, arg) => void openTemplatePicker(a, undefined, arg) },
    { name: 'enregistrer-modele', icon: '📋', label: 'Enregistrer la note ouverte comme modèle', also: ['template'], mod: 'modeles', when: (a) => note(a) && !a.readOnly, run: (a) => void saveAsTemplate(a) },
    { name: 'agenda', icon: '📆', label: 'Calendrier : rendez-vous et échéances', also: ['calendrier', 'rdv', 'rendez-vous'], mod: 'agenda', run: (a) => openCalendar(a) },
    {
      name: 'google-agenda-essai', icon: '🧪', label: 'Google Agenda (essai, en attente de validation par Google) : activer ou couper sur cet appareil', also: ['gcal'], mod: 'agenda',
      run: () => { const on = !gcalTrial(); setGcalTrial(on); toast(on ? 'Google Agenda (essai) activé sur cet appareil : « Connecter Google Agenda » apparaît sous le calendrier' : 'Google Agenda (essai) coupé sur cet appareil') },
    },
    {
      name: 'tache', icon: '☑️', label: 'Nouvelle tâche (dans « À faire »)', also: ['todo', 'a-faire'], when: (a) => !a.readOnly,
      run: async (a, arg) => {
        const t = arg || (await dialog({ title: '☑️ Nouvelle tâche', input: '', placeholder: 'Rendre le TP 📅 2026-12-20', ok: 'Ajouter' })) || ''
        if (t && await addTask(a, t, null)) toast(`Tâche ajoutée dans « ${TODO_TITLE} »`)
      },
    },
    { name: 'jour', icon: '📅', label: 'Note du jour', also: ['journal', 'aujourdhui'], run: (a) => a.dailyNote() },
    { name: 'accueil', icon: '🏠', label: 'Tableau de bord (clic sur « Trame »)', also: ['tableau', 'home'], mod: 'tableau', run: (a) => a.showHome() },
    { name: 'graphe', icon: '🕸', label: 'Graphe des liens (Alt+G)', also: ['carte', 'liens'], mod: 'graphe', run: (a) => openGraph(a) },
    { name: 'graphe-local', icon: '🕸', label: 'Graphe autour de la note ouverte', mod: 'graphe', when: (a) => !!a.lastNoteId(), run: (a) => openGraph(a, { local: true }) },
    { name: 'synchro', icon: '☁', label: 'Synchronisation : Drive, NAS, dossier', also: ['sync', 'drive', 'nas'], run: (a) => void a.sync.openPanel() },
    { name: 'coffre', icon: '🛡', label: 'Coffre et sécurité : mot de passe, PIN, empreinte, clé de secours', also: ['securite', 'pin', 'mot-de-passe', 'empreinte', 'passkey'], run: (a) => void openVaultSettings(a, a.vault) },
    { name: 'verrouiller', icon: '🔒', label: 'Verrouiller maintenant (Ctrl+L)', also: ['lock'], run: (a) => void lockNow(a, a.vault) },
    { name: 'modules', icon: '🧩', label: 'Modules : outils affichés', also: ['profil'], run: () => openModules() },
    {
      name: 'theme', icon: '🎨', label: 'Thème : fond et couleur', also: ['couleur', 'sombre', 'clair'],
      args: [...BGS.map(([b, l]) => ({ name: Object.keys(BG_ARGS).find((k) => BG_ARGS[k] === b && k !== 'auto')!, label: 'Fond : ' + l })), ...ACCENTS.map(([id, l]) => ({ name: id, label: 'Couleur : ' + l }))],
      run: (_a, arg) => {
        const k = fold(arg)
        if (!k) { openThemes(); return }
        if (BG_ARGS[k]) { saveTheme(BG_ARGS[k], savedAccent()); toast('Thème : ' + arg); return }
        const acc = ACCENTS.find(([id, l]) => id === k || fold(l) === k)
        if (acc) { saveTheme(savedBg(), acc[0]); toast('Couleur : ' + acc[1]); return }
        openThemes()
      },
    },
    {
      name: 'largeur', icon: '↔', label: 'Largeur du texte des notes : confort, large, pleine largeur', also: ['pleine-largeur', 'texte', 'grand-ecran'],
      args: TEXT_WIDTHS.map(([w, l]) => ({ name: w, label: l })),
      run: (_a, arg) => {
        const k = fold(arg)
        const w = TEXT_WIDTHS.find(([id, l]) => id === k || fold(l) === k)
        if (w) { saveTextWidth(w[0]); toast('Largeur du texte : ' + w[1]); return }
        openThemes()
      },
    },
    {
      name: 'barre', icon: '▤', label: 'Barre d’écriture : légère (sur le texte sélectionné) ou complète', also: ['outils', 'boutons', 'mise-en-forme'],
      args: BAR_MODES.map(([id, l]) => ({ name: id, label: 'Barre ' + l.toLowerCase() })),
      run: (_a, arg) => {
        const m = BAR_MODES.find(([id]) => id === fold(arg))
        if (m) { saveBar(m[0]); toast(`Barre d’écriture : ${m[1].toLowerCase()}`); return }
        saveBar(savedBar() === 'legere' ? 'complete' : 'legere')
      },
    },
    {
      name: 'taille', icon: '🔠', label: 'Taille du texte des notes : petite, normale, grande, très grande', also: ['police', 'zoom', 'agrandir', 'texte'],
      args: [...TEXT_SIZES.map(([id, l]) => ({ name: id, label: 'Taille : ' + l })), ...FONTS.map(([id, l]) => ({ name: id, label: 'Police : ' + l }))],
      run: (_a, arg) => {
        const k = fold(arg)
        const s = TEXT_SIZES.find(([id, l]) => id === k || fold(l) === k)
        if (s) { saveFonts(savedFont(), s[0]); toast('Taille du texte : ' + s[1]); return }
        const f = FONTS.find(([id, l]) => id === k || fold(l) === k)
        if (f) { saveFonts(f[0], savedSize()); toast('Police des notes : ' + f[1]); return }
        openThemes()
      },
    },
    { name: 'tout-replier', icon: '▸', label: 'Tout replier : titres, blocs dépliants, images de la note', also: ['plier', 'replier', 'fold'], when: (a) => !a.readOnly, run: (a) => { if (!noteToWrite(a)) return; a.editor.chain().foldAll(true).run() } },
    { name: 'tout-deplier', icon: '▾', label: 'Tout déplier dans la note', also: ['deplier', 'deplie', 'unfold'], when: (a) => !a.readOnly, run: (a) => { if (!noteToWrite(a)) return; a.editor.chain().foldAll(false).run() } },
    { name: 'bloc-depliant', icon: '▸', label: 'Bloc dépliant (repliable) à l’endroit du curseur', also: ['toggle', 'repliable'], when: (a) => !a.readOnly, run: (a) => { if (!noteToWrite(a)) return; a.editor.chain().focus().toggleFoldBlock().run() } },
    { name: 'sommaire', icon: '📑', label: 'Insérer le sommaire dans la note', also: ['toc', 'plan', 'titres', 'table-des-matieres'], when: (a) => !a.readOnly, run: (a) => { if (!noteToWrite(a)) return; a.editor.chain().focus().insertSommaire().run() } },
    { name: 'importer', icon: '⇪', label: 'Importer : sauvegarde, Obsidian, dossier', also: ['restaurer'], when: (a) => !a.readOnly, run: (a) => void openImport(a) },
    { name: 'sauvegarder', icon: '💾', label: 'Télécharger une sauvegarde chiffrée (.zip)', also: ['export', 'backup'], run: (a) => void exportBackup(a) },
    { name: 'capturer', icon: '📥', label: 'Capturer une page web, un Word ou un PDF', also: ['web', 'clip'], mod: 'web', when: (a) => !a.readOnly, run: (a) => void openClipper(a) },
    {
      name: 'dessin', icon: '✏️', label: 'Nouveau dessin ou schéma (Alt+D)', also: ['schema'], mod: 'dessin', when: (a) => !a.readOnly,
      run: (a) => { if (!noteToWrite(a)) return; ctx.editDrawing(null, (src, plan) => insertNewDrawing(a.editor, src, plan)) },
    },
    { name: 'calcul-ip', icon: '🧮', label: 'Outils réseau : calcul IP, VLSM, ports, OSI (Alt+O)', also: ['ip', 'vlsm', 'reseau', 'masque'], mod: 'reseau', run: (a) => openTools(a.editor) },
    { name: 'ipv6', icon: '🌐', label: 'Calcul IPv6 : abréger, développer, découper un préfixe', also: ['ip', 'prefixe', 'slaac'], mod: 'reseau', run: (a) => openTools(a.editor, 'ipv6') },
    { name: 'ports', icon: '🔌', label: 'Ports : la liste, et les tiens', also: ['port', 'service'], mod: 'reseau', run: (a, arg) => openTools(a.editor, 'ports', arg) },
    { name: 'memo', icon: '📋', label: 'Mémos : tes propres tableaux', also: ['memos', 'tableau-memo'], mod: 'reseau', run: (a) => openTools(a.editor, 'memos') },
    { name: 'texte-en-tableau', icon: '▦', label: 'Ranger du texte en tableau (le texte choisi, sinon une fenêtre)', also: ['tableau', 'vrac', 'ranger-texte'], mod: 'reseau', when: (a) => !a.readOnly, run: (a) => { if (!noteToWrite(a)) return; if (!turnChosen(a.editor)) openTools(a.editor, 'texte', chosen(a.editor)?.text) } },
    { name: 'commandes', icon: '🧩', label: 'Commandes à variables (Alt+M)', also: ['config', 'variables'], mod: 'commandes', run: (a, arg) => void openCommandes(a.editor, arg || undefined) },
    { name: 'explorateur', icon: '🗂', label: 'Explorateur pleine page (Alt+E)', when: () => !isPhone(), run: (a) => openExplorer(a) },
    { name: 'ranger', icon: '✨', label: 'Ranger mes notes avec l’IA (plan de dossiers à cocher)', also: ['organiser', 'trier', 'classer'], mod: 'ia', when: (a) => !a.readOnly, run: (a) => void openOrganize(a) },
    { name: 'projet', icon: '📁', label: 'Nouveau projet', also: ['client', 'projets', 'organiser'], when: (a) => !a.readOnly, run: (a) => void askProject(a) },
    { name: 'trier', icon: '📥', label: 'Trier mes notes par projet', also: ['ranger', 'projets', 'organiser', 'classer'], when: (a) => !a.readOnly, run: (a) => a.showSort(inbox(a).length && active() ? 'ranger' : 'anciennes') },
    { name: 'annuler-tri', icon: '↶', label: 'Annuler le dernier rangement par projet', also: ['tri', 'projets'], when: (a) => !a.readOnly && !!lastFiling(), run: (a) => void undoFiling(a) },
    { name: 'annuler-fil', icon: '↶', label: 'Annuler le dernier « Changer partout »', also: ['fil', 'partout'], when: (x) => !x.readOnly && canUndoThread(), run: () => undoThread() },
    { name: 'annuler-rangement', icon: '↶', label: 'Annuler le dernier rangement par l’IA', mod: 'ia', when: () => canUndoOrganize(), run: (a) => {
      // audit 0.3.8 bis : en lecture seule, dit pourquoi au lieu de « 0 note remise en place »
      if (a.readOnly) { toast('Lecture seule : Trame est déjà ouverte dans un autre onglet'); return }
      void undoOrganize(a).then((k) => toast(`Rangement annulé : ${k} note(s) remise(s) en place`))
    } },
    { name: 'ia', icon: '✨', label: 'Assistant IA (Alt+I)', also: ['assistant', 'claude'], mod: 'ia', run: (a) => openAI(a) },
    { name: 'dossier', icon: '📁', label: 'Nouveau dossier', when: (a) => !a.readOnly, run: (a, arg) => void a.addFolder(undefined, arg || undefined) },
    { name: 'epingler', icon: '📌', label: 'Épingler / désépingler la note', when: note, run: click('#pinBtn') },
    { name: 'versions', icon: '🕘', label: 'Versions précédentes de la note', also: ['historique'], when: note, run: click('#versionsBtn') },
    { name: 'partager', icon: '📤', label: 'Partager la note (page, paquet chiffré, PDF)', also: ['pdf', 'imprimer'], when: note, run: click('#shareBtn') },
    { name: 'corbeille', icon: '🗑', label: 'Supprimer la note : corbeille (Ctrl+Maj+Suppr)', also: ['supprimer', 'effacer', 'poubelle'], when: (a) => note(a) && !a.current?.trashed, run: click('#delBtn') },
    { name: 'chercher', icon: '🔎', label: 'Chercher dans la note (Ctrl+F)', also: ['remplacer'], when: note, run: (a) => a.find.open() },
    { name: 'raccourcis', icon: '⌨', label: 'Raccourcis clavier (F1)', also: ['clavier'], run: () => openShortcuts() },
    { name: 'aide', icon: '❔', label: 'Aide : comment faire, avec un guide pas à pas', also: ['help', 'tuto', 'comment', 'guide'], run: (a, arg) => void openHelp(a, undefined, arg) },
    { name: 'reglages', icon: '⚙', label: 'Réglages et outils', also: ['parametres', 'options'], run: (a) => a.openSettings() },
    { name: 'version-bureau', icon: '🖥', label: 'Télécharger Trame pour Windows', also: ['windows', 'exe'], run: () => openDesktopDownload() },
    { name: 'nouveautes', icon: '✨', label: 'Quoi de neuf dans Trame', also: ['mise-a-jour', 'changements'], run: () => void showWhatsNew() },
    { name: 'a-propos', icon: 'ℹ', label: 'À propos de Trame', also: ['version', 'licence'], run: (a) => void openAbout(a) },
  ])
}

/** Commandes qui se font sur la note, donc dans sa fenêtre séparée ; les autres partent dans la fenêtre principale. */
const HERE = new Set(['theme', 'largeur', 'barre', 'taille', 'tout-replier', 'tout-deplier', 'bloc-depliant', 'sommaire', 'dessin', 'calcul-ip', 'ipv6', 'commandes', 'ia', 'epingler', 'versions', 'partager', 'corbeille', 'chercher', 'verrouiller', 'raccourcis'])
export const soloCommands = (solo: { ask(op: string, ...args: unknown[]): void }): Command[] =>
  appCommands().map((c) => (HERE.has(c.name) ? c : { ...c, run: (_a, arg) => solo.ask('command', c.name, arg) }))

export async function openAbout(app?: App) {
  const row = (icon: string, title: string, text: Node | string, ...end: (Node | null)[]) =>
    h('div', { class: 'sx-row' }, h('span', { class: 'sx-i', textContent: icon }),
      h('div', { class: 'sx-t' }, h('b', { textContent: title }), typeof text === 'string' ? h('small', { textContent: text }) : h('small', {}, text)), ...end)
  const btn = (label: string, run: () => void) => h('button', { type: 'button', class: 'btn small', textContent: label, onclick: run })
  const close = () => document.querySelector('.overlay')?.remove()
  const ext = (href: string, text: string) => h('a', { href, target: '_blank', rel: 'noopener noreferrer', textContent: text })
  const rows: (Node | null)[] = []
  if (isDesktop()) {
    // 0.3.10 : version, dossier des données et mises à jour, venus de « Coffre et sécurité »
    const l = await lieux().catch(() => null)
    rows.push(row('🖥', `Trame.exe ${version}`, l?.portable ? 'Portable : tout est rangé à côté de l’exe.' : l?.installe ? 'Installée sur ce PC.' : 'Version bureau.',
      app ? btn('Rechercher une mise à jour', () => { close(); void manualUpdateCheck(app as unknown as Parameters<typeof manualUpdateCheck>[0]) }) : null))
    if (l) {
      const copy = btn('Copier', () => { void navigator.clipboard.writeText(l.racine).then(() => toast('Chemin copié')) })
      copy.classList.add('ap-link')
      rows.push(row('📁', 'Dossier des données', h('span', { class: 'sx-path', textContent: l.racine }), copy))
    }
  } else rows.push(row('🌐', `Trame ${version}`, 'Version web : elle se met à jour toute seule.'))
  rows.push(row('📰', 'Quoi de neuf', 'Les nouveautés de chaque version.', btn('Voir', () => { close(); void showWhatsNew() })))
  const body = h('div', { class: 'about sx' },
    h('p', { textContent: 'Carnet de notes chiffré, local d’abord : tes notes restent chez toi (ce navigateur, ton PC, ton Drive ou ton NAS), personne d’autre ne peut les lire.' }),
    h('div', { class: 'sx-card' }, ...rows),
    h('div', { class: 'tp-label', textContent: 'Liens' }),
    h('div', { class: 'sx-card' },
      row('💻', 'Code source', h('span', {}, 'Logiciel libre (AGPL-3.0) · ', ext(REPO, 'github.com/Eridwyn/trame'))),
      row('🌐', 'Site de l’auteur', ext('https://www.markcha.fr', 'www.markcha.fr')),
      // 0.3.10 : soutien facultatif, discret (jamais de fenêtre qui s'ouvre toute seule)
      row('☕', 'Soutenir Trame', h('span', {}, 'Gratuite et elle le restera. Si elle te rend service : ', ext('https://ko-fi.com/markcha', 'ko-fi.com/markcha')))),
  )
  void dialog({ title: 'ℹ À propos', body, ok: 'Fermer', cancel: false })
}
