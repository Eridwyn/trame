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

```
cd rdv
npx wrangler deploy
npx wrangler secret put VAPID_PUBLIC        # clé publique VAPID (base64url, 65 octets)
npx wrangler secret put VAPID_PRIVATE_JWK   # clé privée VAPID (JWK)
```

Clés VAPID : `node scripts/vapid.mjs`. La clé publique va aussi dans la variable de fabrication `VITE_VAPID_PUBLIC`,
l'adresse du Worker dans `VITE_RDV_URL` (ex. `wss://trame-rdv.<compte>.workers.dev`).

## Limites de débit (0.3.8)

`wrangler.toml` déclare deux limites Cloudflare (`LIM_LECTEUR` 60/min, `LIM_HOTE` 10/min, par adresse IP) et
un objet `Compteur` (plafond de 500 connexions par adresse et par jour, migration `v2`). Sans elles, le Worker
garde une limite en mémoire par instance (moins sûre). Chiffres dans `src/limit.ts`.

## Suivi du déploiement (0.3.8)

Objet `Suivi` (migration `v3`) : une entrée par jour, rien que des nombres (liens créés, ouvertures, versions
complètes servies, révocations, blocages, demandes estimées). Aucune adresse IP ni identifiant.
Page privée : `https://<rdv>/suivi?cle=<SUIVI_CLE>` (secret `SUIVI_CLE`). Facultatif : secret `CF_STATS_TOKEN`
(jeton Cloudflare en lecture seule : Account Analytics + Zone Analytics) avec les variables `CF_ACCOUNT` et
`CF_ZONE` pour les chiffres officiels du compte entier et les pages vues de trame.markcha.fr.
