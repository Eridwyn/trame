/**
 * Les guides : une suite d'étapes, chacune montrant un vrai bouton de Trame. Le moteur (guide.ts) regarde où en est
 * la personne et éclaire l'étape suivante ; rien n'est fait à sa place, sauf si elle demande « Montre-moi ».
 *
 * Dans les textes, § devient « Clique sur » ou « Touche » selon l'appareil, et {x} dessine un bouton.
 */
import { TextSelection } from '@tiptap/pm/state'
import type { App } from '../ui/app'
import { view } from '../ui/phone'
import { isDesktop } from '../platform/desktop'
import { isNetSrc } from '../share/net'
import { config, loadConfig, missing } from '../ai/providers'
import { candidates } from '../ai/organize'

export interface Ctx {
  app: App
  phone: boolean
  /** Au départ du guide : le texte de la note et le nombre de notes, pour voir ce qui a changé. */
  before: { text: string; notes: number }
}
/** Élément à éclairer : un sélecteur, ou une fonction. */
type Where = string | ((c: Ctx) => Element | null | undefined)
export interface Step {
  at: Where
  text: string | ((c: Ctx) => string)
  /** L'étape ne sert que dans ce cas (téléphone, pas de tableau dans la note…). Une fois vrai, elle compte jusqu'au bout. */
  when?(c: Ctx): boolean
  /** Déjà fait ? Sans cette règle, une étape est passée dès que le bouton de la suivante est à l'écran. */
  done?(c: Ctx): boolean
  /** À faire avant la suite, même si le bouton d'une étape suivante est déjà visible. */
  must?: boolean
  /** Dernière étape à lire : la personne choisit seule, « Compris » termine. */
  read?: boolean
  /** Ce qui manque s'apprend avec un autre guide, lancé d'ici. */
  go?: string
  /** Une fois faite, elle le reste (le curseur quitte la note dès qu'on touche une liste de la barre). */
  once?: boolean
  /** « Montre-moi » : le geste, s'il ne s'agit pas d'un simple clic. */
  show?(c: Ctx, el: HTMLElement): void
}
export interface Guide {
  /** Ce que la personne veut faire, à l'infinitif. */
  name: string
  /** Dit à la fin. */
  after: string | ((c: Ctx) => string)
  /** Le dernier bouton ouvre quelque chose à finir soi-même : on dit « À toi ! », pas « C'est fait ». */
  yours?: boolean
  /** Le guide porte sur la note ouverte : en changer pose la question. */
  note?: boolean
  /** Utilisable ici ? Sinon, pourquoi. */
  no?(c: Ctx): string | null
  /** À lire dans le coffre avant de poser la question ci-dessus. */
  ready?(): Promise<unknown>
  steps: Step[]
}

const q = <T extends HTMLElement = HTMLElement>(s: string, root: ParentNode = document) => root.querySelector<T>(s)
/** Vraiment à l'écran : affiché, et pas dans une partie cachée. */
export const shown = (el: Element | null | undefined): el is HTMLElement => !!el && el.isConnected && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden'
/** Premier bouton visible qui contient ce texte, dans la fenêtre du dessus d'abord. */
const button = (text: string | RegExp, sel = 'button,a.btn,label') => () => {
  const boxes = [...document.querySelectorAll('.overlay,.ctxmenu')].reverse()
  for (const box of [...boxes, ...(boxes.length ? [] : [document])]) {
    const b = [...box.querySelectorAll(sel)].find((x) => shown(x) && (typeof text === 'string' ? x.textContent!.includes(text) : text.test(x.textContent!.trim())))
    if (b) return b
  }
  return null
}
const inDialog = (sel: string) => () => [...document.querySelectorAll('.overlay')].reverse().map((o) => [...o.querySelectorAll(sel)].find(shown)).find(Boolean) ?? null
const tool = (title: string) => `#toolbar button[title^="${title}"]`
const editor = (c: Ctx) => c.app.editor
const type = (el: HTMLElement, text: string) => {
  const f = el as HTMLInputElement
  f.focus(); f.value = text
  f.dispatchEvent(new Event('input', { bubbles: true })); f.dispatchEvent(new Event('change', { bubbles: true }))
}
const filled = (sel: Where) => (c: Ctx) => { const el = (typeof sel === 'string' ? q(sel) : sel(c)) as HTMLInputElement | null; return !!el && el.value.trim() !== '' }

// ------------------------------------------------------------------ étapes communes

/** La liste des notes à l'écran : au téléphone c'est une page à part, sur PC elle peut être masquée. */
const LIST: Step = {
  must: true, done: (c) => (c.phone ? view() === 'list' : shown(q('.side'))),
  at: (c) => q(c.phone ? '#listBtn' : '#sideOpen'),
  text: (c) => (c.phone ? 'Touche {☰} pour revenir à la liste.' : 'Clique sur {⟩⟩} pour afficher la liste.'),
}
/** La liste montre la corbeille, ou un dossier vide : il faut d'abord revenir à toutes les notes. */
const lost = (c: Ctx) => c.app.store.active.length > 0 && shown(q('#folders')) && !q('.side .note-item:not(:has(.btn))') // .btn : « Restaurer »
const OPEN: Step = {
  must: true, done: (c) => !!c.app.current && !c.app.current.trashed && !c.app.atHome && !(c.phone && view() === 'list'),
  at: (c) => (lost(c) ? q('#folders .folder') : null) ?? q('.side .note-item:not(:has(.btn))') ?? q(c.app.store.active.length ? (c.phone ? '#listBtn' : '#sideOpen') : '#newNote'),
  text: (c) => (!c.app.store.active.length ? 'Commence par créer une note.' : lost(c) ? 'Reviens d’abord à {📚 Toutes les notes}.' : 'Ouvre la note où tu veux le faire.'),
}
const PENCIL: Step = {
  when: (c) => c.phone, must: true, done: (c) => c.app.canEdit(),
  at: '#editBtn', text: 'Touche le crayon {✏️}, pour pouvoir modifier.',
}
const writable = (c: Ctx) => {
  if (c.app.readOnly) return 'Trame est ouverte dans un autre onglet : ici, tu peux seulement lire. Ferme l’autre onglet, puis recommence.'
  if (c.app.space.full) return 'Le stockage est plein : tes notes sont en lecture seule. Fais d’abord de la place.'
  return null
}
const inNote = (c: Ctx) => writable(c) ?? (c.app.current?.trashed ? 'Cette note est dans la corbeille : restaure-la d’abord, ou ouvre une autre note.' : null)
/** Du texte à sélectionner, sinon on en écrit d'abord. */
const WRITE = (sample: string): Step => ({
  when: (c) => !!c.app.current && !editor(c).state.doc.textContent.trim(), must: true,
  done: (c) => !!editor(c).state.doc.textContent.trim(),
  at: '#editorHost .ProseMirror', text: 'Cette note est vide. Écris une phrase.',
  show: (c) => { editor(c).chain().focus().insertContent(sample).run() },
})
const firstText = (c: Ctx) => {
  let at: { from: number; to: number } | null = null
  editor(c).state.doc.descendants((n, pos, parent) => {
    if (at || !n.isText || parent?.type.spec.code) return !at
    const words = /^\s*\S+(?:\s+\S+){0,3}/.exec(n.text!)
    if (words && words[0].trim().length > 1) at = { from: pos, to: pos + words[0].length }
    return !at
  })
  return at as { from: number; to: number } | null
}
/** Première ligne de texte ordinaire. */
const firstBody = (c: Ctx) => { let at = 0; editor(c).state.doc.forEach((n, pos) => { if (!at && n.type.name === 'paragraph' && n.content.size) at = pos + 1 }); return at || null }
const SELECT = (what: string): Step => ({
  must: true, done: (c) => (editor(c).state.selection instanceof TextSelection && !editor(c).state.selection.empty) || c.app.editor.isActive('comment') || !!q('.overlay'),
  at: (c) => { const t = firstText(c); const n = t && editor(c).view.domAtPos(t.from + 1).node; return (n instanceof Element ? n : n?.parentElement)?.closest('p,h1,h2,h3,h4,li') ?? q('#editorHost .ProseMirror') },
  text: (c) => (c.phone ? `Appuie longuement sur un mot pour choisir ${what}.` : `Sélectionne ${what}, en glissant avec la souris.`),
  show: (c) => { const t = firstText(c); if (t) editor(c).chain().focus().setTextSelection(t).run() },
})
const hasTable = (c: Ctx) => { let yes = false; editor(c).state.doc.descendants((n) => { if (n.type.name === 'table') yes = true; return !yes }); return yes }
const net = (label: string) => [...document.querySelectorAll('.tr-net button')].find((b) => shown(b) && b.textContent === label)
/** Un bouton sous le schéma de la note ; sans schéma, on ouvre l'outil pour en faire un. */
const NET = (name: string, label: string, after: string, empty: string): Guide => ({
  yours: true, name, note: true, no: (c) => inNote(c) ?? moduleOff('dessin', 'Dessins et schémas')(),
  after: (c) => (hasNet(c) ? after : empty),
  steps: [OPEN, { ...PENCIL, when: (c) => c.phone && !hasNet(c) }, {
    at: (c) => (hasNet(c) ? net(label) ?? net('Modifier') : q(tool('Dessin / schéma'))),
    text: (c) => (hasNet(c) ? (net(label) ? `§ {${label}}, sous le schéma.` : 'Ce schéma garde son ancien aspect. § {Modifier}, puis {Passer au nouveau style}.') : 'Il n’y a pas de schéma dans cette note. § {✏️} pour en faire un.'),
  }],
})
const hasNet = (c: Ctx) => { let yes = false; editor(c).state.doc.descendants((n) => { if (n.type.name === 'drawing' && isNetSrc(n.attrs.src)) yes = true; return !yes }); return yes }
const TABLE: Step = {
  when: (c) => !!c.app.current && !hasTable(c), must: true, done: (c) => hasTable(c) || !!q('.tr-size'),
  at: tool('Insérer un tableau'), text: 'Il n’y a pas de tableau dans cette note. § {▦} pour en ajouter un.',
}
const SIZE: Step = {
  when: (c) => !!c.app.current && !hasTable(c), must: true, done: hasTable,
  at: '.tr-size>div', text: 'Choisis sa taille sur le petit quadrillage.', show: () => q('.tr-size button.on:nth-child(19)')?.click(),
}
const CELL: Step = {
  must: true, done: (c) => editor(c).isActive('table'),
  at: '#editorHost table', text: (c) => `${c.phone ? 'Touche' : 'Clique dans'} une case. La barre «Tableau» apparaît.`,
  show: (c) => {
    let at = 0
    editor(c).state.doc.descendants((n, pos) => { if (!at && n.type.name === 'tableCell') at = pos + 2; return !at })
    if (!at) editor(c).state.doc.descendants((n, pos) => { if (!at && n.type.name === 'tableHeader') at = pos + 2; return !at })
    editor(c).chain().focus().setTextSelection(at).run()
  },
}
const EDIT = [OPEN, PENCIL]
/** Curseur dans la note : là où la suite s'ajoutera. */
const CURSOR: Step = {
  must: true, once: true, done: (c) => editor(c).view.hasFocus() || !!q('.overlay'), at: '#editorHost .ProseMirror',
  text: (c) => `${c.phone ? 'Touche' : 'Clique dans'} la note, là où tu veux l’ajouter.`, show: (c) => { editor(c).chain().focus('end').run() },
}
/** Le menu ⋯ de la note, au téléphone seulement. */
const MORE: Step = { when: (c) => c.phone, at: '#moreBtn', text: 'Touche {⋯}, le menu de la note.' }
const SHARE: Step[] = [OPEN, MORE, {
  at: (c) => (c.phone ? button('Partager', '.ctxmenu button')() : q('#shareBtn')),
  text: (c) => (c.phone ? 'Touche {📤 Partager}.' : 'Clique sur {📤}, en haut de la note.'),
}]
const viaDrive = () => [...document.querySelectorAll<HTMLSelectElement>('.p2p-opts select')].find((s) => [...s.options].some((o) => o.value === 'drive'))
const out = (name: string) => button(name, '.sh-out')
const SETTINGS: Step[] = [{ ...LIST, done: (c) => LIST.done!(c) || !!q('.overlay') }, { at: '#settingsBtn', text: '§ {⚙ Réglages et outils}, en bas de la liste.' }]
const setting = (id: string, name: string): Step => ({ at: `#${id}`, text: `§ {${name}}.` })
const SYNC: Step[] = [{ ...LIST, done: (c) => LIST.done!(c) || !!q('.overlay') }, { at: '#syncBtn', text: '§ {☁}, en haut de la liste.' }]
const palette = (cmd: string, label: string): Step[] => [
  { ...LIST, done: (c) => LIST.done!(c) || !!q('.overlay') },
  { at: '#paletteBtn', text: (c) => `§ {${c.phone ? '🔍 Chercher' : '⌘ Ctrl+K'}}, en bas de la liste.` },
  { at: '.overlay input[role=combobox]', text: `Écris {/${cmd}}.`, show: (_c, el) => type(el, '/' + cmd) },
  { at: () => [...document.querySelectorAll('.overlay [role=option]')].find((x) => x.textContent!.includes('/' + cmd)), text: `§ {${label}}, ou fais {Entrée}.`, show: (_c, el) => { el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })); el.click() } },
]
const CLIP: Step[] = [{ ...LIST, done: (c) => LIST.done!(c) || !!q('.overlay') }, { at: '#clipBtn', text: '§ {📥}, à côté de «Nouvelle note».' }]
const AI = '.ai-panel:not([hidden])'
const AI_OPEN: Step = { at: tool('Assistant IA'), text: '§ {✨}, dans la barre d’outils.' }
const AI_KEY: Step = { when: () => shown(q(`${AI} .ai-warn button`)), must: true, done: () => !shown(q(`${AI} .ai-warn button`)), at: `${AI} .ai-warn button`, text: 'L’assistant n’est pas encore branché : on commence par là.', go: 'ia-brancher' }
const moduleOff = (id: string, name: string) => () => (q(`[data-mod="${id}"]`)?.hidden ? `Le module «${name}» est coupé. Rallume-le dans {⚙ Réglages et outils}, {🧩 Modules}.` : null)

// ------------------------------------------------------------------ les guides (même identifiant que la fiche)

export const GUIDES: Record<string, Guide> = {
  // ---------- Débuter
  aide: {
    yours: true, name: 'Te servir de l’aide', after: 'Écris quelques mots, et choisis {Me guider}.',
    steps: [LIST, { at: '#helpBtn', text: '§ {?}, en bas de la liste.' }, { at: '.help-panel input[type=search]', text: 'Écris ce que tu veux faire, par exemple «couleur».', done: filled('.help-panel input[type=search]'), show: (_c, el) => type(el, 'couleur') }],
  },
  'premiere-note': {
    name: 'Écrire ta première note', after: 'Tout s’enregistre tout seul, au fur et à mesure.', no: writable,
    steps: [
      { ...LIST, done: (c) => LIST.done!(c) || c.app.store.active.length > c.before.notes }, { must: true, done: (c) => c.app.store.active.length > c.before.notes, at: '#newNote', text: '§ {＋ Nouvelle note}.' },
      { must: true, done: filled('#title'), at: '#title', text: 'Donne-lui un titre.', show: (_c, el) => type(el, 'Ma première note') },
      { must: true, done: (c) => !!editor(c).state.doc.textContent.trim(), at: '#editorHost .ProseMirror', text: 'Écris ici ce que tu veux.', show: (c) => { editor(c).chain().focus().insertContent('Ceci est ma première note.').run() } },
    ],
  },
  modules: { yours: true, name: 'Cacher ce qui ne te sert pas', after: 'Rien n’est effacé : tu peux tout rallumer au même endroit.', steps: [...SETTINGS, setting('modulesBtn', '🧩 Modules'), { at: inDialog('.dlg input[type=checkbox], .dlg button[data-profile], .dlg .btn'), text: 'Choisis un profil tout fait, ou décoche ce qui ne te sert pas.', read: true }] },
  apparence: { yours: true, name: 'Changer les couleurs de Trame', after: '{Revenir au thème d’origine} annule tout.', steps: [...SETTINGS, setting('themeBtn', '🎨 Apparence'), { at: inDialog('.dlg button:not(.dlg-btns button)'), text: 'Choisis ce qui te plaît : Trame change tout de suite.', read: true }] },

  // ---------- Partager
  'envoyer-lien': {
    name: 'Envoyer un lien direct', after: 'Colle le lien où tu veux. Laisse Trame ouverte pour que la personne ait la version complète.', no: writable,
    steps: [...SHARE, { at: out('Lien à envoyer'), text: '§ {🔗 Lien à envoyer}.' }, { at: button('Créer le lien', '.btn.primary'), text: 'Règle la durée si tu veux, puis {Créer le lien}.' }, { at: button(/Copier le lien$/), text: 'Ton lien est prêt : {📋 Copier le lien}.' }],
  },
  'lien-drive': {
    name: 'Envoyer un lien par Google Drive', after: 'Colle le lien où tu veux. Il se lit même quand ton appareil est éteint.', no: writable,
    steps: [...SHARE, { at: out('Lien à envoyer'), text: '§ {🔗 Lien à envoyer}.' },
      {
        at: () => viaDrive() ?? q('.p2p-opts'),
        done: () => [...document.querySelectorAll<HTMLSelectElement>('.p2p-opts select')].some((s) => s.value === 'drive'),
        text: () => (viaDrive() ? 'Ouvre cette liste et choisis «Déposé sur ton Google Drive».' : 'Google Drive n’est pas proposé ici. Ouvre Trame sur trame.markcha.fr, ou garde le lien direct.'), show: (_c, el) => type(el, 'drive'),
      },
      { at: button('Créer le lien', '.btn.primary'), text: 'Règle la durée si tu veux, puis {Créer le lien}. Si Google s’ouvre, choisis ton compte : je t’attends.' }, { at: button(/Copier le lien$/), text: 'Ton lien est prêt : {📋 Copier le lien}.' }],
  },
  'mes-liens': { yours: true, name: 'Retrouver tes liens', after: '{Révoquer} coupe un lien pour de bon.', steps: [...SHARE, { at: '.sh-links', text: 'Tes liens sont ici, tout en bas. Il n’y en a pas encore ? Crée-en un avec {🔗 Lien à envoyer}.', read: true }] },
  'page-web': { name: 'Donner une note en fichier', after: 'Le fichier est dans tes téléchargements. Il s’ouvre dans n’importe quel navigateur.', steps: [...SHARE, { at: out('Page web'), text: '§ {🌐 Page web} : le fichier se télécharge.' }] },
  pdf: { yours: true, name: 'Faire un PDF', after: 'Dans la fenêtre d’impression, choisis «Enregistrer au format PDF».', steps: [...SHARE, { at: out('PDF'), text: '§ {🖨 PDF}. La fenêtre d’impression s’ouvre.' }] },

  // ---------- Écrire
  commenter: {
    name: 'Commenter un passage', after: 'La prochaine fois : sélectionne, puis {💬}.', note: true, no: inNote,
    steps: [...EDIT, WRITE('Le routeur a une sous-interface par VLAN.'), SELECT('le passage à commenter'), { at: tool('Commenter'), text: '§ {💬}.' },
      { at: inDialog('.dlg-in'), done: filled(inDialog('.dlg-in')), text: 'Écris ta remarque.', show: (_c, el) => type(el, 'À vérifier') }, { at: button(/^(Ajouter|Enregistrer)$/), text: '§ {Ajouter}.' }],
  },
  flouter: {
    name: 'Flouter un mot de passe', after: 'Un clic dessus propose de le voir, de le copier ou de ne plus le flouter.', note: true, no: inNote,
    steps: [...EDIT, WRITE('Azerty-1234'), SELECT('la donnée à cacher'), { at: tool('Flouter une donnée'), text: '§ {Flouter}, l’œil barré.' }],
  },
  'taille-police': { name: 'Changer la taille ou la police', after: 'La prochaine fois : sélectionne, puis {Aa}.', note: true, no: inNote, steps: [...EDIT, WRITE('Un texte à agrandir.'), SELECT('le texte à changer'), { at: '.tb-aa>button', text: '§ {Aa}.' }, { at: '.aa-menu.open', text: 'Choisis une taille ou une police.', show: () => [...document.querySelectorAll<HTMLElement>('.aa-menu .aa-i')].find((b) => b.textContent === 'Grand')?.click() }] },
  'couleur-texte': { name: 'Surligner du texte', after: '{A}, juste à côté, colore les lettres de la même façon.', note: true, no: inNote, steps: [...EDIT, WRITE('Un mot important.'), SELECT('le texte à marquer'), { at: '.hlpal .pal-open', text: '§ la petite flèche {▾}, à côté de {✎}.' }, { at: '.hlpal .pal.open', text: 'Choisis ta couleur.', show: () => q('.hlpal .pal.open .pal-sw')?.click() }] },
  encadre: { name: 'Ajouter un encadré', after: 'Un second appui sur le même bouton enlève l’encadré. Le texte reste.', note: true, no: inNote, steps: [...EDIT, WRITE('Sauvegarder avant de commencer.'), CURSOR, { at: tool('Encadré info'), text: '§ {💡} pour une info, {⚠️} pour un avertissement ou {✅} pour un point validé.' }] },
  plier: {
    name: 'Plier un titre', after: 'Une nouvelle pression rouvre la partie.', note: true,
    no: (c) => (c.app.current && !c.app.atHome && !shown(q('.fold-btn')) ? 'Il n’y a pas de titre dans cette note. Ajoute-en un (fiche «Faire des titres et des listes»), ou ouvre une note qui en a.' : null),
    steps: [OPEN, { at: '.fold-btn', text: '§ la flèche {▾}, à gauche du titre.' }],
  },
  image: { yours: true, name: 'Placer une image', after: 'Une fois l’image choisie, touche-la : sa barre permet de la redimensionner ou de l’annoter.', note: true, no: inNote, steps: [...EDIT, CURSOR, { at: tool('Insérer une image'), text: '§ {🖼}, puis choisis ton image. Tu peux aussi coller une capture avec {Ctrl+V}.' }] },
  titres: {
    name: 'Faire un titre', after: 'Au clavier : {##} puis espace au début de la ligne.', note: true, no: inNote,
    steps: [...EDIT, WRITE('Mon titre'), { ...CURSOR, text: (c) => `${c.phone ? 'Touche' : 'Clique sur'} la ligne qui doit devenir un titre.`, show: (c) => { const t = firstBody(c); editor(c).chain().focus(t ?? 'end').run() } }, { at: '#toolbar .tb-row select', done: (c) => editor(c).isActive('heading'), text: 'Dans cette liste, choisis «Titre 2» : la ligne où tu es devient un titre.', show: (_c, el) => type(el, 'h2') }],
  },
  remplacer: {
    yours: true, name: 'Chercher et remplacer un mot', after: '{Ctrl+Z} annule tous les remplacements d’un coup.', note: true, no: inNote,
    steps: [...EDIT, { at: '#findBtn', text: '§ {🔎}, en haut de la note.' }, { at: '.findbar input', done: filled('.findbar input'), text: 'Écris le mot à chercher.', show: (c, el) => type(el, /\p{L}{4,}/u.exec(editor(c).state.doc.textContent)?.[0] ?? 'mot') },
      { at: () => { const b = [...document.querySelectorAll('.findbar button')].find((x) => /emplacer/.test((x as HTMLElement).title + x.textContent)); return document.querySelectorAll('.findbar input').length > 1 && shown(document.querySelectorAll('.findbar input')[1]) ? document.querySelectorAll('.findbar input')[1] : b }, text: 'Et ici, ce qui doit le remplacer. {Tout} change tous les mots d’un coup.', show: (_c, el) => { if (el instanceof HTMLInputElement) el.focus(); else el.click() }, read: true }],
  },

  // ---------- Tableaux
  'couleur-tableau': { name: 'Changer la couleur d’un tableau', after: 'La prochaine fois : une case, puis {🎨}. Pour plusieurs cases, fais-les glisser avant.', note: true, no: inNote, steps: [...EDIT, TABLE, SIZE, CELL, { at: '.cellpal>button', text: '§ {🎨}, dans la barre «Tableau».' }, { at: '.cellpal .pal.open', text: 'Choisis ta couleur.', show: () => document.querySelectorAll<HTMLElement>('.cellpal .pal.open .pal-sw')[2]?.click() }] },
  'lignes-colonnes': { name: 'Ajouter une ligne à un tableau', after: '{→＋} ajoute une colonne, de la même façon.', note: true, no: inNote, steps: [...EDIT, TABLE, SIZE, CELL, { at: tool('Ligne en dessous'), text: '§ {↓＋} : une ligne s’ajoute dessous.' }] },
  fusionner: {
    name: 'Fusionner des cases', after: '{⊟ Scinder} refait deux cases.', note: true, no: (c) => inNote(c) ?? (c.phone ? 'Fusionner demande de glisser sur plusieurs cases : c’est plus simple sur un ordinateur.' : null),
    steps: [...EDIT, TABLE, SIZE, {
      must: true, done: (c) => editor(c).can().mergeCells(), at: '#editorHost table', text: 'Fais glisser la souris d’une case à l’autre, pour en choisir plusieurs.',
      show: (c) => { const at: number[] = []; editor(c).state.doc.descendants((n, pos) => { if (n.type.name === 'tableCell') at.push(pos); return true }); if (at.length > 1) editor(c).chain().focus().setCellSelection({ anchorCell: at[0], headCell: at[1] }).run() },
    }, { at: tool('Fusionner les cellules'), text: '§ {⊞ Fusionner}.' }],
  },

  // ---------- S'organiser
  'lier-notes': {
    name: 'Relier deux notes', after: 'Un clic sur le lien ouvre l’autre note. Si tu la renommes, le lien suit.', note: true, no: inNote,
    steps: [...EDIT, CURSOR, { at: tool('Lien vers une note'), text: '§ {📝}, ou tape {[[} dans la note.' }, { at: '.sg-item', text: 'Écris quelques lettres du titre, puis choisis la note.', show: (_c, el) => { el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })); el.click() } }],
  },
  chercher: { name: 'Retrouver une note', after: 'Les fautes de frappe sont tolérées, et l’ordre des mots ne compte pas.', steps: [LIST, { at: '#q', done: filled('#q'), text: 'Écris un ou deux mots dont tu te souviens.', show: (c, el) => type(el, c.app.store.active.find((n) => n.title)?.title.split(' ')[0] ?? 'note') }, { at: '.side .note-item', text: 'Voilà les notes trouvées, les plus proches d’abord. Ouvre celle que tu cherches.' }] },
  'tache-date': {
    name: 'Mettre une date à une tâche', after: 'La tâche apparaît dans le calendrier et sur le tableau de bord.', note: true, no: inNote,
    steps: [...EDIT, CURSOR, { at: tool('Liste de tâches'), done: (c) => editor(c).isActive('taskList'), text: '§ {☑} pour faire une case à cocher.' },
      { at: '#editorHost .ProseMirror', done: (c) => /📅\s*\d/.test(editor(c).state.doc.textContent) && editor(c).state.doc.textContent !== c.before.text, text: 'Écris ta tâche, puis {📅} et la date : «Rendre le TP 📅 28/12/2026».', show: (c) => { const d = new Date(Date.now() + 7 * 864e5); editor(c).chain().focus().insertContent(`Rendre le TP 📅 ${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`).run() } }],
  },
  sommaire: { name: 'Ajouter un sommaire', after: 'Il se met à jour tout seul quand tu changes tes titres.', note: true, no: inNote, steps: [...EDIT, CURSOR, { at: tool('Sommaire dans la note'), text: '§ {📑}, dans la barre d’outils.' }] },
  modele: { name: 'Partir d’un modèle', after: '{/enregistrer-modele} fait un modèle de la note ouverte.', no: writable, steps: [...palette('modele', '/modele'), { at: '.tpl-card', text: 'Choisis un modèle.' }] },
  dossiers: { name: 'Créer un dossier', after: (c) => c.phone ? 'Pour y ranger une note : {⋯}, puis {📁 Changer de dossier…}.' : 'Fais glisser une note dessus pour l’y ranger. Clic droit sur un dossier pour en créer un dedans.', no: writable, steps: [LIST, { at: '#addFolder', text: '§ {＋}, à côté de «Dossiers».' }, { at: inDialog('.dlg-in'), done: filled(inDialog('.dlg-in')), text: 'Donne-lui un nom.', show: (_c, el) => type(el, 'Nouveau dossier') }, { at: button(/^(OK|Créer|Ajouter)$/), text: 'Valide.' }] },
  projet: {
    name: 'Créer un projet', no: writable, after: 'Reviens à {‹ Tout Trame} et écris une nouvelle note : si elle parle d’une machine ou d’une adresse de ce projet, Trame te le propose en bas.',
    steps: [...palette('projet', '/projet'), { at: inDialog('.dlg-in:not([role=combobox])'), done: filled(inDialog('.dlg-in:not([role=combobox])')), text: 'Écris le nom du client, de la formation ou du chantier.', show: (_c, el) => type(el, 'Client Martin') }, { at: button(/^Créer$/), text: '§ {Créer}.' }],
  },
  'trier-projets': {
    yours: true, name: 'Trier tes anciennes notes', no: writable, after: 'Coche ce qui te va, puis {Ranger}. Chaque rangement s’annule pendant 7 jours, depuis cette page.',
    steps: [{ ...LIST, done: (c) => LIST.done!(c) || !!q('.overlay') || shown(q('.pj-tabs')) }, ...palette('trier', '/trier').slice(1), { at: '.pj-tabs', text: '«À ranger» montre tes notes en attente, «Mes anciens dossiers» tout le reste. Les lots proposés sont en dessous.', read: true }],
  },
  palette: { name: 'Lancer une action au clavier', after: '{Ctrl+K} ouvre la même barre, et {Ctrl+P} depuis le texte d’une note.', steps: palette('jour', '/jour') },
  'tableau-bord': { yours: true, name: 'Composer ton tableau de bord', after: 'Fais glisser les blocs pour les déplacer, et ferme avec {✓}.', steps: [{ ...LIST, done: (c) => LIST.done!(c) || c.app.atHome }, { must: true, done: (c) => c.app.atHome && !(c.phone && view() === 'list'), at: '#homeBtn', text: '§ {Trame}, tout en haut de la liste.' }, { at: button('✎ Modifier'), text: '§ {✎ Modifier}.' }, { at: '.w-add button', text: 'Choisis ce que tu veux ajouter.' }] },
  calendrier: { yours: true, name: 'Ouvrir le calendrier', after: 'Touche un jour pour voir ce qu’il y a, ou y ajouter une tâche ou un rendez-vous.', steps: palette('agenda', '/agenda') },
  graphe: { yours: true, name: 'Voir les liens entre tes notes', after: 'Un clic sur un point ouvre la note.', steps: palette('graphe', '/graphe') },
  explorateur: { yours: true, name: 'Trier beaucoup de notes d’un coup', after: '{Ctrl} et un clic choisissent plusieurs notes. Fais-les glisser vers un dossier.', no: (c) => (c.phone ? 'L’explorateur a besoin d’un grand écran : ouvre Trame sur un ordinateur.' : null), steps: [LIST, { at: '#xpBtn', text: '§ {🗂}, à côté de «Nouvelle note».' }] },
  fenetres: { name: 'Ouvrir une note dans sa fenêtre', after: '{↙ Ramener dans Trame}, dans sa fenêtre, la remet ici.', no: () => (isDesktop() || shown(q('#detachBtn')) ? null : 'Les fenêtres séparées existent seulement dans Trame.exe.'), steps: [OPEN, { at: '#detachBtn', text: '§ {⧉}, en haut de la note.' }] },
  raccourcis: { name: 'Voir les raccourcis', after: '{F1} ouvre la même liste.', steps: [...SETTINGS, setting('keysBtn', '⌨ Raccourcis')] },

  // ---------- Schémas et réseau
  schema: { yours: true, name: 'Dessiner un schéma', after: 'L’outil est ouvert. Choisis un équipement dans la liste, donne-lui un nom, puis {Terminer} le met dans la note.', note: true, no: (c) => inNote(c) ?? moduleOff('dessin', 'Dessins et schémas')(), steps: [...EDIT, CURSOR, { at: tool('Dessin / schéma'), text: '§ {🖧}, dans la barre d’outils.' }] },
  'clavier-schema': { yours: true, name: 'Écrire un réseau au clavier', after: 'L’outil est ouvert. Choisis {Clavier}, puis écris une ligne par câble : {PC-01 > SW1}. L’aide-mémoire, dessous, a des exemples et des réseaux tout prêts.', note: true, no: (c) => inNote(c) ?? moduleOff('dessin', 'Dessins et schémas')(), steps: [...EDIT, CURSOR, { at: tool('Dessin / schéma'), text: '§ {🖧}, dans la barre d’outils.' }] },
  simuler: NET('Simuler un trajet ou une panne', 'Simuler', 'Choisis les deux machines, et Trame suit le chemin. {Et si je coupe ?} essaie une panne.', 'L’outil est ouvert. Dessine ton réseau, puis passe en mode {Vérifier}.'),
  'dossier-technique': NET('Sortir un dossier technique', 'Dossier', 'Coche ce que tu veux dedans, puis {Enregistrer en PDF}.', 'L’outil est ouvert. Dessine ton réseau, puis {Plus} › «Dossier technique».'),
  'fiche-schema': NET('Lire un schéma', 'VLAN', 'Le schéma ne montre plus que les VLAN ; {Tout} revient. Pour la fiche d’un équipement, passe la souris dessus, ou touche-le.', 'L’outil est ouvert. Dessine ton réseau, puis {Terminer} : dans la note, chaque équipement a sa fiche.'),
  'ancien-schema': NET('Passer un ancien schéma au nouveau style', 'Modifier', 'Choisis {Passer au nouveau style}, en haut. S’il n’y est pas, ce schéma est déjà au nouveau style.', 'L’outil est ouvert. Un nouveau schéma prend tout de suite le nouveau style.'),
  'verifier-ip': NET('Vérifier les adresses', 'Modifier', 'Clique sur le repère, en haut à droite, ou passe en mode {Vérifier}. Chaque erreur a sa correction.', 'L’outil est ouvert. Dessine ton réseau : le repère, en haut, compte les erreurs.'),
  'config-schema': NET('Tirer une configuration du schéma', 'Modifier', 'Choisis un équipement, puis {Générer sa configuration} dans ses réglages.', 'L’outil est ouvert. Pose un équipement, puis {Générer sa configuration} dans ses réglages.'),
  commande: {
    name: 'Remplir une commande à trous', after: 'La commande complète est copiée. Colle-la dans ton terminal.', note: true,
    no: (c) => (c.app.current && !c.app.atHome && !shown(q('.cb-gen')) ? 'Cette note n’a pas de commande à trous. Mets un trou entre accolades dans un bloc de code, comme ⦃vlan⦄, ou ouvre une note qui en a.' : null),
    steps: [OPEN, { at: '.cb-gen', text: () => (shown(q('.cb-gen')) ? '§ {▶ Générer}, en haut du bloc.' : 'Cette note n’a pas de commande à trous. Ouvre une note qui en a, ou mets un trou entre accolades dans un bloc de code, comme ⦃vlan⦄.') }, { at: '.cm-form input', done: () => [...document.querySelectorAll<HTMLInputElement>('.cm-form input')].every((i) => i.value.trim()), text: 'Remplis chaque trou.', show: () => { for (const i of document.querySelectorAll<HTMLInputElement>('.cm-form input')) if (!i.value.trim()) type(i, '10') } }, { at: inDialog('.dlg .btn.primary'), text: 'Copie la commande complète.' }],
  },
  'outils-reseau': { yours: true, name: 'Calculer un sous-réseau', after: 'Écris une adresse, avec son masque. {Insérer dans la note} garde le résultat.', no: moduleOff('reseau', 'Outils réseau'), note: true, steps: [...EDIT, { at: tool('Outils réseau'), text: '§ {🧰}, dans la barre d’outils.' }] },
  bibliotheque: { yours: true, name: 'Ouvrir tes commandes', after: 'Choisis une commande, remplis les trous, puis copie-la.', no: moduleOff('commandes', 'Commandes à variables'), note: true, steps: [...EDIT, { at: tool('Commandes à variables'), text: '§ {🧩}, dans la barre d’outils.' }] },
  'bloc-code': {
    yours: true, name: 'Mettre du code en couleurs', after: 'Au clavier : trois accents graves {```}, puis {Entrée}.', note: true, no: inNote,
    steps: [...EDIT, CURSOR, { at: '#toolbar .tb-row select', done: (c) => editor(c).isActive('codeBlock'), text: 'Dans cette liste, choisis «Bloc de code».', show: (c) => { editor(c).chain().focus().setCodeBlock().run() } }, { at: '.cb-lang', text: 'Choisis le langage : les couleurs suivent.', read: true }],
  },

  // ---------- Importer
  capturer: { yours: true, name: 'Garder une page web', after: 'La page devient une note, que tu peux modifier.', no: writable, steps: [...CLIP, { at: inDialog('.clipper input, .dlg input'), done: filled(inDialog('.clipper input, .dlg input')), text: 'Colle l’adresse de la page.', show: (_c, el) => type(el, 'https://fr.wikipedia.org/wiki/VLAN') }, { at: button(/^📥 Capturer$/), text: '§ {📥 Capturer}.', show: (_c, el) => el.focus() }] },
  'word-pdf': { yours: true, name: 'Importer un document Word', after: 'Le document devient une note. L’original n’est pas modifié.', no: writable, steps: [...CLIP, { at: button('Document Word'), text: '§ {📝 Document Word}, puis choisis ton fichier.' }] },
  'inserer-pdf': { yours: true, name: 'Mettre un PDF dans la note', after: 'Choisis ensuite : pages à annoter, texte, ou pièce jointe.', note: true, no: (c) => inNote(c) ?? moduleOff('pdf', 'PDF')(), steps: [...EDIT, CURSOR, { at: tool('Insérer un PDF'), text: '§ {📄}, puis choisis ton fichier.' }] },
  'dossier-entier': { yours: true, name: 'Importer tout un dossier', after: 'Un résumé s’affiche avant l’import : rien n’est fait sans ton accord.', no: (c) => (c.phone ? 'Un téléphone ne sait pas donner un dossier entier. Fais l’import sur ton PC.' : writable(c)), steps: [...CLIP, { at: button('Un dossier entier'), text: '§ {📁 Un dossier entier}, puis choisis ton dossier.' }] },

  // ---------- Assistant IA
  'ia-brancher': { yours: true, name: 'Brancher l’assistant', after: 'Ta clé reste sur tes appareils, dans ton coffre.', no: moduleOff('ia', 'Assistant IA'), steps: [...EDIT, AI_OPEN, { at: () => [q(`${AI} .ai-warn button`), q(`${AI} .ai-head button[title^="Réglages"]`)].find(shown), text: '§ ce bouton, pour choisir ton IA.' }, { at: inDialog('.dlg input[type=password]'), text: 'Colle ta clé ici, puis {Tester et lister les modèles}.', read: true }] },
  'ia-note': { yours: true, name: 'Faire travailler l’IA sur une note', after: 'Tu vois le résultat avant qu’il n’entre dans ta note.', note: true, no: (c) => inNote(c) ?? moduleOff('ia', 'Assistant IA')(), steps: [...EDIT, AI_OPEN, AI_KEY, { at: AI, text: 'Choisis ce que tu veux : résumé, rédaction, schéma… puis {Générer}.', read: true }] },
  'ia-questions': { yours: true, name: 'Poser une question à tes notes', after: 'La réponse cite les notes où elle a trouvé l’information.', no: moduleOff('ia', 'Assistant IA'), steps: [...EDIT, AI_OPEN, AI_KEY, { at: () => [...document.querySelectorAll(`${AI} button, ${AI} [role=tab]`)].find((b) => b.textContent!.includes('Questions à mes notes')), text: '§ {Questions à mes notes}, puis écris ta question.' }] },
  'ia-ranger': { yours: true, name: 'Laisser l’IA proposer un rangement', after: 'Rien n’est déplacé avant que tu coches et valides.', ready: loadConfig,
    no: (c) => writable(c) ?? moduleOff('ia', 'Assistant IA')()
      ?? (missing(config()!) ? 'L’assistant n’est pas encore branché. Suis d’abord le guide «Brancher l’assistant».' : null)
      ?? (candidates(c.app.store.active, null).length < 2 ? 'Il faut au moins deux notes à ranger. Reviens quand tu en auras plus.' : null),
    steps: palette('ranger', '/ranger') },

  // ---------- Protéger ses notes
  'autre-appareil': { yours: true, name: 'Retrouver tes notes partout', after: 'Sur ton autre appareil, ouvre Trame, choisis le même endroit et donne ton mot de passe.', no: writable, steps: [...SYNC, { at: () => inDialog('.vault-settings .btn, .dlg .sy-more .btn')() ?? button('Ajouter ou changer d’endroit')(), text: 'Choisis où ranger ton coffre : Google Drive, ton NAS ou un dossier. Il y sera chiffré.', read: true }] },
  nas: { yours: true, name: 'Ranger ton coffre sur un NAS ou un cloud', after: 'Remplis l’adresse, ton nom et ton mot de passe, puis teste la connexion.', no: writable, steps: [...SYNC, { at: () => button('NAS ou cloud')() ?? button('Ajouter ou changer d’endroit')(), text: '§ {🖧 NAS ou cloud…}.' }] },
  sauvegarder: { yours: true, name: 'Faire une sauvegarde', after: 'Garde le fichier ailleurs que sur cet appareil. Il est chiffré : il faudra ton mot de passe pour le rouvrir.', steps: [...SETTINGS, setting('exportBtn', '💾 Sauvegarder')] },
  'ancienne-version': {
    yours: true, name: 'Revenir à une ancienne version', after: 'L’état d’avant est gardé lui aussi : tu peux toujours changer d’avis.', note: true,
    steps: [OPEN, MORE, { at: (c) => (c.phone ? button('Versions', '.ctxmenu button')() : q('#versionsBtn')), text: '§ {🕘 Versions}.' }, { at: '.ver-body', text: 'Choisis une date pour voir la note de ce moment-là. {Restaurer cette version} la remet en place.', read: true }],
  },
  corbeille: {
    yours: true, name: 'Récupérer une note supprimée', after: 'Le bouton {Restaurer}, sur la note, la remet dans son dossier.',
    no: (c) => ([...c.app.store.notes.values()].some((n) => n.trashed) ? null : 'Ta corbeille est vide : il n’y a rien à récupérer.'),
    steps: [LIST, { at: () => [...document.querySelectorAll('#folders .folder')].find((x) => x.textContent!.includes('Corbeille')), text: '§ {🗑 Corbeille}, sous tes dossiers.' }],
  },
  pin: { yours: true, name: 'Ouvrir Trame plus vite', after: 'Choisis ton code et donne ton mot de passe. Au prochain verrouillage, ce code suffira.', steps: [...SETTINGS, setting('vaultBtn', '🛡 Coffre et sécurité'), { at: button('Activer…'), text: 'Active le code PIN, ou l’empreinte si ton appareil en a une.' }] },
  'cle-secours': { yours: true, name: 'Refaire ta clé de secours', after: 'Donne ton mot de passe, puis imprime la nouvelle clé et garde-la loin de ton PC. L’ancienne ne marchera plus.', no: writable, steps: [...SETTINGS, setting('vaultBtn', '🛡 Coffre et sécurité'), { at: button('Nouvelle clé'), text: '§ {Nouvelle clé…}. Ton mot de passe te sera demandé.' }] },
  'place-pleine': { yours: true, name: 'Faire de la place', after: 'Choisis combien de versions garder : la place gagnée s’affiche avant de confirmer.', steps: [...SYNC, { at: button('Ménage'), text: '§ {🧹 Ménage}.' }, { at: button('Alléger l’historique, notes lourdes'), text: '§ {🗄 Alléger l’historique, notes lourdes…}.' }] },
}
