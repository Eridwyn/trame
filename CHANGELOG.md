# Journal des changements

Format inspiré de [Keep a Changelog](https://keepachangelog.com/fr/1.1.0/) ; numéros de version selon `package.json`.

## Non publié

## 0.2.20

- **Ouvrir une note ne la modifie plus** : la date « modifiée » ne change plus à la simple ouverture (passage lecture / écriture), aucune version d'historique ni synchro sans vrai changement. Un appareil qui n'avait pas encore reçu une modification faite ailleurs pouvait la remplacer par son ancien contenu, et « Reprendre » listait les notes seulement consultées.

## 0.2.19

- **Tableau de bord** (nouvelle page d'accueil, clic sur « Trame » en haut à gauche) : widgets Recherche, Raccourcis, Reprendre, Épinglées, Cases à cocher (cochables sur place), Note du jour (dossier Journal), Calcul IP, Commandes favorites, État, Graphe et Réglages et outils. « ✎ Modifier » : glisser, agrandir, masquer, ajouter, plusieurs tableaux (Cours, Boulot…), ouvrir Trame sur le tableau ou sur la dernière note. Module « Tableau de bord » dans ⚙ Modules.
- **Barre latérale allégée** : import, sauvegarde, modules, thème, coffre et version bureau passent dans « ⚙ Réglages et outils » (sur le tableau de bord, ou en fenêtre depuis une note).
- **Palette** (Ctrl+K hors du texte, Ctrl+P partout) : chercher une note, ou « / » pour une commande (/synchro, /theme sombre, /graphe, /jour…) avec suggestions, Tab pour compléter, flèches et Entrée. Le « / » marche aussi dans la recherche de la barre latérale.
- **Graphe des liens** (Alt+G, module « Graphe ») : notes et liens [[ ]], tout le carnet ou autour de la note, zoom, déplacement, voisins au survol ; filtres (dossiers, tags, orphelines, pièces jointes, équipements des schémas réseau), groupes de couleurs, affichage, forces et vues enregistrées dans un panneau replié.
- **Blocs de code colorés** : PowerShell, Cisco IOS, bash, cmd, Python, SQL, YAML, JSON… (choix du langage ou « Auto »), bouton Copier ; couleurs aussi dans les pages partagées et l'aperçu.
- **Thèmes** : fonds clair, sombre, papier, nuit noire ou comme le système, et couleur des boutons au choix (9 prêtes ou libre), contrastes vérifiés.

## 0.2.18

Corrections du 2ᵉ audit (v0.2.17) :

- **Données** : garde-fou de suppression en masse compté sur les notes (un sous-dossier disparu arrête la synchro) ; horloges décalées sans conflits à répétition ; la version perdante d'un conflit toujours gardée ; frappe pendant une synchro, modification contre suppression ailleurs, synchro interrompue ; journal de secours jamais effacé et écrit à la fermeture ; restauration complète (partages, modules, modèles) ; note d'une version plus récente ouverte en lecture seule ; historique éclairci (tout sur 24 h, 1 par jour sur un mois, 1 par semaine jusqu'à 3 mois, conflits gardés 30 jours).
- **Synchro plus rapide** : se reconnecter au même endroit ne relit plus tout ; images et versions jamais retéléchargées ; empreintes md5 de Drive ; lectures en parallèle adaptatives ; démarrage sans relire les images.
- **Sécurité** : styles des notes en liste blanche (plus de calque invisible), Trame.exe ne quitte plus jamais l'appli, nettoyeur HTML sans réanalyse (mXSS), module de dessin échappé et sous CSP, relais de capture fermé au réseau local, pisteurs retirés des partages reçus, Claude Code restreint, dossiers du coffre limités.
- **Interface** : fenêtres Partager / Capturer / Mot de passe accessibles (Échap, Entrée sur Annuler n'agit plus), palettes de couleur sur téléphone et au clavier, bandeau d'arrêt lisible, contrastes, vignettes.

- **CI et outillage** : outils NSIS de Tauri en cache et 2ᵉ essai de fabrication de Trame.exe ; publication
  seulement depuis `main` (plus de déclencheur sur les tags) ; un brouillon de version laissé par un envoi
  interrompu ne bloque plus la publication ; lint bloquant en cliquet (`--max-warnings`) ; essais e2e du coffre
  et de la synchro bloquants, `e2e/run.mjs` qui résume les échecs, essai « fermeture brutale » (non bloquant
  pour l'instant) ; concordance des versions vérifiée dès la PR ; `window.trame` réservé au développement et
  aux essais ; dépendances inutilisées retirées (`@tiptap/extension-bubble-menu`, `@tiptap/extension-image`).

## 0.2.17

Lots de l'audit :

- **Données** (lot 1) : ne plus perdre de notes : synchro stoppée si le coffre disparaît, suppressions en masse confirmées, conflits et horloges décalées gérés, versions de sauvetage gardées.
- **Sécurité** (lot 2) : un seul nettoyeur HTML à liste blanche (un lien piégé ne s'exécute plus), CSP stricte (web et Trame.exe), Trame.exe n'écrit que les fichiers du coffre, en-tête du coffre scellé, clipper sans accès au réseau local, PIN sur clé USB durci.
- **Publication** (lot 3) : mises à jour sûres (empreintes SHA-256 signées, téléchargement vérifié, retour arrière), CI en lecture seule et actions épinglées.
- **Performances** (lot 4) : images libérées de la mémoire, synchro qui ne relit que les nouvelles images, liste au-delà de 400 notes, déverrouillage 1,2 s → 0,7 s, captures en WebP sans perte, vignettes à la demande.
- **Accessibilité** (lot 5) : barre latérale au clavier, fenêtres modales accessibles, contrastes, noms des boutons, téléphone.
- **Outillage** (lot 6) : ESLint et Prettier, filet global d'erreurs, essais e2e en CI, pdf.js 4 copié au build, guide du contributeur.
