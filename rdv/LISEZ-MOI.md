# Trame Partage : point de rendez-vous

Petit Worker Cloudflare (offre gratuite) qui met en relation la page d'un lien de partage et l'appareil de
l'auteur (Trame.exe, ou un onglet Trame ouvert), pour qu'ils se connectent **en direct** (WebRTC).

- Il ne relaie que les messages de connexion (SDP) : jamais le contenu des notes, qui passe en direct, chiffré.
- Il ne stocke rien, sauf l'adresse de notification d'un lecteur qui a cliqué « Prévenez-moi » : effacée dès
  que l'auteur se reconnecte (le lecteur est prévenu), ou au bout de 7 jours.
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
