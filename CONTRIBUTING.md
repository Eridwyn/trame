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
échouent ; `node e2e/run.mjs coffre synchro` n'en lance que certains ; `npm run e2e:ci` lance le sous-ensemble de la
CI (coffre, synchro, fermeture et stockage plein y sont bloquants, les autres pas encore) ; `--sans-fabrication` réutilise `dist/`. Un essai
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

## Publier une version

```sh
node scripts/version.mjs 0.2.16   # écrit la version dans package.json, package-lock.json et src-tauri/
node scripts/version.mjs          # vérifie que tout concorde (la CI le fait aussi, dès la PR)
```

Puis compléter `CHANGELOG.md` (déplacer « Non publié » sous le nouveau numéro) et fusionner la PR dans `main` :
c'est la fusion qui publie la version (pas de tag à pousser).
