# Contribuer à Trame

Merci de ton aide ! Trame garde les notes des gens : la règle d'or est **ne jamais perdre de données**.

## Architecture (en bref)

- `src/main.ts` : démarrage de l'appli (coffre, filet global d'erreurs, service worker, version bureau).
- `src/crypto/` : chiffrement (clés dérivées du mot de passe, enveloppes chiffrées, encodage).
- `src/store/` : stockage local (IndexedDB) : notes, versions, fichiers joints, coffre, sauvegardes `.zip`.
- `src/sync/` : synchronisation chiffrée (moteur commun, dossier, WebDAV/NAS, Google Drive).
- `src/editor/` : éditeur Tiptap / ProseMirror (schéma, vues, Markdown, liens `[[ ]]`, sommaire).
- `src/ui/` : interface (fenêtre principale `app.ts`, explorateur, recherche, raccourcis, verrouillage, erreurs).
- `src/clip/`, `src/share/` : import (pages web, PDF, Word, dossiers) et partage (paquet chiffré, lien).
- `src/drawing/`, `legacy/dessin.html` : module de dessin et schémas réseau (repris de l'ancien carnet).
- `src/ai/`, `src/modules/`, `src/tools/` : assistant IA, modules de commandes, outils réseau.
- `src/platform/` : ce qui dépend de la version bureau (Tauri) : fichiers, relais réseau, Google.
- `src-tauri/` : la version bureau (Rust) : coffre sur disque, relais, mises à jour.
- `tests/` : tests unitaires (Vitest, happy-dom) ; `e2e/` : essais de bout en bout (Playwright, Chromium).
- `scripts/` : outils (version, kit, relais NAS, pdf.js copié au build par `scripts/vite-pdfjs.mjs`).

## Lancer

```sh
npm ci
npm run dev          # appli en développement (http://localhost:5173)
npm run typecheck    # TypeScript
npm test             # tests unitaires
npm run lint         # ESLint : aucune erreur et pas plus d'avertissements qu'aujourd'hui (--max-warnings, bloquant en CI)
npm run format:check # Prettier (seulement sur les fichiers déjà au format, voir .prettierignore)
```

Les essais e2e tournent sur une fabrication e2e (`VITE_E2E=1` : l'appli est exposée sur `window.trame` pour les
essais, jamais dans la version publiée). `npm run e2e` fabrique puis lance tous les essais et résume lesquels
échouent ; `node e2e/run.mjs coffre synchro` n'en lance que certains ; `npm run e2e:ci` lance la liste de la
CI, exactement celle de `.github/workflows/tests.yml` (tous bloquants) ; `--sans-fabrication` réutilise `dist/`. Un essai
seul : `VITE_E2E=1 npx vite build` puis `node e2e/coffre.mjs`. Variables utiles (voir `e2e/env.mjs`) :
`CHROMIUM_PATH` (navigateur à utiliser, sinon celui de Playwright : `npx playwright install chromium`),
`E2E_PORT` (port du serveur, 5317 par défaut), `CHROME=1` (Chrome du système).

ESLint et Prettier sont installés à part, dans `tools/lint/` (typescript-eslint ne fonctionne pas encore avec
TypeScript 7) : `npm run lint` les installe la première fois. Le lint est un cliquet : quand tu corriges des
avertissements, baisse le nombre de `--max-warnings` dans `package.json` d'autant.

## Conventions

- Textes affichés et commentaires **en français** ; nouveaux identifiants (variables, fonctions) **en anglais**.
- **Petites PR**, un sujet à la fois. Pas de reformatage massif : Prettier s'applique fichier par fichier,
  chacun dans sa propre PR sans autre changement.
- **Tests anti-perte obligatoires** pour tout ce qui touche au stockage, au coffre ou à la synchro
  (écrire, relire, recharger, synchroniser, et vérifier que rien n'a disparu).
- Une erreur inattendue ne doit pas passer en silence : `catch` vide interdit (au moins un commentaire qui dit pourquoi).

## Ce qui empêche une version de sortir

- **Un blocage, un plantage ou une perte de contenu n'est jamais « mineur »**, même s'il ne touche que les gros coffres
  ou un cas rare : il est corrigé avant de publier.
- **Les exports sont comparés à la note** (`e2e/exports.mjs`) : une note qui contient tous les types de blocs et de mises
  en forme de l'éditeur est comparée à la page web (clair et sombre) et au PDF. Nouveau type de bloc ? L'essai échoue
  tant qu'il n'est pas dans la note d'essai, et tant qu'il ne sort pas comme dans la note.
- **Une fonction visible a sa fiche d'aide** (`src/aide/topics.ts`, images et films dans `site/aide/`) et, si elle a un
  bouton, son guide (`src/aide/guides.ts`). `e2e/aide.mjs` suit chaque guide jusqu'au bout sur PC et au téléphone : un
  bouton renommé ou déplacé fait échouer l'essai.
- **Trame est essayée comme on l'utilise** (`e2e/vrai-usage.mjs`) : 1 000 notes et 300 Mo d'images, une longue journée
  d'écriture, la synchro du surlendemain, « Sauvegarder », « Restaurer » (arrêté puis relancé), « Changer toutes les
  clés ». Tout est comparé à la fin, et l'appli ne doit jamais rester figée. Avant de publier un changement du
  stockage, de la synchro ou des sauvegardes : `VRAI_MO=1000 node e2e/vrai-usage.mjs`.
- **Le vrai Trame.exe est essayé sous Windows** (`e2e/windows.mjs`, job « essai-windows » de `bureau.yml`) : 1 000
  notes et 300 Mo importés, « Enregistrer sous », restauration arrêtée puis relancée dans un coffre neuf, PDF par la
  fenêtre d'impression. Les deux coffres sont comparés note par note.

Tout cela tourne dans la CI : si un essai échoue, rien n'est publié.

## Publier une version

```sh
node scripts/version.mjs 0.2.16   # écrit la version dans package.json, package-lock.json et src-tauri/
node scripts/version.mjs          # vérifie que tout concorde (la CI le fait aussi, dès la PR)
```

Puis compléter `CHANGELOG.md` (déplacer « Non publié » sous le nouveau numéro) et fusionner la PR dans `main` :
c'est la fusion qui publie la version (pas de tag à pousser).
