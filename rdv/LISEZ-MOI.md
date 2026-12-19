# Trame Partage : point de rendez-vous

Petit Worker Cloudflare (offre gratuite) qui met en relation la page d'un lien de partage et l'appareil de
l'auteur (Trame.exe, ou un onglet Trame ouvert), pour qu'ils se connectent **en direct** (WebRTC).

- Il ne relaie que les messages de connexion (SDP) : jamais le contenu des notes, qui passe en direct, chiffré.
- Il ne stocke rien, sauf l'adresse de notification d'un lecteur qui a demandé à être prévenu (« Me prévenir ») (effacée dès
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
npx tsc -p rdv                                                             # types (comme la CI)
cd rdv
../tools/deploy/node_modules/.bin/wrangler deploy --dry-run --outdir /tmp/rdv   # sans rien envoyer : vérifier les 5 bindings
../tools/deploy/node_modules/.bin/wrangler deploy
# premier déploiement, ou changement de clé seulement (les secrets restent d'un déploiement à l'autre) :
../tools/deploy/node_modules/.bin/wrangler secret put VAPID_PUBLIC        # clé publique VAPID (base64url, 65 octets)
../tools/deploy/node_modules/.bin/wrangler secret put VAPID_PRIVATE_JWK   # clé privée VAPID (JWK)
```

La CI (`.github/workflows/tests.yml`, étape « Point de rendez-vous ») fait déjà le `tsc` et le `--dry-run` à chaque
essai, et échoue s'il manque un des 5 bindings.

**Contrôle après déploiement** (tableau de bord Cloudflare › Workers › `trame-rdv` › Paramètres › Liaisons, ou la
fin de la sortie de `wrangler deploy`) : les 5 bindings doivent y être :

| Binding | Type | Sans lui |
|---|---|---|
| `SALON` (`Salon`) | Durable Object | rien ne marche |
| `COMPTEUR` (`Compteur`) | Durable Object | pas de plafond par jour (500 connexions de lecteur par adresse) |
| `SUIVI` (`trame_suivi`) | Analytics Engine | pas de suivi |
| `LIM_LECTEUR` (60 / 60 s) | Rate Limit | limite par minute en mémoire seulement (moins sûre) |
| `LIM_HOTE` (10 / 60 s) | Rate Limit | idem pour les appareils de l'auteur |

Plus les deux secrets `VAPID_PUBLIC` et `VAPID_PRIVATE_JWK` (sans eux, « Me prévenir » ne marche pas). Le Worker
0.3.7 n'avait que `SALON` et les secrets : un binding absent après un déploiement ne se voit nulle part ailleurs.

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

**Ces chiffres de demandes sont des minima.** Les compteurs `req_*` (et les refus pour limite, `limite_*`) sont
groupés en mémoire et envoyés au plus une fois par minute : ce qui reste en attente quand un salon s'endort ou
qu'une instance du Worker s'arrête est perdu. `req_worker` et `req_objets` ci-dessus sont donc en dessous de la
réalité. Pour décider de passer à l'offre payante, ce sont les chiffres officiels du compte qui font foi : API
GraphQL de Cloudflare, `workersInvocationsAdaptive` (Worker) et `durableObjectsInvocationsAdaptiveGroups`
(Durable Objects). Les événements (liens créés, ouvertures, versions complètes, révocations…) partent tout de
suite, eux : ils sont justes.

**Ping des appareils de l'auteur** (toutes les 50 s, `src/share/p2p/host.ts`) : répondu automatiquement sans
réveiller le salon, donc absent du suivi. Cloudflare ne le facture pas en durée, mais sa documentation ne dit pas
clairement s'il compte dans les demandes Durable Objects (20 messages = 1 demande). S'il compte : environ 86
demandes par jour et par appareil allumé 24 h sur 24 (≈ 1 150 appareils pour atteindre les 100 000 par jour). À
vérifier une fois en ligne : comparer `durableObjectsInvocationsAdaptiveGroups` à `req_salon + msg_salon / 20` ;
si l'écart est grand, passer le ping à 90 s (Cloudflare coupe une WebSocket muette vers 100 s, `HOST_STALE` vaut
130 s).
