# Trame Partage : point de rendez-vous

Petit Worker Cloudflare (offre gratuite) qui met en relation la page d'un lien de partage et l'appareil de
l'auteur (Trame.exe, ou un onglet Trame ouvert), pour qu'ils se connectent **en direct** (WebRTC).

- Il ne relaie que les messages de connexion (SDP) : jamais le contenu des notes, qui passe en direct, chiffré.
- Il ne stocke rien, sauf l'adresse de notification d'un lecteur qui a cliqué « Prévenez-moi » (effacée dès
  que l'auteur se reconnecte, ou au bout de 7 jours), la moitié de clé de chaque lien (32 octets sans contenu,
  effacée à la révocation ou à l'échéance : le lien devient illisible, version allégée comprise), le numéro des liens révoqués (jusqu'à leur échéance, pour
  qu'aucun appareil de l'auteur resté verrouillé ne les serve encore) et, quelques minutes, les preuves de travail
  déjà utilisées (anti-rejeu).
- Plusieurs appareils de l'auteur en ligne : il attend un court instant leurs réponses et garde la version la plus récente.
- Anti-abus : un lecteur doit fournir une preuve de travail (≈ 2 s de calcul) ; un appareil de l'auteur prouve
  qu'il connaît le secret d'hôte de son coffre.

## Mise en ligne

Avec le wrangler figé du dépôt (pas « npx wrangler », qui prendrait la dernière version) :

```
(cd tools/deploy && npm ci)
cd rdv
../tools/deploy/node_modules/.bin/wrangler deploy
../tools/deploy/node_modules/.bin/wrangler secret put VAPID_PUBLIC        # clé publique VAPID (base64url, 65 octets)
../tools/deploy/node_modules/.bin/wrangler secret put VAPID_PRIVATE_JWK   # clé privée VAPID (JWK)
```

Ordre de mise en ligne (0.3.8) : déployer le point de rendez-vous AVANT de publier l'appli. Une Trame 0.3.7
marche avec le rendez-vous 0.3.8 (le champ `near` en plus est ignoré) ; l'inverse aussi, mais sans `near`
l'appli 0.3.8 cache toujours ses adresses locales, même à un lecteur de la même maison.

Protection du quota (audit 0.3.8) : les limites par adresse tournent DANS le Worker ; elles ne l'empêchent pas
d'être appelé. Pour qu'une seule machine ne puisse pas vider les 100 000 demandes/jour du compte : servir le
rendez-vous depuis un domaine à soi (`workers_dev = false` + route) avec une règle de limitation du pare-feu
Cloudflare devant, ou passer à Workers Paid.

Clés VAPID : `node scripts/vapid.mjs`. La clé publique va aussi dans la variable de fabrication `VITE_VAPID_PUBLIC`,
l'adresse du Worker dans `VITE_RDV_URL` (ex. `wss://trame-rdv.<compte>.workers.dev`).

## Limites de débit (0.3.8)

`wrangler.toml` déclare deux limites Cloudflare (`LIM_LECTEUR` 60/min, `LIM_HOTE` 10/min, par adresse IP) et
un objet `Compteur` (plafond de 500 connexions de lecteurs par adresse et par jour, compté par paquets de 25, migration `v2`). Sans elles, le Worker
garde une limite en mémoire par instance (moins sûre). Chiffres dans `src/limit.ts`.

## Suivi du déploiement (0.3.8)

Compteurs anonymes (rien que des nombres : liens créés, ouvertures, versions complètes, révocations, blocages,
demandes) écrits par paquets dans Analytics Engine (jeu `trame_suivi`, gardé 3 mois). Aucune adresse IP, aucun
identifiant, et AUCUNE page ni point d'accès public : on les lit avec l'API SQL du compte Cloudflare
(`POST /accounts/<compte>/analytics_engine/sql`), par exemple :

```sql
SELECT toDate(timestamp) AS jour, SUM(_sample_interval * double5) AS liens_crees, SUM(_sample_interval * double6) AS ouvertures,
  SUM(_sample_interval * double7) AS completes, SUM(_sample_interval * double10) AS revocations,
  SUM(_sample_interval * double13) AS bloques_minute, SUM(_sample_interval * double14) AS bloques_jour,
  SUM(_sample_interval * double1) AS req_worker, SUM(_sample_interval * (double2 + double3 / 20 + double4)) AS req_objets
FROM trame_suivi WHERE timestamp > NOW() - INTERVAL '14' DAY GROUP BY jour ORDER BY jour
```

Ordre des colonnes : `ORDER` dans `src/stats.ts` (ne jamais le réordonner).
