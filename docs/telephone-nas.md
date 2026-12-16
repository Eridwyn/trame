# Trame sur téléphone avec ton NAS Synology

Sur ton PC, Trame passe par son petit serveur local pour parler au NAS. Sur un téléphone, ce serveur n'existe pas. Le navigateur du téléphone parle donc directement au NAS, et il exige que le NAS l'autorise (règle « CORS »). Le serveur WebDAV de Synology ne sait pas donner cette autorisation.

La solution : un **petit relais Trame**, installé sur le NAS, devant le WebDAV. Il autorise uniquement l'adresse de Trame en ligne et transmet le reste tel quel. Tes notes arrivent déjà chiffrées, et le relais ne garde rien.

Compte environ 20 minutes, une seule fois.

## 1. WebDAV (déjà fait pour le PC)

Dans **Centre de paquets**, ouvre **WebDAV Server** et coche **Activer HTTP** (port 5005). Le relais l'utilisera à l'intérieur du NAS, donc ce port n'a pas besoin d'être ouvert vers Internet.

## 2. Installer Node.js sur le NAS

Dans **Centre de paquets**, cherche **Node.js** et installe la version la plus récente proposée (v20 ou plus).

## 3. Déposer le relais

1. Dans **File Station**, crée un dossier, par exemple `home/trame-relais`.
2. Copies-y le fichier `relais-nas.mjs`, qui se trouve dans le dossier « Pour le NAS » de l'aperçu.

## 4. Le lancer au démarrage du NAS

1. Ouvre **Panneau de configuration → Planificateur de tâches → Créer → Tâche déclenchée → Script défini par l'utilisateur**.
2. Onglet **Général** : nom `Relais Trame`, utilisateur **ton compte** (pas root), événement **Démarrage**.
3. Onglet **Paramètres de tâche**, dans « Script défini par l'utilisateur », mets ceci (remplace l'adresse de Trame et le chemin du dossier si besoin) :

```sh
export TRAME_ORIGINS=https://trame.markcha.fr
export TRAME_DAV=http://127.0.0.1:5005
export PORT=5317
NODE=$(command -v node || ls /var/packages/Node.js_v*/target/usr/local/bin/node | tail -1)
$NODE /volume1/homes/TON_COMPTE/trame-relais/relais-nas.mjs
```

4. Valide, puis sélectionne la tâche et clique sur **Exécuter** pour la lancer tout de suite.

`TRAME_ORIGINS` est la liste des adresses de Trame autorisées, séparées par des virgules. Une page d'un autre site est refusée.

## 5. L'ouvrir depuis l'extérieur en HTTPS

Ton téléphone ouvre Trame en `https://`, donc le NAS doit aussi répondre en `https://`.

1. **Adresse fixe** : **Panneau de configuration → Accès externe → DDNS → Ajouter**, fournisseur Synology, par exemple `eridwyn.synology.me`.
2. **Certificat** : **Panneau de configuration → Sécurité → Certificat → Ajouter → Let's Encrypt**, pour cette adresse.
3. **Proxy inversé** : **Panneau de configuration → Portail de connexion → Avancé → Proxy inversé → Créer**.
   - Source : HTTPS, nom d'hôte `eridwyn.synology.me`, port **5318**.
   - Destination : HTTP, `localhost`, port **5317**.
4. **Box internet** : redirige le port TCP **5318** vers l'adresse locale du NAS.
5. Dans **Sécurité → Certificat → Paramètres**, choisis le certificat Let's Encrypt pour ce proxy inversé.

## 6. Dans Trame, sur le téléphone

1. Ouvre `https://trame.markcha.fr/app/`.
2. À l'écran du coffre, choisis **J'ai déjà un coffre → Sur le NAS**.
3. Adresse : `https://eridwyn.synology.me:5318/home/Trame`. C'est le même dossier que sur le PC, précédé de l'adresse du relais.
4. Saisis ton identifiant DSM et son mot de passe, puis le mot de passe du coffre.

Pour l'installer comme une appli : menu du navigateur → **Ajouter à l'écran d'accueil**.

## Sécurité

- Le relais ne voit que des fichiers chiffrés. Ton mot de passe de coffre ne quitte jamais le téléphone.
- Le mot de passe DSM passe dans le relais, mais protégé par HTTPS.
- Conseil : crée un compte DSM dédié à Trame, qui n'a accès qu'au dossier du coffre, et active **Sécurité → Protection → Blocage automatique**.

## Si ça ne marche pas

| Message dans Trame | Cause probable |
|---|---|
| « NAS injoignable, ou il refuse les appels de Trame » | Le relais ne tourne pas, le port 5318 n'est pas redirigé, ou l'adresse de Trame manque dans `TRAME_ORIGINS`. |
| « Adresse du NAS en http:// » | Mets l'adresse en `https://` (étape 5). |
| « Identifiant ou mot de passe du NAS refusé » | Identifiant DSM, ou droits du compte sur le dossier. |

Pour vérifier que le relais tourne : sur le PC, ouvre `https://eridwyn.synology.me:5318/home/` dans le navigateur. Une demande d'identifiant, ou une page vide, veut dire que le relais répond.
