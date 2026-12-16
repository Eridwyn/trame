# Journal des changements

Format inspiré de [Keep a Changelog](https://keepachangelog.com/fr/1.1.0/) ; numéros de version selon `package.json`.

## Non publié

Lots de l'audit :

- **Données** (lot 1) : ne plus perdre de notes : synchro stoppée si le coffre disparaît, suppressions en masse confirmées, conflits et horloges décalées gérés, versions de sauvetage gardées.
- **Sécurité** (lot 2) : durcissement du chiffrement, du relais et de la version bureau.
- **Publication** (lot 3) : mises à jour sûres (empreintes SHA-256 signées, téléchargement vérifié, retour arrière), CI en lecture seule et actions épinglées.
- **Performances** (lot 4) : ouverture, recherche et synchro plus rapides sur les gros coffres.
- **Accessibilité** (lot 5) : barre latérale au clavier, fenêtres modales accessibles, contrastes, noms des boutons, téléphone.
- **Outillage** (lot 6) : ESLint et Prettier, filet global d'erreurs, essais e2e en CI, pdf.js 4 copié au build, guide du contributeur.
