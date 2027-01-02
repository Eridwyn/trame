# Trame

Carnet de notes **local-first** et **chiffré** : tes notes restent chez toi (ton PC, ta clé USB, ton NAS ou ton Google Drive), toujours chiffrées avec ton mot de passe. Pensé pour les techniciens et administrateurs réseau (schémas par interfaces, génération de config, commandes à variables), utile à tous.

**Site : [trame.markcha.fr](https://trame.markcha.fr)** · [Ouvrir dans le navigateur](https://trame.markcha.fr/app/) · [Télécharger pour Windows](https://github.com/Eridwyn/trame/releases/latest) · [Aide](https://trame.markcha.fr/aide) · [Nouveautés](https://trame.markcha.fr/nouveautes)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="site/captures/accueil-sombre.webp">
  <img src="site/captures/accueil-clair.webp" alt="Le tableau de bord de Trame : recherche, raccourcis, notes épinglées, notes à reprendre et tâches à échéance">
</picture>

- **Notes reliées** avec `[[liens]]`, graphe des liens, sommaire (à côté du texte, ou dans la note et cliquable jusque dans le PDF), sections pliables, recherche instantanée (Ctrl+K).
- **Schémas réseau** où chaque équipement a ses interfaces et ses adresses IP, avec vérifications et génération de configuration (Cisco IOS, Debian, Windows).
- **Commandes à variables** : un bouton « Générer » demande les valeurs et copie la commande complète.
- **Tableau de bord**, calendrier, tâches à échéance, modèles de notes.
- **Assistant IA** avec ta propre clé (Claude, OpenAI, Ollama…) : questions à tes notes, résumés, tutoriels à partir de captures.
- **Chiffré, sans compte** : tes notes ne sont sur aucun serveur de Trame. Synchro sur ton Google Drive, ton NAS (WebDAV), kDrive ou un simple dossier.
- **Partage par lien** en direct, d'appareil à appareil, révocable. Un petit point de rendez-vous met les deux appareils en relation et ne voit aucun contenu ([ce qu'il garde](https://trame.markcha.fr/confidentialite)).
- **Windows** (installable ou portable sur clé USB, une note par fenêtre si tu veux) et **navigateur** (installable, fonctionne hors ligne).

<table><tr>
<td><img src="site/captures/outil-clair.webp" alt="L’outil de schéma : un routeur, deux switchs et des machines rangées par VLAN"></td>
<td><img src="site/captures/note-clair.webp" alt="Une note de cours avec un encadré, une configuration Cisco colorée et un sommaire"></td>
</tr><tr>
<td><img src="site/captures/graphe-clair.webp" alt="Le graphe des liens entre les notes, une couleur par dossier"></td>
<td><img src="site/captures/ia-clair.webp" alt="L'assistant IA répond à partir des notes, avec des liens vers les notes citées"></td>
</tr></table>

## Installer

Sur la page des [versions](https://github.com/Eridwyn/trame/releases/latest) :

- **Trame-setup.exe** : installation classique sous Windows 10/11, sans droits administrateur. Les notes sont rangées dans ton profil Windows. Trame se met à jour toute seule (elle te le propose).
- **Trame-windows.zip** : version **portable**, pour une clé USB. Dézippe, lance `Trame.exe` : tout (appli + coffre) reste à côté de l'exe, rien n'est écrit sur le PC. Elle se met à jour aussi, sur la clé.
- **En ligne** : la même appli dans le navigateur (installable en PWA), synchronisée par Google Drive, ton NAS (WebDAV) ou un dossier.

Windows peut afficher « éditeur inconnu » au premier lancement (l'exe n'est pas signé) : « Informations complémentaires » puis « Exécuter quand même ».

## Licence

[AGPL-3.0](LICENSE) : tu peux utiliser, étudier, modifier et redistribuer Trame ; une version modifiée que tu diffuses (y compris en ligne) doit rester sous la même licence, code source compris.

## Ce qui est là

- **Éditeur Tiptap / ProseMirror** : titres, listes, tâches, citations, encadrés (info / attention / validé), code, couleurs, surlignage, exposant / indice.
- **Alignement** gauche / centre / droite / **justifié** par paragraphe (`Ctrl+Maj+L/E/R/J`).
- **Tableaux** : fusion / scission de cellules, redimensionnement des colonnes à la souris, lignes / colonnes d'en-tête, couleur de fond, alignement vertical.
- **Images** : coller / glisser, redimensionner (poignée), aligner, légende. Stockées **à part** du texte (dédupliquées).
- **Dessin** : le module de dessin de l'ancien carnet, repris dans Trame, plan d'adressage compris.
- **Schémas réseau par interfaces** : un équipement a plusieurs interfaces (nom, IP / masque, VLAN ou trunk, MAC), chaque bout de câble est rattaché à une interface ; vérifications (IP en double, sous-réseaux différents sur un même câble ou à travers des switchs du même VLAN, trunk / accès, passerelle) ; génération de config (Cisco IOS, Debian, Windows). Les anciens schémas sont convertis à l'ouverture, sans perte (testé sur une vraie sauvegarde).
- **Liens entre notes** `[[ ]]` : pointent sur l'identifiant de la note → suivent les renommages et déplacements.
- **Recherche** tolérante (accents, début de mot, petite faute), classée titre > dossier > texte, texte des dessins compris.
- **Versions** : photo avant la première modification puis toutes les 5 min ; aperçu et restauration.
- **Import de l'ancien carnet** avec **rapport de contrôle** (texte et nombre de chaque objet avant / après, note par note).
- **Images hors du texte** : images, vidéos, PDF joints et fonds de dessins (captures annotées, pages de PDF) sont rangés dans un magasin de fichiers, référencés par empreinte (`asset:<sha256>`) : une même image n'est stockée qu'une fois, quel que soit le nombre de notes ou de versions qui l'utilisent. Le dessin (formes, interfaces, texte) reste dans la note. Les fichiers sont chargés à la demande, quand ils approchent de l'écran.
- **Coffre chiffré** : au premier lancement, un mot de passe chiffre tout le carnet, y compris la copie dans le navigateur (AES-256-GCM, clé maître enveloppée par le mot de passe étiré avec Argon2id, 64 Mio). Clé de secours à imprimer, PIN à 6 chiffres propre à l'appareil (effacé après 5 erreurs), verrouillage automatique (15 min par défaut, Ctrl+L pour verrouiller tout de suite), changement de mot de passe sans rien rechiffrer.
- **Synchro par dossier** (clé USB, SynologyDrive, OneDrive…) : le coffre y est rangé fichier par fichier, chiffré, noms opaques ; seuls les fichiers changés sont écrits. Synchro à l'ouverture, après chaque enregistrement, toutes les minutes. Conflits : la note la plus récente gagne, l'autre va dans l'historique ; une suppression ne l'emporte jamais sur une modification ; les copies « en conflit » des outils de synchro sont reversées dans l'historique. Un 2e PC ouvre le coffre du dossier dès le premier lancement (« J'ai déjà un coffre »). Ménage quotidien des fichiers joints inutilisés depuis plus de 7 jours.
- **Synchro avec le NAS en direct (WebDAV)** : Synology (paquet « WebDAV Server », HTTPS 5006), Nextcloud ou tout serveur WebDAV. Par défaut la page passe par le petit serveur local (`/__trame/dav`, relais sans réglage CORS côté NAS, certificat auto-signé accepté sur demande) ; sinon en direct si le NAS autorise Trame (CORS). Écriture par fichier temporaire puis renommage. Identifiants du NAS rangés chiffrés dans le coffre.
- **Synchro avec Google Drive**, accès limité aux fichiers créés par Trame (`drive.file`) : dossier « Trame-coffre », remplacement atomique, suppression vers la corbeille du Drive. Connexion Google dans le navigateur (identifiant client OAuth à créer une fois) ; jeton d'une heure gardé chiffré, puis un clic « Reconnecter Google Drive ».
- **Sauvegarde complète chiffrée** en un .zip (le coffre tel quel : un fichier par note, version, image ou réglage, noms opaques) et restauration, y compris dans un autre navigateur avec le mot de passe d'origine. Les anciennes sauvegardes .json se restaurent toujours.

## Garanties anti-perte (testées)

- Google Drive (tests/gdrive.test.ts) : contrat du stockage sur un faux Drive (pagination, remplacement, corbeille), jeton expiré redemandé, limite de débit, synchro entre deux appareils.
- WebDAV (tests/webdav.test.ts, tests/relais.test.ts) : contrat du stockage sur un faux NAS, réponses PROPFIND de vrais serveurs, synchro entre deux appareils à travers le NAS, relais local (transmission complète, refus des autres pages web).
- Synchro (tests/sync.test.ts, deux appareils simulés) : propagation dans les deux sens, conflits, suppression contre modification, note en cours de frappe jamais écrasée, fichier abîmé refusé, version plus ancienne remise par le NAS refusée, copie en conflit récupérée, image encore utilisée gardée, synchro coupée reprise, changement de mot de passe propagé, rejoindre un autre coffre ; ménage des orphelins.
- Coffre (tests/vault.test.ts) : rien de lisible dans la base ni dans le .zip ; enregistrement abîmé ou échangé refusé ; chiffrement d'un carnet existant reprenable s'il est coupé ; journal de secours chiffré ; PIN bloqué après 5 erreurs même en rechargeant.

1. Une modification n'est « enregistrée » que quand la base l'a confirmé.
2. Écriture impossible (disque plein…) → bandeau rouge, la note reste en mémoire **et** dans un journal de secours ; jamais écrasée par une copie plus ancienne.
3. Journal de secours rejoué au démarrage suivant.
4. Une frappe pendant une écriture n'est jamais perdue.
5. Un seul onglet écrit à la fois (les autres passent en lecture seule).
6. Import / restauration : ne remplace jamais une note plus récente ; l'autre version part dans l'historique.
7. Le texte enregistré ne contient jamais de gros fichier : ils partent dans le magasin **dans la même écriture** que la note (jamais de référence vers un fichier absent). Un dessin n'est allégé que si, ré-assemblé, il redonne exactement le SVG d'origine ; sinon il reste tel quel. Les notes et versions déjà présentes sont migrées une fois au démarrage, note par note, tout ou rien.

## Développer

```bash
npm ci               # dépendances, exactement celles de package-lock.json
npm run dev          # http://localhost:5173
npm run typecheck    # TypeScript
npm test             # tests unitaires (vitest, tests/) : stockage, coffre, synchro, sauvegarde, migration, partage…
npm run lint         # ESLint (bloquant en CI : aucune erreur, pas plus d'avertissements qu'aujourd'hui)
npm run e2e          # essais de bout en bout dans Chromium (fabrication e2e comprise), avec un résumé des échecs
npm run kit          # kit à essayer : kit/Trame (appli + mini-serveur + Lancer-Trame.cmd)
```

### Le module de dessin

`legacy/dessin.html` vient de l'ancien carnet (copié le 11/12, depuis notesTSSR-ia-schemas.html) et **vit maintenant ici** :
on le modifie directement. Trame l'ouvre dans un cadre plein écran (`src/drawing/bridge.ts`).
La partie réseau est en TypeScript dans `src/drawing/net/` (modèle, migration, vérifications, étiquettes, plan, config),
chargée dans le cadre sous le nom `window.TrameNet`. Le reste sera porté petit à petit.

Essais : `node e2e/interfaces.mjs` (fiche, liaisons, vérifications, config dans Chrome) ;
`E2E=1 REAL=chemin/sauvegarde.json npx vitest run e2e/net-real.test.ts` (migration sans perte des schémas d'une vraie sauvegarde).

Fichiers hors du texte : `E2E=1 REAL=… npx vitest run e2e/assets-real.test.ts` (chaque dessin ré-assemblé = l'original, migration d'une base existante) ;
`VITE_E2E=1 npx vite build && REAL=… node e2e/images-ui.mjs` (dans Chrome : toutes les images et tous les dessins s'affichent, fond présent dans l'éditeur de dessin).

## Organisation

```
src/
  model.ts              Note, Version
  store/                IndexedDB (db), notes + enregistrement sûr (notes), fichiers (assets), sortie des fichiers du texte (externalize, migrate-assets), affichage à la demande (media), sauvegarde .zip (backup, zip, vault-files), coffre (vault)
  sync/                 stockages (storage : interface + mémoire, folder : dossier, webdav : NAS, gdrive + google-auth : Google Drive), synchro à trois points (engine)
  crypto/               enveloppe chiffrée + compression (envelope), clés et Argon2id (keys), mise en octets (codec)
  editor/               schéma des notes (schema), affichage des objets (views), éditeur, [[ ]], plan d'adressage
  migration/legacy.ts   ancien carnet → Trame, avec contrôle
  drawing/bridge.ts     pont vers le module de dessin (legacy/dessin.html)
  drawing/net/          schémas réseau : interfaces, migration, vérifications, plan d'adressage, config
  ui/                   appli, barre d'outils, recherche, import, versions
tests/                  vitest (+ fake-indexeddb)
e2e/                    essais Chrome (Playwright)
```

## Version bureau portable (Trame.exe)

`src-tauri/` : la même appli dans une fenêtre Tauri 2 (Rust), en **un seul `Trame.exe`** à poser sur une clé USB.
Tout est rangé à côté de l'exe : `Coffre/` (le coffre chiffré, même format que la synchro par dossier) et
`Trame-donnees/` (copie de travail du navigateur intégré WebView2). Rien n'est écrit sur le PC ; si le dossier
de l'exe n'est pas modifiable, repli sur `%LOCALAPPDATA%\Trame`. Les chemins de dossiers choisis sont rangés
relatifs à la clé (`@cle/…`, `@lecteur/…`) pour survivre au changement de lettre de lecteur.
Le relais (WebDAV vers le NAS, capture de pages web) est dans l'exe (`src-tauri/src/relais.rs`) : les appels
`__trame/…` de la page y sont détournés (`src/platform/relay.ts`), sans port ouvert ni Node.

```bash
npm run tauri dev    # fenêtre de développement
npm run bureau       # Trame.exe (src-tauri/target/release)
cd src-tauri && cargo test
```

L'exe Windows est fabriqué par GitHub Actions (`.github/workflows/bureau.yml`). **Publier une version** : dans une PR, `node scripts/version.mjs X.Y.Z` (écrit la version dans `package.json`, `package-lock.json`, `src-tauri/Cargo.toml` et `Cargo.lock` : la CI refuse des versions qui ne concordent pas), compléter `CHANGELOG.md`, puis fusionner dans `main` : la version `vX.Y.Z` est créée avec `Trame-setup.exe` et `Trame-windows.zip`, et les Trame.exe déjà installés la proposent. Pousser un tag ne publie rien : seule la fusion dans `main` publie.
