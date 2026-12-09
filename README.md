# Trame

Carnet de notes **local-first** : tes notes restent chez toi (navigateur aujourd'hui, coffre chiffré et stockage au choix demain).
Refonte de `notesTSSR.html` (le « Carnet TSSR ») en TypeScript modulaire, installable (PWA).

> Statut : **aperçu** (étape 4 du plan). L'ancien carnet reste l'outil du quotidien tant que Trame n'a pas fait ses preuves.

## Ce qui est là

- **Éditeur Tiptap / ProseMirror** : titres, listes, tâches, citations, encadrés (info / attention / validé), code, couleurs, surlignage, exposant / indice.
- **Alignement** gauche / centre / droite / **justifié** par paragraphe (`Ctrl+Maj+L/E/R/J`).
- **Tableaux** : fusion / scission de cellules, redimensionnement des colonnes à la souris, lignes / colonnes d'en-tête, couleur de fond, alignement vertical.
- **Images** : coller / glisser, redimensionner (poignée), aligner, légende. Stockées **à part** du texte (dédupliquées).
- **Dessin** : le module de dessin de l'ancien carnet, réutilisé **tel quel** (extrait automatiquement, cf. plus bas), plan d'adressage compris.
- **Liens entre notes** `[[ ]]` : pointent sur l'identifiant de la note → suivent les renommages et déplacements.
- **Recherche** tolérante (accents, début de mot, petite faute), classée titre > dossier > texte, texte des dessins compris.
- **Versions** : photo avant la première modification puis toutes les 5 min ; aperçu et restauration.
- **Import de l'ancien carnet** avec **rapport de contrôle** (texte et nombre de chaque objet avant / après, note par note).
- **Sauvegarde complète** en un fichier (notes, dossiers, versions, images, bibliothèque d'icônes du dessin) et restauration.

## Garanties anti-perte (testées)

1. Une modification n'est « enregistrée » que quand la base l'a confirmé.
2. Écriture impossible (disque plein…) → bandeau rouge, la note reste en mémoire **et** dans un journal de secours ; jamais écrasée par une copie plus ancienne.
3. Journal de secours rejoué au démarrage suivant.
4. Une frappe pendant une écriture n'est jamais perdue.
5. Un seul onglet écrit à la fois (les autres passent en lecture seule).
6. Import / restauration : ne remplace jamais une note plus récente ; l'autre version part dans l'historique.

## Développer

```bash
npm install
npm run dev          # http://localhost:5173
npm test             # tests unitaires (stockage, migration, sauvegarde)
npm run e2e          # essais de bout en bout dans Chrome (après npm run build)
npm run kit          # kit à essayer : kit/Trame (appli + mini-serveur + Lancer-Trame.cmd)
```

### Le module de dessin

`public/legacy/dessin.html` est **généré** depuis l'ancien carnet :

```bash
npm run dessin:extraire -- chemin/vers/notesTSSR.html
```

Le script copie le CSS, le HTML et le script du dessin sans les modifier, et les entoure de petites « cales »
(`legacy/dessin-shim*.js`) qui remplacent l'ancien éditeur. Trame l'ouvre dans un cadre plein écran
(`src/drawing/bridge.ts`). Il sera porté en TypeScript petit à petit, à l'étape « interfaces réseau multiples ».

## Organisation

```
src/
  model.ts              Note, Version
  store/                IndexedDB (db), notes + enregistrement sûr (notes), fichiers (assets), sauvegarde (backup)
  editor/               schéma des notes (schema), affichage des objets (views), éditeur, [[ ]], plan d'adressage
  migration/legacy.ts   ancien carnet → Trame, avec contrôle
  drawing/bridge.ts     pont vers le module de dessin
  ui/                   appli, barre d'outils, recherche, import, versions
tests/                  vitest (+ fake-indexeddb)
e2e/                    essais Chrome (Playwright)
```
