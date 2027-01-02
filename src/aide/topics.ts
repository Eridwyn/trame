/**
 * Les fiches de l'aide : une seule source pour la page /aide du site (scripts/site.mjs) et le panneau « ? » de Trame.
 * Dans les textes, {x} dessine un bouton ou une touche, et ⦃ ⦄ de vraies accolades.
 * Images et films : site/aide/img/<fiche>-<pc|tel>-<étape>.webp et site/aide/m/<fiche>-<pc|tel>.mp4 (étape 0 : l'affiche du film).
 */

import { CASES, NETS, RULES, WORDS } from '../drawing/net/exemples'

/** Une étape : son texte et, si elle a une image, ce que l'image montre. Les images se suivent dans l'ordre des étapes. */
export type Step = [text: string, alt?: string]
export type Device = { where: string; steps: Step[] } | { none: string }
/** table : la première ligne est l'en-tête. choice : [ce qu'on veut, réponse, fiche à ouvrir]. code : [ce que ça fait, le texte à taper]. */
export interface Section { title: string; kind: 'table' | 'choice' | 'list' | 'code'; rows: string[][] }
export interface Topic {
  id: string
  theme: Theme
  title: string
  summary: string
  /** Mots que les gens tapent et qui ne sont pas dans le titre. */
  words: string
  pc?: Device
  tel?: Device
  sections?: Section[]
  tips: [string, string][]
  trouble: [string, string][]
  see: string[]
}
export type Theme = 'debuter' | 'partager' | 'ecrire' | 'tableaux' | 'organiser' | 'schemas' | 'importer' | 'assistant' | 'proteger'

export const THEMES: [Theme, string][] = [
  ['debuter', 'Débuter'],
  ['partager', 'Partager'],
  ['ecrire', 'Écrire'],
  ['tableaux', 'Tableaux'],
  ['organiser', 'S’organiser'],
  ['schemas', 'Schémas et réseau'],
  ['importer', 'Importer'],
  ['assistant', 'Assistant IA'],
  ['proteger', 'Protéger ses notes'],
]

/** Fiches mises en avant sur la page d'accueil de l'aide (avec leur film). */
export const FEATURED = ['aide', 'lien-drive', 'commenter', 'couleur-tableau', 'schema', 'chercher', 'autre-appareil']

/** un texte de l'outil, repris tel quel dans une fiche */
const typo = (s: string) => s.replace(/'/g, '’')

export const TOPICS: Topic[] = [
  // ---------- Débuter
  {
    id: 'installer', theme: 'debuter',
    title: 'Installer Trame',
    summary: 'Sur ton PC, sur une clé USB ou dans le navigateur : quelle version prendre.',
    words: 'installer telecharger exe windows portable cle usb navigateur mac linux android iphone mise a jour smartscreen editeur inconnu',
    pc: {
      where: 'sur le site trame.markcha.fr',
      steps: [
        ['Ouvre {trame.markcha.fr}. Pour essayer tout de suite, sans rien installer : {Ouvrir dans le navigateur}.', 'Le bouton « Ouvrir dans le navigateur » entouré'],
        ['Pour l’appli Windows, descends jusqu’à «Télécharger». {Télécharger} prend la version à installer, pour presque tout le monde. {Télécharger le .zip} va sur une clé USB.', 'Les versions proposées, l’installateur entouré'],
        ['Lance le fichier téléchargé. Si Windows affiche «Windows a protégé votre ordinateur», clique sur «Informations complémentaires», puis «Exécuter quand même».'],
        ['Trame s’ouvre. Tu as déjà des notes ailleurs ? Dis-lui où elles sont. Sinon, {＋ Créer mon coffre}.', 'L’écran de bienvenue de Trame'],
      ],
    },
    tel: {
      where: 'sur le site trame.markcha.fr, dans ton navigateur',
      steps: [
        ['Ouvre {trame.markcha.fr} et touche {Ouvrir dans le navigateur}.', 'Le bouton « Ouvrir dans le navigateur » entouré'],
        ['Le même choix se trouve plus bas, dans «Télécharger». Il n’y a rien à télécharger sur un téléphone.', 'Le bouton « Ouvrir Trame » entouré'],
        ['Trame s’ouvre. Indique où sont tes notes, ou touche {＋ Créer mon coffre}.', 'L’écran de bienvenue de Trame'],
        ['Pour avoir une icône comme les autres applis, ouvre le menu du navigateur et choisis «Installer l’application» ou «Ajouter à l’écran d’accueil».'],
      ],
    },
    sections: [
      { title: 'Quelle version pour toi ?', kind: 'table', rows: [
        ['', 'Pour qui', 'À savoir'],
        ['Navigateur', 'Tout le monde, sur PC, Mac, Linux ou téléphone', 'Rien à télécharger. Marche hors ligne après la première visite'],
        ['Windows, installée', 'Tu t’en sers tous les jours sur ton PC', 'Pas besoin des droits administrateur. Les mises à jour se proposent toutes seules'],
        ['Windows, portable', 'Tu changes de PC ou tu gardes tout sur une clé USB', 'Trame et ton coffre restent ensemble dans le même dossier'],
      ] },
      { title: 'Ce que Trame.exe fait en plus', kind: 'list', rows: [
        ['Les fenêtres séparées', 'Plusieurs notes ouvertes côte à côte.'],
        ['Le NAS et les clouds', 'kDrive et Nextcloud passent sans blocage du navigateur.'],
        ['L’assistant Claude Code', 'Il utilise ton abonnement, sans clé à payer à part.'],
      ] },
    ],
    tips: [
      ['Commence par le navigateur', 'Tu pourras passer à Trame.exe plus tard et retrouver le même coffre, s’il est rangé sur ton Drive, ton NAS ou dans un dossier.'],
      ['Depuis Trame', '{⚙ Réglages et outils}, puis {🖥 Version bureau} donne les liens de téléchargement.'],
    ],
    trouble: [
      ['Windows dit que l’éditeur est inconnu', 'Clique sur «Informations complémentaires», puis «Exécuter quand même». Télécharge Trame seulement depuis son site.'],
      ['Mes notes ne sont pas dans Trame.exe', 'Le navigateur et Trame.exe ont chacun leur copie. Range ton coffre à un endroit commun, comme ton Drive, et ouvre-le des deux côtés.'],
    ],
    see: ['coffre', 'premiere-note', 'autre-appareil'],
  },
  {
    id: 'coffre', theme: 'debuter',
    title: 'Créer son coffre',
    summary: 'Le coffre garde tes notes chiffrées. Tu choisis le mot de passe, et tu ranges la clé de secours.',
    words: 'coffre creer mot de passe premier lancement demarrer commencer cle de secours compte inscription',
    pc: {
      where: 'au premier lancement de Trame',
      steps: [
        ['Clique sur {＋ Créer mon coffre}. Si tu en as déjà un ailleurs, choisis plutôt où il est rangé.', 'L’écran de bienvenue, « Créer mon coffre » entouré'],
        ['Choisis un mot de passe solide et tape-le deux fois. {🎲 Proposer une phrase de passe} en trouve un pour toi.', 'L’écran du mot de passe'],
        ['Range ta clé de secours : imprime-la ou enregistre-la, loin de ton coffre. Coche la case, puis {Continuer}.', 'La clé de secours, cachée ici par des X'],
        ['Choisis un PIN de 6 chiffres, ou {Pas maintenant}.', 'L’écran du PIN'],
        ['Dis où ranger ton coffre pour le retrouver ailleurs, ou {Plus tard}.', 'Les endroits possibles : Google Drive, NAS ou cloud, dossier'],
      ],
    },
    tel: {
      where: 'au premier lancement de Trame',
      steps: [
        ['Touche {＋ Créer mon coffre}. Si tu en as déjà un sur ton PC, choisis plutôt où il est rangé.', 'L’écran de bienvenue, « Créer mon coffre » entouré'],
        ['Choisis un mot de passe solide et tape-le deux fois.', 'L’écran du mot de passe'],
        ['Range ta clé de secours loin de ton téléphone. Coche la case, puis {Continuer}.', 'La clé de secours, cachée ici par des X'],
        ['Choisis un PIN de 6 chiffres, ou {Pas maintenant}.', 'L’écran du PIN'],
        ['Dis où ranger ton coffre, ou {Plus tard}.', 'Les endroits possibles'],
      ],
    },
    sections: [
      { title: 'Trois choses à ne pas confondre', kind: 'list', rows: [
        ['Le mot de passe', 'Il ouvre ton coffre sur tous tes appareils.'],
        ['La clé de secours', 'Elle ouvre le coffre si tu oublies le mot de passe. Il n’y en a qu’une.'],
        ['Le PIN', 'Un raccourci, sur un seul appareil, après un verrouillage.'],
      ] },
    ],
    tips: [
      ['Il n’y a pas de compte', 'Personne d’autre que toi n’a ton mot de passe. C’est pour ça que personne ne peut te le redonner.'],
      ['Range-le quelque part tout de suite', 'Tant que tu n’as pas choisi d’endroit, tes notes n’existent que sur cet appareil.'],
    ],
    trouble: [
      ['J’ai déjà un coffre et Trame m’en propose un nouveau', 'Ne crée rien. Choisis {Google Drive}, {Mon NAS ou mon cloud} ou {Un dossier}, puis tape ton mot de passe.'],
      ['J’ai perdu le mot de passe et la clé de secours', 'Les notes de ce coffre ne peuvent plus être ouvertes, par personne. Regarde si un de tes appareils est encore ouvert : enregistre alors tes notes en page web ou en PDF avant qu’il ne se verrouille.'],
    ],
    see: ['cle-secours', 'pin', 'autre-appareil'],
  },
  {
    id: 'premiere-note', theme: 'debuter',
    title: 'Écrire sa première note',
    summary: 'Un titre, du texte, un dossier. Trame enregistre toute seule.',
    words: 'premiere note creer nouvelle ecrire enregistrer sauver bouton titre dossier ranger',
    pc: {
      where: 'en haut de la liste, bouton {＋ Nouvelle note}',
      steps: [
        ['Clique sur {＋ Nouvelle note}.', 'Le bouton Nouvelle note entouré'],
        ['Donne-lui un titre.', 'Le titre de la note entouré'],
        ['Écris en dessous. Rien à enregistrer : la coche en haut à droite dit que c’est fait.', 'La note avec son texte'],
        ['Pour la ranger, ouvre la liste des dossiers en haut de la note.', 'Le choix du dossier entouré'],
        ['Choisis le dossier. La note y va aussitôt.', 'La note est dans « Labo maison »'],
      ],
    },
    tel: {
      where: '{☰}, puis {＋ Nouvelle note}',
      steps: [
        ['Touche {＋ Nouvelle note}.', 'Le bouton Nouvelle note entouré'],
        ['Donne-lui un titre.', 'Le titre de la note entouré'],
        ['Écris en dessous. Rien à enregistrer, Trame s’en charge.', 'La note avec son texte'],
        ['Pour la ranger, touche {⋯}, puis {📁 Changer de dossier…}.', '« Changer de dossier » entouré'],
        ['Choisis le dossier, puis {Déplacer}.', 'La fenêtre pour choisir le dossier'],
      ],
    },
    tips: [
      ['Au téléphone, ✏️ et ✓', 'Une note s’ouvre en lecture. {✏️} permet d’écrire, {✓} revient à la lecture.'],
      ['Partir d’un modèle', 'Pour un compte rendu ou une fiche que tu refais souvent, crée la note depuis un modèle.'],
      ['Se tromper sans risque', '{Ctrl+Z} annule, et les anciennes versions de la note restent dans 🕘.'],
    ],
    trouble: [
      ['Je ne peux pas écrire', 'Au téléphone, touche {✏️}. Sur PC, regarde si Trame est ouverte dans un autre onglet : un seul peut écrire.'],
      ['Où est passée ma note ?', 'Clique sur {Toutes les notes} : la plus récente est en haut.'],
    ],
    see: ['titres', 'dossiers', 'modele'],
  },
  {
    id: 'aide', theme: 'debuter',
    title: 'Se faire guider pas à pas',
    summary: 'Trame éclaire le bouton à toucher, dans ta vraie note.',
    words: 'aide guide guider tuto tutoriel montrer apprendre question mark point interrogation help',
    pc: {
      where: 'en bas de la liste, bouton {?}',
      steps: [
        ['Clique sur {?}, en bas de la liste.', 'Le bouton ? entouré'],
        ['Écris ce que tu veux faire, puis {Me guider}.', 'La recherche « couleur » et le bouton « Me guider » entouré'],
        ['Trame éclaire le bouton. C’est toi qui cliques, dans ta note.', 'Une case du tableau éclairée, et la bulle du guide'],
        ['Tu ne trouves pas ? {Montre-moi} fait le geste à ta place, une étape à la fois.', 'La palette éclairée, le bouton « Montre-moi » entouré'],
      ],
    },
    tel: {
      where: '{☰}, bouton {?} en bas, ou {⋯} puis {Aide}',
      steps: [
        ['Touche {?}, en bas de la liste.', 'Le bouton ? entouré'],
        ['Écris ce que tu veux faire, puis {Me guider}.', 'La recherche « couleur » et le bouton « Me guider » entouré'],
        ['Trame éclaire le bouton. C’est toi qui touches, dans ta note.', 'Le crayon éclairé, et la bulle du guide'],
        ['Tu ne trouves pas ? {Montre-moi} fait le geste à ta place, une étape à la fois.', 'La palette éclairée, le bouton « Montre-moi » entouré'],
      ],
    },
    tips: [
      ['Depuis le site', 'Sur une fiche de l’aide, {Me guider dans Trame} ouvre l’appli, attend ton mot de passe, puis lance le guide.'],
      ['Tu peux t’arrêter', '{×} ferme le guide. Un petit rappel te propose de le reprendre là où tu en étais.'],
      ['Rien n’est fait dans ton dos', 'Le guide attend toujours ton geste. Seul {Montre-moi} agit, et {Ctrl+Z} annule.'],
      ['Sans Internet', 'Les textes et les guides marchent hors ligne. Les films et les images ont besoin d’une connexion.'],
    ],
    trouble: [
      ['Toutes les fiches ne proposent pas le guide', 'Quand un geste se passe hors de Trame, par exemple l’installation, il n’y a rien à éclairer : la fiche suffit.'],
      ['Depuis le site, rien ne se passe dans Trame.exe', 'Le bouton du site ouvre Trame dans le navigateur. Dans Trame.exe, clique sur {?} et tape le nom de la fiche.'],
      ['Ma question n’a pas de fiche', '{Poser une question}, en bas de l’aide, ouvre GitHub.'],
    ],
    see: ['premiere-note', 'palette', 'raccourcis'],
  },
  {
    id: 'modules', theme: 'debuter',
    title: 'Cacher ce qui ne te sert pas',
    summary: 'Trame a beaucoup d’outils. Garde seulement les tiens.',
    words: 'modules profil simple boutons trop cacher enlever desactiver activer outils simplifier tssr cours',
    pc: {
      where: '{⚙ Réglages et outils}, puis {🧩 Modules}',
      steps: [
        ['En bas de la liste, clique sur {⚙ Réglages et outils}.', 'Le bouton Réglages et outils entouré'],
        ['Ouvre {🧩 Modules}.', '« Modules » entouré'],
        ['Choisis un profil tout prêt, par exemple {Notes simples}.', 'Le profil « Notes simples » entouré'],
        ['Coche ou décoche ensuite ce que tu veux, un par un.', 'La liste des modules, « Dessins et schémas » entouré'],
      ],
    },
    tel: {
      where: '{☰}, {⚙ Réglages et outils}, puis {🧩 Modules}',
      steps: [
        ['Touche {⚙ Réglages et outils}.', 'Le bouton Réglages et outils entouré'],
        ['Ouvre {🧩 Modules}.', '« Modules » entouré'],
        ['Choisis un profil tout prêt, par exemple {Notes simples}.', 'Le profil « Notes simples » entouré'],
        ['Coche ou décoche ensuite ce que tu veux.', 'La liste des modules'],
      ],
    },
    sections: [
      { title: 'Les profils', kind: 'list', rows: [
        ['Technicien réseau (TSSR)', 'Tous les outils.'],
        ['Prise de notes de cours', 'Dessins, PDF, capture web, vidéos, IA, tableau de bord et graphe, sans les outils réseau.'],
        ['Notes simples', 'Texte, tableaux, images et liens, avec le tableau de bord, les modèles et le calendrier.'],
        ['Personnalisé', 'Il se choisit tout seul dès que tu coches à ta façon.'],
      ] },
    ],
    tips: [
      ['Rien n’est effacé', 'Un module coupé disparaît des barres. Ce qui est déjà dans tes notes reste affiché.'],
      ['Partout pareil', 'Ton choix est gardé dans le coffre et suit tes autres appareils.'],
    ],
    trouble: [
      ['Un bouton de cette aide n’existe pas chez moi', 'Son module est sûrement coupé. Regarde dans {🧩 Modules}.'],
    ],
    see: ['apparence', 'premiere-note'],
  },
  {
    id: 'apparence', theme: 'debuter',
    title: 'Mettre Trame à ses couleurs',
    summary: 'Un thème, un fond de page, le mode sombre.',
    words: 'apparence theme sombre clair nuit couleur fond quadrillage lignes image personnaliser dark mode',
    pc: {
      where: '{⚙ Réglages et outils}, puis {🎨 Apparence}',
      steps: [
        ['En bas de la liste, clique sur {⚙ Réglages et outils}.', 'Le bouton Réglages et outils entouré'],
        ['Ouvre {🎨 Apparence}.', '« Apparence » entouré'],
        ['Choisis un thème. Trame change tout de suite, derrière la fenêtre.', 'Le thème « Forêt » entouré'],
        ['Choisis un fond pour tes notes.', 'Le fond « Quadrillage » entouré'],
        ['Si le mélange te plaît, {Enregistrer comme thème…}.', '« Enregistrer comme thème » entouré'],
        ['Voilà le résultat.', 'Trame avec le thème Forêt et le fond quadrillé'],
      ],
    },
    tel: {
      where: '{☰}, {⚙ Réglages et outils}, puis {🎨 Apparence}',
      steps: [
        ['Touche {⚙ Réglages et outils}.', 'Le bouton Réglages et outils entouré'],
        ['Ouvre {🎨 Apparence}.', '« Apparence » entouré'],
        ['Choisis un thème.', 'Le thème « Forêt » entouré'],
        ['Plus bas, choisis un fond pour tes notes.', 'Le fond « Quadrillage » entouré'],
        ['Si le mélange te plaît, {Enregistrer comme thème…}.', '« Enregistrer comme thème » entouré'],
        ['Voilà le résultat.', 'La note avec le fond quadrillé'],
      ],
    },
    sections: [
      { title: 'Aller plus loin', kind: 'list', rows: [
        ['Clair, Auto ou Sombre', 'Auto suit le réglage de ton appareil.'],
        ['Ta couleur', 'Choisis une teinte, puis {Léger}, {Barres} ou {Partout}.'],
        ['Régler zone par zone', 'Les notes, le tableau de bord et les barres peuvent avoir chacun leur couleur, leur dégradé ou ton image.'],
        ['Texte des notes', 'Taille et police par défaut, pour toutes les notes.'],
      ] },
    ],
    tips: [
      ['Revenir au début', '{Revenir au thème d’origine} annule tout, sans toucher à tes notes.'],
    ],
    trouble: [
      ['Tout est sombre alors que je ne l’ai pas demandé', 'Trame suit ton appareil. Choisis {Clair} au lieu de {Auto}.'],
    ],
    see: ['modules', 'taille-police', 'tableau-bord'],
  },
  // ---------- Partager
  {
    id: 'choisir-partage', theme: 'partager',
    title: 'Choisir sa façon de partager',
    summary: 'Lien direct, lien par Google Drive, fichier ou PDF : lequel prendre.',
    words: 'partage partager drive google direct envoyer différence comparer lequel fichier pdf lien',
    sections: [
      { title: 'Dis-moi ce que tu veux faire', kind: 'choice', rows: [
        ['Montrer une note, vite', 'Le lien direct. Rien n’est déposé nulle part, et tu peux mettre un mot de passe.', 'envoyer-lien'],
        ['Que ça se lise en entier même quand ton PC est éteint', 'Le lien par Google Drive. La note, chiffrée, attend sur ton Drive.', 'lien-drive'],
        ['Donner la note à quelqu’un qui a Trame', 'Le paquet chiffré {.trame}. La personne l’importe et peut tout modifier.', 'page-web'],
        ['Envoyer un fichier par mail ou sur une clé USB', 'La page web {.html}. Elle s’ouvre dans n’importe quel navigateur, sans Internet.', 'page-web'],
        ['Imprimer ou rendre un devoir', 'Le PDF.', 'pdf'],
      ] },
      { title: 'Lien direct ou lien Drive ?', kind: 'table', rows: [
        ['', 'Lien direct', 'Lien par Drive'],
        ['Ton appareil est éteint', 'Version allégée : texte, schémas et petites images', 'La note entière, avec ses images'],
        ['Où est rangée la note', 'Chez toi. Le lien contient seulement la version allégée', 'Dans un fichier chiffré sur ton Drive'],
        ['Compte Google', 'Inutile', 'Pour toi oui, pour la personne non'],
        ['Mot de passe', 'Oui, si tu veux', 'Pas possible'],
        ['Longueur du lien', 'Long, avec un lien court en plus', 'Court : il passe par SMS'],
        ['Réseau d’entreprise ou d’école', 'Peut bloquer la version complète', 'Marche si Google Drive y est autorisé'],
        ['Suivre tes modifications', 'Oui, si Trame est ouverte', 'Oui, si Trame est ouverte et connectée au Drive'],
        ['Arrêter le lien', '{Révoquer}', '{Révoquer}, avec le Drive connecté'],
      ] },
    ],
    tips: [
      ['Dans le doute', 'Prends le lien direct. Si la personne te dit que les images sont floues, garde Trame ouverte ou envoie un lien Drive.'],
      ['Plusieurs notes à la fois', 'En haut de la fenêtre {📤}, choisis cette note, celles qu’elle cite, ou tout le dossier. Tu peux décocher ce que tu ne veux pas donner.'],
      ['Personne ne peut modifier ta note', 'Un lien, une page web ou un PDF se lisent seulement. Seul le paquet {.trame} donne une copie modifiable.'],
    ],
    trouble: [
      ['Est-ce que Google peut lire ma note ?', 'Non. Trame la chiffre avant de l’envoyer, et la clé est dans le lien, après le «#». Google ne voit qu’un fichier illisible au nom neutre.'],
      ['Quelqu’un transfère mon lien à d’autres', 'Ceux qui ont le lien peuvent lire. Pour limiter, mets un mot de passe (lien direct), une durée courte, et révoque le lien quand il ne sert plus.'],
      ['Je veux qu’on écrive à deux dans la même note', 'Trame ne le fait pas aujourd’hui. Envoie un paquet {.trame} : chacun travaille sur sa copie.'],
    ],
    see: ['envoyer-lien', 'lien-drive', 'page-web'],
  },
  {
    id: 'envoyer-lien', theme: 'partager',
    title: 'Envoyer un lien direct',
    summary: 'La note part de ton appareil à celui de la personne, sans rien déposer nulle part.',
    words: 'partage partager envoyer collègue montrer url web lien direct trame.exe mot de passe qr code',
    pc: {
      where: 'en haut de la note, bouton {📤}',
      steps: [
        ['Ouvre ta note et clique sur {📤}.', 'Le bouton Partager entouré'],
        ['Choisis {🔗 Lien à envoyer}.', 'La fenêtre Partager, « Lien à envoyer » entouré'],
        ['Garde «Servi par : En direct». Règle la durée et, si tu veux, un mot de passe. Puis {Créer le lien}.', 'Les réglages du lien : durée, contenu, options, servi par'],
        ['{📋 Copier le lien}, et envoie-le comme tu veux.', 'La fenêtre « Lien prêt », le bouton Copier entouré'],
        ['Voilà ce que la personne voit. «Version complète» veut dire que ton appareil a répondu.', 'La note ouverte dans un navigateur'],
      ],
    },
    tel: {
      where: 'en haut de la note, menu {⋯}, puis {📤 Partager}',
      steps: [
        ['Dans ta note, touche {⋯}, puis {📤 Partager}.', 'Le menu de la note, « Partager » entouré'],
        ['Choisis {🔗 Lien à envoyer}.', '« Lien à envoyer » entouré'],
        ['Garde «Servi par : En direct». Règle la durée et, si tu veux, un mot de passe. Puis {Créer le lien}.', 'Les réglages du lien'],
        ['{📋 Copier le lien}, et envoie-le.', 'Le bouton Copier entouré'],
        ['Voilà ce que la personne voit sur son téléphone.', 'La note ouverte dans un navigateur de téléphone'],
      ],
    },
    sections: [
      { title: 'Que règles-tu en créant le lien ?', kind: 'list', rows: [
        ['Durée', '24 heures, 7 jours, 30 jours ou sans limite. Après, le lien ne s’ouvre plus du tout.'],
        ['Toujours à jour', 'La personne reçoit ta dernière version en rechargeant la page. N’importe lequel de tes appareils peut répondre, si ton coffre y est ouvert.'],
        ['Version figée', 'La note reste telle qu’aujourd’hui. Seul l’appareil qui a créé le lien peut envoyer la version complète.'],
        ['PDF', 'Si tu coches la case, la personne a un bouton {📄 PDF}. Sinon l’impression est bloquée, mais une capture d’écran reste possible.'],
        ['Mot de passe', 'Au moins 8 caractères. {🎲 Proposer} donne quatre mots faciles à dicter.'],
      ] },
      { title: 'Et quand ton PC est éteint ?', kind: 'list', rows: [
        ['La personne lit quand même', 'Le lien contient une version allégée : le texte, les schémas et de petites images.'],
        ['Elle peut attendre la suite', 'Le bouton {🔔 Me prévenir} lui envoie une notification quand la version complète est disponible.'],
        ['Tu veux que tout se lise tout le temps', 'Laisse Trame.exe dans la barre des tâches, fenêtre fermée. Ou choisis le lien par Google Drive.'],
      ] },
    ],
    tips: [
      ['Lien long ou lien court ?', 'Le lien normal contient la version allégée. {📋 Copier le lien court} et le QR code sont pratiques pour un SMS, mais ne marchent que si ton appareil est allumé.'],
      ['Donne le mot de passe à part', 'Par téléphone ou de vive voix, jamais dans le même message que le lien.'],
      ['Ce que la personne peut savoir de toi', 'Comme pour tout échange direct, elle peut voir l’adresse Internet de ton appareil. Pour un lien public, préfère Google Drive.'],
      ['Relis tes commentaires', 'Ils sont visibles dans le partage.'],
      ['Une image restée sur un autre site', 'La personne voit une carte à sa place, et l’affiche avec {🖼 Images du web} si elle le veut : ce site verrait alors son adresse Internet. Tes propres images s’affichent toujours.'],
    ],
    trouble: [
      ['La personne voit «Auteur hors ligne»', 'Ton appareil est éteint, ou Trame y est fermée ou verrouillée depuis un moment. Rouvre-la, puis demande-lui de cliquer sur {↻ Réessayer}.'],
      ['Mon PC est allumé, mais elle n’a que la version allégée', 'Son réseau bloque sans doute la connexion directe : entreprise, école, partage de connexion 4G. Elle peut essayer un autre réseau, ou tu lui envoies un lien Drive.'],
      ['Le lien est coupé dans la messagerie', 'La fenêtre «Lien prêt» dit où il passe : Discord s’arrête à 2 000 caractères. Utilise le lien court, ou un lien Drive.'],
      ['«L’appareil de l’auteur envoie déjà ses notes à beaucoup de personnes»', 'Quatre personnes peuvent recevoir la version complète en même temps. Pour une classe entière, prends un lien Drive.'],
      ['J’ai mis mon PC en veille', 'Il ne répond plus. Au réveil, tout repart tout seul.'],
    ],
    see: ['lien-drive', 'recevoir-lien', 'mes-liens'],
  },
  {
    id: 'lien-drive', theme: 'partager',
    title: 'Envoyer un lien par Google Drive',
    summary: 'La note attend, chiffrée, sur ton Drive. Elle se lit même quand ton PC est éteint.',
    words: 'drive google gdrive partage partager lien nuage cloud pc éteint envoyer déposé servi',
    pc: {
      where: '{📤}, puis {🔗 Lien à envoyer}, puis la liste «Servi par»',
      steps: [
        ['Ouvre ta note et clique sur {📤}.', 'Le bouton Partager entouré'],
        ['Choisis {🔗 Lien à envoyer}.', '« Lien à envoyer » entouré'],
        ['En bas, dans «Servi par», choisis «Déposé sur ton Google Drive». Règle la durée, puis {Créer le lien}.', 'La liste « Servi par » sur Google Drive, entourée'],
        ['Une fenêtre Google s’ouvre si tu n’es pas déjà connecté. Choisis ton compte et accepte l’accès aux fichiers créés par Trame.'],
        ['{📋 Copier le lien}, et envoie-le.', 'La fenêtre « Lien prêt », le bouton Copier entouré'],
        ['La personne lit la note entière, sans compte Google.', 'La note ouverte depuis le lien Drive'],
      ],
    },
    tel: {
      where: '{⋯}, {📤 Partager}, {🔗 Lien à envoyer}, puis «Servi par»',
      steps: [
        ['Dans ta note, touche {⋯}, puis {📤 Partager}.', 'Le menu de la note, « Partager » entouré'],
        ['Choisis {🔗 Lien à envoyer}.', '« Lien à envoyer » entouré'],
        ['Dans «Servi par», choisis «Déposé sur ton Google Drive». Règle la durée, puis {Créer le lien}.', 'La liste « Servi par » sur Google Drive, entourée'],
        ['Une fenêtre Google s’ouvre si tu n’es pas déjà connecté. Choisis ton compte et accepte l’accès aux fichiers créés par Trame.'],
        ['{📋 Copier le lien}, et envoie-le.', 'Le bouton Copier entouré'],
        ['La personne lit la note entière, sans compte Google.', 'La note ouverte sur un téléphone'],
      ],
    },
    sections: [
      { title: 'Ce qui se passe sur ton Drive', kind: 'list', rows: [
        ['Un dossier «Trame-partages»', 'Trame le crée et y dépose un fichier par lien, au nom neutre. Le titre de ta note n’y apparaît pas.'],
        ['Un fichier que Google ne peut pas lire', 'Il est chiffré. La clé est uniquement dans le lien que tu envoies.'],
        ['Trame ne voit pas le reste de ton Drive', 'Elle n’a accès qu’aux fichiers qu’elle a créés.'],
        ['Pas besoin de ranger ton coffre sur Drive', 'Le partage et la synchro sont séparés. Tu peux utiliser l’un sans l’autre.'],
      ] },
      { title: 'Comment le lien reste à jour', kind: 'list', rows: [
        ['Tu modifies la note', 'Avec «Toujours à jour», Trame redépose le fichier quelques secondes après, au plus toutes les 30 secondes. Le lien ne change pas.'],
        ['Il faut que Trame soit ouverte', 'Sur un de tes appareils, connecté à ton Drive. Fermée, le lien montre la dernière version déposée.'],
        ['Tu mets la note à la corbeille', 'Si le lien n’a plus aucune note, il affiche que le contenu a été retiré. Restaure la note et elle y revient.'],
        ['La personne actualise', 'Elle recharge la page ou clique sur {↻ Actualiser}.'],
        ['Tu veux être sûr', 'Dans «Mes liens de partage», le bouton {↻} dépose la dernière version tout de suite.'],
      ] },
    ],
    tips: [
      ['Le bon choix pour un groupe', 'Tout le monde peut ouvrir le lien en même temps, sans dépendre de ton PC.'],
      ['Pas de mot de passe ici', 'La protection, c’est le lien lui-même. Pour un mot de passe, prends le lien direct ou le paquet {.trame}.'],
      ['Autorise le PDF si besoin', 'Coche la case avant de créer le lien : la personne aura le bouton {📄 PDF}.'],
      ['Ne touche pas au dossier dans Drive', 'Si tu supprimes le fichier à la main, le lien s’arrête. Passe plutôt par {Révoquer} dans Trame.'],
    ],
    trouble: [
      ['La fenêtre Google ne s’ouvre pas', 'Le navigateur l’a sans doute bloquée. Autorise les fenêtres pour l’adresse de Trame, puis recommence. Regarde aussi si elle n’est pas cachée derrière.'],
      ['«Il faut cocher l’accès…»', 'Dans la fenêtre Google, une case autorise Trame à gérer ses propres fichiers. Recommence en la cochant.'],
      ['«Impossible de rendre le fichier lisible par lien»', 'Ton compte est géré par une entreprise ou une école qui l’interdit. Utilise un compte Google personnel, ou le lien direct.'],
      ['«Connexion Google à refaire»', 'Dans un navigateur, Google ne laisse l’accès qu’une heure. Clique sur {↻} à côté du lien. Avec Trame.exe, la connexion reste en place.'],
      ['Je ne vois pas «Servi par»', 'Ta version de Trame n’a pas la connexion Google. Mets Trame.exe à jour, ou passe par trame.markcha.fr.'],
      ['La personne voit «Partage introuvable»', 'Le lien a été révoqué, ou le fichier a disparu de ton Drive. Crée un nouveau lien.'],
    ],
    see: ['mes-liens', 'choisir-partage', 'recevoir-lien'],
  },
  {
    id: 'recevoir-lien', theme: 'partager',
    title: 'Ce que voit la personne',
    summary: 'Ce qu’il se passe quand quelqu’un ouvre ton lien.',
    words: 'recevoir ouvrir lien reçu destinataire version allégée complète hors ligne prévenir actualiser lire collègue',
    pc: {
      where: 'dans son navigateur, rien à installer',
      steps: [
        ['Si tu as mis un mot de passe, la page le demande d’abord.', 'La page « Partage protégé » qui demande le mot de passe'],
        ['La note s’affiche. L’étiquette verte «Version complète» dit que ton appareil a répondu.', 'La note avec l’étiquette verte « Version complète, à jour »'],
        ['Ton appareil est éteint ? L’étiquette devient «Auteur hors ligne», et la note se lit en version allégée.', 'La même note avec l’étiquette « Auteur hors ligne » et le bouton Me prévenir'],
      ],
    },
    tel: {
      where: 'dans le navigateur de son téléphone, rien à installer',
      steps: [
        ['Si tu as mis un mot de passe, la page le demande d’abord.', 'La page qui demande le mot de passe'],
        ['La note s’affiche. L’étiquette verte «Version complète» dit que ton appareil a répondu.', 'La note avec l’étiquette verte'],
        ['Ton appareil est éteint ? L’étiquette devient «Auteur hors ligne», et la note se lit en version allégée.', 'La note en version allégée'],
      ],
    },
    sections: [
      { title: 'Les boutons de la page', kind: 'list', rows: [
        ['{↻ Actualiser}', 'Va chercher ta dernière version, sans perdre l’endroit où la personne lisait.'],
        ['{🔔 Me prévenir}', 'Lien direct seulement. Une notification arrive quand la version complète est disponible.'],
        ['{📄 PDF}', 'Présent si tu l’as autorisé.'],
        ['Le sommaire à gauche', 'La liste des notes partagées. Les liens entre elles marchent.'],
      ] },
    ],
    tips: [
      ['Avec un lien Drive', 'La page est la même, mais sans version allégée : la note s’affiche entière tout de suite.'],
      ['Essaie avant d’envoyer', 'Ouvre ton lien dans une fenêtre de navigation privée : tu vois exactement ce que verra l’autre.'],
      ['Rien n’est modifiable', 'La personne peut lire et copier du texte, pas changer ta note.'],
    ],
    trouble: [
      ['«Lien incomplet»', 'Le lien a été coupé en chemin. Il faut le copier jusqu’au dernier caractère, y compris la partie après le «#».'],
      ['«Mot de passe incorrect»', 'Vérifie les espaces et les tirets. Si le mot de passe est perdu, crée un nouveau lien : Trame ne peut pas le retrouver.'],
      ['«Partage expiré»', 'La durée est passée. Crée un nouveau lien, plus long si besoin.'],
      ['«L’horloge de ton appareil semble décalée»', 'La personne doit régler la date et l’heure en automatique, puis réessayer.'],
      ['Les images sont floues', 'C’est la version allégée. Ouvre Trame chez toi, et la personne clique sur {↻ Réessayer}.'],
    ],
    see: ['envoyer-lien', 'lien-drive', 'mes-liens'],
  },
  {
    id: 'mes-liens', theme: 'partager',
    title: 'Gérer et arrêter ses liens',
    summary: 'Retrouver un lien, le mettre à jour ou le couper.',
    words: 'révoquer supprimer arrêter lien partage liste liens expirer couper durée annuler partage actualiser',
    pc: {
      where: '{📤}, tout en bas : «Mes liens de partage»',
      steps: [
        ['Clique sur {📤} dans n’importe quelle note et descends jusqu’à «Mes liens de partage». Ils y sont tous.', 'La liste des liens de partage'],
        ['Pour un lien Drive, {↻} dépose tout de suite ta dernière version.', 'Le bouton ↻ entouré'],
        ['Pour couper un lien, clique sur {Révoquer}.', 'Le bouton Révoquer entouré'],
        ['Confirme. C’est définitif : pour repartager, il faudra un nouveau lien.', 'La fenêtre « Révoquer ce lien ? »'],
        ['Le lien passe en gris. {✕} le retire de la liste.', 'Le lien révoqué, en gris'],
        ['Celui qui l’ouvre voit maintenant ceci.', 'La page « Partage introuvable »'],
      ],
    },
    tel: {
      where: '{⋯}, {📤 Partager}, tout en bas : «Mes liens de partage»',
      steps: [
        ['Ouvre {📤 Partager} dans n’importe quelle note et descends jusqu’à «Mes liens de partage».', 'La liste des liens de partage'],
        ['Pour un lien Drive, {↻} dépose tout de suite ta dernière version.', 'Le bouton ↻ entouré'],
        ['Pour couper un lien, touche {Révoquer}.', 'Le bouton Révoquer entouré'],
        ['Confirme. C’est définitif.', 'La fenêtre « Révoquer ce lien ? »'],
        ['Le lien passe en gris. {✕} le retire de la liste.', 'Le lien révoqué, en gris'],
        ['Celui qui l’ouvre voit maintenant ceci.', 'La page « Partage introuvable »'],
      ],
    },
    sections: [
      { title: 'Lire une ligne de la liste', kind: 'list', rows: [
        ['Direct ou Drive', 'Qui envoie la note : ton appareil, ou ton Google Drive.'],
        ['À jour ou figé', '«À jour» suit tes modifications.'],
        ['🔒 et PDF', 'Un mot de passe est demandé, le PDF est autorisé.'],
        ['{📋} et {▦ QR}', 'Copier le lien de nouveau, ou afficher le QR code d’un lien direct.'],
      ] },
    ],
    tips: [
      ['La liste te suit', 'Elle est rangée dans ton coffre : tu la retrouves sur tous tes appareils synchronisés.'],
      ['Révoque avant de supprimer la note', 'Mettre la note à la corbeille n’arrête pas ses liens.'],
      ['Changer la durée ou le mot de passe', 'Ce n’est pas possible sur un lien existant. Révoque-le et crée-en un autre.'],
    ],
    trouble: [
      ['La personne lit encore la note après la révocation', 'Une page déjà ouverte garde son texte jusqu’à ce qu’elle soit rechargée. Et rien n’efface une copie ou une capture déjà faite.'],
      ['«Révocation en attente de connexion»', 'Tu es hors ligne. Le lien direct marche encore jusqu’à ce que Trame retrouve Internet.'],
      ['«Connecte d’abord ton Google Drive»', 'Trame doit y supprimer le fichier. Reconnecte-toi avec {↻}, puis révoque.'],
      ['«Mise à jour pas déposée»', 'La raison est écrite à côté. Le plus souvent, la connexion Google est à refaire : clique sur {↻}.'],
    ],
    see: ['lien-drive', 'envoyer-lien', 'recevoir-lien'],
  },
  {
    id: 'page-web', theme: 'partager',
    title: 'Donner une note en fichier',
    summary: 'Une page web à ouvrir partout, ou un paquet chiffré à importer dans Trame.',
    words: 'html fichier exporter export trame paquet chiffré clé usb mail importer copie hors ligne donner',
    pc: {
      where: 'en haut de la note, bouton {📤}',
      steps: [
        ['Ouvre ta note et clique sur {📤}.', 'Le bouton Partager entouré'],
        ['Pour quelqu’un qui n’a pas Trame : {🌐 Page web}. Le fichier se télécharge.', '« Page web » entouré'],
        ['Pour quelqu’un qui a Trame : {🔒 Paquet chiffré}.', '« Paquet chiffré » entouré'],
        ['Choisis un mot de passe pour ce paquet, puis {Créer le partage}.', 'La fenêtre du mot de passe'],
        ['La page web s’ouvre d’un double-clic, même sans Internet.', 'La page web ouverte dans un navigateur'],
      ],
    },
    tel: {
      where: '{⋯}, puis {📤 Partager}',
      steps: [
        ['Dans ta note, touche {⋯}, puis {📤 Partager}.', 'Le menu de la note, « Partager » entouré'],
        ['Pour quelqu’un qui n’a pas Trame : {🌐 Page web}. Le fichier va dans tes téléchargements.', '« Page web » entouré'],
        ['Pour quelqu’un qui a Trame : {🔒 Paquet chiffré}.', '« Paquet chiffré » entouré'],
        ['Choisis un mot de passe pour ce paquet, puis {Créer le partage}.', 'La fenêtre du mot de passe'],
        ['La page web s’ouvre dans n’importe quel navigateur.', 'La page web ouverte'],
      ],
    },
    sections: [
      { title: 'Lequel prendre ?', kind: 'table', rows: [
        ['', 'Page web (.html)', 'Paquet (.trame)'],
        ['Pour l’ouvrir', 'Un navigateur', 'Trame'],
        ['Protégé', 'Non : qui a le fichier peut le lire', 'Oui, par ton mot de passe'],
        ['Modifiable', 'Non', 'Oui, schémas compris'],
        ['Images et schémas', 'Dans le fichier', 'Dans le fichier'],
      ] },
      { title: 'Ouvrir un paquet reçu', kind: 'list', rows: [
        ['Dans Trame', '{⚙ Réglages et outils}, puis {⇪ Importer}, et choisis le fichier. Avec Trame.exe, un double-clic suffit.'],
        ['Tes notes ne risquent rien', 'Par défaut, les notes reçues vont dans un nouveau dossier «Partage : titre».'],
      ] },
    ],
    tips: [
      ['Une photo de l’instant', 'Le fichier ne suit pas tes modifications et ne s’arrête pas à distance. Pour ça, prends un lien.'],
      ['Plusieurs notes', 'Choisis tout un dossier en haut de la fenêtre : les liens entre les notes marchent dans le fichier.'],
      ['Relis tes commentaires', 'Ils partent avec la note.'],
      ['Un schéma dans la note ?', 'Sous «Avec les schémas», coche ce qui part : adresses, ports et câbles, rôles, remarques.'],
    ],
    trouble: [
      ['Le mail refuse ma pièce jointe', 'Elle est trop lourde ou le {.html} est filtré. Envoie un lien, ou un PDF.'],
      ['«Mot de passe incorrect» à l’import', 'C’est le mot de passe du paquet, pas celui du coffre. Demande-le à la personne qui l’a créé.'],
      ['Un lien vers une autre note ne marche pas', 'Cette note n’était pas dans le partage. Refais-le avec «Cette note et les notes qu’elle cite».'],
    ],
    see: ['choisir-partage', 'pdf', 'envoyer-lien'],
  },
  {
    id: 'pdf', theme: 'partager',
    title: 'Faire un PDF',
    summary: 'Pour imprimer, rendre un devoir ou archiver.',
    words: 'imprimer impression export exporter document papier',
    pc: {
      where: 'en haut de la note, bouton {📤}',
      steps: [
        ['Ouvre ta note et clique sur {📤}.', 'Le bouton Partager entouré'],
        ['Descends et clique sur {🖨 PDF}.', '« PDF » entouré dans la fenêtre Partager'],
        ['La fenêtre d’impression s’ouvre. Comme imprimante, choisis «Enregistrer au format PDF», puis enregistre.'],
      ],
    },
    tel: {
      where: '{⋯}, puis {📤 Partager}',
      steps: [
        ['Dans ta note, touche {⋯}, puis {📤 Partager}.', 'Le menu de la note, « Partager » entouré'],
        ['Descends et touche {🖨 PDF}.', '« PDF » entouré'],
        ['L’écran d’impression du téléphone s’ouvre. Choisis «Enregistrer au format PDF».'],
      ],
    },
    sections: [
      { title: 'Ce que contient le PDF', kind: 'list', rows: [
        ['Tout, même ce qui est plié', 'Les titres repliés et les blocs fermés s’impriment en entier.'],
        ['Des liens qui marchent', 'Le sommaire et les liens entre notes mènent à la bonne page.'],
        ['Un fond blanc', 'Même si tu utilises Trame en thème sombre.'],
      ] },
    ],
    tips: [
      ['Tout un cours en un seul PDF', 'En haut de la fenêtre, choisis «Tout le dossier».'],
      ['Avec un sommaire', 'Ajoute {📑} dans la note avant : il donne aussi les numéros de page.'],
      ['Portrait, paysage, marges', 'Ça se règle dans la fenêtre d’impression.'],
    ],
    trouble: [
      ['Les liens du PDF ne marchent pas', 'Tu as choisi «Microsoft Print to PDF», qui les perd. Prends «Enregistrer au format PDF».'],
      ['Rien ne s’ouvre', 'Le navigateur a bloqué la fenêtre. Autorise les fenêtres pour l’adresse de Trame et recommence.'],
      ['Un tableau est coupé à droite', 'Passe en paysage dans la fenêtre d’impression, ou réduis l’échelle.'],
    ],
    see: ['page-web', 'sommaire', 'choisir-partage'],
  },
  // ---------- Écrire
  {
    id: 'commenter', theme: 'ecrire',
    title: 'Commenter un passage',
    summary: 'Laisse une remarque sur un bout de texte, sans le modifier.',
    words: 'commentaire annotation remarque marge bulle noter relire',
    pc: {
      where: 'sélectionne du texte : bouton {💬}',
      steps: [
        ['Sélectionne le passage, puis clique sur {💬}.', 'Un passage sélectionné et le bouton 💬 entouré'],
        ['Écris ton commentaire et clique sur {Ajouter}.', 'La fenêtre « Commenter ce passage »'],
        ['Le passage devient jaune, avec une petite bulle. Passe la souris dessus pour lire le commentaire.', 'Le passage jaune et son commentaire affiché'],
      ],
    },
    tel: {
      where: '{✏️}, {➕} en bas, puis {💬}',
      steps: [
        ['Touche {✏️} pour pouvoir modifier la note.', 'Le bouton ✏️ entouré en haut à droite'],
        ['Appuie longuement sur un mot, étends la sélection, puis touche {➕} en bas et {💬}.', 'Le passage sélectionné et le bouton 💬'],
        ['Écris ton commentaire et touche {Ajouter}.', 'La fenêtre du commentaire'],
        ['Le passage devient jaune, avec une petite bulle.', 'Le passage commenté'],
        ['Pour relire le commentaire, touche le passage jaune. Il s’ouvre juste dessous, même sans {✏️}.', 'Le commentaire ouvert dans une bulle, sous le passage'],
      ],
    },
    sections: [
      { title: 'Des idées pour t’en servir', kind: 'list', rows: [
        ['Relire un cours', '«À revoir», «demander au prof», «pas compris».'],
        ['Préparer une procédure', 'Noter ce qu’il reste à vérifier avant de la donner.'],
        ['Garder une source', 'D’où vient ce chiffre, qui l’a dit, quand.'],
      ] },
    ],
    tips: [
      ['Corriger ou supprimer', 'Clique dans le passage, puis sur {💬}. Vide le texte pour enlever le commentaire.'],
      ['Attention au partage', 'Tes commentaires restent dans la page web que tu exportes. Relis-les avant de l’envoyer.'],
      ['Commentaire ou encadré ?', 'Le commentaire est discret, il se lit au passage de la souris ou au doigt. Pour une remarque visible par tous, préfère l’encadré {💡}.'],
    ],
    trouble: [
      ['Le bouton 💬 est grisé', 'Il faut d’abord sélectionner du texte, ou placer le curseur dans un passage déjà commenté.'],
      ['Au téléphone, rien ne s’ouvre quand je touche', 'Vise le texte jaune, pas la marge à côté. Un second toucher ailleurs referme la bulle.'],
      ['Je n’ai pas la barre d’outils', 'Au téléphone, touche {✏️}. Sur ordinateur, elle apparaît quand tu sélectionnes du texte. Sinon, regarde si la note est dans la corbeille ou si Trame est déjà ouverte dans un autre onglet : elle est alors en lecture seule.'],
    ],
    see: ['encadre', 'couleur-texte'],
  },
  {
    id: 'flouter', theme: 'ecrire',
    title: 'Flouter un mot de passe',
    summary: 'Cache une donnée confidentielle à l’écran et dans ce que tu partages. Mets d’abord tous tes appareils à jour.',
    words: 'flou flouter masquer cacher secret confidentiel mot de passe code caviarder anonymiser donnée sensible capture image schéma dessin adresse ip',
    pc: {
      where: 'sélectionne la donnée : bouton œil barré, ou {Ctrl+Maj+X}',
      steps: [
        ['Sélectionne la donnée, puis clique sur l’œil barré.', 'La donnée sélectionnée et le bouton Flouter entouré'],
        ['Elle est cachée à l’écran, et retirée de ce que tu partages. Dans ta note, elle est toujours là.', 'La donnée floutée dans la note'],
        ['Passe dessus : {Voir} la montre quelques secondes, {Copier} la copie sans l’afficher, {Ne plus flouter} enlève le flou.', 'Le petit menu du flou, « Voir » entouré'],
      ],
    },
    tel: {
      where: '{✏️}, puis l’œil barré en bas',
      steps: [
        ['Touche {✏️} pour pouvoir modifier la note.', 'Le bouton ✏️ entouré en haut à droite'],
        ['Appuie longuement sur la donnée, puis touche l’œil barré, en bas.', 'La donnée sélectionnée et le bouton Flouter entouré'],
        ['Elle est cachée à l’écran, et retirée de ce que tu partages. Dans ta note, elle est toujours là.', 'La donnée floutée dans la note'],
        ['Touche le flou : {Voir} la montre quelques secondes, {Copier} la copie sans l’afficher.', 'Le petit menu du flou, « Voir » entouré'],
      ],
    },
    sections: [
      { title: 'Ce qui se floute', kind: 'list', rows: [
        ['Du texte', 'Sans rien choisir, le bouton floute le mot où tu es, ou ce que tu vas écrire.'],
        ['Une colonne de tableau', 'Une colonne «Mot de passe» se floute toute seule. Pour une autre : flèche du titre, puis {Flouter la colonne}.'],
        ['Une partie d’image', 'Clique sur l’image, puis {Flouter}, et trace un rectangle.'],
        ['Un équipement de schéma', 'Ouvre le schéma, clique sur l’équipement : à droite, sous {Flouter}, choisis {Nom}, {Adresses et détails} ou {Remarque}. Le tableau d’adressage suit.'],
        ['Un coin de dessin', 'Clique sur le dessin, puis {Flouter}, et trace un rectangle. Dans l’outil, c’est la touche {F}, en mode {Dessin}.'],
      ] },
      { title: 'Ce qui sort de Trame', kind: 'list', rows: [
        ['Schéma et dessin', 'L’image, le SVG, le fichier draw.io et le dossier technique partent sans la donnée. Dans l’outil, {Voir} la montre, à toi seul.'],
        ['PDF, lien, page web, paquet', 'La donnée est retirée de la copie envoyée, une barre pleine la remplace, ou du flou dans un dessin. Rien n’est récupérable dessous.'],
        ['Assistant IA', 'Il ne la reçoit pas, et ta donnée reste à sa place dans la note.'],
        ['Copier dans une autre appli', 'Le bouton {Copier} du flou donne la vraie donnée. Un passage copié à la souris porte une barre à sa place ; recollé dans Trame, tout revient.'],
      ] },
    ],
    tips: [
      ['Redemander avant de montrer', 'Dans {🛡 Coffre et sécurité}, Trame peut demander ton mot de passe, ton PIN ou ton empreinte avant de montrer ou copier une donnée floutée.'],
      ['Ce que ça protège', 'Le flou et cette demande arrêtent quelqu’un devant ton Trame ouvert. Ce qui protège tes notes d’un vol, c’est le coffre verrouillé : {Ctrl+L}.'],
      ['Recherche', 'Une donnée floutée ne se trouve pas par la recherche, et n’apparaît dans aucun extrait.'],
    ],
    trouble: [
      ['Une colonne se floute alors que je n’ai rien demandé', 'C’est son titre. Flèche du titre, puis {Ne plus flouter la colonne}.'],
      ['J’ai déjà envoyé la note', 'Le flou ne change pas ce qui est parti. Révoque l’ancien lien, change le mot de passe, puis fais un nouveau lien.'],
      ['Je la vois en clair sur un autre appareil', 'Il a une version de Trame d’avant la 0.4.0. Mets-le à jour : tant qu’il ne l’est pas, il peut aussi laisser la donnée passer dans un lien «toujours à jour».'],
      ['Un câble de mon schéma ne se floute pas', 'Un câble sans texte n’a rien à cacher. Les noms de ports restent lisibles : pose une zone dessus pour les retirer.'],
    ],
    see: ['pin', 'commenter', 'colonnes-tableau'],
  },
  {
    id: 'taille-police', theme: 'ecrire',
    title: 'Changer la taille ou la police',
    summary: 'Pour quelques mots, ou pour toutes tes notes d’un coup.',
    words: 'grand petit écriture caractère fonte agrandir texte police taille gros lisible',
    pc: {
      where: 'sélectionne du texte : bouton {Aa}',
      steps: [
        ['Sélectionne le texte, puis clique sur {Aa}.', 'Le texte sélectionné et le bouton Aa entouré'],
        ['Choisis une taille ou une police.', 'Le menu des tailles et des polices, « Grand » entouré'],
        ['Seul le texte choisi change.', 'Le passage agrandi dans la note'],
      ],
    },
    tel: {
      where: '{✏️}, {➕} en bas, puis {Aa}',
      steps: [
        ['Touche {✏️} pour pouvoir modifier la note.', 'Le bouton ✏️ entouré en haut à droite'],
        ['Sélectionne le texte, puis touche {➕} en bas et {Aa}.', 'Le bouton Aa entouré'],
        ['Choisis une taille ou une police.', 'Le menu des tailles et des polices'],
        ['Seul le texte choisi change.', 'Le passage agrandi'],
      ],
    },
    sections: [
      { title: 'Ce que tu peux choisir', kind: 'list', rows: [
        ['Tailles', 'Petit, Normal, Grand, Très grand, Énorme.'],
        ['Polices', 'Celle de la note, Livre, Très lisible, Manuscrite ou Chasse fixe.'],
        ['Toutes tes notes à la fois', 'En bas du menu : «Taille et police de toutes les notes…». Ce réglage reste sur cet appareil : grand sur le téléphone, normal sur le PC.'],
      ] },
    ],
    tips: [
      ['Un titre plutôt qu’un gros texte', 'Les styles Titre 1 à 4 se plient et entrent dans le sommaire. Un texte agrandi, non.'],
      ['«Très lisible»', 'Une police pensée pour mieux distinguer les lettres qui se ressemblent.'],
      ['Tout effacer', '{⌫A} enlève la taille, la police et les couleurs du texte choisi.'],
    ],
    trouble: [
      ['Rien ne change', 'Sélectionne d’abord le texte. Sans sélection, le choix vaut pour ce que tu vas taper.'],
      ['Tout est trop petit sur mon écran', 'Passe par «Taille et police de toutes les notes…» : tes notes ne sont pas modifiées, seulement leur affichage.'],
    ],
    see: ['couleur-texte', 'sommaire'],
  },
  {
    id: 'couleur-texte', theme: 'ecrire',
    title: 'Colorer ou surligner du texte',
    summary: 'Faire ressortir un mot, au surligneur ou en couleur.',
    words: 'couleur surligneur fluo rouge jaune stabilo texte marquer',
    pc: {
      where: 'sélectionne du texte : boutons {A} et {✎}',
      steps: [
        ['Sélectionne le texte. {✎} surligne, {A} colore les lettres.', 'Le texte sélectionné et le bouton Surligner entouré'],
        ['La petite flèche {▾} à côté ouvre les couleurs.', 'La palette du surligneur ouverte'],
        ['Le texte est surligné. Même geste avec {A} pour la couleur des lettres.', 'Un passage surligné en vert'],
      ],
    },
    tel: {
      where: '{✏️}, puis {✎} en bas ; {A} est dans {➕}',
      steps: [
        ['Touche {✏️} pour pouvoir modifier la note.', 'Le bouton ✏️ entouré en haut à droite'],
        ['Sélectionne le texte. {✎} surligne, {A} colore les lettres.', 'Le bouton Surligner entouré'],
        ['La petite flèche {▾} à côté ouvre les couleurs.', 'La palette du surligneur ouverte'],
        ['Le texte est surligné. Même geste avec {A}.', 'Un passage surligné'],
      ],
    },
    tips: [
      ['Plus rapide', 'Un clic sur {✎} ou {A} applique tout de suite la dernière couleur utilisée. {Ctrl+Maj+H} surligne aussi.'],
      ['Ta propre couleur', 'Le carré au bout de la palette ouvre toutes les couleurs. Ton choix est gardé dans «Mes couleurs».'],
      ['Changer d’avis', 'Place le curseur dans le mot coloré et choisis une autre couleur : pas besoin de le resélectionner.'],
      ['Enlever', '{Aucune} retire le surligneur, {Auto} rend au texte sa couleur normale.'],
    ],
    trouble: [
      ['«Pas de couleur dans un bloc de code»', 'Le code a ses propres couleurs. Écris ta remarque à côté, ou dans un encadré.'],
      ['Une couleur est peu lisible en thème sombre', 'Choisis {Auto} pour le texte, et marque plutôt au surligneur.'],
      ['Je veux colorer une case de tableau', 'C’est un autre bouton : {🎨}, dans la barre «Tableau».'],
    ],
    see: ['couleur-tableau', 'taille-police', 'commenter'],
  },
  {
    id: 'encadre', theme: 'ecrire',
    title: 'Ajouter un encadré',
    summary: 'Un cadre de couleur pour une info, un avertissement ou un point validé.',
    words: 'bulle attention info astuce validé cadre bloc important avertissement',
    pc: {
      where: 'tape {/encadré} dans la note, ou {➕} en haut',
      steps: [
        ['Clique dans la ligne à encadrer, à la fin, tape une espace et {/encadré}, puis choisis {💡}, {⚠️} ou {✅}.', 'Les trois encadrés proposés dans la note'],
        ['La ligne passe dans l’encadré.', 'La phrase dans un encadré de couleur'],
      ],
    },
    tel: {
      where: '{✏️}, {➕} en bas, puis {💡} {⚠️} {✅}',
      steps: [
        ['Touche {✏️} pour pouvoir modifier la note.', 'Le bouton ✏️ entouré en haut à droite'],
        ['Touche la ligne à encadrer, {➕} en bas, puis {💡}, {⚠️} ou {✅}.', 'Le bouton ⚠️ entouré'],
        ['La ligne passe dans l’encadré.', 'La phrase dans un encadré de couleur'],
      ],
    },
    sections: [
      { title: 'Lequel choisir ?', kind: 'list', rows: [
        ['{💡} Info', 'Une astuce, une définition, un rappel.'],
        ['{⚠️} Attention', 'Ce qu’il ne faut surtout pas oublier avant de continuer.'],
        ['{✅} Validé', 'Le résultat attendu, ce qui a été testé.'],
      ] },
    ],
    tips: [
      ['Plusieurs lignes', 'Sélectionne-les toutes avant de cliquer : elles vont dans le même encadré.'],
      ['L’enlever', 'Un second clic sur le même bouton. Le texte reste.'],
      ['Il suit partout', 'L’encadré garde sa couleur dans le PDF, la page web et les liens.'],
    ],
    trouble: [
      ['Je n’arrive pas à sortir de l’encadré', 'Va à la fin de la dernière ligne et appuie deux fois sur {Entrée}, ou clique sous l’encadré.'],
      ['Je veux changer sa couleur', 'Reste dans l’encadré et clique sur un des deux autres boutons.'],
    ],
    see: ['commenter', 'plier'],
  },
  {
    id: 'plier', theme: 'ecrire',
    title: 'Plier un titre ou une partie',
    summary: 'Cacher ce qui est long pour ne voir que l’essentiel.',
    words: 'replier cacher déplier réduire toggle flèche masquer bloc dépliant',
    pc: {
      where: 'la flèche {▾} à gauche de chaque titre',
      steps: [
        ['Passe la souris sur un titre et clique sur la flèche {▾}.', 'La flèche à gauche du titre, entourée'],
        ['Tout se replie jusqu’au titre suivant. Les «…» rappellent qu’il y a une suite.', 'Le titre replié, suivi de trois points'],
      ],
    },
    tel: {
      where: 'la flèche {▾} à gauche de chaque titre, même sans {✏️}',
      steps: [
        ['Touche la flèche {▾} à gauche du titre.', 'La flèche à gauche du titre, entourée'],
        ['Tout se replie jusqu’au titre suivant. Touche encore pour rouvrir.', 'Le titre replié'],
      ],
    },
    sections: [
      { title: 'Plier autre chose qu’un titre', kind: 'list', rows: [
        ['Quelques lignes', 'Sélectionne-les et clique sur {⋯}, puis {▸}. La première ligne reste visible.'],
        ['Une image ou un schéma', 'Clique dessus, puis {▴ Replier}. Il ne reste qu’une ligne.'],
        ['Toute la note', '{Ctrl+K}, puis {/tout-replier} ou {/tout-deplier}.'],
      ] },
    ],
    tips: [
      ['Réviser un cours', 'Mets la question en première ligne d’un bloc {▸} et la réponse dessous. Ouvre-le pour vérifier.'],
      ['C’est gardé', 'Ce que tu plies reste plié, sur tous tes appareils.'],
      ['Rien n’est caché aux autres', 'Le PDF, la page web et les liens montrent tout.'],
    ],
    trouble: [
      ['Je n’ai pas de flèche', 'Elle n’existe que pour les vrais titres. Choisis {Titre 1} à {Titre 4} dans la liste {Texte} de la barre, ou tape {/titre}.'],
      ['Le pliage s’arrête trop tôt', 'Il va jusqu’au prochain titre de même niveau. Mets les sous-parties en titre plus petit.'],
      ['Un passage a disparu', 'Il est sans doute sous un titre plié. {/tout-deplier} montre tout.'],
    ],
    see: ['sommaire', 'encadre'],
  },
  {
    id: 'image', theme: 'ecrire',
    title: 'Placer une image et l’annoter',
    summary: 'La coller, la réduire, la centrer et lui donner une légende.',
    words: 'photo capture écran taille légende annoter centrer redimensionner coller insérer',
    pc: {
      where: '{Ctrl+V} pour coller, puis clique sur l’image',
      steps: [
        ['Colle ta capture, puis clique dessus. La barre «Image» apparaît : choisis une largeur.', 'La barre Image, « 50 % » entouré'],
        ['Place-la à gauche, au centre ou à droite, puis clique sur {💬 Légende}.', 'Le bouton Légende entouré, l’image réduite et centrée'],
        ['L’image est à sa place, avec son texte.', 'L’image centrée et sa légende'],
      ],
    },
    tel: {
      where: '{✏️}, puis touche l’image',
      steps: [
        ['Touche {✏️} pour pouvoir modifier la note.', 'Le bouton ✏️ entouré en haut à droite'],
        ['Touche l’image. La barre «Image» apparaît : choisis une largeur.', 'La barre Image, « 50 % » entouré'],
        ['Fais glisser la barre : centre l’image, puis touche {💬 Légende}.', 'Le bouton Légende entouré'],
        ['L’image est à sa place, avec son texte.', 'L’image centrée et sa légende'],
      ],
    },
    sections: [
      { title: 'Mettre une image dans une note', kind: 'list', rows: [
        ['Une capture d’écran', '{Ctrl+V} juste après l’avoir prise.'],
        ['Un fichier', 'Glisse-le dans la note, ou clique sur {🖼}.'],
        ['Une photo au téléphone', 'Touche {✏️}, {➕} en bas, puis {🖼}.'],
      ] },
    ],
    tips: [
      ['Dessiner dessus', '{✏️ Annoter} ouvre l’image dans le dessin : flèches, cadres, texte. L’original n’est pas perdu, tu peux y revenir.'],
      ['À la souris', 'Tire le point bleu en bas à droite de l’image pour choisir la taille exacte.'],
      ['Une longue capture', '{▴ Replier} la réduit à une ligne.'],
    ],
    trouble: [
      ['La barre «Image» n’apparaît pas', 'Clique sur l’image elle-même. Au téléphone, touche d’abord {✏️}.'],
      ['Mon image est floue chez la personne', 'Elle lit la version allégée d’un lien direct. Garde Trame ouverte, ou envoie un lien Drive.'],
      ['Mon coffre devient lourd', 'Les images pèsent le plus. Réduire leur largeur ne change que l’affichage : supprime celles qui ne servent plus.'],
    ],
    see: ['schema', 'plier', 'lien-drive'],
  },
  {
    id: 'titres', theme: 'ecrire',
    title: 'Faire des titres et des listes',
    summary: 'Avec la barre d’écriture, ou en tapant un signe au début de la ligne.',
    words: 'barre ecriture legere complete icones inserer slash titre liste puce numero numerote case cocher tache citation markdown raccourci gras italique barre separateur',
    pc: {
      where: 'tape {/titre} dans la note, ou sélectionne la ligne : liste {Texte}',
      steps: [
        ['Sélectionne la ligne, puis ouvre la liste {Texte}.', 'La liste « Texte » entourée'],
        ['Choisis {Titre 2}. La ligne devient un titre.', 'La ligne est devenue un titre'],
        ['Pour une liste, tape un tiret et une espace. Chaque Entrée ajoute un point, deux Entrée arrêtent la liste.', 'Une liste à puces sous le texte'],
      ],
    },
    tel: {
      where: '{✏️}, {➕} en bas, puis la liste {Texte}',
      steps: [
        ['Touche {✏️} pour pouvoir modifier la note.', 'Le bouton ✏️ entouré en haut à droite'],
        ['Touche la ligne, puis {➕} en bas, et ouvre la liste {Texte}.', 'La liste « Texte » entourée'],
        ['Choisis {Titre 2}. La ligne devient un titre.', 'La ligne est devenue un titre'],
        ['Pour une liste, tape un tiret et une espace.', 'Une liste à puces sous le texte'],
      ],
    },
    sections: [
      { title: 'La barre d’écriture', kind: 'list', rows: [
        ['Elle vient à toi', 'Sur PC, sélectionne du texte : la barre apparaît juste au-dessus. {⋯} montre le reste.'],
        ['Insérer', 'Tape {/} au début d’une ligne ou après une espace, puis les premières lettres : {/tableau}, {/image}, {/encadré}… {➕} ouvre la même liste.'],
        ['Au téléphone', 'Elle est en bas, sous le pouce. {➕} ouvre tout le reste.'],
        ['Tout garder en haut', '{⚙ Réglages et outils}, {🎨 Apparence}, puis «Barre d’écriture» : {Complète}.'],
      ] },
      { title: 'À taper au début d’une ligne', kind: 'table', rows: [
        ['Tu tapes', 'Tu obtiens'],
        ['{#} à {####} puis espace', 'Un titre, du plus grand au plus petit'],
        ['{-} puis espace', 'Une liste à puces'],
        ['{1.} puis espace', 'Une liste numérotée'],
        ['{[]} puis espace', 'Une case à cocher'],
        ['{>} puis espace', 'Une citation'],
        ['{---}', 'Une ligne de séparation'],
        ['{| Nom | IP |} puis Entrée', 'Un tableau avec ces titres'],
      ] },
      { title: 'À taper dans le texte', kind: 'table', rows: [
        ['Tu tapes', 'Tu obtiens'],
        ['{**mot**}', 'Gras'],
        ['{*mot*}', 'Italique'],
        ['{~~mot~~}', 'Barré'],
        ['{==mot==}', 'Surligné'],
        ['{[[}', 'Un lien vers une autre note'],
      ] },
    ],
    tips: [
      ['Au clavier', '{Ctrl+Maj+1} à {Ctrl+Maj+4} pour les titres, {Ctrl+Maj+0} pour revenir au texte.'],
      ['Toute la liste', '{F1} affiche tous les raccourcis de Trame.'],
      ['De vrais titres', 'Ils se plient, et ils forment le sommaire de la note.'],
    ],
    trouble: [
      ['La barre cache ce que je lis', '{Échap} la ferme. Elle revient à la prochaine sélection.'],
      ['Le signe reste affiché', 'Il faut être tout au début de la ligne, et taper l’espace après.'],
      ['Un raccourci fait autre chose', 'Certains navigateurs gardent des touches pour eux. Dans Vivaldi, autorise les raccourcis du site à passer en premier.'],
    ],
    see: ['plier', 'sommaire', 'tache-date'],
  },
  {
    id: 'remplacer', theme: 'ecrire',
    title: 'Chercher et remplacer un mot',
    summary: 'Changer un nom partout dans la note, en une fois.',
    words: 'remplacer chercher trouver mot nom partout ctrl f ctrl h corriger',
    pc: {
      where: 'dans la note, {Ctrl+H}',
      steps: [
        ['Fais {Ctrl+H} et tape le mot à trouver. Trame le surligne partout.', 'La barre de recherche, trois résultats surlignés'],
        ['Tape le nouveau mot en dessous, puis {Tout remplacer}.', '« Tout remplacer » entouré'],
        ['C’est changé partout dans la note.', 'Le texte avec le nouveau nom'],
      ],
    },
    tel: {
      where: '{✏️}, puis {🔎} et {⇄}',
      steps: [
        ['Touche {✏️} pour pouvoir modifier la note.', 'Le bouton ✏️ entouré en haut à droite'],
        ['Touche {🔎} en haut, puis {⇄} pour ouvrir le remplacement.', 'Le bouton ⇄ entouré'],
        ['Tape le mot à trouver.', 'Trois résultats surlignés'],
        ['Tape le nouveau mot, puis {Tout remplacer}.', '« Tout remplacer » entouré'],
        ['C’est changé partout dans la note.', 'Le texte avec le nouveau nom'],
      ],
    },
    tips: [
      ['Un par un', '{Remplacer} change le mot en cours et passe au suivant.'],
      ['Être plus précis', '{Aa} respecte les majuscules, {« »} cherche le mot entier : «port» ne trouve plus «rapport».'],
      ['Tu regrettes ?', '{Ctrl+Z} annule tout le remplacement.'],
    ],
    trouble: [
      ['Je veux chercher dans toutes mes notes', 'Là, c’est la recherche de la liste, ou {Ctrl+Maj+F}. Le remplacement se fait dans une seule note à la fois.'],
    ],
    see: ['chercher', 'palette'],
  },
  // ---------- Tableaux
  {
    id: 'couleur-tableau', theme: 'tableaux',
    title: 'Changer la couleur d’un tableau',
    summary: 'Colore une case, une ligne ou tout le tableau.',
    words: 'couleurs cellule case fond ligne colonne en-tête colorer',
    pc: {
      where: 'clique dans un tableau, la barre «Tableau» apparaît avec {🎨}',
      steps: [
        ['Fais glisser la souris sur les cases à colorer. Pour une seule case, clique dedans.', 'La première ligne du tableau est sélectionnée'],
        ['Dans la barre «Tableau», clique sur {🎨}.', 'Le bouton 🎨 entouré dans la barre Tableau'],
        ['Choisis une couleur.', 'La palette ouverte, le bleu entouré'],
        ['Toutes les cases choisies changent de fond.', 'Le tableau avec sa première ligne bleue'],
      ],
    },
    tel: {
      where: '{✏️}, touche une case, puis {🎨} dans la barre «Tableau»',
      steps: [
        ['Touche {✏️} pour pouvoir modifier la note.', 'Le bouton ✏️ entouré en haut à droite'],
        ['Touche une case du tableau, puis fais glisser la barre «Tableau» jusqu’à {🎨}.', 'Le bouton 🎨 entouré dans la barre Tableau'],
        ['Choisis une couleur.', 'La palette de couleurs, le bleu entouré'],
        ['La case change de fond. Recommence pour les autres.', 'Une case bleue dans le tableau'],
      ],
    },
    sections: [
      { title: 'Que veux-tu colorer ?', kind: 'list', rows: [
        ['Une ligne', 'Fais glisser de la première à la dernière case de la ligne.'],
        ['Une colonne', 'Fais glisser de haut en bas.'],
        ['Tout le tableau', 'Fais glisser d’un coin à l’autre.'],
        ['Juste les titres', '{⋯}, puis {Première ligne en en-tête} : un fond discret, sans choisir de couleur.'],
        ['Le texte, pas la case', 'Sélectionne-le, puis utilise {A}.'],
      ] },
    ],
    tips: [
      ['Un code simple', 'Vert pour validé, orange à vérifier, rouge bloquant : trois couleurs suffisent.'],
      ['Ta propre couleur', 'Le carré à droite de la palette ouvre toutes les couleurs. Trame garde ton choix dans «Mes couleurs».'],
      ['Revenir en arrière', '{Aucune} enlève la couleur, et {Ctrl+Z} annule la dernière.'],
    ],
    trouble: [
      ['Je ne vois pas la barre «Tableau»', 'Elle n’apparaît que si le curseur est dans une case. Clique dans le tableau.'],
      ['Une seule case a changé', 'Seules les cases sélectionnées prennent la couleur. Fais glisser la souris sur toutes les cases avant de cliquer sur {🎨}.'],
      ['Une couleur est trop vive en thème sombre', 'Le texte s’adapte : foncé sur une case claire, clair sur une case foncée. Si le fond te gêne, choisis une teinte plus sombre avec le carré à droite de la palette.'],
    ],
    see: ['lignes-colonnes', 'fusionner', 'couleur-texte'],
  },
  {
    id: 'lignes-colonnes', theme: 'tableaux',
    title: 'Créer un tableau et l’agrandir',
    summary: 'Ajouter ou enlever des lignes et des colonnes.',
    words: 'insérer créer supprimer rangée ajouter ligne colonne tableau nouveau',
    pc: {
      where: 'tape {/tableau} pour créer, puis la barre «Tableau»',
      steps: [
        ['Place le curseur où tu le veux et tape {/tableau}, puis Entrée. Choisis sa taille sur le petit quadrillage.', '« Tableau » proposé dans la note'],
        ['Écris. {Tab} passe à la case suivante, {Entrée} à celle du dessous. {↓＋} ajoute une ligne sous celle où tu es.', 'Le bouton ↓＋ entouré dans la barre Tableau'],
        ['{→＋} ajoute une colonne à droite.', 'Le bouton →＋ entouré'],
        ['Le tableau a grandi.', 'Le tableau avec une ligne et une colonne de plus'],
      ],
    },
    tel: {
      where: '{✏️}, {▦} en bas, puis la barre «Tableau»',
      steps: [
        ['Touche {✏️} pour pouvoir modifier la note.', 'Le bouton ✏️ entouré en haut à droite'],
        ['Touche {▦}, en bas, et choisis la taille.', 'Le bouton ▦ entouré'],
        ['Touche une case. {↓＋} ajoute une ligne dessous.', 'Le bouton ↓＋ entouré'],
        ['{→＋} ajoute une colonne à droite.', 'Le bouton →＋ entouré'],
        ['Le tableau a grandi.', 'Le tableau agrandi'],
      ],
    },
    sections: [
      { title: 'Ce que tu peux faire', kind: 'list', rows: [
        ['Ajouter', 'Passe la souris sur le tableau : {＋} en bas ajoute une ligne, {＋} à droite une colonne. {↓＋} et {→＋} font pareil depuis la barre.'],
        ['Déplacer', 'Attrape la petite poignée à gauche d’une ligne, ou au-dessus d’une colonne, et tire.'],
        ['Supprimer, dupliquer, vider', 'Clique sur cette même poignée : son menu s’ouvre.'],
        ['Tout le reste', '{⋯}, au bout de la barre «Tableau» : en-têtes, centrage, suppression du tableau.'],
      ] },
      { title: 'Au clavier', kind: 'list', rows: [
        ['{Entrée}', 'Case du dessous. Sur la dernière ligne, une ligne de plus.'],
        ['{Maj+Entrée}', 'À la ligne, dans la même case. Au téléphone : {↵} dans la barre «Tableau».'],
        ['{Alt+Maj+flèches}', 'Déplace la ligne ou la colonne où tu es.'],
      ] },
    ],
    tips: [
      ['Le plus rapide', 'Dans la dernière case, {Tab} crée une nouvelle ligne.'],
      ['Largeur des colonnes', 'Place la souris sur le trait entre deux colonnes et tire : les autres ne bougent pas. Au téléphone : la poignée de la colonne, puis {Plus large}.'],
      ['Depuis Excel ou une console', 'Copie, puis {Ctrl+V} : Trame en fait un tableau. {Ctrl+Maj+V} garde du texte.'],
    ],
    trouble: [
      ['J’ai supprimé la mauvaise ligne', '{Ctrl+Z} la remet.'],
      ['Mes anciens tableaux n’ont pas changé', 'C’est voulu. Pour en changer un : clique dedans, {⋯}, puis {Passer au nouvel aspect}. Le chemin inverse est au même endroit.'],
      ['Le tableau dépasse de l’écran du téléphone', 'C’est normal : fais-le glisser de côté avec le doigt.'],
      ['Je ne peux pas écrire sous le tableau', 'Clique juste en dessous, dans la zone vide de la note.'],
    ],
    see: ['colonnes-tableau', 'trier-tableau', 'couleur-tableau', 'fusionner'],
  },
  {
    id: 'colonnes-tableau', theme: 'tableaux',
    title: 'Laisser un tableau s’habiller tout seul',
    summary: 'Un titre de colonne suffit : Prix, Date, État, Fait…',
    words: 'type colonne prix total date état pastille case à cocher personne vlan adresse ip équipement icône automatique',
    pc: {
      where: 'dans n’importe quel nouveau tableau',
      steps: [
        ['Écris un titre de colonne, comme «Prix» ou «État».', 'Les titres Prix et État dans le tableau'],
        ['Remplis les cases : les prix s’alignent, les états deviennent des pastilles, et le total s’écrit dessous.', 'Le tableau rempli, ses pastilles et son total'],
        ['Trame a mal deviné ? Passe sur le titre et clique sur la petite flèche.', 'La petite flèche du titre entourée'],
        ['Choisis {Laisser en texte}. Trame ne devinera plus cette colonne.', 'Le menu de la colonne, « Laisser en texte » entouré'],
      ],
    },
    tel: {
      where: '{✏️}, dans n’importe quel nouveau tableau',
      steps: [
        ['Touche {✏️} pour pouvoir modifier la note.', 'Le bouton ✏️ entouré en haut à droite'],
        ['Écris un titre de colonne, comme «Prix» ou «État».', 'Les titres Prix et État dans le tableau'],
        ['Remplis les cases : les prix s’alignent, les états deviennent des pastilles, et le total s’écrit dessous.', 'Le tableau rempli, ses pastilles et son total'],
        ['Trame a mal deviné ? Touche le titre, puis la petite flèche.', 'La petite flèche du titre entourée'],
        ['Choisis {Laisser en texte}. Trame ne devinera plus cette colonne.', 'Le menu de la colonne, « Laisser en texte » entouré'],
      ],
    },
    sections: [
      { title: 'Le titre que tu écris', kind: 'list', rows: [
        ['Prix, Coût, Budget…', 'Montants alignés, et le total sous le tableau. Clique dessus pour la moyenne ou le moins cher.'],
        ['Quantité', 'Des nombres. Avec un prix à côté, le total en tient compte.'],
        ['Date, Pour le, Échéance…', 'Écris «vendredi», «demain» ou «14/1» : Trame met la vraie date.'],
        ['Fait, Payé, Reçu…', 'Une case à cocher sur chaque ligne, et l’avancement dessous.'],
        ['État', 'Une pastille de couleur : À faire, En cours, Fait, En panne…'],
        ['Qui, Responsable…', 'Les initiales de chacun, toujours de la même couleur.'],
      ] },
      { title: 'Dans un tableau de réseau', kind: 'list', rows: [
        ['Les machines', 'Une icône selon le nom : {SRV-1} est un serveur, {SW-1} un switch, {PC-1} un ordinateur.'],
        ['Les VLAN', 'Une couleur par VLAN, la même dans toutes tes notes.'],
        ['La valeur suivante', 'Dans une case vide, elle s’affiche en gris : {Tab} l’écrit. Au téléphone, touche la case une deuxième fois.'],
        ['Remplir plusieurs lignes', 'Tire vers le bas le coin de la case, ou choisis {Remplir en dessous} dans le menu du titre.'],
        ['À vérifier', 'Adresse en double, port pris deux fois, mauvais VLAN : c’est dit sous le tableau, avec la correction.'],
      ] },
    ],
    tips: [
      ['Le texte ne change pas', 'Trame habille ce que tu écris. Clique dans une case pour le voir tel quel.'],
      ['Choisir sans rien taper', 'Passe sur une case de date, d’état ou de personne : la petite flèche propose les valeurs.'],
      ['Pareil au PDF', 'Le PDF et la page partagée montrent la même chose que ta note.'],
    ],
    trouble: [
      ['Ma colonne reste en texte', 'Trame attend que les cases correspondent au titre, par exemple des nombres sous «Prix». Tu peux choisir toi-même : flèche du titre, puis {Type de la colonne…}.'],
      ['Rien ne se passe dans un ancien tableau', 'Clique dedans, {⋯}, puis {Passer au nouvel aspect}.'],
    ],
    see: ['fil', 'trier-tableau', 'lignes-colonnes', 'couleur-tableau'],
  },
  {
    id: 'fil', theme: 'tableaux',
    title: 'Corriger une adresse partout',
    summary: 'L’adresse d’un serveur a changé ? Trame retrouve toutes les notes qui portent l’ancienne.',
    words: 'fil flou floutée masque taille lier projet changer réseau vlan schéma phrase commande passerelle remplacer partout adresse ip nom prix autres notes commandes endroits mettre à jour propager',
    pc: {
      where: 'dans un tableau : change une adresse, un nom ou un prix, puis {Entrée}',
      steps: [
        ['Change l’adresse dans son tableau, puis {Entrée}.', 'La nouvelle adresse dans la case'],
        ['Si l’ancienne est écrite ailleurs, Trame ouvre le fil : la liste des endroits à corriger, avant et après.', 'Le fil relie la case aux autres endroits'],
        ['{Voir} ouvre la note sans fermer le fil. Décoche ce qui ne doit pas changer.', 'Une autre note ouverte, le fil toujours à côté'],
        ['Clique sur {Changer ces endroits}. Rien ne change avant ce bouton.', '« Changer ces 2 endroits » entouré'],
        ['C’est à jour partout où tu as coché.', 'La note à jour'],
      ],
    },
    tel: {
      where: '{✏️}, puis change une adresse, un nom ou un prix dans un tableau',
      steps: [
        ['Touche {✏️} pour pouvoir modifier la note.', 'Le bouton ✏️ entouré en haut à droite'],
        ['Change l’adresse dans son tableau, puis {Entrée} ou touche une autre case.', 'La nouvelle adresse dans la case'],
        ['Si l’ancienne est écrite ailleurs, Trame te le dit en bas. Touche {Changer aussi}.', 'Le message en bas, « Changer aussi » entouré'],
        ['Le fil montre chaque endroit, avant et après.', 'Le fil relie la case aux autres endroits'],
        ['{Voir} ouvre la note sans fermer le fil. Décoche ce qui ne doit pas changer.', 'Une autre note ouverte au-dessus du fil'],
        ['Touche {Changer ces endroits}. Rien ne change avant ce bouton.', '« Changer ces 2 endroits » entouré'],
        ['C’est à jour partout où tu as coché.', 'La note à jour, et « Tout annuler »'],
      ],
    },
    sections: [
      { title: 'Sans rien changer d’abord', kind: 'list', rows: [
        ['Le petit brin sous la case', 'Il apparaît quand tu touches une valeur qui vit aussi ailleurs, avec le nombre d’endroits. Clique dessus pour les voir.'],
      ] },
      { title: 'Ailleurs que dans un tableau', kind: 'list', rows: [
        ['Dans une phrase ou une commande', 'Change une adresse : quand tu t’arrêtes d’écrire, {Changer aussi ailleurs} apparaît dessous. Sans clic, rien ne se passe.'],
        ['Dans un schéma', 'Touche une machine et change son adresse dans sa fiche, ou passe par l’outil puis {Terminer} : la même étiquette apparaît sur le schéma.'],
        ['Les schémas suivent', 'Ceux de tes autres notes changent aussi, passerelles comprises, sans les ouvrir.'],
        ['Tout un réseau', 'L’adresse change de réseau ? Choisis {Tout le réseau} : chaque machine garde la fin de son adresse, et tu coches machine par machine.'],
        ['Un réseau change de taille', '/24 devient /25 ? Les masques suivent, sans déplacer personne. Une machine qui n’y tient plus est signalée : à toi de la placer.'],
        ['Un autre projet', 'Si la valeur vit dans un projet pas encore lié, le fil te le dit. {Lier} l’ajoute, puis tu coches.'],
      ] },
    ],
    tips: [
      ['Ce qui est suivi', 'Les adresses, les noms de machines, les prix, les téléphones, les références. Pas un simple «10», ni une date.'],
      ['Avec des projets', 'Le fil reste dans le projet de ta note et dans ceux qui lui sont liés. Ailleurs, il te dit ce qu’il a vu, sans y toucher. {Lier} l’y emmène.'],
      ['Sans projet', 'Le fil cherche dans tout ton carnet et écrit le dossier de chaque note. Ce qui vient d’un autre dossier est décoché : c’est peut-être un autre client.'],
      ['Décochés d’avance', 'Une ligne datée, ou qui parle d’une autre machine : Trame dit pourquoi, et te laisse choisir.'],
      ['Une donnée floutée', 'Le fil dit où elle est, sans la montrer. Décochée d’avance ; si tu la coches, elle change et reste floutée.'],
      ['Revenir en arrière', '{Tout annuler} remet toutes les notes comme avant. Une version de chacune est aussi gardée.'],
    ],
    trouble: [
      ['Le fil ne s’ouvre pas', 'Il part d’un tableau au nouvel aspect. Pour un ancien : {⋯}, puis {Passer au nouvel aspect}.'],
      ['Un dessin n’est pas cochable', 'Un texte écrit à la main sur un dessin, ou un très ancien schéma : le fil te montre où il est. Ouvre-le pour changer l’adresse.'],
    ],
    see: ['colonnes-tableau', 'ancienne-version'],
  },
  {
    id: 'formes-tableau', theme: 'tableaux',
    title: 'Voir un tableau en fiches ou en graphique',
    summary: 'Le même tableau en fiches, par état, en calendrier, en graphique ou en organigramme.',
    words: 'graphique courbe barres croisé nuage points fiches cartes kanban par état calendrier agenda organigramme comparer prix meilleur rapport',
    pc: {
      where: 'sous le tableau',
      steps: [
        ['Sous le tableau, clique sur la forme voulue, par exemple {Graphique}.', 'Les formes sous le tableau, « Graphique » entouré'],
        ['Avec deux colonnes de nombres, {Croisé} les compare et dit où est le meilleur rapport.', 'Le graphique croisé : prix et luminosité de quatre projecteurs'],
        ['{Fiches} montre une fiche par ligne.', 'Une fiche par projecteur'],
        ['{Tableau} te ramène aux cases.', '« Tableau » entouré'],
      ],
    },
    tel: {
      where: '{✏️}, puis sous le tableau',
      steps: [
        ['Touche {✏️} pour pouvoir modifier la note.', 'Le bouton ✏️ entouré en haut à droite'],
        ['Sous le tableau, touche la forme voulue, par exemple {Graphique}.', 'Les formes sous le tableau, « Graphique » entouré'],
        ['Avec deux colonnes de nombres, {Croisé} les compare et dit où est le meilleur rapport.', 'Le graphique croisé : prix et luminosité'],
        ['{Fiches} montre une fiche par ligne.', 'Une fiche par projecteur'],
        ['{Tableau} te ramène aux cases.', '« Tableau » entouré'],
      ],
    },
    sections: [
      { title: 'Sous le tableau', kind: 'table', rows: [
        ['{Fiches}', 'Dès trois colonnes : une fiche par ligne.'],
        ['{Par état}', 'Avec une colonne «État» : tire une carte d’une colonne à l’autre, ou touche {⋮}.'],
        ['{Calendrier}', 'Avec une colonne «Date» : tire une ligne sur un autre jour pour changer sa date.'],
        ['{Graphique}', 'Avec une colonne de nombres : des barres, ou une courbe si chaque ligne a sa date.'],
        ['{Organigramme}', 'Si une colonne cite les autres lignes, comme «Rattaché à» : tire quelqu’un sur son responsable.'],
      ] },
      { title: 'Croiser deux colonnes', kind: 'list', rows: [
        ['{Croisé}', 'Prix et luminosité, prix et note… Chaque ligne devient un point, et Trame dit où est le meilleur rapport.'],
        ['Les points en creux', 'Un autre choix est aussi bon ou meilleur sur les deux colonnes.'],
        ['Choisir les colonnes', 'Dès trois colonnes de nombres, deux listes en haut du graphique.'],
      ] },
    ],
    tips: [
      ['Ce sont les mêmes données', 'Change une valeur dans une fiche : la case du tableau change aussi. Reviens au tableau quand tu veux.'],
      ['Pareil au PDF', 'Le PDF et la page partagée montrent la forme choisie.'],
      ['Au téléphone', 'Reste appuyé sur une carte pour la soulever.'],
    ],
    trouble: [
      ['Pas de choix sous mon tableau', 'Trame ne propose que ce qui lui va. Il faut une ligne de titres, et pas de case fusionnée.'],
      ['Ma colonne n’a pas de graphique', 'Toutes ses cases doivent être des nombres, avec la même unité.'],
    ],
    see: ['colonnes-tableau', 'trier-tableau', 'schema-tableau'],
  },
  {
    id: 'schema-tableau', theme: 'tableaux',
    title: 'Un schéma depuis un tableau, et inversement',
    summary: 'Le schéma et la configuration du switch se font tout seuls, et modifier l’un modifie l’autre.',
    words: 'schéma réseau tableau automatique config switch cisco vlan port adresse brancher lié',
    pc: {
      where: 'sous un tableau d’équipements',
      steps: [
        ['Sous le tableau, clique sur {Les deux}.', '« Les deux » entouré sous le tableau'],
        ['Le schéma se dessine tout seul : une zone par VLAN, un câble par port.', 'Le tableau et son schéma'],
        ['Clique sur un équipement du schéma pour changer son nom, son adresse, son port ou son VLAN.', 'La fiche de l’équipement ouverte dans le schéma'],
        ['Le tableau a suivi. Dans l’autre sens aussi : change une case, le schéma se met à jour.', 'Le nouveau nom, dans le tableau et dans le schéma'],
      ],
    },
    tel: {
      where: '{✏️}, puis sous un tableau d’équipements',
      steps: [
        ['Touche {✏️} pour pouvoir modifier la note.', 'Le bouton ✏️ entouré en haut à droite'],
        ['Sous le tableau, touche {Les deux}.', '« Les deux » entouré sous le tableau'],
        ['Le schéma se dessine tout seul : une zone par VLAN, un câble par port.', 'Le tableau et son schéma'],
        ['Touche un équipement du schéma pour changer son nom, son adresse, son port ou son VLAN.', 'La fiche de l’équipement ouverte dans le schéma'],
        ['Le tableau a suivi. Dans l’autre sens aussi : change une case, le schéma se met à jour.', 'Le nouveau nom, dans le tableau et dans le schéma'],
      ],
    },
    sections: [
      { title: 'Sous un tableau d’équipements', kind: 'table', rows: [
        ['{Les deux}', 'Le tableau, et son schéma juste en dessous.'],
        ['{Schéma}', 'Le schéma seul. Une zone par VLAN, un câble par port.'],
        ['{Config}', 'La configuration Cisco des ports, à relire avant de la coller. {Copier} la prend en entier.'],
      ] },
      { title: 'Changer le tableau depuis le schéma', kind: 'list', rows: [
        ['Modifier', 'Clique sur un équipement : nom, adresse, port et VLAN s’ouvrent.'],
        ['Changer de VLAN', 'Tire l’équipement dans une autre zone. Son VLAN et son adresse changent dans le tableau.'],
        ['Ajouter', '{+} sur une zone : le nom suivant, une adresse et un port libres sont déjà remplis.'],
        ['Retirer', 'Clique sur l’équipement, puis {Retirer}. Sa ligne part aussi du tableau, et {Annuler} la remet.'],
      ] },
    ],
    tips: [
      ['Dire à quel switch', 'Écris son nom dans le titre, comme «Port SW-01», ou ajoute une colonne «Switch» s’il y en a plusieurs.'],
      ['Au téléphone', 'Reste appuyé sur un équipement pour le soulever.'],
      ['Une adresse en double', 'Les équipements concernés sont entourés de rouge.'],
    ],
    trouble: [
      ['Pas de {Schéma} sous mon tableau', 'Il faut une colonne de noms, une ligne de titres, et une colonne «Adresse IP», «Port» ou «VLAN».'],
      ['Un switch n’est relié à rien', 'Trame ne devine pas quand il y en a plusieurs. Ajoute une colonne «Switch».'],
    ],
    see: ['formes-tableau', 'schema', 'texte-en-tableau'],
  },
  {
    id: 'texte-en-tableau', theme: 'tableaux',
    title: 'Ranger des notes rapides en tableau',
    summary: 'Une machine par ligne, nom, adresse et port dans l’ordre que tu veux : Trame en fait un tableau.',
    words: 'texte vrac ranger convertir transformer notes rapides tableau inventaire liste',
    pc: {
      where: '{Ctrl+P}, puis {/texte-en-tableau}',
      steps: [
        ['Sélectionne les lignes, une machine par ligne.', 'Trois lignes de notes sélectionnées'],
        ['Fais {Ctrl+P}, tape {/texte-en-tableau}, puis Entrée.', 'La commande /texte-en-tableau choisie'],
        ['Le tableau prend leur place.', 'Le tableau rempli : équipement, adresse, port, VLAN et notes'],
      ],
    },
    tel: {
      where: '{✏️}, {➕} en bas, puis {🧰}',
      steps: [
        ['Touche {✏️} pour pouvoir modifier la note.', 'Le bouton ✏️ entouré en haut à droite'],
        ['Touche {➕} en bas, puis {🧰}.', 'Le bouton Outils réseau entouré'],
        ['Ouvre {▦ Texte en tableau}.', 'L’onglet « Texte en tableau » entouré'],
        ['Écris ou colle tes lignes, une machine par ligne. Le tableau apparaît dessous.', 'Les lignes écrites et le tableau qui se fait'],
        ['Touche {📥 Insérer dans la note}.', '« Insérer dans la note » entouré'],
        ['Le tableau est dans ta note.', 'Le tableau dans la note'],
      ],
    },
    sections: [
      { title: 'Deux façons', kind: 'list', rows: [
        ['Du texte déjà dans ta note', 'Choisis les lignes, puis {Ctrl+P} et {/texte-en-tableau}. Le tableau prend leur place.'],
        ['Du texte à écrire ou à coller', '{🧰}, onglet {▦ Texte en tableau}. Le tableau apparaît pendant que tu écris.'],
      ] },
      { title: 'Ce que Trame reconnaît', kind: 'list', rows: [
        ['Sur chaque ligne, dans n’importe quel ordre', 'Un nom de machine, une adresse IP, un port, un VLAN et une adresse MAC.'],
        ['Le reste de la ligne', 'Il va dans une colonne «Notes».'],
        ['Une ligne sans rien de tout ça', 'Elle reste en texte, au-dessus du tableau.'],
      ] },
    ],
    tips: [
      ['Un exemple', '«pc1 192.168.10.11/24 gi0/1 vlan 10 poste formateur»'],
      ['Le nom du switch', 'S’il est cité une seule fois au-dessus, il va dans le titre de la colonne des ports.'],
    ],
    trouble: [
      ['Rien ne se passe', 'Il faut au moins deux lignes avec un nom de machine, et une adresse, un port ou un VLAN. Sinon la fenêtre s’ouvre avec ton texte.'],
    ],
    see: ['schema-tableau', 'colonnes-tableau', 'outils-reseau'],
  },
  {
    id: 'trier-tableau', theme: 'tableaux',
    title: 'Trier et filtrer un tableau',
    summary: 'Ranger les lignes, ou ne montrer que celles qui t’intéressent.',
    words: 'tri ordre alphabétique croissant décroissant filtre masquer cacher lignes ranger',
    pc: {
      where: 'la petite flèche du titre de la colonne',
      steps: [
        ['Passe sur le titre de la colonne et clique sur la petite flèche.', 'La petite flèche du titre entourée'],
        ['Choisis {Trier les lignes du plus petit au plus grand}.', 'Le menu de la colonne, le tri entouré'],
        ['Pour ne voir que certaines lignes : {Filtrer…}, puis décoche ce que tu veux cacher.', 'La fenêtre du filtre, une personne décochée'],
        ['Sous le tableau, «2 lignes sur 3» te le rappelle. {Tout afficher} remet tout.', '« Tout afficher » entouré sous le tableau'],
      ],
    },
    tel: {
      where: '{✏️}, touche le titre de la colonne, puis la petite flèche',
      steps: [
        ['Touche {✏️} pour pouvoir modifier la note.', 'Le bouton ✏️ entouré en haut à droite'],
        ['Touche le titre de la colonne, puis la petite flèche.', 'La petite flèche du titre entourée'],
        ['Choisis {Trier les lignes du plus petit au plus grand}.', 'Le menu de la colonne, le tri entouré'],
        ['Pour ne voir que certaines lignes : {Filtrer…}, puis décoche ce que tu veux cacher.', 'La fenêtre du filtre, une personne décochée'],
        ['Sous le tableau, «2 lignes sur 3» te le rappelle. {Tout afficher} remet tout.', '« Tout afficher » entouré sous le tableau'],
      ],
    },
    tips: [
      ['Chaque colonne à sa façon', 'Les adresses, les dates et les prix se rangent par valeur, et PC2 passe avant PC10.'],
      ['Rien n’est perdu', 'Une ligne filtrée est seulement cachée. Vider ou supprimer des lignes ne touche que celles que tu vois.'],
      ['Au PDF', 'Les lignes cachées n’y sont pas, et le total ne compte que celles qui se voient.'],
      ['Revenir en arrière', '{Ctrl+Z} remet l’ordre d’avant.'],
    ],
    trouble: [
      ['Trier est refusé', 'Le tableau a des cases fusionnées en hauteur. {⊟ Scinder} les sépare, et le tri marche.'],
      ['Il me manque des lignes', 'Un filtre est sans doute resté. Regarde sous le tableau : {Tout afficher}.'],
    ],
    see: ['colonnes-tableau', 'lignes-colonnes'],
  },
  {
    id: 'fusionner', theme: 'tableaux',
    title: 'Fusionner des cases, centrer un tableau',
    summary: 'Réunir plusieurs cases en une, et placer le tableau au milieu.',
    words: 'cellules scinder aligner milieu réunir regrouper centrer séparer',
    pc: {
      where: 'barre «Tableau» : {⊞ Fusionner}, et {⋯} pour centrer',
      steps: [
        ['Fais glisser la souris sur les cases à réunir, puis clique sur {⊞ Fusionner}.', 'Deux cases sélectionnées et le bouton Fusionner entouré'],
        ['Elles ne font plus qu’une. Les textes sont gardés, l’un sous l’autre.', 'Les deux cases réunies'],
        ['Pour placer le tableau au milieu de la page, clique dedans, puis {⋯} et {Centrer le tableau dans la page}.', 'Le bouton Centrer entouré'],
      ],
    },
    tel: { none: 'Touche une case, puis tire le rond de son coin pour en choisir plusieurs, et {⊞ Fusionner}. Pour centrer : {⋯}, puis {Centrer le tableau dans la page}.' },
    tips: [
      ['Revenir en arrière', 'Clique dans la case fusionnée, puis sur {⊟ Scinder}.'],
      ['Un titre sur toute la largeur', 'Fusionne la première ligne, puis centre son texte.'],
      ['Centrer change la largeur', 'Le tableau prend la largeur de son contenu. Le même choix, une seconde fois, le remet sur toute la page.'],
    ],
    trouble: [
      ['«Fusionner» est grisé', 'Il faut au moins deux cases sélectionnées. Pars de l’intérieur d’une case et fais glisser jusqu’à la suivante.'],
      ['Je veux centrer le texte, pas le tableau', 'Utilise les boutons d’alignement, à droite dans la barre «Tableau».'],
      ['Le tableau centré a l’air petit', 'Tire le trait entre deux colonnes pour les élargir.'],
    ],
    see: ['lignes-colonnes', 'couleur-tableau'],
  },
  // ---------- S’organiser
  {
    id: 'lier-notes', theme: 'organiser',
    title: 'Relier deux notes',
    summary: 'Un lien qui t’emmène à une autre note, et qui la suit si elle bouge.',
    words: 'lien lier liens crochets autre note relier wiki graphe',
    pc: {
      where: 'tape {[[} n’importe où dans ta note',
      steps: [
        ['Tape {[[} : Trame propose tes notes.', 'La liste des notes sous les deux crochets'],
        ['Continue avec quelques lettres du titre, puis choisis la note avec {Entrée} ou un clic.', 'La note « Plan d’adressage du labo » proposée'],
        ['Le lien est posé. Un clic dessus ouvre la note.', 'Le lien vers la note, entouré'],
      ],
    },
    tel: {
      where: '{✏️}, puis tape {[[} dans ta note',
      steps: [
        ['Touche {✏️} pour pouvoir modifier la note.', 'Le bouton ✏️ entouré en haut à droite'],
        ['Tape {[[} : Trame propose tes notes.', 'La liste des notes'],
        ['Écris quelques lettres du titre et touche la bonne note.', 'La note proposée'],
        ['Le lien est posé. Touche-le pour ouvrir la note.', 'Le lien dans la note'],
      ],
    },
    sections: [
      { title: 'À quoi ça sert ?', kind: 'list', rows: [
        ['Une note de départ', 'Fais une note «Cours réseau» avec un lien vers chaque chapitre.'],
        ['Ne pas tout recopier', 'Dans chaque procédure, un lien vers le plan d’adressage au lieu d’une copie qui vieillit.'],
        ['Partager un ensemble', 'Dans {📤}, «Cette note et les notes qu’elle cite» envoie tout d’un coup, liens compris.'],
      ] },
    ],
    tips: [
      ['Créer la note au passage', 'Si elle n’existe pas encore, choisis «＋ Créer la note» en bas de la liste.'],
      ['Renomme sans crainte', 'Le lien vise la note elle-même. Il tient même si tu changes son titre ou son dossier.'],
      ['Vois tous tes liens', '{Alt+G} ouvre le graphe : chaque note est un point, chaque lien un trait.'],
      ['Revenir', '{Alt+←}, ou la flèche en haut de la note, ramène à la note d’avant.'],
    ],
    trouble: [
      ['La liste s’est fermée', 'Efface les crochets et retape {[[}. {Échap} la ferme aussi.'],
      ['Je ne trouve pas les crochets au clavier', 'Sur un clavier français, fais {AltGr+5} deux fois. Ou tape {/lien}, puis choisis {📝}.'],
      ['Le lien est rouge et barré', 'La note a été supprimée. Si elle est encore dans la corbeille, restaure-la et le lien remarche.'],
    ],
    see: ['chercher', 'sommaire'],
  },
  {
    id: 'chercher', theme: 'organiser',
    title: 'Retrouver une note',
    summary: 'Quelques mots suffisent, même mal écrits.',
    words: 'recherche rechercher trouver perdu mot chercher filtrer retrouver remplacer',
    pc: {
      where: 'le champ «Rechercher» en haut de la liste, ou {Ctrl+Maj+F}',
      steps: [
        ['Clique dans «Rechercher».', 'Le champ de recherche entouré'],
        ['Tape quelques mots, dans l’ordre que tu veux. Ici, «passrele» trouve bien «passerelle».', 'Le résultat malgré la faute de frappe'],
        ['Ouvre la note : les mots trouvés sont surlignés.', 'La note ouverte, le mot surligné'],
      ],
    },
    tel: {
      where: '{☰}, puis le champ «Rechercher»',
      steps: [
        ['Dans la liste des notes, touche «Rechercher».', 'Le champ de recherche entouré'],
        ['Tape quelques mots. Les petites fautes sont acceptées.', 'Le résultat malgré la faute de frappe'],
        ['Ouvre la note : les flèches passent d’un mot trouvé au suivant.', 'La note ouverte, le mot surligné'],
      ],
    },
    sections: [
      { title: 'Chercher plus précisément', kind: 'list', rows: [
        ['{"routage statique"}', 'La phrase exacte, entre guillemets.'],
        ['{vlan -cisco}', 'Avec «vlan», mais sans «cisco».'],
        ['{dossier:labo}', 'Seulement dans ce dossier.'],
        ['{titre:plan}', 'Seulement dans les titres.'],
        ['{#examen}', 'Les notes qui contiennent ce mot-clé.'],
      ] },
    ],
    tips: [
      ['Aller vite à une note', '{Ctrl+K}, quelques lettres du titre, {Entrée}.'],
      ['Dans la note ouverte', '{Ctrl+F} cherche, {Ctrl+H} remplace.'],
      ['Il cherche aussi dans', 'Le texte de tes schémas et des pages PDF importées.'],
    ],
    trouble: [
      ['Ma note n’apparaît pas', 'Vérifie qu’un dossier n’est pas sélectionné : choisis «Toutes les notes». Regarde aussi «Aussi dans la corbeille» sous les résultats.'],
      ['Trop de résultats', 'Ajoute un mot, ou une phrase entre guillemets.'],
      ['Le mot est dans une photo', 'Trame ne lit pas le texte des images. Ajoute une légende avec les bons mots.'],
    ],
    see: ['lier-notes', 'corbeille'],
  },
  {
    id: 'tache-date', theme: 'organiser',
    title: 'Mettre une date à une tâche',
    summary: 'Coche ce qui est fait, et vois ce qui arrive bientôt.',
    words: 'tâches todo échéance rappel calendrier à faire case cocher date agenda',
    pc: {
      where: 'tape {[]} en début de ligne, ou le bouton {☑}',
      steps: [
        ['Tape {[]} puis un espace : une case apparaît. Écris la tâche et ajoute {📅} suivi de la date.', 'Une tâche avec sa date dans la note'],
        ['Clique sur {Trame}, en haut à gauche, pour ouvrir le tableau de bord.', 'Le logo Trame entouré'],
        ['La tâche est dans «À faire», avec les autres tâches de toutes tes notes.', 'Le widget « À faire » avec la tâche'],
      ],
    },
    tel: {
      where: '{✏️}, puis {☑} dans la barre du bas, ou tape {[]}',
      steps: [
        ['Touche {✏️} pour pouvoir modifier la note.', 'Le bouton ✏️ entouré en haut à droite'],
        ['Tape {[]} puis un espace : une case apparaît. Écris la tâche et ajoute {📅} suivi de la date.', 'Une tâche avec sa date'],
        ['Dans la liste, touche {Trame} pour ouvrir le tableau de bord.', 'Le logo Trame entouré'],
        ['La tâche est dans «À faire», avec les autres tâches de toutes tes notes.', 'Le widget « À faire »'],
      ],
    },
    sections: [
      { title: 'Sans taper le 📅', kind: 'list', rows: [
        ['Depuis «À faire»', 'Écris la tâche en haut du widget, choisis la date dans le petit calendrier, puis {Entrée}.'],
        ['Depuis n’importe où', '{Ctrl+K}, puis {/tache}.'],
        ['Depuis le calendrier', 'Clique sur un jour pour y ajouter une tâche.'],
      ] },
      { title: 'Les dates comprises', kind: 'list', rows: [
        ['{📅 28/12/2026}', 'La plus sûre.'],
        ['{📅 28/12}', 'Cette année. Pour une date lointaine, écris aussi l’année.'],
        ['{📅 2026-12-28}', 'Marche aussi.'],
      ] },
    ],
    tips: [
      ['Cocher depuis le tableau de bord', 'La case se coche aussi dans la note.'],
      ['En retard', 'La date passe en rouge.'],
      ['Taper 📅 sous Windows', '{Win+.} ouvre les emojis, puis tape «calendrier».'],
    ],
    trouble: [
      ['Ma tâche n’est pas dans «À faire»', 'Il faut une vraie case à cocher, pas une puce. Clique sur {☑}. Les tâches déjà cochées n’y sont plus.'],
      ['Trame ne m’a pas prévenu', 'Elle n’envoie pas de rappel. Ouvre le tableau de bord pour voir ce qui arrive.'],
      ['La date reste dans le texte', 'C’est normal : c’est elle que Trame lit. Tu peux la changer à la main.'],
    ],
    see: ['modele', 'chercher'],
  },
  {
    id: 'sommaire', theme: 'organiser',
    title: 'Ajouter un sommaire',
    summary: 'La liste cliquable de tes titres, toujours à jour.',
    words: 'table des matières titres plan sommaire numéroté chapitre',
    pc: {
      where: 'tape {/sommaire} dans la note',
      steps: [
        ['Place le curseur où tu veux le sommaire, puis tape {/sommaire} et Entrée.', '« Sommaire » proposé dans la note'],
        ['Il se remplit avec tes titres. Un clic sur une ligne y mène.', 'Le sommaire numéroté dans la note'],
      ],
    },
    tel: {
      where: '{✏️}, {➕} en bas, puis {📑}',
      steps: [
        ['Touche {✏️} pour pouvoir modifier la note.', 'Le bouton ✏️ entouré en haut à droite'],
        ['Place le curseur, puis touche {➕} en bas et {📑}.', 'Le bouton Sommaire entouré'],
        ['Il se remplit avec tes titres. En lecture, touche une ligne pour y aller.', 'Le sommaire numéroté'],
      ],
    },
    tips: [
      ['Tu n’as rien à entretenir', 'Ajoute, renomme ou déplace un titre : le sommaire suit.'],
      ['Sans rien ajouter à la note', '{📑} en haut de la note ouvre le sommaire à côté du texte.'],
      ['Dans le PDF', 'Il est cliquable et donne les numéros de page.'],
    ],
    trouble: [
      ['Mon sommaire est vide', 'Il faut de vrais titres : choisis {Titre 1}, {Titre 2} ou {Titre 3} dans la liste {Texte}. Un texte en gras ne compte pas.'],
      ['Un titre n’y est pas', 'Le Titre 4 n’est pas repris. Passe-le en Titre 3.'],
      ['Les numéros sont décalés', 'Un titre a sans doute sauté un niveau, par exemple un Titre 3 juste après un Titre 1.'],
    ],
    see: ['plier', 'pdf'],
  },
  {
    id: 'modele', theme: 'organiser',
    title: 'Réutiliser une note comme modèle',
    summary: 'Une fiche type, avec des cases à remplir à chaque fois.',
    words: 'template gabarit fiche type modèle réutiliser copier dupliquer compte rendu',
    pc: {
      where: '{Ctrl+K}, puis {/modele}',
      steps: [
        ['Clique sur {⌘ Ctrl+K} en bas de la liste.', 'Le bouton Ctrl+K entouré'],
        ['Tape {/modele}, puis {Entrée}.', 'La commande /modele dans la palette'],
        ['Choisis un modèle. Trame en fournit cinq.', 'Les modèles proposés, « Fiche équipement » entouré'],
        ['Remplis les cases. Ce que tu laisses vide se complétera plus tard.', 'Les champs à remplir'],
        ['La note est prête.', 'La fiche du switch, déjà remplie'],
      ],
    },
    tel: {
      where: '{☰}, {🔍 Chercher}, puis {/modele}',
      steps: [
        ['Dans la liste, touche {🔍 Chercher}.', 'Le bouton Chercher entouré'],
        ['Tape {/modele}, puis touche la commande.', 'La commande /modele'],
        ['Choisis un modèle.', '« Fiche équipement » entouré'],
        ['Remplis les cases, puis {Créer la note}.', 'Les champs à remplir'],
        ['La note est prête.', 'La fiche remplie'],
      ],
    },
    sections: [
      { title: 'Créer ton propre modèle', kind: 'list', rows: [
        ['Pars d’une de tes notes', 'Ouvre-la, {Ctrl+K}, puis {/enregistrer-modele}. Ta note ne bouge pas, une copie va dans le dossier «Modèles».'],
        ['Mets des trous', 'Remplace ce qui change par un mot entre accolades : {{hôte}}, {{salle=B204}} pour une valeur d’avance, {{état=En cours|Fait}} pour un choix.'],
        ['Laisse faire Trame', '{{date}}, {{heure}} et {{jour}} se remplissent seuls.'],
      ] },
    ],
    tips: [
      ['Personnaliser un modèle fourni', 'Le crayon {✎} sur sa carte en fait une copie à toi.'],
      ['Ranger tout seul', 'En haut d’un modèle, choisis le dossier où iront les notes créées.'],
      ['Aller droit au but', '{/modele fiche} ouvre directement celui qui correspond.'],
    ],
    trouble: [
      ['Je ne retrouve pas mon modèle', 'Regarde dans le dossier «Modèles». Une note déplacée ailleurs n’est plus un modèle.'],
      ['Il reste des {mots} dans ma note', 'Ce sont les cases laissées vides. Remplace-les à la main.'],
      ['J’ai modifié le modèle, mes anciennes notes n’ont pas changé', 'C’est voulu : chaque note créée est indépendante.'],
    ],
    see: ['tache-date', 'commande'],
  },
  {
    id: 'dossiers', theme: 'organiser',
    title: 'Ranger dans des dossiers',
    summary: 'Créer des dossiers et des sous-dossiers, y déplacer ses notes.',
    words: 'dossier sous-dossier ranger classer deplacer renommer supprimer arborescence epingler favori',
    pc: {
      where: 'à gauche, le {＋} à côté de «Dossiers»',
      steps: [
        ['Clique sur le {＋} à côté de «Dossiers».', 'Le bouton ＋ entouré'],
        ['Donne un nom, puis {Créer}.', 'La fenêtre « Nouveau dossier »'],
        ['Pour un sous-dossier, fais un clic droit sur le dossier, puis {📁 Nouveau sous-dossier…}.', 'Le menu du dossier, « Nouveau sous-dossier » entouré'],
        ['Le sous-dossier est rangé dessous. La petite flèche le plie.', '« VLAN » sous « Réseau »'],
      ],
    },
    tel: {
      where: '{☰}, puis le {＋} à côté de «Dossiers»',
      steps: [
        ['Touche le {＋} à côté de «Dossiers».', 'Le bouton ＋ entouré'],
        ['Donne un nom, puis {Créer}. «Réseau / VLAN» crée le sous-dossier du même coup.', 'La fenêtre « Nouveau dossier »'],
        ['Touche un dossier : tu vois ses notes, et les boutons pour ajouter dedans, renommer ou supprimer.', 'Un dossier choisi, avec ses boutons'],
      ],
    },
    tips: [
      ['Déplacer une note', 'Sur PC, choisis son dossier en haut de la note, ou fais-la glisser. Au téléphone : {⋯}, puis {📁 Changer de dossier…}.'],
      ['La garder en haut', '{📌} épingle la note en tête de liste.'],
      ['Trop de désordre ?', 'L’assistant peut proposer un plan de rangement, que tu coches avant qu’il ne bouge quoi que ce soit.'],
    ],
    trouble: [
      ['Impossible de supprimer un dossier', 'Il faut qu’il soit vide. Déplace ou supprime d’abord ses notes.'],
      ['Mon sous-dossier a disparu', 'Son dossier parent est plié. Clique sur la petite flèche.'],
    ],
    see: ['explorateur', 'ia-ranger', 'chercher'],
  },
  {
    id: 'projet', theme: 'organiser',
    title: 'Ranger ses notes par projet',
    summary: 'Tu écris, Trame reconnaît le client ou le chantier, et te propose où ranger.',
    words: 'projet client chantier formation organiser classer ranger proposer reconnaitre lier pourquoi a ranger titre automatique',
    pc: {
      where: 'clic droit sur un dossier, puis {⭐ En faire un projet}',
      steps: [
        ['Clic droit sur le dossier d’un client, puis {⭐ En faire un projet}. Ses notes ne bougent pas.', 'Le menu du dossier, « En faire un projet » entouré'],
        ['Sa page s’ouvre : schémas, tâches, tableaux, notes, et ce qui le fait reconnaître.', 'La page du projet'],
        ['Reviens à {‹ Tout Trame}, fais {＋ Nouvelle note} et écris directement. Le titre peut attendre.', 'Une note dans « À ranger », un titre proposé en couleur'],
        ['En bas, Trame dit à qui elle ressemble. Clique sur {Ranger}.', 'Le bandeau sous la note, « Ranger » entouré'],
      ],
    },
    tel: {
      where: '{☰}, puis appuie longuement sur un dossier',
      steps: [
        ['Appuie longuement sur le dossier d’un client, puis {⭐ En faire un projet}. Ses notes ne bougent pas.', 'Le menu du dossier, « En faire un projet » entouré'],
        ['Sa page s’ouvre : schémas, tâches, tableaux, notes, et ce qui le fait reconnaître.', 'La page du projet'],
        ['Fais {☰}, {‹ Tout Trame}, puis {＋ Nouvelle note}. Écris directement, le titre peut attendre.', 'Une note dans « À ranger », un titre proposé en couleur'],
        ['En bas, Trame dit à qui elle ressemble. Touche {Ranger}.', 'Le bandeau sous la note, « Ranger » entouré'],
      ],
    },
    sections: [
      { title: 'Comment Trame reconnaît le projet', kind: 'list', rows: [
        ['{Pourquoi ?}', 'Montre ce que ta note a en commun avec les notes déjà rangées : une machine, une adresse, un domaine, le nom du projet.'],
        ['«C’est pour qui ?»', 'Le même nom existe dans deux projets : Trame te laisse choisir.'],
        ['{Pas là}', 'Dans {Pourquoi ?} : Trame ne propose plus ce projet pour cette note.'],
        ['«À ranger»', 'Rien de connu dans la note ? Elle attend là, et {Choisir où} la range à la main.'],
      ] },
    ],
    tips: [
      ['Sans IA', 'Trame compare tes notes entre elles, sur ton appareil. Rien ne part.'],
      ['Le titre proposé', 'Il est en couleur tant qu’il n’est pas à toi. Écris le tien : il passe avant.'],
      ['Depuis la page du projet', '{＋ Nouvelle note} range la note droit dans ce projet, sans rien demander.'],
      ['Lier deux projets', 'Sur la page du projet, {＋ Lier}. Le fil passe alors de l’un à l’autre.'],
      ['Redevenir un dossier', 'Sur la page du projet, {⋯}, puis «Redevenir un simple dossier». Les notes restent dedans.'],
    ],
    trouble: [
      ['Trame ne propose rien', 'Il lui faut un indice : une machine, une adresse ou le nom du projet, déjà présents dans ses notes. Plus un projet a de notes, mieux il est reconnu.'],
      ['«En faire un projet» n’est pas dans le menu', 'Ce dossier est déjà dans un projet, ou il en contient un. Un projet ne va pas dans un autre.'],
      ['Une donnée floutée n’aide pas', 'C’est voulu : Trame ne s’en sert pas pour ranger.'],
    ],
    see: ['trier-projets', 'dossiers', 'fil'],
  },
  {
    id: 'trier-projets', theme: 'organiser',
    title: 'Trier ses anciennes notes par projet',
    summary: 'Trame prépare les lots, tu coches, et tu as 7 jours pour annuler.',
    words: 'trier anciennes notes projet vrac desordre ranger lot annuler rangement dossiers truc sans titre',
    pc: {
      where: '{Ctrl+K}, puis {/trier}',
      steps: [
        ['Fais {Ctrl+K}, tape {/trier}, puis Entrée.', 'L’action /trier dans la barre'],
        ['Un dossier ressemble à un projet ? Clique sur {En faire un projet}.', 'La liste « Ça ressemble à un projet »'],
        ['Dans chaque lot, décoche ce qui n’y va pas.', 'Un lot avec ses cases, l’ancien titre barré et le nouveau'],
        ['Clique sur {Ranger ces notes}. Rien ne bouge avant ce bouton.', 'Le bouton du lot entouré'],
      ],
    },
    tel: {
      where: '{☰}, {🔍 Chercher}, puis {/trier}',
      steps: [
        ['Touche {🔍 Chercher}, tape {/trier}, puis touche la ligne.', 'L’action /trier dans la barre'],
        ['Un dossier ressemble à un projet ? Touche {En faire un projet}.', 'La liste « Ça ressemble à un projet »'],
        ['Dans chaque lot, décoche ce qui n’y va pas.', 'Un lot avec ses cases, l’ancien titre barré et le nouveau'],
        ['Touche {Ranger ces notes}. Rien ne bouge avant ce bouton.', 'Le bouton du lot entouré'],
      ],
    },
    tips: [
      ['Tes titres', 'Seul un titre qui ne dit rien, comme «truc» ou «test 2», est remplacé. L’ancien est barré à côté du nouveau.'],
      ['«À toi de dire»', 'La note va aussi bien dans deux projets : choisis le bon d’un clic.'],
      ['«Rien reconnu»', 'Ces notes restent où elles sont. {Ranger…} les place à la main.'],
      ['Une note partagée', 'Montrée par un lien «toujours à jour», elle est rangée mais garde son titre.'],
    ],
    trouble: [
      ['Je veux tout remettre comme avant', '{Annuler} juste après, ou {Annuler ce rangement} en haut de cette page : chacun y reste 7 jours. Une note déplacée ou renommée depuis reste comme elle est.'],
      ['Trame ne reconnaît aucune note', 'Commence par faire un projet d’un dossier qui a déjà quelques notes : c’est là qu’elle apprend.'],
    ],
    see: ['projet', 'explorateur', 'ia-ranger'],
  },
  {
    id: 'palette', theme: 'organiser',
    title: 'Tout faire au clavier',
    summary: 'Une seule barre pour ouvrir une note ou lancer une action.',
    words: 'palette ctrl k ctrl p raccourci clavier commande barre ouvrir vite slash',
    pc: {
      where: '{Ctrl+K}, ou le bouton en bas de la liste',
      steps: [
        ['Clique sur {⌘ Ctrl+K}, ou fais le raccourci. Depuis le texte d’une note, c’est {Ctrl+P}.', 'Le bouton Ctrl+K entouré'],
        ['Tape un bout du titre, puis Entrée pour ouvrir la note.', 'Deux notes proposées pour « adres »'],
        ['Tape {/} pour les actions : thème, calendrier, sauvegarde…', 'L’action /theme proposée'],
      ],
    },
    tel: {
      where: '{☰}, puis {🔍 Chercher}',
      steps: [
        ['Touche {🔍 Chercher}, en bas de la liste.', 'Le bouton Chercher entouré'],
        ['Tape un bout du titre, puis touche la note.', 'Deux notes proposées pour « adres »'],
        ['Tape {/} pour les actions.', 'L’action /theme proposée'],
      ],
    },
    sections: [
      { title: 'Quelques actions utiles', kind: 'table', rows: [
        ['Tu tapes', 'Ce que ça fait'],
        ['{/theme}', 'Ouvre l’apparence'],
        ['{/jour}', 'Ouvre la note du jour'],
        ['{/agenda}', 'Ouvre le calendrier'],
        ['{/largeur}', 'Change la largeur du texte'],
        ['{/ranger}', 'Propose un rangement avec l’IA'],
        ['{/nouveautes}', 'Montre ce qui a changé dans Trame'],
      ] },
    ],
    tips: [
      ['Créer au passage', 'Si aucune note ne porte ce titre, la dernière ligne propose de la créer.'],
      ['Une question sur Trame', 'Tape-la sans {/}, par exemple «couleur tableau» : la fiche d’aide est proposée sous tes notes.'],
    ],
    trouble: [
      ['Mon action n’apparaît pas', 'Commence par {/}. Sans lui, la barre cherche dans tes notes et dans les fiches d’aide.'],
      ['Ctrl+K me demande une adresse web', 'Tu es dans le texte d’une note, où {Ctrl+K} pose un lien. Fais {Ctrl+P}.'],
    ],
    see: ['chercher', 'titres'],
  },
  {
    id: 'raccourcis', theme: 'organiser',
    title: 'Tous les raccourcis clavier',
    summary: 'Tous les raccourcis du clavier, et la saisie rapide.',
    words: 'raccourci raccourcis clavier touche f1 ctrl alt saisie rapide azerty markdown',
    sections: [
      { title: 'Les plus utiles', kind: 'table', rows: [
        ['Tu fais', 'Ce que ça fait'],
        ['{F1}', 'La liste complète, dans Trame'],
        ['{Ctrl+Alt+N}', 'Nouvelle note'],
        ['{Ctrl+K}', 'Ouvrir une note, ou une action avec {/}'],
        ['{Ctrl+Maj+F}', 'Chercher dans toutes les notes'],
        ['{Ctrl+F}', 'Chercher dans la note'],
        ['{Ctrl+Z}', 'Annuler'],
        ['{Ctrl+L}', 'Verrouiller Trame'],
        ['{Alt+D}', 'Nouveau dessin'],
        ['{Alt+O}', 'Outils réseau'],
      ] },
      { title: 'En tapant dans la note', kind: 'table', rows: [
        ['Tu tapes', 'Tu obtiens'],
        ['{##} puis espace', 'Un titre'],
        ['{-} puis espace', 'Une liste'],
        ['{[]} puis espace', 'Une case à cocher'],
        ['{[[}', 'Un lien vers une autre note'],
        ['{```} puis {Entrée}', 'Un bloc de code'],
      ] },
    ],
    tips: [
      ['Au téléphone', 'Les raccourcis au clavier n’existent pas, mais la saisie rapide marche : {-} puis espace fait une liste.'],
    ],
    trouble: [
      ['Un raccourci ouvre autre chose', 'Ton navigateur l’utilise déjà. {F1} explique comment lui rendre la priorité à Trame.'],
    ],
    see: ['palette', 'titres', 'aide'],
  },
  {
    id: 'tableau-bord', theme: 'organiser',
    title: 'Composer son tableau de bord',
    summary: 'La page d’accueil de Trame, avec ce qui te sert chaque jour.',
    words: 'tableau de bord accueil widget page demarrage dashboard raccourcis personnaliser',
    pc: {
      where: 'clique sur le nom {Trame}, en haut à gauche',
      steps: [
        ['Clique sur {Trame}, à côté du logo.', 'Le nom Trame entouré'],
        ['Ton tableau de bord s’ouvre.', 'Le tableau de bord avec la recherche et les raccourcis'],
        ['Clique sur {✎ Modifier}.', 'Le bouton Modifier entouré'],
        ['Tout en bas, ajoute un widget, par exemple {🧮 Calcul IP}.', 'La liste des widgets, « Calcul IP » entouré'],
        ['Les petits boutons de chaque widget le déplacent, l’agrandissent ou l’enlèvent. {✓ Terminer} pour finir.', 'Les boutons d’un widget entourés'],
      ],
    },
    tel: {
      where: '{☰}, puis le nom {Trame}',
      steps: [
        ['Touche {Trame}, à côté du logo.', 'Le nom Trame entouré'],
        ['Ton tableau de bord s’ouvre.', 'Le tableau de bord'],
        ['Touche {✎ Modifier}.', 'Le bouton Modifier entouré'],
        ['Tout en bas, ajoute un widget.', 'La liste des widgets, « Calcul IP » entouré'],
        ['Les petits boutons de chaque widget le déplacent, l’agrandissent ou l’enlèvent. {✓ Terminer} pour finir.', 'Les boutons d’un widget entourés'],
      ],
    },
    sections: [
      { title: 'Les widgets', kind: 'list', rows: [
        ['Pour reprendre', 'Recherche, raccourcis, notes récentes, notes épinglées.'],
        ['Pour s’organiser', 'À faire, calendrier, note du jour.'],
        ['Pour le réseau', 'Calcul IP et commandes à variables.'],
        ['Pour surveiller', 'L’état de ton coffre et de la synchro, et le graphe.'],
      ] },
    ],
    tips: [
      ['S’ouvrir dessus', 'Pendant la modification, «À l’ouverture» choisit ce que Trame affiche au démarrage.'],
      ['Plusieurs tableaux', '{＋ Tableau} en crée un autre, par exemple un pour les cours et un pour le travail.'],
      ['Tout remettre', '{Disposition d’origine} revient au tableau du début.'],
    ],
    trouble: [
      ['Je n’ai pas de tableau de bord', 'Son module est coupé. Rallume-le dans {⚙ Réglages et outils}, {🧩 Modules}.'],
    ],
    see: ['calendrier', 'modules', 'apparence'],
  },
  {
    id: 'calendrier', theme: 'organiser',
    title: 'Se servir du calendrier',
    summary: 'Poser une tâche sur un jour, ouvrir la note du jour.',
    words: 'calendrier agenda date jour journal note du jour echeance rappel planning',
    pc: {
      where: 'sur le tableau de bord, widget {📅 Calendrier}',
      steps: [
        ['Sur le tableau de bord, clique sur un jour.', 'Le 28 décembre entouré'],
        ['Choisis {＋ Tâche ce jour-là}.', '« Tâche ce jour-là » entouré'],
        ['Écris la tâche, puis {Ajouter}.', 'La fenêtre de la tâche'],
        ['Le jour porte une marque, et la tâche est dans la note «À faire».', 'Le calendrier avec la tâche du 28'],
      ],
    },
    tel: {
      where: 'sur le tableau de bord, plus bas',
      steps: [
        ['Sur le tableau de bord, touche un jour.', 'Le 28 décembre entouré'],
        ['Choisis {＋ Tâche ce jour-là}.', '« Tâche ce jour-là » entouré'],
        ['Écris la tâche, puis {Ajouter}.', 'La fenêtre de la tâche'],
        ['Le jour porte une marque, et la tâche est dans la liste «À faire».', 'Le calendrier avec la tâche du 28'],
      ],
    },
    tips: [
      ['La note du jour', '{📅 Note de ce jour} ouvre une page à cette date, rangée dans «Journal». Pratique pour un journal de stage.'],
      ['Depuis n’importe où', '{Ctrl+K}, puis {/jour} pour aujourd’hui ou {/agenda} pour le calendrier.'],
      ['Depuis une note', 'Une tâche avec une date dans n’importe quelle note apparaît aussi dans le calendrier.'],
    ],
    trouble: [
      ['Est-ce que Trame me prévient ?', 'Non, il n’y a pas de notification. Les tâches se voient dans le calendrier et dans «À faire».'],
    ],
    see: ['tache-date', 'tableau-bord', 'modele'],
  },
  {
    id: 'graphe', theme: 'organiser',
    title: 'Voir les liens entre ses notes',
    summary: 'Une carte de tes notes, reliées comme tu les as reliées.',
    words: 'graphe carte liens reseau de notes visualiser relation obsidian',
    pc: {
      where: '{Alt+G}, ou {🕸 Graphe} sur le tableau de bord',
      steps: [
        ['Sur le tableau de bord, clique sur {🕸 Graphe}. Ou {Alt+G} depuis n’importe où.', 'Le raccourci Graphe entouré'],
        ['Chaque point est une note, chaque trait un lien. Clique sur un point pour ouvrir la note.', 'Le graphe des notes'],
        ['{Autour de la note} garde seulement les notes proches de celle que tu lis.', 'Le choix entre tout le carnet et autour de la note'],
      ],
    },
    tel: {
      where: '{🕸 Graphe}, sur le tableau de bord',
      steps: [
        ['Sur le tableau de bord, touche {🕸 Graphe}.', 'Le raccourci Graphe entouré'],
        ['Chaque point est une note, chaque trait un lien. Touche un point pour ouvrir la note.', 'Le graphe des notes'],
        ['{Autour de la note} garde seulement les notes proches.', 'Le choix entre tout le carnet et autour de la note'],
      ],
    },
    tips: [
      ['Une couleur par dossier', 'Le bouton {⚙} du graphe règle les couleurs et ce qui s’affiche.'],
      ['Se déplacer', 'Fais glisser le fond pour bouger, la molette pour zoomer.'],
      ['Trouver les oubliées', 'Un point tout seul est une note reliée à rien.'],
    ],
    trouble: [
      ['Mon graphe est vide de traits', 'Il faut des liens entre tes notes. Tape {[[} dans une note, puis le titre d’une autre.'],
    ],
    see: ['lier-notes', 'explorateur'],
  },
  {
    id: 'explorateur', theme: 'organiser',
    title: 'Trier beaucoup de notes d’un coup',
    summary: 'Une grande vue de ton coffre, pour en déplacer dix à la fois.',
    words: 'explorateur plusieurs notes selection deplacer masse trier grille apercu supprimer lot',
    pc: {
      where: 'bouton {🗂} à côté de Nouvelle note, ou {Alt+E}',
      steps: [
        ['Clique sur {🗂}, à côté de «Nouvelle note».', 'Le bouton 🗂 entouré'],
        ['Clique sur une note, puis {Ctrl} et clic sur les autres. La barre du haut propose de les déplacer, de les épingler ou de les jeter.', 'Deux notes sélectionnées et la barre d’actions'],
      ],
    },
    tel: { none: 'L’explorateur n’existe que sur PC. Au téléphone, déplace tes notes une par une : dans la note, {⋯}, puis {📁 Changer de dossier…}.' },
    tips: [
      ['Toute une série', 'Clique sur la première, puis {Maj} et clic sur la dernière.'],
      ['Glisser', 'Fais glisser la sélection sur un dossier, à gauche.'],
      ['Voir sans ouvrir', '{👁 Aperçu} montre la note choisie à côté.'],
    ],
    trouble: [
      ['J’ai jeté trop de notes', 'Elles sont dans la corbeille, tu peux les remettre.'],
    ],
    see: ['dossiers', 'ia-ranger', 'corbeille'],
  },
  {
    id: 'fenetres', theme: 'organiser',
    title: 'Ouvrir deux notes côte à côte',
    summary: 'Lire un cours sur un écran, écrire sur l’autre. Avec Trame.exe.',
    words: 'fenetre separee en meme temps deux notes cote a cote double ecran detacher plusieurs notes ouvertes multi',
    pc: {
      where: 'clic droit sur une note de la liste, ou bouton {⧉} en haut de la note',
      steps: [
        ['Clic droit sur la note, puis {Ouvrir dans une nouvelle fenêtre}.', 'Le menu de la note, « Ouvrir dans une nouvelle fenêtre » entouré'],
        ['La note a sa propre fenêtre. Place-la à côté de Trame, ou sur ton deuxième écran, et recommence pour en ouvrir d’autres.', 'Trame à gauche, une note dans sa fenêtre à droite'],
        ['Pour la remettre dans Trame, clique sur {↙ Ramener dans Trame}, en haut à droite de sa fenêtre.', 'Le bouton « Ramener dans Trame » entouré'],
      ],
    },
    tel: { none: 'Un téléphone n’affiche qu’une note à la fois. Pour passer de l’une à l’autre, touche {←}, en haut de la note.' },
    tips: [
      ['La retrouver', 'Une note n’est ouverte qu’à un seul endroit. Si tu la redemandes, sa fenêtre revient devant.'],
      ['Côte à côte', 'Avec {Windows} et une flèche, chaque fenêtre prend la moitié de l’écran.'],
      ['Fermer Trame', 'Les notes détachées restent ouvertes quand tu fermes la fenêtre principale.'],
    ],
    trouble: [
      ['Je ne vois pas ⧉', 'Les fenêtres séparées existent seulement dans Trame.exe, pas dans le navigateur.'],
      ['Tout s’est verrouillé', 'C’est normal : Trame verrouille toutes les fenêtres ensemble. Un seul déverrouillage suffit.'],
    ],
    see: ['installer', 'lier-notes'],
  },
  // ---------- Schémas et réseau
  {
    id: 'schema', theme: 'schemas',
    title: 'Dessiner un schéma réseau',
    summary: 'Pose tes équipements ou écris ton réseau : Trame range, câble et choisit les adresses.',
    words: 'dessin réseau équipement ip routeur switch câble liaison interface vlan zone ranger simuler dossier couche survol',
    pc: {
      where: '{Alt+D}, ou tape {/dessin} dans la note',
      steps: [
        ['Fais {Alt+D}, ou tape {/dessin} et Entrée : l’outil s’ouvre.', '« Dessin, schéma » proposé dans la note'],
        ['Clique sur un équipement à gauche, ou glisse-le sur la feuille.', 'La liste des équipements, le switch entouré'],
        ['Donne-lui un nom et une adresse, à droite. Un PC a déjà sa carte réseau, avec son DNS et le DHCP.', 'Les réglages du PC : nom, carte réseau, adresse et DNS'],
        ['Choisis {Relier}, puis clique sur un équipement et sur celui à relier.', 'Le switch relié à un PC'],
        ['Clique sur {Terminer}.', 'Le bouton Terminer entouré'],
        ['Le schéma est dans ta note.', 'Le schéma fini dans la note'],
      ],
    },
    tel: {
      where: '{✏️} en haut, {➕} en bas, puis {🖧}',
      steps: [
        ['Passe en modification, puis touche {➕} en bas et {🖧}.', 'Le bouton Dessin, schéma entouré'],
        ['Touche un équipement dans la liste au-dessus de la feuille : il se pose.', 'La liste des équipements, le switch entouré'],
        ['Donne-lui un nom et une adresse, sous la feuille. Un PC a déjà sa carte réseau, avec son DNS et le DHCP.', 'Les réglages du PC : nom, carte réseau, adresse et DNS'],
        ['Touche l’icône {Relier} (deux carrés reliés), puis un équipement et celui à relier.', 'Le switch relié à un PC'],
        ['Touche {Terminer}.', 'Le bouton Terminer entouré'],
        ['Le schéma est dans ta note.', 'Le schéma fini dans la note'],
      ],
    },
    sections: [
      { title: 'Trois modes, chacun ses outils', kind: 'list', rows: [
        ['{Schéma}', 'Équipements, câbles et zones. {Ranger} remet tout au propre.'],
        ['{Dessin}', 'Stylo, flèches, formes et texte, par-dessus le schéma et sur la même feuille.'],
        ['{Vérifier}', 'Les erreurs avec leur correction, « A joint B ? » et « Et si je coupe ? ».'],
      ] },
      { title: 'Aller plus vite', kind: 'list', rows: [
        ['Écrire au clavier', '{Clavier}, à gauche, puis une ligne par câble : {PC-01..03 > SW1 vlan 10}. Ports et adresses se remplissent seuls.'],
        ['Mettre dans une zone', 'Glisse un équipement dans un VLAN : il en prend l’adresse, et le port du switch suit.'],
        ['Coller une configuration', '{Plus} › «Coller une configuration» : un {show running-config} Cisco ou un {ipconfig /all} Windows devient un équipement.'],
        ['Chercher', '{Ctrl+K} dans l’outil trouve une action, un équipement ou une adresse.'],
      ] },
      { title: 'Une fois dans la note', kind: 'list', rows: [
        ['Au survol', 'La fiche d’un équipement : rôle, zone, adresses, ports. Au téléphone, touche-le.'],
        ['Une couche à la fois', '{Câblage}, {VLAN} ou {Adresses IP}, sous le schéma.'],
        ['{Dossier}', 'Schéma, adressage, câblage et configurations, prêts à imprimer ou en PDF.'],
      ] },
    ],
    tips: [
      ['Le modifier plus tard', '{Modifier} sous le schéma, ou un double-clic.'],
      ['Garder une place', 'Ce que tu déplaces à la main reste où tu l’as mis, même quand tu ranges.'],
      ['Un tableau d’adressage', '{Plus} › «Ajouter le tableau d’adressage» : Trame le remplit avec tes équipements.'],
      ['En partageant', 'Dans {📤 Partager}, choisis ce qui part avec le schéma. Tes remarques restent chez toi tant que tu ne les coches pas.'],
    ],
    trouble: [
      ['Mon ancien schéma n’a pas changé', 'C’est voulu : il garde son aspect. Ouvre-le et choisis {Passer au nouveau style} ; {Ctrl+Z} rend l’ancien.'],
      ['Un équipement bouge tout seul', 'Le schéma se range au fur et à mesure. Décoche «Ranger au fur et à mesure» à droite, quand rien n’est sélectionné.'],
      ['Tout est trop petit', 'Appuie sur {0} pour tout voir. Une fois dans la note, le schéma est recadré sur ce que tu as dessiné.'],
      ['Je ne trouve pas l’équipement', 'Tape son nom dans la recherche, au-dessus de la liste.'],
    ],
    see: ['clavier-schema', 'simuler', 'fiche-schema', 'verifier-ip'],
  },
  {
    id: 'verifier-ip', theme: 'schemas',
    title: 'Vérifier les adresses d’un schéma',
    summary: 'Trame repère les erreurs, propose la correction, et te dit si A joint B.',
    words: 'ip adresse vérifier contrôle erreur double doublon passerelle masque vlan adressage plan simuler ping joindre couper panne',
    pc: {
      where: 'dans l’outil schéma, mode {Vérifier}',
      steps: [
        ['Trame relit ton schéma à chaque changement. Clique sur le repère rouge, en haut.', 'Le repère rouge entouré, en haut'],
        ['Chaque ligne dit quel équipement et pourquoi.', 'La liste : IP en double entre deux PC'],
        ['Clique sur la correction proposée.', 'La correction entourée'],
        ['C’est réglé : il n’y a plus rien à signaler.', 'Le schéma corrigé, plus rien à signaler'],
      ],
    },
    tel: {
      where: 'dans l’outil schéma, mode {Vérifier}',
      steps: [
        ['Trame relit ton schéma à chaque changement. Touche {Vérifier}, en haut.', 'Le mode Vérifier entouré'],
        ['Chaque ligne dit quel équipement et pourquoi.', 'La liste des problèmes'],
        ['Touche la correction proposée.', 'La correction entourée'],
        ['C’est réglé : il n’y a plus rien à signaler.', 'Le schéma corrigé, plus rien à signaler'],
      ],
    },
    sections: [
      { title: 'Ce que Trame contrôle', kind: 'list', rows: [
        ['Les doublons', 'Même IP, même nom ou même adresse MAC sur deux équipements.'],
        ['Les adresses interdites', 'L’adresse du réseau ou celle de diffusion donnée à une machine.'],
        ['Les voisins qui ne se parlent pas', 'Deux équipements reliés, dans des réseaux différents.'],
        ['Les passerelles', 'Hors du réseau de la machine, ou absentes du schéma. L’adresse partagée de deux routeurs (HSRP, VRRP) doit être la même des deux côtés.'],
        ['Les VLAN', 'Un trunk d’un côté et un accès de l’autre, un VLAN natif différent, un port dans le mauvais VLAN.'],
        ['Les routes', 'Un routeur suivant injoignable, ou une route inutile.'],
      ] },
      { title: 'Essayer sans rien casser', kind: 'list', rows: [
        ['« A joint B ? »', 'Choisis deux machines : Trame suit le trajet pas à pas, et dit où ça bloque.'],
        ['« Et si je coupe ? »', 'Clique sur un câble ou un équipement : les machines touchées s’allument en rouge.'],
        ['Le secours entre deux routeurs', 'R1 garde l’adresse partagée tant qu’il est allumé, même sans Internet. Fais-lui suivre ce lien : {Passer la main si ce lien tombe} sur son interface, ou {suivi Gi0/0} au clavier.'],
        ['Ce qui n’est pas calculé', 'Pare-feu et ACL, routage dynamique (OSPF, BGP…), NAT et Spanning Tree.'],
      ] },
    ],
    tips: [
      ['Les pastilles sur le schéma', 'Rouge : une erreur. Orange : un conseil. Clique dessus pour lire.'],
      ['Ça ne bloque rien', 'Tu peux terminer le dessin même avec des erreurs, si c’est voulu.'],
      ['Calculer un réseau', '{🧰}, en haut de la note, ouvre le calcul IP et le découpage en sous-réseaux.'],
    ],
    trouble: [
      ['Il ne signale rien alors que c’est faux', 'Trame ne contrôle que ce qui est rempli. Vérifie que l’adresse et le masque sont bien remplis.'],
      ['Il signale un faux problème', 'C’est peut-être voulu, comme une IP partagée entre deux serveurs. Ignore la ligne.'],
    ],
    see: ['schema', 'commande'],
  },
  {
    id: 'clavier-schema', theme: 'schemas',
    title: 'Écrire un réseau au clavier',
    summary: 'Une ligne par chose : Trame pose les équipements, choisit les ports et les adresses, et range.',
    words: 'texte taper écrire vite rapide ligne câble vlan plage plusieurs pc saisie générer convention syntaxe règle exemple dhcp dns passerelle route trunk natif voix lacp hsrp vrrp suivi track secours ssid wifi off',
    pc: {
      where: 'dans l’outil schéma, bouton {Clavier}, à gauche',
      steps: [
        ['Ouvre l’outil avec {Alt+D}, puis clique sur {Clavier}.', 'Le bouton Clavier entouré'],
        ['Écris une ligne par chose. Le schéma se dessine à mesure, et {PC-10..13} pose quatre postes d’un coup.', 'Le texte du réseau et le schéma qu’il donne'],
        ['Un doute sur l’écriture ? Sous le texte, l’«Aide-mémoire» a des exemples : un clic en ajoute un.', 'L’aide-mémoire, un exemple entouré'],
        ['C’est bon ? Clique sur {Terminer}.', 'Le bouton Terminer entouré'],
      ],
    },
    tel: {
      where: 'dans l’outil schéma, bouton {Clavier}, au-dessus de la feuille',
      steps: [
        ['Ouvre l’outil ({➕}, puis {🖧}), puis touche {Clavier}.', 'Le bouton Clavier entouré'],
        ['Écris une ligne par chose. Le schéma se dessine à mesure, et {PC-10..13} pose quatre postes d’un coup.', 'Le texte du réseau et le schéma qu’il donne'],
        ['Un doute sur l’écriture ? Sous le texte, l’«Aide-mémoire» a des exemples : un clic en ajoute un.', 'L’aide-mémoire, un exemple entouré'],
        ['C’est bon ? Touche {Terminer}.', 'Le bouton Terminer entouré'],
      ],
    },
    sections: [
      { title: 'Les cinq règles', kind: 'list', rows: RULES.map(([a, b]) => [typo(a), typo(b)]) },
      ...CASES.map((c): Section => ({ title: typo(c.name), kind: 'code', rows: c.list.map((x) => [typo(x.d), x.t]) })),
      { title: 'Tous les mots', kind: 'code', rows: WORDS.map(([a, b]) => [typo(b), a]) },
      { title: 'Des réseaux tout prêts', kind: 'code', rows: NETS.map((n) => [`${typo(n.name)}. ${typo(n.d)}`, n.t]) },
    ],
    tips: [
      ['L’aide-mémoire est à côté', 'Sous le texte : des réseaux tout prêts, et des exemples qu’un clic ajoute à ce que tu écris.'],
      ['Des mots proposés', 'Pendant la frappe, Trame propose la suite : équipement, port, VLAN, option. {Tab} prend le premier.'],
      ['Ce que tu n’écris pas', 'Le port et l’adresse sont choisis pour toi : le premier port libre, la prochaine adresse du réseau.'],
      ['Le type vient du nom', '{SW} donne un switch, {R1} un routeur, {SRV} un serveur, {FW} un pare-feu. Un nom libre qui porte un trunk est un switch.'],
      ['Dans les deux sens', 'Le texte suit ce que tu fais à la souris, et tes commentaires restent. Passe de l’un à l’autre quand tu veux.'],
      ['Beaucoup de machines', 'À partir de 30, elles se rangent en colonnes sous leur switch, pour rester lisibles.'],
    ],
    trouble: [
      ['Une ligne est signalée', 'Le message dit ce qui n’est pas compris et montre la bonne écriture. Clique dessus pour aller à la ligne. Le reste est dessiné quand même.'],
      ['Un équipement a disparu', 'Sa ligne a été effacée du texte. {Ctrl+Z} le rend.'],
      ['Ce n’est pas la bonne icône', 'Commence son nom par le type : {SW-ETAGE}, {SRV-WEB}, {NAS-01}. Ou dis-le : {HP-Compta type imprimante}.'],
      ['« Il en faut autant »', 'Dans une plage, il faut le même nombre de noms, d’adresses et de ports : {PC-10..15} va avec {Fa0/5..10}, six de chaque.'],
      ['Un ancien texte', 'Tout ce qui marchait avant marche encore.'],
    ],
    see: ['schema', 'simuler'],
  },
  {
    id: 'simuler', theme: 'schemas',
    title: 'Simuler un trajet ou une panne',
    summary: '« A joint B ? » suit le chemin pas à pas. « Et si je coupe ? » montre qui serait touché.',
    words: 'simulation ping joindre trajet chemin couper panne câble débrancher impact trunk passerelle test',
    pc: {
      where: 'sous le schéma, bouton {Simuler}',
      steps: [
        ['Dans ta note, clique sur {Simuler}, sous le schéma.', 'Le bouton Simuler entouré, sous le schéma'],
        ['Choisis les deux machines. Trame trace le chemin et dit si ça passe.', 'Le trajet entre un poste et un serveur : « Oui, ça passe »'],
        ['{Et si je coupe ?} : clique sur un câble ou un équipement pour le couper.', 'Un câble coupé, et les machines touchées'],
      ],
    },
    tel: {
      where: 'sous le schéma, bouton {Simuler}',
      steps: [
        ['Dans ta note, touche {Simuler}, sous le schéma.', 'Le bouton Simuler entouré, sous le schéma'],
        ['Choisis les deux machines. Trame trace le chemin et dit si ça passe.', 'Le trajet entre un poste et un serveur : « Oui, ça passe »'],
        ['{Et si je coupe ?} (l’icône du câble coupé) : touche un câble ou un équipement pour le couper.', 'Un câble coupé, et les machines touchées'],
      ],
    },
    sections: [
      { title: 'Ce que la simulation regarde', kind: 'list', rows: [
        ['Compté', 'Les câbles, les VLAN, les trunks et leur VLAN natif, les adresses, les passerelles, les routes écrites sur les routeurs, les passerelles de secours et les ports éteints.'],
        ['Pas compté', 'Pare-feu et ACL, routage dynamique (OSPF, BGP…), NAT et Spanning Tree.'],
      ] },
    ],
    tips: [
      ['Pas à pas', '{Pas à pas} avance d’un saut à la fois, avec le VLAN et les adresses MAC.'],
      ['Ça bloque ?', 'Trame dit où, pourquoi, et propose la correction quand il y en a une.'],
      ['Rien n’est modifié', 'Couper un câble ici ne change pas ton schéma.'],
    ],
    trouble: [
      ['Il manque une machine dans la liste', 'Il lui faut une adresse IP, ou l’adresse automatique (DHCP).'],
      ['Entre deux routeurs, ça bloque', 'Écris la route de chaque côté, à l’aller et au retour : {R1 route 192.168.20.0/24 via 10.0.0.2}.'],
      ['La réponse n’est pas celle du vrai réseau', 'Seul le schéma est regardé : vérifie qu’il est à jour, et la liste de ce qui n’est pas compté.'],
    ],
    see: ['verifier-ip', 'schema'],
  },
  {
    id: 'dossier-technique', theme: 'schemas',
    title: 'Sortir un dossier technique',
    summary: 'Schéma, adressage, câblage et configurations, mis en page et prêts à imprimer.',
    words: 'pdf imprimer rapport client documentation plan adressage câblage configuration rendre',
    pc: {
      where: 'sous le schéma, bouton {Dossier}',
      steps: [
        ['Dans ta note, clique sur {Dossier}, sous le schéma.', 'Le bouton Dossier entouré, sous le schéma'],
        ['Écris le titre, le client et ton nom, puis coche ce que tu veux dedans.', 'Le dossier, avec l’aperçu des pages'],
        ['Clique sur {Enregistrer en PDF}.', 'Le bouton « Enregistrer en PDF » entouré'],
      ],
    },
    tel: {
      where: 'sous le schéma, bouton {Dossier}',
      steps: [
        ['Dans ta note, touche {Dossier}, sous le schéma.', 'Le bouton Dossier entouré, sous le schéma'],
        ['Écris le titre, le client et ton nom, puis coche ce que tu veux dedans.', 'Le dossier, avec l’aperçu des pages'],
        ['Touche {Enregistrer en PDF}.', 'Le bouton « Enregistrer en PDF » entouré'],
      ],
    },
    sections: [
      { title: 'Ce qu’il contient', kind: 'list', rows: [
        ['Schéma et réseaux', 'Le schéma, la vue logique et la liste des réseaux.'],
        ['Points à regarder', 'Ce que Trame a trouvé en relisant le schéma.'],
        ['Adressage', 'Une ligne par interface : adresse, passerelle, DNS, MAC. Puis les routes et les réseaux Wi-Fi.'],
        ['Câblage', 'Qui est branché où, port par port, avec le réglage de chaque port.'],
        ['Configurations', 'Le début de la configuration de chaque équipement.'],
      ] },
    ],
    tips: [
      ['Dans la fenêtre d’impression', 'Choisis «Enregistrer au format PDF» à la place de ton imprimante.'],
      ['Depuis l’outil aussi', '{Plus} › «Dossier technique».'],
      ['Toujours à jour', 'Le dossier est refait à partir du schéma à chaque ouverture.'],
    ],
    trouble: [
      ['Une configuration est incomplète', 'Elle vient du schéma : remplis les interfaces de l’équipement, puis rouvre le dossier.'],
    ],
    see: ['config-schema', 'pdf'],
  },
  {
    id: 'fiche-schema', theme: 'schemas',
    title: 'Lire un schéma dans la note',
    summary: 'La fiche d’un équipement au survol, une couche à la fois, et ce qui part quand tu partages.',
    words: 'changer modifier adresse ip survol fiche équipement détail info bulle couche câblage vlan adresses partager remarque cacher',
    pc: {
      where: 'dans la note, sur le schéma',
      steps: [
        ['Passe la souris sur un équipement : sa fiche s’ouvre.', 'La fiche d’un serveur, ouverte sur le schéma'],
        ['Sous le schéma, choisis ce qu’il montre : {Câblage}, {VLAN} ou {Adresses IP}.', 'Les couches entourées, sous le schéma'],
        ['En partageant, coche ce qui part avec le schéma.', 'Les cases « Avec les schémas » entourées'],
      ],
    },
    tel: {
      where: 'dans la note, sur le schéma',
      steps: [
        ['Touche un équipement : sa fiche s’ouvre.', 'La fiche d’un serveur, ouverte sur le schéma'],
        ['Sous le schéma, choisis ce qu’il montre : {Câblage}, {VLAN} ou {Adresses IP}.', 'Les couches entourées, sous le schéma'],
        ['En partageant, coche ce qui part avec le schéma.', 'Les cases « Avec les schémas » entourées'],
      ],
    },
    sections: [
      { title: 'Où la fiche s’affiche', kind: 'table', rows: [
        ['Où', 'Ce qu’on voit'],
        ['Dans ta note', 'La fiche au survol, avec tes remarques. Clique sur la machine (au téléphone, {✏️} d’abord) : son adresse se change là'],
        ['Page web et lien', 'La fiche au survol, avec ce que tu as coché'],
        ['PDF', 'Un tableau sous le schéma, avec ce que tu as coché'],
      ] },
    ],
    tips: [
      ['Décoché, c’est absent', 'Ce que tu ne coches pas n’est pas dans le fichier : personne ne peut le retrouver.'],
      ['Tes remarques', 'Elles restent chez toi tant que tu ne les coches pas.'],
      ['Regarder ne change rien', 'Changer de couche ne modifie pas ta note.'],
    ],
    trouble: [
      ['Je ne vois pas les couches', 'Le schéma garde son ancien aspect. Passe-le au nouveau style.'],
      ['La fiche est presque vide', 'Elle montre ce que tu as rempli : ouvre {Modifier} et complète l’équipement.'],
    ],
    see: ['ancien-schema', 'page-web'],
  },
  {
    id: 'ancien-schema', theme: 'schemas',
    title: 'Passer un ancien schéma au nouveau style',
    summary: 'Mêmes équipements, mêmes adresses, présentation refaite. Et tu peux revenir en arrière.',
    words: 'ancien vieux aspect style moderniser convertir présentation refaire compatible ranger',
    pc: {
      where: 'sous le schéma, bouton {Modifier}',
      steps: [
        ['Dans ta note, clique sur {Modifier}, sous le schéma.', 'Le bouton Modifier entouré, sous un ancien schéma'],
        ['Clique sur {Passer au nouveau style}, en haut.', '« Passer au nouveau style » entouré'],
        ['Le schéma est refait. Il te plaît ? {Terminer}.', 'Le même schéma au nouveau style'],
      ],
    },
    tel: {
      where: 'sous le schéma, bouton {Modifier}',
      steps: [
        ['Dans ta note, touche {Modifier}, sous le schéma.', 'Le bouton Modifier entouré, sous un ancien schéma'],
        ['Touche {Passer au nouveau style}, en haut.', '« Passer au nouveau style » entouré'],
        ['Le schéma est refait. Il te plaît ? {Terminer}.', 'Le même schéma au nouveau style'],
      ],
    },
    sections: [
      { title: 'Ce qui change, ce qui reste', kind: 'list', rows: [
        ['Refait', 'Les cartes, le tracé des câbles, les couleurs et les zones.'],
        ['Gardé', 'Ta disposition quand elle tient, les équipements, les adresses, les ports, les remarques, tes cadres et tes textes. {Ranger} refait la disposition.'],
      ] },
    ],
    tips: [
      ['Rien d’obligatoire', 'Un ancien schéma s’ouvre et se modifie très bien sans changer d’aspect.'],
      ['Revenir en arrière', '{Ctrl+Z}, ou {Fermer} sans enregistrer. Plus tard : {🕘 Versions}, en haut de la note.'],
    ],
    trouble: [
      ['Une place ne me convient pas', 'Déplace l’équipement : il y reste, même quand tu ranges.'],
      ['Sur mon autre appareil, l’ancien aspect est revenu', 'Il a une version de Trame plus ancienne. Mets-le à jour, puis rouvre le schéma.'],
    ],
    see: ['schema', 'fiche-schema'],
  },
  {
    id: 'commande', theme: 'schemas',
    title: 'Remplir une commande à trous',
    summary: 'Écris ta config une fois, puis change seulement le port, le VLAN ou le nom.',
    words: 'variable variables générer cisco config script copier accolades modèle',
    pc: {
      where: 'en haut d’un bloc de code, bouton {▶ Générer}',
      steps: [
        ['Dans un bloc de code, mets entre accolades ce qui change : {{vlan}}, {{interface}}…', 'Un bloc Cisco avec trois variables entre accolades'],
        ['Clique sur {▶ Générer}.', 'Le bouton Générer entouré'],
        ['Remplis les cases. La commande complète se construit dessous : {📋 Copier la commande}.', 'Les trois cases remplies et la commande complète'],
      ],
    },
    tel: {
      where: 'en haut d’un bloc de code, bouton {▶ Générer}, sans passer par {✏️}',
      steps: [
        ['La commande est dans un bloc de code, avec entre accolades ce qui change.', 'Un bloc Cisco avec trois variables'],
        ['Touche {▶ Générer}.', 'Le bouton Générer entouré'],
        ['Remplis les cases, puis touche {📋 Copier la commande}.', 'Les cases remplies et la commande complète'],
      ],
    },
    sections: [
      { title: 'Écrire une bonne commande', kind: 'list', rows: [
        ['Créer le bloc de code', 'Tape trois accents graves {```} en début de ligne, ou {Ctrl+Alt+C}. Choisis le langage en haut du bloc.'],
        ['Propose une valeur', '{{masque=255.255.255.0}} remplit la case d’avance.'],
        ['Propose un choix', '{{proto=tcp|udp}} affiche une liste.'],
        ['Le même mot deux fois', 'Trame ne demande qu’une fois et remplit partout.'],
      ] },
    ],
    tips: [
      ['Sans taper d’accolades', 'Sélectionne un texte du bloc, comme une IP, puis clique sur {{ } Variable}.'],
      ['Tes réponses restent', 'Les cases gardent leurs valeurs jusqu’à ce que tu fermes Trame. Pratique pour configurer dix ports de suite.'],
      ['Ta bibliothèque de commandes', '{🧩} ou {Alt+M} range tes commandes préférées, à remplir depuis n’importe quelle note.'],
    ],
    trouble: [
      ['Je n’ai pas le bouton ▶ Générer', 'Il apparaît si le bloc de code contient au moins une variable entre accolades.'],
      ['Trame me demande quelque chose qui n’est pas à remplir', 'Ouvre «Ce qui est à remplir» dans la fenêtre et décoche-le. Ton choix est gardé dans la note.'],
      ['Il reste des <noms> dans la commande copiée', 'Ce sont les cases laissées vides. Trame te dit lesquelles au moment de copier.'],
    ],
    see: ['schema', 'modele'],
  },
  {
    id: 'outils-reseau', theme: 'schemas',
    title: 'Calculer des sous-réseaux',
    summary: 'Masque, plage, découpage et VLSM, puis le résultat dans la note.',
    words: 'calcul ip masque cidr vlsm sous-reseau ports osi ajouter port perso memo tableau vlan tcp broadcast plage hotes wildcard decouper',
    pc: {
      where: 'bouton {🧰} en haut de la note, ou {Alt+O}',
      steps: [
        ['Dans ta note, clique sur {🧰}.', 'Le bouton Outils réseau entouré'],
        ['Tape une adresse. Masque, réseau, broadcast et plage s’affichent aussitôt.', 'Le calcul pour 192.168.50.0/24'],
        ['Pour des sous-réseaux de tailles différentes, ouvre {📐 VLSM}.', 'L’onglet VLSM entouré'],
        ['Donne le réseau de départ, puis un besoin par ligne : un nom et un nombre d’hôtes.', 'Trois besoins et leur plan'],
        ['Clique sur {📥 Insérer dans la note}.', 'Le bouton Insérer entouré'],
        ['Le plan est dans ta note, en vrai tableau.', 'Le plan VLSM dans la note'],
      ],
    },
    tel: {
      where: '{✏️}, {➕} en bas, puis {🧰}',
      steps: [
        ['Touche {✏️} pour pouvoir modifier la note.', 'Le bouton ✏️ entouré en haut à droite'],
        ['Touche {➕} en bas, puis {🧰}.', 'Le bouton Outils réseau entouré'],
        ['Tape une adresse. Masque, réseau, broadcast et plage s’affichent aussitôt.', 'Le calcul pour 192.168.50.0/24'],
        ['Pour des tailles différentes, ouvre {📐 VLSM}.', 'L’onglet VLSM entouré'],
        ['Donne le réseau, puis un besoin par ligne.', 'Trois besoins et leur plan'],
        ['Touche {📥 Insérer dans la note}.', 'Le bouton Insérer entouré'],
        ['Le plan est dans ta note.', 'Le plan VLSM dans la note'],
      ],
    },
    sections: [
      { title: 'Les onglets', kind: 'list', rows: [
        ['Calcul IP', 'Une adresse et son masque, plus un découpage en sous-réseaux égaux.'],
        ['IPv6', 'Une adresse abrégée ou développée, son préfixe, son type, et le découpage en /64.'],
        ['VLSM', 'Un plan d’adressage avec des tailles différentes.'],
        ['Ports', 'Le numéro d’un service, ou le service d’un numéro. {＋ Ajouter un port} y met les tiens.'],
        ['OSI / TCP-IP', 'Les couches et leurs protocoles.'],
        ['Masques CIDR', 'Le tableau des masques et du nombre d’hôtes.'],
        ['Mémos', 'Tes propres tableaux : VLAN, codes d’erreur, adresses habituelles. {＋ Nouveau mémo} en crée un.'],
        ['Texte en tableau', 'Des notes rapides, une machine par ligne, rangées en tableau.'],
      ] },
    ],
    tips: [
      ['Toujours sous la main', 'Ajoute le widget {🧮 Calcul IP} à ton tableau de bord.'],
      ['Tes propres ports', 'Dans {🔌 Ports}, ceux que tu ajoutes sont en couleur. {✎} les modifie, {🗑} les supprime. Ils suivent ton coffre sur tous tes appareils.'],
      ['Un port sans rien ouvrir', '{Ctrl+K}, puis {3389} ou {rdp} : la réponse est en haut. {Entrée} ouvre toujours ta première note.'],
      ['Remplir un mémo d’un coup', 'Copie un tableau dans Excel ou sur une page web, puis colle-le dans une case. {Entrée} passe à la ligne suivante.'],
    ],
    trouble: [
      ['Un découpage IPv6 s’arrête à 256 lignes', 'Un /48 contient 65 536 réseaux /64. Pour voir la suite, pars d’un préfixe plus petit, par exemple un /56.'],
      ['Le réseau est trop petit', 'La somme des besoins dépasse la place. Pars d’un réseau plus grand, par exemple un /23.'],
    ],
    see: ['schema', 'verifier-ip', 'bibliotheque'],
  },
  {
    id: 'bibliotheque', theme: 'schemas',
    title: 'Se faire une bibliothèque de commandes',
    summary: 'Tes commandes habituelles, avec des trous à remplir.',
    words: 'bibliotheque commandes variables modeles cisco vlan ssh powershell script copier reutiliser',
    pc: {
      where: 'bouton {🧩} en haut de la note, ou {Alt+M}',
      steps: [
        ['Clique sur {🧩}.', 'Le bouton Commandes entouré'],
        ['Choisis un modèle, par exemple «VLAN + port en accès».', 'Le modèle entouré dans la liste'],
        ['Remplis les cases. Le résultat s’écrit en dessous.', 'Les cases remplies et la configuration'],
        ['{📋 Copier}, ou {📥 Insérer dans la note}.', 'Le bouton Copier entouré'],
      ],
    },
    tel: {
      where: '{✏️}, {➕} en bas, puis {🧩}',
      steps: [
        ['Touche {✏️} pour pouvoir modifier la note.', 'Le bouton ✏️ entouré en haut à droite'],
        ['Touche {➕} en bas, puis {🧩}.', 'Le bouton Commandes entouré'],
        ['Choisis un modèle.', 'Le modèle entouré dans la liste'],
        ['Remplis les cases.', 'Les cases remplies'],
        ['Plus bas, {📋 Copier} ou {📥 Insérer dans la note}.', 'Le bouton Copier entouré'],
      ],
    },
    tips: [
      ['Créer la tienne', '{＋ Nouveau}, puis écris la commande avec les trous entre accolades : {ping ⦃adresse⦄}.'],
      ['Depuis une note', 'Sélectionne une commande, ouvre {🧩}, puis {＋ Depuis la sélection}. Sur un bloc de code, {⚡ En commande} fait pareil.'],
      ['La garder dans la note', '{📌 Dans la note, à remplir} pose la commande avec ses trous, à remplir chaque fois.'],
    ],
    trouble: [
      ['J’ai des accolades en trop dans mon script', 'Trame prend un mot entre accolades pour un trou. Regarde l’aperçu avant d’enregistrer.'],
    ],
    see: ['commande', 'bloc-code', 'outils-reseau'],
  },
  {
    id: 'bloc-code', theme: 'schemas',
    title: 'Mettre du code en couleurs',
    summary: 'Un bloc à part, coloré selon le langage, avec un bouton pour copier.',
    words: 'code bloc script bash powershell cisco python coloration copier terminal commande',
    pc: {
      where: 'dans la note, tape trois accents graves',
      steps: [
        ['Sur une ligne vide, tape trois accents graves et le langage, puis Entrée. Par exemple {```bash}.', 'Les trois accents graves suivis de bash'],
        ['Colle ton code. Tu peux changer de langage en haut du bloc.', 'Le choix du langage entouré'],
        ['{⧉ Copier} prend tout le bloc, sans rien sélectionner.', 'Le bouton Copier entouré'],
      ],
    },
    tel: {
      where: '{✏️}, puis tape trois accents graves',
      steps: [
        ['Touche {✏️} pour pouvoir modifier la note.', 'Le bouton ✏️ entouré en haut à droite'],
        ['Sur une ligne vide, tape trois accents graves et le langage, puis Entrée.', 'Les trois accents graves suivis de bash'],
        ['Colle ton code. Tu peux changer de langage en haut du bloc.', 'Le choix du langage entouré'],
        ['{⧉ Copier} prend tout le bloc.', 'Le bouton Copier entouré'],
      ],
    },
    tips: [
      ['Sans accent grave', 'Au téléphone, la liste {Texte} propose aussi {Code}.'],
      ['Un trou à remplir', 'Sélectionne une valeur, puis {{ } Variable}. {▶ Générer} demandera la valeur et donnera la commande finie.'],
      ['Un mot seulement', 'Dans une phrase, entoure le mot d’un accent grave de chaque côté.'],
    ],
    trouble: [
      ['Les couleurs ne vont pas', 'Choisis le langage toi-même au lieu de laisser Trame deviner.'],
      ['Je n’arrive pas à sortir du bloc', 'Clique sous le bloc, ou descends avec la flèche du bas.'],
    ],
    see: ['commande', 'bibliotheque', 'titres'],
  },
  {
    id: 'config-schema', theme: 'schemas',
    title: 'Tirer une configuration du schéma',
    summary: 'Le schéma connaît tes interfaces : il peut écrire le début de la config.',
    words: 'configuration config generer cisco debian windows powershell interface routeur switch depuis schema',
    pc: {
      where: 'dans l’outil schéma, un appareil sélectionné, à droite',
      steps: [
        ['Ouvre ton schéma, puis clique sur le routeur, le switch ou le serveur. Donne-lui un nom et remplis ses interfaces.', 'Les réglages du routeur : nom, interfaces et adresses'],
        ['Descends, puis clique sur {Générer sa configuration}.', 'Le bouton « Générer sa configuration » entouré'],
        ['Choisis le système en haut, relis, puis {Copier}.', 'La configuration Cisco écrite par Trame, le bouton Copier entouré'],
      ],
    },
    tel: {
      where: 'dans l’outil schéma, un appareil sélectionné, sous la feuille',
      steps: [
        ['Ouvre ton schéma, puis touche le routeur, le switch ou le serveur. Donne-lui un nom et remplis ses interfaces.', 'Les réglages du routeur'],
        ['Descends, puis touche {Générer sa configuration}.', 'Le bouton « Générer sa configuration » entouré'],
        ['Choisis le système, relis, puis {Copier}.', 'La configuration écrite par Trame, le bouton Copier entouré'],
      ],
    },
    sections: [
      { title: 'Pour quels systèmes ?', kind: 'table', rows: [
        ['Système', 'Ce que tu obtiens'],
        ['Cisco IOS', 'Les interfaces, les VLAN et leurs noms, les trunks, les liens réunis (LACP), les routes, HSRP ou VRRP, les réseaux Wi-Fi d’une borne'],
        ['Linux Debian', 'Le fichier {/etc/network/interfaces}'],
        ['Windows', 'Les commandes PowerShell : adresse ou DHCP, passerelle, DNS, routes'],
      ] },
    ],
    tips: [
      ['Vérifie avant', 'Le contrôle des adresses du schéma signale les doublons et les masques différents.'],
      ['Toutes d’un coup', '{Plus} › «Dossier technique» : les configurations de tous les équipements, avec le schéma.'],
      ['Garde-la avec la note', 'Colle la configuration dans un bloc de code, sous le schéma.'],
    ],
    trouble: [
      ['Il manque des lignes', 'C’est un point de départ, pas une configuration prête à envoyer. Relis-la et complète le routage dynamique, les mots de passe et la sécurité.'],
    ],
    see: ['schema', 'verifier-ip', 'bloc-code'],
  },
  // ---------- Importer
  {
    id: 'capturer', theme: 'importer',
    title: 'Garder une page web',
    summary: 'La page devient une note, avec ses images, lisible hors ligne.',
    words: 'capturer page web article site clipper garder hors ligne lien favori importer internet',
    pc: {
      where: 'bouton {📥} à côté de Nouvelle note',
      steps: [
        ['Clique sur {📥}, à côté de «Nouvelle note».', 'Le bouton Capturer entouré'],
        ['Colle l’adresse de la page, puis {📥 Capturer}.', 'Le bouton Capturer entouré à côté de l’adresse'],
        ['Si le site bloque, copie la page ({Ctrl+A}, {Ctrl+C}), puis colle-la dans le cadre.', 'Le cadre pour coller une page entouré'],
      ],
    },
    tel: {
      where: '{☰}, puis {📥}',
      steps: [
        ['Touche {📥}, à côté de «Nouvelle note».', 'Le bouton Capturer entouré'],
        ['Colle l’adresse de la page, puis {📥 Capturer}.', 'Le bouton Capturer entouré'],
        ['Si le site bloque, copie le texte de la page et colle-le dans le cadre.', 'Le cadre pour coller une page entouré'],
      ],
    },
    tips: [
      ['Où est ma page ?', 'Dans le dossier «Web», avec l’adresse d’origine en haut. Tu peux la modifier et la commenter comme une autre note.'],
      ['Seulement un passage', 'Copie ce qui t’intéresse et colle-le directement dans ta note : la mise en forme suit.'],
    ],
    trouble: [
      ['La capture ne marche pas', 'Dans un navigateur, beaucoup de sites refusent. Colle la page dans le cadre, ou utilise Trame.exe.'],
      ['Il manque des morceaux', 'Les vidéos, les menus et les parties réservées aux abonnés ne sont pas repris.'],
    ],
    see: ['word-pdf', 'commenter', 'ia-note'],
  },
  {
    id: 'word-pdf', theme: 'importer',
    title: 'Importer un document Word',
    summary: 'Le texte, les titres, les tableaux et les images deviennent modifiables.',
    words: 'word docx document importer ouvrir office fichier convertir',
    pc: {
      where: '{📥}, puis {📝 Document Word (.docx)}',
      steps: [
        ['Clique sur {📥}, puis {📝 Document Word (.docx)}. Choisis ton fichier.', 'Le bouton Document Word entouré'],
        ['Le document est devenu une note.', 'La note avec son titre et son tableau'],
      ],
    },
    tel: {
      where: '{☰}, {📥}, puis {📝 Document Word (.docx)}',
      steps: [
        ['Touche {📥}, puis {📝 Document Word (.docx)}. Choisis ton fichier.', 'Le bouton Document Word entouré'],
        ['Le document est devenu une note.', 'La note avec son titre et son tableau'],
      ],
    },
    sections: [
      { title: 'Quel fichier, quel résultat ?', kind: 'table', rows: [
        ['Fichier', 'Dans Trame'],
        ['Word (.docx)', 'Une note que tu modifies normalement'],
        ['PDF, en pages', 'Une image par page, à annoter'],
        ['PDF, en texte', 'Le texte seul, à modifier'],
        ['Autre fichier', 'Une pièce jointe qui s’ouvre d’un clic'],
      ] },
    ],
    tips: [
      ['Ton fichier ne bouge pas', 'Trame en fait une copie. L’original reste comme il est.'],
    ],
    trouble: [
      ['C’est un vieux fichier .doc', 'Ouvre-le dans Word ou LibreOffice et enregistre-le en {.docx}.'],
      ['La mise en page a changé', 'Trame reprend le contenu, pas les marges ni les colonnes. Pour garder l’allure exacte, passe par un PDF en pages.'],
    ],
    see: ['inserer-pdf', 'dossier-entier'],
  },
  {
    id: 'inserer-pdf', theme: 'importer',
    title: 'Mettre un PDF dans une note',
    summary: 'Ses pages dans ta note, à surligner et à annoter.',
    words: 'pdf inserer annoter surligner pages cours joindre piece jointe texte',
    pc: {
      where: 'tape {/pdf} dans la note',
      steps: [
        ['Place-toi où tu veux le PDF, tape {/pdf} puis Entrée, et choisis le fichier.', '« PDF » proposé dans la note'],
        ['Choisis les pages, puis {🖼 Pages (annotables)}.', '« Pages (annotables) » entouré'],
        ['Les pages sont dans la note, avec le PDF d’origine à côté.', 'La note avec la page du PDF'],
      ],
    },
    tel: {
      where: '{✏️}, {➕} en bas, puis {📄}',
      steps: [
        ['Touche {✏️} pour pouvoir modifier la note.', 'Le bouton ✏️ entouré en haut à droite'],
        ['Touche {➕} en bas, puis {📄}, et choisis le fichier.', 'Le bouton Insérer un PDF entouré'],
        ['Choisis les pages, puis {🖼 Pages (annotables)}.', '« Pages (annotables) » entouré'],
        ['Les pages sont dans la note.', 'La note avec la page du PDF'],
      ],
    },
    sections: [
      { title: 'Pages, texte ou pièce jointe ?', kind: 'list', rows: [
        ['Pages (annotables)', 'Pour un cours ou un schéma à surligner. Double-clique sur une page pour dessiner dessus.'],
        ['Texte', 'Pour reprendre et modifier le contenu.'],
        ['Joindre seulement', 'Pour garder le fichier à portée, sans l’afficher.'],
      ] },
    ],
    tips: [
      ['Pas tout le document', 'Écris {1-5, 8} pour prendre les pages 1 à 5 et la page 8.'],
      ['Sur un gros PDF', 'Baisse la netteté des pages : la note reste légère.'],
    ],
    trouble: [
      ['Le mode texte ne donne rien', 'Le PDF est sûrement un scan, donc des photos de pages. Prends {Pages (annotables)}.'],
    ],
    see: ['image', 'pdf', 'word-pdf'],
  },
  {
    id: 'dossier-entier', theme: 'importer',
    title: 'Importer tout un dossier',
    summary: 'Tes cours rangés sur le PC, ou un coffre Obsidian, avec les sous-dossiers.',
    words: 'dossier entier importer masse obsidian markdown md plusieurs fichiers cours migrer',
    pc: {
      where: 'en haut de la liste, bouton {📥}, puis {📁 Un dossier entier}',
      steps: [
        ['Clique sur {📥}, à droite de «Nouvelle note».', 'Le bouton Capturer entouré'],
        ['Choisis {📁 Un dossier entier}, puis ton dossier.', '« Un dossier entier » entouré'],
        ['Lis le résumé : ce que Trame va créer, et ce qu’elle laisse de côté. Choisis aussi quoi faire des PDF. Rien n’est encore fait.', 'Le résumé avant l’import'],
        ['{Importer}. Tes dossiers arrivent tels quels, avec leurs sous-dossiers.', 'Le dossier importé et ses sous-dossiers dans la liste'],
      ],
    },
    tel: { none: 'Un téléphone ne sait pas donner un dossier entier à une page web. Fais l’import sur ton PC : les notes arriveront ici par la synchro.' },
    sections: [
      { title: 'Ce qui est repris', kind: 'table', rows: [
        ['Fichier', 'Dans Trame'],
        ['Word, texte, Markdown', 'Une note modifiable'],
        ['PDF', 'Selon ton choix'],
        ['Images', 'Regroupées dans une note «Images»'],
        ['Le reste', 'Joint dans une note «Fichiers»'],
        ['Les sous-dossiers', 'Les mêmes, dans Trame'],
      ] },
    ],
    tips: [
      ['Pendant l’import', 'Tu peux continuer à écrire, et l’arrêter quand tu veux : ce qui est déjà importé reste.'],
      ['Recommencer sans doublon', 'Si tu réimportes le même dossier, ce qui est déjà là est ignoré. Une case propose de reprendre les fichiers modifiés depuis.'],
      ['Tes fichiers ne bougent pas', 'Trame les lit et en fait des copies.'],
    ],
    trouble: [
      ['Un fichier manque', 'Au-dessus de 100 Mo, un fichier est laissé de côté. Le résumé le dit.'],
    ],
    see: ['dossiers', 'word-pdf', 'autre-appareil'],
  },
  // ---------- Assistant IA
  {
    id: 'ia-brancher', theme: 'assistant',
    title: 'Brancher l’assistant',
    summary: 'Trame se sert de ton compte IA, ou d’une IA gratuite sur ton PC.',
    words: 'ia intelligence artificielle claude openai chatgpt ollama cle api brancher configurer gratuit abonnement prix',
    pc: {
      where: 'bouton {✨} en haut de la note, ou {Alt+I}',
      steps: [
        ['Clique sur {✨}.', 'Le bouton Assistant entouré'],
        ['La première fois, clique sur {Réglages}.', 'Le bouton Réglages entouré'],
        ['Choisis ton fournisseur.', 'Les réglages de l’IA'],
        ['Colle ta clé, puis {Tester et lister les modèles}. Si c’est bon, {Enregistrer}.', 'Le bouton Tester entouré'],
      ],
    },
    tel: {
      where: '{✏️}, {➕} en bas, puis {✨}',
      steps: [
        ['Touche {✏️} pour pouvoir modifier la note.', 'Le bouton ✏️ entouré en haut à droite'],
        ['Touche {➕} en bas, puis {✨}.', 'Le bouton Assistant entouré'],
        ['La première fois, touche {Réglages}.', 'Le bouton Réglages entouré'],
        ['Choisis ton fournisseur.', 'Les réglages de l’IA'],
        ['Colle ta clé, puis {Tester et lister les modèles}. Si c’est bon, {Enregistrer}.', 'Le bouton Tester entouré'],
      ],
    },
    sections: [
      { title: 'Lequel choisir ?', kind: 'table', rows: [
        ['', 'Ce qu’il faut', 'Prix'],
        ['Claude', 'Une clé créée sur {console.anthropic.com}', 'À l’usage'],
        ['OpenAI', 'Une clé créée sur {platform.openai.com}', 'À l’usage'],
        ['Claude Code', 'Trame.exe, et Claude Code installé et connecté sur le PC', 'Ton abonnement'],
        ['Ollama', 'Ollama lancé sur ton PC', 'Gratuit'],
      ] },
      { title: 'Où vont mes notes ?', kind: 'list', rows: [
        ['Ce qui part', 'Seulement ce que tu demandes de traiter, directement de Trame vers le fournisseur choisi.'],
        ['La clé', 'Elle est rangée dans ton coffre chiffré et suit tes appareils.'],
        ['Rien ne sort du PC', 'C’est possible avec Ollama.'],
      ] },
    ],
    tips: [
      ['Pas envie d’IA ?', 'Coupe le module dans {⚙ Réglages et outils}, {🧩 Modules}. Le bouton disparaît.'],
    ],
    trouble: [
      ['J’ai un abonnement, mais on me demande de payer', 'L’abonnement à Claude ou à ChatGPT ne donne pas de clé. Avec Claude, passe par Claude Code dans Trame.exe.'],
      ['Ollama ne répond pas', 'Il doit être lancé et accepter Trame : règle la variable {OLLAMA_ORIGINS} sur {*}, puis relance-le.'],
    ],
    see: ['ia-note', 'ia-questions', 'modules'],
  },
  {
    id: 'ia-note', theme: 'assistant',
    title: 'Faire travailler l’IA sur une note',
    summary: 'Résumer, améliorer, faire une fiche de révision ou un quiz.',
    words: 'ia resume resumer ameliorer corriger fiche revision quiz expliquer rediger tuto captures schema orthographe',
    pc: {
      where: 'dans la note, bouton {✨}',
      steps: [
        ['Ouvre l’assistant avec {✨}, puis choisis une action, par exemple {📌 Résumé}.', 'L’action Résumé entourée'],
        ['Précise ta demande si tu veux, puis {Générer}.', 'Le bouton Générer entouré'],
        ['Lis la réponse. Elle n’entre dans ta note que si tu l’insères.', 'Le résumé affiché dans l’assistant'],
      ],
    },
    tel: {
      where: '{✏️}, {➕} en bas, puis {✨}',
      steps: [
        ['Ouvre l’assistant avec {✨}, puis choisis une action, par exemple {📌 Résumé}.', 'L’action Résumé entourée'],
        ['Précise ta demande si tu veux, puis {Générer}.', 'Le bouton Générer entouré'],
        ['Lis la réponse. Elle n’entre dans ta note que si tu l’insères.', 'Le résumé affiché dans l’assistant'],
      ],
    },
    sections: [
      { title: 'Ce que tu peux demander', kind: 'list', rows: [
        ['Écrire', 'Rédiger, améliorer un texte, ou une demande libre.'],
        ['Réviser', 'Résumé, fiche de révision, quiz, explication.'],
        ['Procédures', 'Un tuto à partir de tes captures d’écran, ou les commandes à lancer.'],
        ['Schémas', 'Un schéma réseau à partir d’une description.'],
      ] },
    ],
    tips: [
      ['Un passage seulement', 'Sélectionne-le avant : l’assistant ne travaille que dessus.'],
      ['Garder la main', 'Sur toute la note, les changements se cochent un par un.'],
      ['Lui montrer tes images', 'Coche «Joindre les images de la note».'],
    ],
    trouble: [
      ['La réponse est fausse', 'Ça arrive. Relis toujours, surtout une commande ou une adresse IP.'],
      ['C’est trop long', '{⏹ Arrêter} coupe la réponse en cours.'],
    ],
    see: ['ia-brancher', 'ia-questions', 'image'],
  },
  {
    id: 'ia-questions', theme: 'assistant',
    title: 'Poser une question à ses notes',
    summary: '«Quelle passerelle pour le VLAN 20 ?» La réponse vient de tes notes.',
    words: 'ia question notes chercher reponse discussion demander retrouver chat',
    pc: {
      where: '{✨}, onglet {Questions à mes notes}',
      steps: [
        ['Ouvre l’assistant avec {✨}, puis l’onglet {Questions à mes notes}.', 'L’onglet entouré'],
        ['Pose ta question comme à quelqu’un, puis {Demander}.', 'La question écrite'],
        ['La réponse cite tes notes. Le numéro ouvre celle d’où elle vient.', 'La réponse avec sa source'],
      ],
    },
    tel: {
      where: '{✏️}, {✨}, onglet {Questions à mes notes}',
      steps: [
        ['Ouvre l’assistant avec {✨}, puis l’onglet {Questions à mes notes}.', 'L’onglet entouré'],
        ['Pose ta question, puis {Demander}.', 'La question écrite'],
        ['La réponse cite tes notes. Le numéro ouvre celle d’où elle vient.', 'La réponse avec sa source'],
      ],
    },
    tips: [
      ['Continuer', 'Pose une autre question à la suite. {＋ Nouvelle discussion} repart de zéro.'],
      ['Ce qui est envoyé', 'Les titres et des extraits des notes qui correspondent, pas tout ton coffre. La liste est sous la question.'],
    ],
    trouble: [
      ['Il dit qu’il ne trouve pas', 'Reprends les mots de ta note. Trame cherche d’abord les notes qui correspondent, puis les donne à l’IA.'],
    ],
    see: ['chercher', 'ia-brancher', 'ia-note'],
  },
  {
    id: 'ia-ranger', theme: 'assistant',
    title: 'Laisser l’IA proposer un rangement',
    summary: 'Elle propose les dossiers, tu coches, et rien ne bouge avant.',
    words: 'ia ranger organiser classer dossiers automatique tri desordre',
    pc: {
      where: '{Ctrl+K}, puis {/ranger}',
      steps: [
        ['Fais {Ctrl+K}, tape {/ranger}, puis Entrée.', 'L’action /ranger dans la barre'],
        ['Lis ce qui va être envoyé, puis {Demander un plan}.', '« Demander un plan » entouré'],
        ['Décoche ce qui ne te va pas, puis {Ranger les notes cochées}.', 'Le plan avec ses cases'],
      ],
    },
    tel: {
      where: '{☰}, {🔍 Chercher}, puis {/ranger}',
      steps: [
        ['Touche {🔍 Chercher}, tape {/ranger}, puis touche la ligne.', 'L’action /ranger dans la barre'],
        ['Lis ce qui va être envoyé, puis {Demander un plan}.', '« Demander un plan » entouré'],
        ['Décoche ce qui ne te va pas, puis {Ranger les notes cochées}.', 'Le plan avec ses cases'],
      ],
    },
    tips: [
      ['Un seul dossier', 'Clic droit sur le dossier, puis {✨ Ranger ce dossier avec l’IA…}.'],
      ['Ce qui est envoyé', 'Les noms des dossiers, et pour chaque note son titre, son dossier et ses premiers mots.'],
      ['Ce qui ne bouge jamais', 'Tes projets, tes modèles et ton Journal.'],
    ],
    trouble: [
      ['Le résultat ne me plaît pas', '{Ctrl+Z} juste après, ou {/annuler-rangement} dans {Ctrl+K}, remet tout comme avant.'],
    ],
    see: ['dossiers', 'explorateur', 'ia-brancher'],
  },
  // ---------- Protéger ses notes
  {
    id: 'autre-appareil', theme: 'proteger',
    title: 'Retrouver ses notes partout',
    summary: 'Le même coffre sur ton PC, ton téléphone et ailleurs.',
    words: 'synchro synchronisation téléphone drive nas google pc partout appareil cloud nuage dossier kdrive nextcloud',
    pc: {
      where: 'le nuage {☁} en haut de la liste',
      steps: [
        ['Sur ton premier appareil, clique sur {☁}.', 'Le nuage entouré en haut de la liste'],
        ['Choisis où ranger ton coffre. Ici, {☁ Google Drive}.', 'Les endroits proposés, Google Drive entouré'],
        ['Connecte-toi à ton compte Google et accepte l’accès aux fichiers créés par Trame.'],
        ['Attends «Tout est à jour».', 'La fenêtre Synchronisation : « Tout est à jour »'],
        ['Sur l’autre appareil, ouvre Trame. Sous «Bienvenue», choisis le même endroit. Ne crée pas de nouveau coffre.', 'L’écran d’accueil, Google Drive entouré'],
        ['Donne le mot de passe de ton coffre. Tes notes arrivent.', 'La fenêtre qui demande le mot de passe'],
      ],
    },
    tel: {
      where: '{☰}, puis le nuage {☁} en haut de la liste',
      steps: [
        ['Sur ton premier appareil, touche {☁}.', 'Le nuage entouré'],
        ['Choisis où ranger ton coffre. Ici, {☁ Google Drive}.', 'Google Drive entouré'],
        ['Connecte-toi à ton compte Google et accepte l’accès aux fichiers créés par Trame.'],
        ['Attends «Tout est à jour».', '« Tout est à jour »'],
        ['Sur l’autre appareil, ouvre Trame. Sous «Bienvenue», choisis le même endroit. Ne crée pas de nouveau coffre.', 'L’écran d’accueil, Google Drive entouré'],
        ['Donne le mot de passe de ton coffre. Tes notes arrivent.', 'La fenêtre qui demande le mot de passe'],
      ],
    },
    sections: [
      { title: 'Où ranger ton coffre ?', kind: 'list', rows: [
        ['{☁ Google Drive}', 'Le plus simple, sur ordinateur comme au téléphone. Il suffit d’un compte Google.'],
        ['{🖧 NAS ou cloud}', 'kDrive, Nextcloud ou ton NAS. Rien chez Google. C’est avec Trame.exe que ça marche le mieux : un navigateur est souvent bloqué par ces services.'],
        ['{📁 Dossier}', 'Une clé USB, ou un dossier déjà synchronisé par OneDrive ou SynologyDrive. Avec Trame.exe, Chrome ou Edge sur ordinateur.'],
      ] },
    ],
    tips: [
      ['Personne d’autre ne peut lire', 'Tout est chiffré avant de partir. Sans ton mot de passe, le stockage ne contient que des fichiers illisibles.'],
      ['Modifiée sur deux appareils', 'Si le même texte change des deux côtés, le plus récent reste. L’appareil dont le texte a été remplacé te prévient : {Voir les deux versions} les montre ensemble, et tu peux reprendre la tienne.'],
      ['Sans Internet', 'Tu continues à écrire. Tout part au retour de la connexion.'],
      ['Partager, c’est autre chose', 'La synchro est pour tes appareils. Pour donner une note à quelqu’un, envoie un lien.'],
    ],
    trouble: [
      ['«Reconnecter Google Drive»', 'Dans un navigateur, Google ne laisse l’accès qu’une heure. Un clic suffit. Avec Trame.exe, la connexion reste en place.'],
      ['«Pas de coffre Trame à cet endroit»', 'Ce n’est pas le bon compte Google ou le bon dossier. Vérifie sur le premier appareil, dans {☁}.'],
      ['J’ai oublié mon mot de passe', 'La clé de secours, donnée à la création du coffre, l’ouvre aussi. Sans aucun des deux, personne ne peut le rouvrir.'],
      ['Une note récente n’est pas arrivée', 'Ouvre {☁} sur l’appareil où tu l’as écrite, déplie la ligne et clique sur {Synchroniser}.'],
    ],
    see: ['sauvegarder', 'pin', 'lien-drive'],
  },
  {
    id: 'sauvegarder', theme: 'proteger',
    title: 'Faire une sauvegarde',
    summary: 'Une copie complète de ton coffre, dans un seul fichier.',
    words: 'backup copie zip restaurer export sauvegarde récupérer clé usb disque',
    pc: {
      where: '{⚙ Réglages et outils}, puis {💾 Sauvegarder}',
      steps: [
        ['En bas de la liste, clique sur {⚙ Réglages et outils}.', 'Le bouton Réglages et outils entouré'],
        ['Clique sur {💾 Sauvegarder} et choisis où ranger le fichier.', '« Sauvegarder » entouré'],
        ['Trame confirme quand c’est écrit.', 'Le message « Sauvegarde chiffrée enregistrée »'],
      ],
    },
    tel: {
      where: '{☰}, {⚙ Réglages et outils}, puis {💾 Sauvegarder}',
      steps: [
        ['En bas de la liste, touche {⚙ Réglages et outils}.', 'Le bouton Réglages et outils entouré'],
        ['Touche {💾 Sauvegarder}.', '« Sauvegarder » entouré'],
        ['Le fichier va dans tes téléchargements.', 'Le message « Sauvegarde chiffrée téléchargée »'],
      ],
    },
    sections: [
      { title: 'La remettre en place', kind: 'list', rows: [
        ['Le geste', '{⚙ Réglages et outils}, puis {⇪ Importer}, et choisis le fichier {.zip}.'],
        ['Rien n’est écrasé', 'Les notes plus récentes déjà présentes sont gardées, et rien n’est supprimé.'],
        ['Depuis un autre coffre', 'Trame demande le mot de passe de cette sauvegarde, ou sa clé de secours.'],
      ] },
    ],
    tips: [
      ['Range-la ailleurs', 'Sur une clé USB ou un disque, pas seulement sur le même PC.'],
      ['Synchro et sauvegarde', 'La synchro recopie aussi tes suppressions. Une sauvegarde, elle, ne bouge plus.'],
      ['À quel rythme ?', 'Une fois par mois, et avant tout grand ménage. Le tableau de bord rappelle la date de la dernière.'],
    ],
    trouble: [
      ['Il me demande un mot de passe à la restauration', 'La sauvegarde s’ouvre avec celui que tu avais ce jour-là, même si tu l’as changé depuis.'],
      ['«Sauvegarde non enregistrée»', 'Ton coffre n’a pas changé. Le disque est peut-être plein ou la clé retirée : choisis un autre endroit.'],
      ['C’est long', 'Un gros coffre avec beaucoup d’images prend du temps. L’avancement s’affiche, et tu peux annuler.'],
    ],
    see: ['autre-appareil', 'ancienne-version', 'corbeille'],
  },
  {
    id: 'ancienne-version', theme: 'proteger',
    title: 'Revenir à une ancienne version',
    summary: 'Une bêtise, un paragraphe effacé ? La note d’avant est gardée.',
    words: 'historique versions annuler récupérer restaurer erreur perdu effacé avant',
    pc: {
      where: 'en haut de la note, bouton {🕘}',
      steps: [
        ['Ouvre la note, puis clique sur {🕘}.', 'Le bouton Versions entouré'],
        ['Choisis une date à gauche. La note de ce moment-là s’affiche à droite.', 'La liste des versions et l’aperçu de la note'],
        ['C’est la bonne ? {Restaurer cette version}.', 'Le bouton Restaurer entouré'],
        ['Ta note est revenue comme avant.', 'La note avec son tableau retrouvé'],
      ],
    },
    tel: {
      where: 'en haut de la note, menu {⋯}, puis {🕘 Versions précédentes}',
      steps: [
        ['Touche {⋯}, puis {🕘 Versions précédentes}.', 'Le menu de la note, « Versions précédentes » entouré'],
        ['Choisis une date en haut : la note de ce moment-là s’affiche dessous. Fais glisser les dates pour voir les plus anciennes.', 'Les dates en haut, l’aperçu de la note dessous'],
        ['Touche {Restaurer cette version}.', 'Le bouton Restaurer entouré'],
        ['Ta note est revenue comme avant.', 'La note restaurée'],
      ],
    },
    sections: [
      { title: 'Quand Trame garde-t-elle une version ?', kind: 'list', rows: [
        ['Avant ta première modification', 'Puis toutes les 5 minutes pendant que tu écris.'],
        ['Les dernières 24 heures', 'Toutes les versions.'],
        ['Pendant un mois', 'Une par jour.'],
        ['Jusqu’à trois mois', 'Une par semaine.'],
      ] },
    ],
    tips: [
      ['Essaie sans risque', 'L’état actuel est gardé lui aussi avant de restaurer. Tu peux donc revenir en arrière.'],
      ['Pour une petite erreur', '{Ctrl+Z} suffit si tu viens de la faire.'],
      ['Juste un paragraphe', 'Copie-le dans l’aperçu, ferme la fenêtre et colle-le dans ta note.'],
    ],
    trouble: [
      ['Je n’ai aucune version', 'Trame en garde une avant ta première modification, puis toutes les 5 minutes. Une note jamais modifiée n’en a pas.'],
      ['«Retirée de cet appareil»', 'Tu as allégé l’historique ici. Trame va rechercher la version dans ton stockage synchronisé : il faut être connecté.'],
      ['La note entière a disparu', 'Regarde dans {🗑 Corbeille}, sous tes dossiers.'],
    ],
    see: ['corbeille', 'sauvegarder'],
  },
  {
    id: 'corbeille', theme: 'proteger',
    title: 'Récupérer une note supprimée',
    summary: 'Elle attend dans la corbeille, avec tout son contenu.',
    words: 'corbeille effacée perdue restaurer annuler supprimer supprimée poubelle disparue',
    pc: {
      where: '{🗑 Corbeille}, sous tes dossiers',
      steps: [
        ['Sous tes dossiers, clique sur {🗑 Corbeille}.', 'La corbeille entourée dans la liste des dossiers'],
        ['Clique sur {↺ Restaurer} sous la note.', 'Le bouton Restaurer entouré'],
        ['Elle retrouve son dossier et s’ouvre.', 'La note restaurée'],
      ],
    },
    tel: {
      where: '{☰}, puis {🗑 Corbeille} sous tes dossiers',
      steps: [
        ['Dans la liste, descends sous tes dossiers et touche {🗑 Corbeille}.', 'La corbeille entourée'],
        ['Touche {↺ Restaurer} sous la note.', 'Le bouton Restaurer entouré'],
        ['Elle retrouve son dossier et s’ouvre.', 'La note restaurée'],
      ],
    },
    tips: [
      ['Tu viens de la supprimer ?', '{Annuler}, dans le message en bas de l’écran, la remet tout de suite. {Ctrl+Z} aussi.'],
      ['La lire sans la restaurer', 'Clique dessus dans la corbeille : elle s’ouvre en lecture seule.'],
      ['Vraiment l’effacer', 'Ouvre-la dans la corbeille, puis clique sur la poubelle rouge. Là, c’est définitif.'],
    ],
    trouble: [
      ['Je ne vois pas de corbeille', 'Elle n’apparaît que si elle contient quelque chose.'],
      ['Ma note n’y est pas', 'Elle est peut-être dans un autre dossier. Cherche un de ses mots dans «Toutes les notes».'],
      ['Je l’ai supprimée définitivement', 'Il reste ta dernière sauvegarde : {⇪ Importer} ramène les notes qu’elle contient.'],
    ],
    see: ['ancienne-version', 'sauvegarder', 'chercher'],
  },
  {
    id: 'pin', theme: 'proteger',
    title: 'Ouvrir Trame plus vite',
    summary: 'Un PIN ou ton empreinte, au lieu du mot de passe.',
    words: 'pin code empreinte windows hello déverrouiller rapide verrouillage mot de passe passkey clé d’accès bitwarden visage',
    pc: {
      where: '{⚙ Réglages et outils}, puis {🛡 Coffre et sécurité}',
      steps: [
        ['En bas de la liste, clique sur {⚙ Réglages et outils}.', 'Le bouton Réglages et outils entouré'],
        ['Ouvre {🛡 Coffre et sécurité}.', '« Coffre et sécurité » entouré'],
        ['À côté de «PIN à 6 chiffres», clique sur {Activer…}.', 'Le bouton Activer entouré'],
        ['Choisis 6 chiffres et confirme avec ton mot de passe.', 'La fenêtre du PIN'],
        ['La prochaine fois que Trame se verrouille, ton PIN suffit.', 'L’écran de verrouillage qui demande le PIN'],
      ],
    },
    tel: {
      where: '{☰}, {⚙ Réglages et outils}, puis {🛡 Coffre et sécurité}',
      steps: [
        ['En bas de la liste, touche {⚙ Réglages et outils}.', 'Le bouton Réglages et outils entouré'],
        ['Ouvre {🛡 Coffre et sécurité}.', '« Coffre et sécurité » entouré'],
        ['Sous «PIN à 6 chiffres», touche {Activer…}.', 'Le bouton Activer entouré'],
        ['Choisis 6 chiffres et confirme avec ton mot de passe.', 'La fenêtre du PIN'],
        ['La prochaine fois que Trame se verrouille, ton PIN suffit.', 'L’écran de verrouillage'],
      ],
    },
    sections: [
      { title: 'PIN ou empreinte ?', kind: 'list', rows: [
        ['Le PIN', 'Il rouvre Trame après un verrouillage. Au démarrage, le mot de passe est toujours demandé.'],
        ['L’empreinte, le visage ou Windows Hello', 'Plus rapide encore. La ligne n’apparaît que si ton appareil le permet.'],
        ['Sur cet appareil seulement', 'À refaire sur ton téléphone si tu l’as fait sur ton PC.'],
      ] },
    ],
    tips: [
      ['Garde ton mot de passe', 'Il reste la vraie clé de ton coffre. Le PIN ne le remplace pas.'],
      ['Se verrouiller tout seul', 'Dans la même fenêtre, choisis après combien de temps sans toucher à Trame. {Ctrl+L} verrouille tout de suite.'],
      ['Ta clé de secours', 'C’est la seule issue si tu oublies ton mot de passe. Range-la loin de l’ordinateur.'],
    ],
    trouble: [
      ['Le PIN n’est plus accepté', 'Après 5 erreurs, il est effacé par sécurité. Ouvre avec ton mot de passe, puis réactive-le.'],
      ['L’empreinte n’est pas proposée', 'Vérifie d’abord qu’elle marche dans les réglages de ton appareil ou dans Windows Hello.'],
      ['L’empreinte ne s’active pas', 'Déverrouille ton gestionnaire de clés (Bitwarden, Google…), puis réessaie. S’il ne convient pas, Trame te le dit : prends un PIN.'],
      ['Trame est en lecture seule', 'Elle est ouverte dans un autre onglet. Ferme-le pour changer ces réglages.'],
    ],
    see: ['autre-appareil', 'sauvegarder'],
  },
  {
    id: 'cle-secours', theme: 'proteger',
    title: 'Mot de passe oublié, clé perdue',
    summary: 'Quoi faire dans chaque cas, et comment refaire sa clé de secours.',
    words: 'mot de passe oublie perdu cle de secours recuperer changer nouvelle cle vole piratage reinitialiser',
    pc: {
      where: '{⚙ Réglages et outils}, puis {🛡 Coffre et sécurité}',
      steps: [
        ['En bas de la liste, clique sur {⚙ Réglages et outils}.', 'Le bouton Réglages et outils entouré'],
        ['Ouvre {🛡 Coffre et sécurité}.', '« Coffre et sécurité » entouré'],
        ['En face de «Clé de secours», clique sur {Nouvelle clé…}.', 'Le bouton Nouvelle clé entouré'],
        ['Confirme avec ton mot de passe.', 'La fenêtre qui demande le mot de passe'],
        ['Imprime ou enregistre la nouvelle clé, puis coche la case. L’ancienne ne marche plus.', 'La nouvelle clé, cachée ici par des X'],
      ],
    },
    tel: {
      where: '{☰}, {⚙ Réglages et outils}, puis {🛡 Coffre et sécurité}',
      steps: [
        ['Touche {⚙ Réglages et outils}.', 'Le bouton Réglages et outils entouré'],
        ['Ouvre {🛡 Coffre et sécurité}.', '« Coffre et sécurité » entouré'],
        ['Sous «Clé de secours», touche {Nouvelle clé…}.', 'Le bouton Nouvelle clé entouré'],
        ['Confirme avec ton mot de passe.', 'La fenêtre qui demande le mot de passe'],
        ['Enregistre la nouvelle clé ailleurs, puis coche la case.', 'La nouvelle clé, cachée ici par des X'],
      ],
    },
    sections: [
      { title: 'Que faire si…', kind: 'table', rows: [
        ['Ce qui t’arrive', 'Ce que tu fais'],
        ['J’ai oublié mon mot de passe', 'Ouvre le coffre avec ta clé de secours, puis choisis un nouveau mot de passe'],
        ['J’ai perdu ma clé de secours', 'Refais-en une, comme ci-dessus'],
        ['Quelqu’un connaît mon mot de passe', '{Changer…} le mot de passe, puis {Changer toutes les clés…}'],
        ['On m’a volé un appareil', 'Pareil. Les autres appareils redemanderont le mot de passe'],
        ['J’ai perdu les deux', 'Personne ne peut rouvrir ce coffre'],
      ] },
    ],
    tips: [
      ['Où la garder', 'Sur papier, ou dans un gestionnaire de mots de passe. Jamais dans le même dossier que ton coffre.'],
      ['Changer toutes les clés', 'Tout ton coffre est chiffré à nouveau. À faire en cas de doute, branché et avec du temps.'],
    ],
    trouble: [
      ['Une vieille sauvegarde s’ouvre encore avec l’ancien mot de passe', 'C’est normal : elle garde les clés du jour où elle a été faite. Supprime celles dont tu ne veux plus.'],
    ],
    see: ['pin', 'coffre', 'sauvegarder'],
  },
  {
    id: 'nas', theme: 'proteger',
    title: 'Ranger son coffre sur un NAS ou un cloud',
    summary: 'Synology, kDrive, Nextcloud, pCloud, Koofr et les autres.',
    words: 'nas synology webdav kdrive nextcloud owncloud pcloud koofr leviia infomaniak cloud serveur stockage',
    pc: {
      where: 'le nuage {☁}, en haut de la liste',
      steps: [
        ['Clique sur {☁}, en haut de la liste.', 'Le nuage entouré'],
        ['Choisis {🖧 NAS ou cloud (kDrive, Nextcloud)…}.', 'Le choix « NAS ou cloud » entouré'],
        ['Choisis ton service, remplis les cases, puis {Tester et utiliser}.', 'Le formulaire du service'],
      ],
    },
    tel: {
      where: '{☰}, puis le nuage {☁}',
      steps: [
        ['Touche {☁}, en haut de la liste.', 'Le nuage entouré'],
        ['Choisis {🖧 NAS ou cloud (kDrive, Nextcloud)…}.', 'Le choix « NAS ou cloud » entouré'],
        ['Choisis ton service, remplis les cases, puis {Tester et utiliser}.', 'Le formulaire du service'],
      ],
    },
    sections: [
      { title: 'Où trouver les informations ?', kind: 'list', rows: [
        ['Synology', 'Installe le paquet «WebDAV Server» et active HTTPS, en général sur le port 5006. Ton identifiant est celui de DSM.'],
        ['kDrive', 'Le numéro demandé est dans l’adresse de ton kDrive, après {/drive/}. Le kSuite gratuit ne donne pas cet accès.'],
        ['Nextcloud', 'L’adresse de ton serveur, ton identifiant, et un mot de passe d’application créé dans ses réglages de sécurité.'],
        ['pCloud', 'Choisis Europe ou États-Unis, selon ton compte.'],
        ['Koofr, Leviia, ownCloud', 'Choisis le service dans la liste : Trame demande seulement ce qu’il faut.'],
      ] },
    ],
    tips: [
      ['Double authentification', 'Ton mot de passe habituel sera refusé. Crée un mot de passe d’application chez ton fournisseur.'],
      ['Ils ne lisent rien', 'Tes notes sont chiffrées avant de partir.'],
    ],
    trouble: [
      ['Le test échoue dans le navigateur', 'Beaucoup de services refusent les sites web. Utilise Trame.exe, qui passe sans ce blocage.'],
      ['Ça marche chez moi, pas dehors', 'Ton NAS n’est joignable que depuis ton réseau. Il faut un accès à distance ou un VPN.'],
    ],
    see: ['autre-appareil', 'lien-drive', 'installer'],
  },
  {
    id: 'place-pleine', theme: 'proteger',
    title: 'Quand la place manque',
    summary: 'Trame prévient avant que ce soit plein. Voilà comment faire de la place.',
    words: 'plus de place stockage plein place espace libere alleger lourd lecture seule menage quota mo',
    pc: {
      where: '{☁} en haut de la liste, puis {🧹 Ménage}',
      steps: [
        ['Clique sur {☁}, en haut de la liste.', 'Le bouton Synchronisation entouré'],
        ['Clique sur {🧹 Ménage}.', '« Ménage » entouré'],
        ['Ouvre {🗄 Alléger l’historique, notes lourdes…}.', 'Le bouton « Alléger l’historique, notes lourdes » entouré'],
        ['Choisis combien de versions garder. La place gagnée est écrite sur le bouton {Alléger}, avant de confirmer.', 'Le choix du nombre de versions et la place gagnée'],
        ['Plus bas, les notes les plus lourdes. Souvent, ce sont des photos ou des PDF dont tu n’as plus besoin.', 'La liste des notes les plus lourdes'],
      ],
    },
    tel: {
      where: '{☰}, {☁}, puis {🧹 Ménage}',
      steps: [
        ['Touche {☁}, en haut de la liste.', 'Le bouton Synchronisation entouré'],
        ['Touche {🧹 Ménage}.', '« Ménage » entouré'],
        ['Ouvre {🗄 Alléger l’historique, notes lourdes…}.', 'Le bouton « Alléger l’historique, notes lourdes » entouré'],
        ['Choisis combien de versions garder. La place gagnée est écrite sur le bouton {Alléger}, avant de confirmer.', 'Le choix du nombre de versions et la place gagnée'],
        ['Plus bas, les notes les plus lourdes. Souvent, ce sont des photos ou des PDF dont tu n’as plus besoin.', 'La liste des notes les plus lourdes'],
      ],
    },
    sections: [
      { title: 'Pourquoi je ne peux plus écrire ?', kind: 'list', rows: [
        ['À partir de 90 %', 'Trame affiche une alerte, avec un bouton pour faire de la place.'],
        ['Quand c’est plein', 'Les notes passent en lecture seule, pour ne rien perdre. Elles se rouvrent dès qu’il y a de la place.'],
      ] },
    ],
    tips: [
      ['Avec une synchro', 'Alléger ne touche que cet appareil. Sans synchro, les vieilles versions sont perdues pour de bon.'],
      ['Plus de place d’un coup', 'Trame.exe n’a pas la limite que le navigateur impose.'],
      ['Éviter une mauvaise surprise', 'Dans {☁}, {Demander la protection} évite que le navigateur efface Trame quand le disque est presque plein.'],
    ],
    trouble: [
      ['Le bouton Alléger est grisé', 'Trame est peut-être ouverte dans un autre onglet. Ferme-le, puis réessaie.'],
    ],
    see: ['ancienne-version', 'corbeille', 'installer'],
  },
]
