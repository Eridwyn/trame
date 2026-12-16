# Journal des changements

Format inspiré de [Keep a Changelog](https://keepachangelog.com/fr/1.1.0/) ; numéros de version selon `package.json`.

## Non publié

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
