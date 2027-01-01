# Journal des changements

Format inspiré de [Keep a Changelog](https://keepachangelog.com/fr/1.1.0/) ; numéros de version selon `package.json`.

## 0.4.0

### En bref

- **Le fil : tu changes une adresse, Trame retrouve les notes qui portent l'ancienne.** L'adresse d'un serveur a changé ? Trame te montre tous les endroits où l'ancienne est encore écrite : notes, tableaux, commandes et schémas. Tu coches ceux à corriger, et tout s'annule d'un coup. Il suit aussi un nom de machine ou un prix.
- **Un tableau qui se règle par ses titres.** Écris « Prix », « Date », « État » ou « Adresse IP » en haut d'une colonne : totaux, dates, pastilles et icônes arrivent tout seuls. Tes anciens tableaux ne changent pas : tu choisis pour chacun, avec ⋯.
- **Range tes notes par projet.** Un client, une formation, un chantier : clic droit sur un dossier (appui long au téléphone), « En faire un projet ». Trame reconnaît ensuite les notes qui parlent de ses machines et de ses adresses, sans IA, et rien ne bouge sans ton accord.
- **La barre d'écriture vient à toi**, au-dessus du texte sélectionné ou sous le pouce. Tu préfères tous les boutons en haut ? Réglages, Apparence, « Barre d'écriture » : Complète.
- **Tu peux flouter un mot de passe ou une donnée confidentielle.** Mets d'abord à jour tous tes appareils : un seul resté en 0.3 la montre en clair, et peut la laisser passer dans un lien « toujours à jour ».

### Détails

- **Trie tes anciennes notes d'un coup** : Ctrl+K, puis tape /trier. Tu coches, et chaque rangement s'annule pendant 7 jours.
- **Un réseau déménage ? Ses machines suivent.** Change une adresse, choisis « Tout le réseau » : chacune garde la fin de la sienne, dans tes notes et tes schémas.
- **Trier, filtrer, déplacer, continuer une suite**, et coller depuis Excel ou une console. Entrée passe à la case du dessous, Maj+Entrée va à la ligne.
- Une colonne mal devinée revient en texte d'un clic. Tape / dans la note pour insérer.
- **Le même tableau en fiches, par état, en calendrier ou en graphique**, d'un clic, seulement quand il s'y prête.
- **Un tableau d'équipements devient un schéma, et inversement**, avec la configuration du switch. Adresse en double ou port pris deux fois : Trame le signale et propose la correction.
- **Range tes notes rapides en tableau** : une machine par ligne, dans le désordre. Dans 🧰 Outils réseau.
- **Floute tes données confidentielles** : un mot de passe, une colonne, un coin de capture, un équipement de schéma. L'œil barré, ou Ctrl+Maj+X. Un clic les montre quelques secondes.
- **Ce qui est flouté ne sort pas** : PDF, lien, page web ou demande à l'IA, la donnée est retirée, dès que tous tes appareils sont en 0.4.
- **Des icônes brodées**, chacune avec sa forme et sa couleur, cousues point par point.
- **Moins de cadres** : un contour reste seulement là où il sert.
- Pas de projet ? Trame reste rangée comme avant.
- La page d'un projet réunit ses schémas, ce qui reste à faire, ses tableaux et ses notes, et dit à quoi Trame le reconnaît.
- Dans la note, clique sur une machine d'un schéma : son adresse se change dans sa fiche, sans ouvrir l'outil.
- Hors d'un tableau, le fil n'ouvre rien tout seul : une petite étiquette « Changer aussi ailleurs » apparaît sous la valeur, quand tu t'arrêtes d'écrire.
- Si la nouvelle adresse est déjà celle d'une autre machine, le fil ne propose rien : ta phrase parle simplement d'elle.
- Un réseau change de taille, comme /24 vers /25 ? Les masques suivent sans déplacer personne, et Trame signale les machines qui n'y tiennent plus.
- Une donnée floutée qui porte l'ancienne valeur est signalée sans être montrée, et décochée. Coche-la : elle change et reste floutée. Avec « Redemander avant de montrer », Trame vérifie d'abord que c'est toi.
- Le fil reste dans le projet de ta note et dans ceux que tu lui lies. Ailleurs, il te dit ce qu'il a vu, sans y toucher, et te propose de lier l'autre projet.
- Pas encore de projet ? Le fil cherche dans tout ton carnet, écrit le dossier à côté de chaque note, et laisse décoché ce qui vient d'un autre dossier : la même adresse existe souvent chez deux clients.
- Une machine du même nom, avec une autre adresse, chez un projet lié : le fil la décoche.
- Les projets suivent ton coffre sur tous tes appareils, même si un dossier est renommé depuis un appareil resté en 0.3.
- Une note montrée par un lien « toujours à jour » garde son titre quand tu la ranges.
- « Ranger mes notes » avec l'IA laisse les projets comme ils sont.
- **Le même texte changé sur deux appareils ?** Le plus récent reste, et Trame te prévient là où ton texte a été remplacé. Un bouton montre les deux versions, et tu peux reprendre la tienne.
- Un schéma changé sur un autre appareil pendant que tu le modifies : Trame garde le tien, te le dit, et range l'autre dans 🕘 Versions.
- Une mise à jour prête alors que Trame est encore verrouillée est proposée dès que tu l'ouvres.
- Ouvre un panneau : le fil quitte les autres icônes pour venir broder la sienne, puis repart quand tu le fermes.
- Un tableau peut aussi devenir un organigramme. Tire une carte d'un état ou d'un jour à l'autre : la case du tableau change. Tire une machine dans un autre VLAN du schéma : son VLAN et son adresse changent aussi.
- Deux colonnes de nombres se croisent, comme le prix et la luminosité : Trame montre qui est dépassé et où est le meilleur rapport.
- La valeur suivante s'affiche en gris dans une case vide d'un tableau de réseau : Tab l'écrit, ou un deuxième toucher au téléphone.
- Tirer le coin d'une case continue une suite d'adresses, de noms, de ports, de VLAN ou de dates.
- « Texte en tableau » s'ouvre aussi avec Ctrl+P sur le texte choisi.
- Une colonne « Mot de passe » se floute toute seule. Dans un schéma, cache un nom, des adresses ou une remarque, ou trace un rectangle sur un dessin ; le tableau d'adressage suit, et un œil en haut de l'outil te montre tout.
- La donnée floutée est aussi retirée d'une image de schéma, d'un fichier draw.io et d'un dossier technique.
- Coffre et sécurité, « Redemander avant de montrer » : Trame redemande ton mot de passe, ton PIN ou ton empreinte avant de montrer une donnée floutée.
- Au téléphone, ＋ ouvre tout le reste de la barre, avec les noms.
- Ton appareil demande plus de contraste ? Les contours reviennent.
- Les encadrés portent leur icône, dans la note, au PDF et dans les pages partagées. Celui qui commence déjà par un emoji garde le tien, sans doublon.
- Le menu / ne s'ouvre ni dans le code ni sur un chemin comme /etc, et Entrée ne choisit rien tant qu'aucune lettre n'est tapée.
- Barre légère : Échap la ferme, Alt+F10 y place le clavier. La commande /barre passe de l'une à l'autre.
- Si ton appareil demande moins d'animations, les icônes ne bougent pas.
- Tirer un trait entre deux colonnes ne bouge plus les autres, et la dernière colonne se règle aussi.
- ▦ propose la taille du tableau.
- Au téléphone, tirer vers le bas le coin d'une case remplit les cases vides, et le menu d'un titre propose « Remplir en dessous ».
- Une case colorée copiée puis collée ne surligne plus son texte.
- Dans un long tableau qui tient en largeur, les titres restent en haut de l'écran ; ils reviennent aussi en haut de chaque page du PDF. Dans un tableau plus large que l'écran, c'est la première colonne qui reste visible.
- Les lignes cachées par un filtre ne partent ni au PDF ni dans une page partagée.
- Une note faite avec ces tableaux s'ouvre et s'enregistre sur un appareil resté en 0.3.21 sans rien perdre.
- Une donnée floutée n'apparaît ni dans la recherche, ni dans les extraits, et le fil la cache. Copiée ailleurs, elle est remplacée par une barre ; recollée dans Trame, elle revient.
- Un appareil resté en 0.3 montre les données floutées en clair, et refait lui-même tes liens « toujours à jour » : une colonne ou un coin d'image flouté peut y apparaître. Mets-le à jour avant de flouter. Une note où du texte est flouté y reste en lecture seule.
- Schéma : autour d'un switch très chargé, les câbles qui se recouvraient passent maintenant côte à côte.
- Guides de l'aide : celui des modèles de notes ne revient plus parfois à la première étape au moment de choisir le modèle.

## 0.3.23

### En bref

- **Deux appareils qui envoient la même note au même moment ne perdent plus de texte.** Avant, le texte de l'un pouvait disparaître sans laisser de trace. Maintenant, le plus récent reste dans la note, l'autre est dans ses versions, et Trame te le dit.

### Détails

- Juste avant de remplacer ou de supprimer une note sur ton stockage, Trame vérifie qu'un autre appareil ne vient pas de la changer.
- Mets à jour tous tes appareils : la protection est complète quand ils l'ont tous.

## 0.3.22

### En bref

- **Change un titre sur le PC pendant que tu écris sur le téléphone : la note garde les deux.** Avant, seul le changement le plus récent restait affiché, et l'autre partait dans les versions de la note.
- **Tes réglages aussi** : deux cases d'une même ligne de mémo, un modèle de commande, un port, tes modules, le graphe. Changés sur deux appareils, ils restent tous les deux.

### Détails

- Une note a perdu un texte de cette façon ? Il est dans ses versions, sous le nom « Conflit de synchro ».
- Le même titre, ou le même texte, changé des deux côtés : le plus récent reste, l'autre va dans les versions, comme avant.
- Un titre qui arrive d'un autre appareil pendant que tu tapes le texte n'est plus remplacé par l'ancien.
- Une synchro arrêtée puis reprise dans le même dossier se souvient de ce qui avait déjà été synchronisé.
- Une icône ou un schéma retiré de ta bibliothèque ne revient plus d'un autre appareil.
- Mets à jour tous tes appareils : un appareil resté en 0.3.21 suit encore l'ancienne règle.
- Mises à jour de sécurité des composants de Trame.

## 0.3.21

### En bref

- **Ajoute tes propres ports** dans 🧰 Outils réseau, onglet Ports : numéro ou plage, protocole, service et usage. Ils se mêlent à la liste, se filtrent et s'insèrent dans la note avec les autres, et suivent ton coffre sur tous tes appareils.
- **Un port en deux secondes** : Ctrl+K, puis « 3389 » ou « rdp », et la réponse est là. Tes propres ports aussi.
- **Tes propres tableaux mémo** : VLAN, codes d'erreur, adresses habituelles. Nouvel onglet Mémos dans 🧰 Outils réseau, à remplir à la main ou en collant un tableau d'Excel, et à insérer dans une note.
- **Une note abîmée sur un appareil ne remplace plus la bonne** qui est sur ton stockage. Trame va la rechercher, la remet en place et te le dit.
- **Calcul IPv6** dans 🧰 Outils réseau : forme abrégée ou développée, préfixe, type d'adresse, et découpage en /64. Ctrl+K le comprend aussi.
- **Plus d'adresse en bas des PDF** : seulement le numéro de page.

### Détails

- Tant qu'une note illisible n'a pas été retrouvée, la synchro ne supprime plus aucune image du stockage, et le reste des notes continue de se synchroniser.
- Assistant : « Insérer après » sur une sélection ne recopie plus une deuxième fois les images ou les schémas que la réponse avait oubliés.
- Schéma : « Tout corriger » remet aussi le masque d'un portable relié en Wi-Fi, même hors de tout cadre.
- Schéma : sur un switch très chargé, les noms de ports ne se chevauchent plus, et moins de câbles passent l'un sur l'autre.
- Lien Drive « toujours à jour » : quand toutes ses notes sont à la corbeille, il ne montre plus leur contenu. Restaure une note et elle y revient.
- Mises à jour de sécurité et d'entretien des composants de Trame.

## 0.3.20

### En bref

- **« Changer toutes les clés » ne peut plus perdre une note.** Une note écrite pendant ce temps, dans une autre fenêtre ou avec un raccourci, est enregistrée avec les nouvelles clés. Avant, elle pouvait empêcher Trame de s'ouvrir.
- **Une note illisible ne bloque plus tout le coffre** : les autres s'ouvrent, et un bandeau te dit quoi faire.
- **« Ranger » ne pose plus un cadre de VLAN sur des machines qui n'en font pas partie**, quand le schéma a un switch de chaque côté.

### Détails

- Rejoindre un coffre sur un autre appareil profite de la même protection que le changement des clés.
- Une sauvegarde restaurée remplace une note abîmée.
- Le switch de stockage d'un cluster ne prend plus le VLAN des serveurs, ni dans sa configuration, ni dans la couleur de ses câbles.
- Un portable relié à une borne qui diffuse plusieurs réseaux Wi-Fi n'est plus signalé à tort : son adresse dit lequel il a choisi.
- Des clics répétés sur « Page web » ne téléchargent plus la même page plusieurs fois.
- Sur un schéma très rempli, un câble ne passe plus sur la carte d'un autre équipement.
- L'assistant, le partage, la barre d'outils, les réglages d'apparence et la synchro ont été remis en ordre à l'intérieur, sans rien changer à leur fonctionnement.

## 0.3.19

### En bref

- **Le DNS se voit tout de suite** sur une machine ou un routeur à plusieurs cartes : il est sous la passerelle, plus derrière « … ».
- **« Ranger » comprend deux réseaux** : quand les mêmes machines ont une carte sur chacun de deux switchs, il met un switch de chaque côté, ces machines au milieu, et plus aucun câble ne se croise.
- **Tes cadres et tes textes suivent** : un cadre dessiné à la main entoure toujours les mêmes machines après un rangement, et un texte libre garde sa place autour du schéma.
- **Un ancien schéma garde sa disposition** en passant au nouveau style, au lieu d'être tout redistribué.
- **Le secours entre deux routeurs joue aussi quand un lien tombe** : R1 suit son lien vers Internet et passe la main à R2 s'il est coupé. « Et si je coupe ? » en tient compte, et dit pourquoi quand le secours ne joue pas.
- **Les câbles partent du bon côté** entre des équipements posés à la main.

### Détails

- Une machine à plusieurs cartes sans nom montre chaque adresse au bout de son câble.
- Un switch dont des câbles n'ont pas de port propose de les numéroter d'un clic.
- « Ranger au fur et à mesure » se décoche quand un ancien schéma garde sa disposition. « Ranger » reste là pour la refaire.
- Le lien suivi se choisit dans les réglages de l'interface, ou s'écrit au clavier (« hsrp 192.168.10.254 prio 110 suivi Gi0/0 »). Il est dans la configuration Cisco, en HSRP comme en VRRP, et se relit quand tu la colles. « Vérifier » signale une priorité qui ne baisse pas assez.
- Une adresse partagée, une passerelle ou un DNS écrit avec son masque (« 192.168.100.254/24 ») est compris, aussi dans un schéma déjà enregistré. Avant, il était ignoré sans rien dire.
- Trame ne propose plus l'adresse propre d'un routeur comme passerelle quand il en partage une avec un autre. Si un routeur porte lui-même l'adresse partagée, un bouton lui en donne une autre.
- Une adresse partagée, une priorité, un groupe ou un VLAN qui ne se lit pas est signalé dans « Vérifier ».
- L'aide montre l'outil schéma tel qu'il est, avec des films et des images refaits.

## 0.3.18

### En bref

- **Tout un réseau s'écrit au clavier** : adresses, passerelle, DNS, DHCP, ports, VLAN, routes, passerelle de secours, Wi-Fi. Et par plages : « PC-10..15 192.168.10.10..15/24 > SW1 Fa0/5..10 vlan 10 » pose six postes d'un coup, chacun sur son port.
- **L'aide est à côté du texte** : cinq règles, des exemples qu'un clic ajoute, cinq réseaux tout prêts, et des mots proposés pendant que tu écris. Une ligne pas comprise est montrée avec la bonne écriture. Tes commentaires restent.
- **La carte réseau d'un PC est là dès le départ**, avec son adresse, son DNS et « Adresse donnée par le DHCP ». Un routeur a ses routes, une borne a ses réseaux Wi-Fi.
- **« A joint B ? » suit les routes entre plusieurs routeurs**, comprend le DHCP, les passerelles de secours (HSRP, VRRP), le VLAN natif et les ports éteints.
- **La configuration Cisco est plus complète** : noms des VLAN, liens réunis (LACP), routage d'un switch de niveau 3, VLAN voix et natif, HSRP et VRRP, routes, réseaux Wi-Fi.
- **Colle un « ipconfig /all »** : le PC apparaît avec ses cartes, ou se met à jour s'il existe déjà.
- **L'empreinte marche avec Bitwarden sur Android** (« Coffre et sécurité »).
- **Rien de ce que tu tapes ne se perd** : une remarque ou une ligne en cours de frappe est gardée au verrouillage, à la fermeture et dans la copie de secours, et « Annuler » ne retire plus que ce que tu viens d'écrire.

### Détails

- Empreinte : l'activation ne s'arrête plus sur un écran qui demande une clé NFC ou USB. Si le gestionnaire de clés ne répond pas pendant l'activation, Trame propose de réessayer sans créer une deuxième clé. S'il ne convient pas, elle le dit et propose un PIN. Une empreinte ou un Windows Hello déjà activé continue de marcher.
- « Télécharger en PNG », « en SVG » et « Exporter pour draw.io » ne donnaient aucun fichier : c'est réparé.
- Couper puis coller un équipement garde son nom, son adresse et ses câbles.
- Glisser un poste dans un VLAN met aussi le port du switch dans ce VLAN, avec la bonne passerelle.
- « Et si je coupe ? » répond en moins d'une seconde sur 200 postes (il fallait 14 secondes), et « Tout corriger » ne s'arrête plus à 200 corrections.
- Le dossier technique ne coupe plus ses tableaux : ce qui ne tient pas passe à la page suivante. Il montre aussi les points à regarder, les DNS, les adresses MAC, les routes, les réseaux Wi-Fi et le réglage de chaque port.
- Les anciens schémas sont mieux relus : une adresse écrite avec son masque ou « DHCP » est comprise, et leurs câbles et zones comptent dans les contrôles. Leur aspect ne change pas.
- En partageant, le tableau d'adressage de la note perd les mêmes détails que le schéma, et un équipement d'un calque masqué n'est plus cité nulle part.
- « Coller une configuration » annonce tout ce qui change, y compris une description ou une interface disparue, et dit ce que Trame n'a pas repris. Deux équipements dans le même texte ne sont plus mélangés.
- Coller une configuration retrouve un port écrit autrement (« s0/0/0 » et « Serial0/0/0 ») ou sans nom sur le schéma, ne retire plus rien quand le texte n'est qu'un extrait, et dit quand un nom de VLAN n'est pas le même.
- Trame ne dit plus « Tout est bon » quand des postes restent dans l'ancien VLAN après un changement de numéro. Le VLAN oublié sur un port se déduit de celui de la passerelle, et une configuration collée dit quel port est resté dans le VLAN 1.
- Un serveur Proxmox ou Linux au bout d'un trunk est configuré avec le bon VLAN, et Trame signale une borne dont l'adresse n'est pas dans le VLAN natif de son port.
- Au clavier, déplacer un poste sur un autre port vide l'ancien, et renommer un équipement garde ses réglages et ses remarques.
- Le tableau d'adressage reste sous son schéma quand tu en ajoutes un second, tu écris la suite dessous, et il tient dans la largeur de la page au PDF.
- Ce que tu écris après un tableau d'adressage va dessous, et plus dans son titre. Au PDF, une adresse n'est jamais coupée en deux, que la feuille soit en hauteur ou en largeur, et tes propres tableaux gardent leur taille quand ils tiennent.
- « Tout corriger » suit un changement d'adressage jusqu'au bout : le DNS des postes, le Wi-Fi des bornes, le VLAN voix et la passerelle de secours. Il laisse isolé un réseau de stockage qui l'est exprès.
- « A joint Internet ? » dit non quand il manque la route de retour derrière un switch de niveau 3, et Trame signale un VLAN natif mal réglé.
- La configuration d'un Proxmox à plusieurs cartes donne à chaque pont la sienne, réunit les liens (LACP) et met l'adresse dans le bon VLAN. Pareil pour un Linux et un Windows au bout d'un trunk.
- Les 24 ports d'un petit switch (« GigabitEthernet10 ») sont tous lus quand tu colles sa configuration.
- « Télécharger en SVG » et draw.io n'emportent plus tes remarques, tes commentaires ni les calques masqués.
- Un VLAN sans machine a toujours la place d'écrire son nom et son réseau.
- Quand le même schéma est modifié sur deux appareils, la version remplacée se retrouve dans les versions de la note.
- L'IA sur toute la note rend les schémas rangés dans un bloc dépliant.
- Au téléphone, poser un second doigt pendant un geste ne perd plus rien.
- Les très grands schémas ne sont plus rognés, et les câbles de deux switchs se posent rarement sur la même ligne.
- Les touches 1, 2, 3 et 0 marchent sans Maj sur un clavier français.
- Au clavier, « dhcp » écrit sur un routeur n'efface plus l'adresse de son réseau local, et une ligne recopiée puis corrigée ne vide plus celle d'origine.
- Un exemple ajouté à ton texte ne change plus un équipement du même nom : il en prend un autre, et Trame te le dit.
- Trame signale un câble simple là où il faut un trunk, et fait le nécessaire d'un clic. Une route de retour oubliée se voit aussi quand le VLAN est tout en DHCP.
- « Relier » choisit le port prévu pour l'autre équipement, d'après son adresse ou sa description. La vue « Adresses IP » montre le lien entre un routeur et un switch de niveau 3.
- Un réglage de VLAN sur un agrégat (LACP) vaut pour tous ses câbles, et Trame signale deux câbles d'un même agrégat réglés différemment.
- Changer le numéro d'un VLAN sans machine dessinée (invités, administration) se corrige aussi d'un clic sur le routeur, les trunks et le Wi-Fi.
- Trame signale un port de routeur qui a une adresse mais pas de câble, et un routeur de secours qui ne reçoit pas un VLAN.
- « A joint B ? » comprend les adresses posées sur un agrégat (« Po1.10 », « bond0.30 ») et la carte étiquetée d'un serveur rangé dans une autre zone.
- Un serveur DNS qui change de VLAN garde ses clients : leur réglage suit.
- Un serveur relié à deux switchs par deux agrégats les garde séparés : régler l'un ne touche plus l'autre. Deux agrégats sans numéro vers le même switch donnent un conseil.
- « BOX », « Livebox » ou « Modem » écrits au clavier posent une box, et « BOX dhcp > Internet » ne lui fait plus perdre son adresse locale.
- Trame signale aussi un trunk qui oublie le VLAN d'une carte étiquetée (« vmbr0.50 »), et un second switch de niveau 3 qui ne pourrait pas prendre le relais.
- « fibre » ou « lacp » entre deux switchs garde le trunk, et le port d'une box, d'un routeur ou d'un NAS prend le VLAN de son réseau : la configuration fait ce que dit « A joint B ? ».
- Mettre un port de trunk en « VLAN 10 » se voit tout de suite dans « Vérifier », et le VLAN natif réglé sur un câble vaut aussi pour le routeur.
- Trame signale un routeur sans passerelle derrière une box, un trunk qui oublie le VLAN d'administration ou celui du Wi-Fi, et un câble oublié dans un réseau sans VLAN.
- « type l3 » écrit après les adresses d'un switch les met bien sur ses interfaces de VLAN, et « Relier » ne prend plus un port d'agrégat pour un routeur.
- Une borne à plusieurs Wi-Fi, ou un hyperviseur dont les machines sont dans plusieurs VLAN, demande un trunk : Trame le dit et le fait d'un clic.
- Un FortiGate, un OPNsense ou un MikroTik écrits au clavier ne sont plus pris pour un switch, et la passerelle d'une agence se crée sur le routeur de l'agence.
- Une configuration générée reste un point de départ : relis-la avant de l'envoyer. Le routage dynamique, le NAT, les ACL et le Spanning Tree ne sont ni écrits ni simulés.

## 0.3.17

### En bref

- **Tes schémas, tes dessins et tes photos ne disparaissent plus par mégarde.** Dans certains cas, une image restée sélectionnée était remplacée par la première lettre tapée ou par ce que tu collais. Le texte se met maintenant dessous. Pour l'effacer : sélectionne-la, puis Suppr ou Retour arrière.
- **« Terminer » garde toujours ton dessin**, même avec son tableau d'adressage, et même si la note a changé sur un autre appareil pendant que tu dessinais.
- **Plusieurs photos ajoutées d'un coup restent toutes dans la note**, choisies avec 🖼, glissées ou collées l'une après l'autre. Avant, seule la dernière restait.
- **Une touche d'effacement de trop** à côté d'un dessin, d'un tableau, d'une liste ou d'un bloc dépliant le sélectionne d'abord, avec un cadre bien visible.
- **Quand une synchro met à jour la note ouverte, ton curseur reste où tu écrivais.**

### Détails

- « Terminer » : le dessin reprend sa place ; s'il a été retiré ailleurs entre-temps, il est ajouté à la fin de la note et Trame te le dit. Pareil pour une photo annotée.
- Dessin refermé avec « Terminer » ou « Annuler », ou schéma ouvert avec « Modifier » : tu écris ensuite juste dessous.
- Légende d'une image : Ctrl+A choisit la légende et plus toute la note, Entrée place le curseur sous l'image, et changer de note au clavier ou à la souris ne la copie plus sur l'image de l'autre note.
- Téléphone : « effacer » juste sous un schéma ou une image le sélectionne d'abord, au lieu de le supprimer d'un coup.

## 0.3.16

### En bref

- **Le bouton « Schéma » répond toujours** : depuis le mode Dessin, il fallait passer par « Vérifier » pour y revenir. C'est corrigé, au clic comme au clavier (touche 1).

## 0.3.15

### En bref

- **L'outil schéma est entièrement refait** : trois modes, et chacun ne montre que ses boutons. **Schéma** pour les équipements et les câbles, **Dessin** pour annoter par-dessus, **Vérifier** pour contrôler et simuler. Les équipements sont à gauche, les réglages de ce que tu sélectionnes à droite, et une recherche trouve n'importe quelle action.
- **Des schémas toujours nets** : Trame range au fur et à mesure, trace les câbles à angle droit, place les noms de ports sans qu'ils se chevauchent et colore les câbles par VLAN. Le bouton **Ranger** remet tout au propre, et ce que tu places à la main y reste.
- **Moins de choses à taper** : glisse un équipement dans une zone, il prend une adresse libre et le port du switch suit. Tu peux aussi écrire tout le réseau au clavier (« PC-01..03 > SW1 vlan 10 »), ou coller un « show running-config » pour ajouter un équipement.
- **Trame vérifie et corrige** : chaque erreur vient avec sa correction, en un clic. Demande « A joint B ? » pour suivre le trajet pas à pas, ou « Et si je coupe ? » pour voir qui serait touché par une panne.
- **La fiche d'un équipement au survol**, dans l'outil, dans la note et dans une page partagée. Dans un PDF, c'est un tableau sous le schéma. En partageant, tu choisis ce qui part : ce que tu ne coches pas est absent du fichier, et tes remarques restent chez toi.
- **Sous chaque schéma de tes notes** : montre seulement le câblage, les VLAN ou les adresses, lance une simulation, ou sors un **dossier technique** complet à imprimer.
- **Tes anciens schémas s'ouvrent tels quels** et gardent leur aspect. Un bouton les passe au nouveau style quand tu veux, et Ctrl+Z revient en arrière.

### Détails

- L'adresse d'administration d'un switch (« vlan1 ») n'est plus signalée comme une erreur quand son VLAN n'est pas rempli : Trame le lit dans le nom de l'interface, et fait pareil pour les sous-interfaces d'un routeur (« Gi0/0.10 »).
- Un trait ou une flèche dessinés près d'un équipement le suivent quand il bouge.
- À partir de 30 équipements, Trame range les machines d'un même switch en colonnes, pour que le schéma reste lisible à l'écran et sur une page.
- Au clavier, un switch au nom libre (« COEUR ») est reconnu à ses liaisons.
- L'aide a suivi : les fiches des schémas sont refaites, et cinq sont nouvelles (écrire un réseau au clavier, simuler, dossier technique, fiche au survol, anciens schémas), avec leur film et leur guide.
- Au téléphone, tous les menus de l'outil restent à l'écran.
- La simulation se calcule à partir du schéma seul : elle ne connaît ni les pare-feu et ACL, ni les routes entre plusieurs routeurs, ni le NAT, le DHCP ou le Spanning Tree.
- Une page web, un PDF ou un lien partagé ne contient plus les données modifiables du dessin. Pour envoyer un schéma modifiable, utilise le paquet .trame.
- Un schéma au nouveau style, modifié sur un appareil resté en 0.3.14, reprend l'ancien aspect jusqu'à sa prochaine ouverture ici. Rien n'est perdu.

## 0.3.14

### En bref

- **Une aide, dans Trame et sur le site** : le nouveau bouton **?**, en bas de la liste des notes (ou **⋯ › Aide** au téléphone), répond à « comment faire… ». Écris ce que tu cherches avec tes mots, même avec une faute : 60 fiches courtes, avec un film du geste et des images étape par étape, pour l'ordinateur et pour le téléphone.
- **Trame te guide, bouton par bouton** : « Me guider » éclaire le vrai bouton à toucher, puis le suivant, jusqu'au bout. Tu peux prendre ton temps, te tromper ou t'arrêter et reprendre : le guide sait où tu en es. « Montre-moi » fait le geste à ta place.
- **Une fiche, un lien** : chaque fiche a son adresse sur [trame.markcha.fr/aide](https://trame.markcha.fr/aide), à envoyer à quelqu'un qui cherche. De là, « Me guider dans Trame » ouvre Trame et lance le guide.
- **Les tableaux en couleur se lisent en thème sombre** : le texte d'une case colorée s'adapte à sa couleur.
- **Les commentaires se lisent au téléphone** : touche le passage souligné, la remarque s'affiche.
- **Au téléphone aussi** : l'aperçu d'une ancienne version prend toute la place, et les boutons du menu **Aa** sont assez grands pour le doigt.

### Détails

- L'aide se cherche aussi dans la palette (Ctrl+K) : tape ta question sans « / », les fiches viennent après tes notes. La commande `/aide` ouvre le panneau.
- Les textes et les guides marchent sans connexion. Les images et les films viennent du site : hors ligne, la fiche s'affiche sans eux.
- ☁ › 🧹 Ménage a un nouveau bouton « 🗄 Alléger l'historique, notes lourdes… » : cette fenêtre n'était proposée que quand le stockage était presque plein.
- Au téléphone, « ⚙ Réglages et outils » s'ouvre aussi depuis la liste quand on vient du tableau de bord.
- Au téléphone, la fenêtre « ⚙ Config » d'un dessin garde ses boutons à l'écran.

## 0.3.13

### En bref

- **La sauvegarde ne fait plus attendre dans le vide** : « 💾 Sauvegarder » ouvre tout de suite la fenêtre « Enregistrer sous ». Ensuite, le logo de Trame se tisse à l'écran pendant l'écriture, avec l'avancement et un bouton « Annuler ».
- **Plus légère, même avec un gros coffre** : le fichier s'écrit petit à petit au lieu de passer en entier par la mémoire, ce qui pouvait ralentir Trame ou la faire planter.
- **Restaurer aussi se voit et se fait petit à petit** : même animation, avec l'avancement et un bouton « Arrêter ». Tu peux arrêter puis relancer : Trame finit sans rien mettre en double. Si un morceau du fichier est abîmé, elle restaure tout le reste et te dit ce qui manque.
- **Le PDF, la page web et les liens partagés ressemblent enfin à la note** : les encadrés 💡 ⚠️ ✅ retrouvent leur fond de couleur, leur trait et leurs marges. Reviennent aussi la police choisie pour un passage, les images côte à côte, les légendes, les blocs dépliants avec leur flèche, et les couleurs du surlignage et des tableaux dans le PDF.
- **Trame tient mieux avec un gros coffre** : la synchro, le ménage des vieilles versions et « Changer toutes les clés » demandent beaucoup moins de mémoire.
- **Synchro : moins de fausses alertes.** Trame ne s'arrête plus quand elle range d'anciennes versions ou quand tu supprimes toi-même une note de la corbeille. Elle s'arrête toujours si des notes disparaissent, et dit maintenant ce que sont les fichiers (notes, anciennes versions, images) et quoi vérifier avant d'accepter.

### Détails

- Le fichier ne prend son nom qu'une fois complet et vérifié. Si tu annules ou si l'écriture échoue, rien ne traîne, et une ancienne sauvegarde du même nom reste intacte.
- Trame ne se ferme pas et ne se verrouille pas toute seule pendant une sauvegarde.
- La fenêtre « Enregistrer sous » reste devant Trame.
- Le fond est vraiment flouté derrière l'animation, à la sauvegarde comme à la fermeture.
- La date de la dernière sauvegarde, dans la carte « État », change dès que la sauvegarde est faite.
- Une sauvegarde faite juste après minuit porte la bonne date dans son nom.
- Pendant une restauration, la synchro attend la fin et Trame ne se verrouille pas toute seule. Une sauvegarde sur une clé débranchée ou un fichier abîmé donne un message clair.
- Un import de dossier n'est plus coupé par le verrouillage automatique, et un fichier très particulier ne peut plus bloquer Trame.
- Google Drive : si un fichier de ton coffre a été mis à la corbeille de Drive, Trame le recrée au lieu d'y écrire ta note.
- Trame.exe : cliquer deux fois sur la croix ne coupe plus l'enregistrement en cours, et un dessin lourd a le temps d'être gardé à la fermeture.
- Si un enregistrement échoue sans arrêt au moment de verrouiller, Trame te laisse le choix au lieu de rester sur l'écran d'attente.
- Le panneau ☁ s'ouvre tout de suite, sans attendre le calcul de la place occupée.
- Coller une très grande image demande deux fois moins de mémoire, surtout sur téléphone.
- Une vidéo élargie dans la note prend vraiment la largeur choisie.
- Page web et liens : les images et leurs légendes sont placées comme dans la note, et les pièces jointes et les liens entre notes gardent leur allure.
- PDF : les couleurs de fond (encadrés, surlignage, tableaux…) s'impriment même si « Graphiques d'arrière-plan » est décoché dans la fenêtre d'impression.
- PDF : un encadré n'est plus coupé entre deux pages, sauf s'il est plus haut qu'une page.
- PDF : il reste clair même si l'ordinateur est en thème sombre.
- Un fichier déjà exporté ne change pas : refais l'export pour en profiter.

## 0.3.12

### En bref

- **Une note dans sa propre fenêtre** (Trame.exe) : clic droit sur une note puis « Ouvrir dans une nouvelle fenêtre », ou le bouton **⧉** en haut de la note. Tu peux lire un cours sur un écran et écrire sur l'autre, avec autant de notes ouvertes que tu veux. « ↙ Ramener dans Trame » la remet dans la fenêtre principale.
- **Le sommaire dans la note** : le nouveau bouton **📑** de la barre d'outils (ou « ＋ Dans la note » en haut du panneau Sommaire, ou `/sommaire` dans la palette) pose la liste numérotée de tes titres là où tu écris. Elle se met à jour toute seule, et chaque ligne t'amène au titre. Elle reste cliquable dans le PDF, la page web et les liens partagés.
- **Le code se lit mieux dans le PDF** : les blocs de code s'impriment en foncé sur clair, avec un cadre, au lieu d'un gris presque invisible.

### Détails

- Fenêtres séparées : la note s'ouvre avec sa barre d'outils, sans la liste. Une note n'est ouverte qu'à un endroit : la redemander ramène sa fenêtre devant. Dans la liste, ⧉ signale celles qui ont leur fenêtre.
- Fermer la fenêtre principale laisse les notes détachées ouvertes ; Trame se ferme avec la dernière. Au lancement suivant, seule la fenêtre principale s'ouvre.
- Verrouiller Trame verrouille toutes les fenêtres. Un seul déverrouillage suffit, et chacune revient à sa place.
- Le clic droit sur une note propose aussi d'épingler, de partager et de mettre à la corbeille.
- Sommaire : il prend les titres 1 à 3. Il ne coupe jamais une phrase : il se pose juste après. Clique sur le mot « Sommaire » pour sélectionner le bloc, le glisser ailleurs ou l'enlever avec Suppr. Un clic vers un titre plié déplie sa partie.
- Mets Trame à jour sur tous tes appareils avant d'utiliser le sommaire : une version plus ancienne affiche la note en lecture seule, sans rien perdre.
- PDF d'une note avec un sommaire : chaque titre est suivi de son numéro de page, et les pages sont numérotées. Il est toujours en A4.
- PDF : choisis « Enregistrer au format PDF » dans la fenêtre d'impression. L'imprimante « Microsoft Print to PDF » de Windows, elle, ne garde pas les liens.

## 0.3.11

### En bref

- **Une vraie poubelle rouge** : le bouton pour supprimer la note, en haut à droite de « Partager », est maintenant un bouton rouge « Supprimer » qu'on ne peut pas rater. La note part dans la corbeille et tu peux annuler juste après. Au clavier : **Ctrl+Maj+Suppr** (ou Ctrl+Suppr quand tu n'es pas en train d'écrire), avec une confirmation.
- **Tes commandes, remplies depuis la note** : un bloc de code qui contient des `{variables}` (comme `interface {interface=Gi0/1}`) a un bouton **▶ Générer**. Tu remplis les champs, tu vois la commande complète, et **📋 Copier** la met dans le presse-papiers. Tu choisis ce qui est à remplir, et **{ } Variable** fait d'un texte choisi une variable. **⚡ En commande** garde la note et la commande identiques, et Trame te propose de mettre la note à jour quand la commande change.
- **Trame à tes couleurs, zone par zone** : dans « 🎨 Apparence », choisis le fond des notes, du tableau de bord, de la barre de gauche et de la barre du haut (couleur unie, dégradé, texture ou ta propre image), la couleur et la transparence des cartes du tableau de bord, et la couleur des fenêtres et des menus. Dix nouvelles textures, dessinées par Trame et utilisables hors ligne : grain de papier, papier ancien, lin, ardoise, bois clair, béton, circuit imprimé, topologie réseau, courbes de niveau et nid d'abeille, avec leur intensité et la taille du motif réglables. Chaque zone peut avoir sa couleur de texte, et Trame te prévient si le texte devient peu lisible. Tout s'applique en direct.
- **Mes thèmes** : enregistre ton mélange sous un nom et remets-le en un clic. Un bouton te ramène au thème d'origine.
- **Tableau centré** : nouveau bouton **⇔ Centrer** dans la barre du tableau. Le tableau prend la largeur de son contenu et se place au milieu de la page, dans la note comme dans le PDF et les liens partagés.
- **Changer toutes les clés** : dans « Coffre et sécurité », si ton mot de passe, ta clé de secours ou un appareil ont pu tomber entre de mauvaises mains. Trame fabrique une toute nouvelle clé, rechiffre tout ton coffre avec, le remplace dans ta synchro (Drive, NAS, dossier) et te donne une nouvelle clé de secours.

### Détails

- Changer toutes les clés : Trame synchronise d'abord (sinon des notes écrites sur un autre appareil seraient perdues avec l'ancien coffre). Si la synchro échoue, rien n'est changé. Tu peux garder ton mot de passe ou en choisir un nouveau. Le PIN et l'empreinte de cet appareil sont retirés, à refaire. Tes autres appareils te demandent le mot de passe à leur prochaine synchro ; leurs notes pas encore envoyées sont gardées et ajoutées. Restent lisibles avec l'ancienne clé : les sauvegardes .zip faites avant, et les copies gardées dans la corbeille ou l'historique de Drive ou du NAS.
- Si le remplacement dans la synchro est coupé en route (réseau, PC éteint), Trame le termine à la synchro suivante.
- ▶ Générer : les valeurs tapées sont gardées jusqu'à la fermeture de Trame, d'une commande à l'autre (même nom de variable, même valeur). Entrée copie directement. Par défaut, les accolades des autres outils restent telles quelles : `${HOME}` (shell), `%{REQUEST_FILENAME}` (Apache), `@{…}` (PowerShell), `#{…}` (Ruby) et `{{ … }}` (Ansible, Jinja). Tu peux quand même cocher celles que tu veux remplir.
- Couleurs par zone, images et « Mes thèmes » : réglages propres à chaque appareil, comme le thème. Une image choisie est réduite pour rester légère, avec un voile réglable pour garder le texte lisible. Les textures prennent les couleurs du thème, clair comme sombre. Le PDF et les liens partagés gardent leur fond blanc.
- Couleur du texte : noir et blanc sont proposés, et restent lisibles si le fond change (un texte noir passé en thème sombre s'éclaircit). Une couleur choisie avec « Autre couleur » est gardée dans « Mes couleurs » et se retire d'un clic. Le bouton « Auto » rend la couleur du thème. Curseur posé dans un passage coloré, sans rien sélectionner : tout le passage change de couleur.
- Couleur des liens dans les notes : nouveau réglage dans « 🎨 Apparence », ajusté au besoin pour rester lisible sur un fond clair ou sombre.
- Trame.exe se ferme plus vite : quand rien n'a changé depuis le dernier envoi, elle ne relance pas de synchro. Sinon, ton appli se floute, le logo de Trame se tisse au milieu et une phrase dit ce qu'elle fait (notes enregistrées sur ce PC, puis envoi vers ta synchro). « Fermer sans attendre » laisse partir l'envoi au prochain lancement.
- « À propos » donne le lien vers le site de l'auteur, et un lien pour soutenir Trame (Ko-fi), si tu en as envie. Rien ne s'ouvre jamais tout seul.
- Dans le texte d'une note, Ctrl+Suppr efface toujours le mot suivant : c'est Ctrl+Maj+Suppr qui supprime la note. La liste des raccourcis (F1) le dit, tout en haut, et la palette Ctrl+K le propose aussi (tape « supprimer »).

## 0.3.9

### En bref

- **Le sommaire t'amène au bon titre** : dans une note avec des captures, un clic dans le sommaire pouvait s'arrêter plusieurs écrans trop haut (les images qui se chargeaient en route poussaient le titre). Le titre visé est maintenant suivi jusqu'à ce que la page soit stable, et c'est bien lui qui reste allumé dans le sommaire.
- **Taille et police du texte** : dans « 🎨 Apparence » (tableau de bord, ⚙ ou `/taille` dans Ctrl+K), choisis la taille (petite à très grande) et la police (livre, très lisible, manuscrite, chasse fixe…) de toutes tes notes, sur cet appareil. Pour un seul passage, sélectionne-le puis le nouveau bouton **Aa** de la barre : ça, c'est enregistré dans la note.
- **Plier et déplier, comme dans Notion** : une flèche à gauche de chaque titre cache tout ce qu'il y a dessous jusqu'au titre suivant. Nouveau **bloc dépliant** (bouton ▸ de la barre) : sa première ligne reste visible, le reste se cache. Une image ou un dessin se réduit à une ligne (▴ en haut à droite), et n'est même pas chargé tant qu'il est replié. C'est enregistré dans la note ; le PDF, l'impression et les liens partagés montrent tout.
- **Liens déposés sur ton Drive** : « Toujours à jour » marche enfin, le lien suit tes modifications et se lit même PC éteint. La page a son bouton 📄 PDF quand tu l'autorises. Le mot de passe, qui n'était pas appliqué dans ce mode, n'est plus proposé (refais un lien en direct si tu en veux un). Les liens Drive créés avant restent figés.

### Détails

- Sommaire : un clic sur un titre éloigné saute directement dessus (le défilement doux reste pour les titres proches, et disparaît si Windows demande moins d'animations). Le recalage s'arrête dès que tu fais défiler toi-même. Le titre cliqué clignote bien, et reste allumé même tout en bas de la note, où il ne peut pas monter jusqu'en haut.
- Sommaire : cliquer sur un titre qui est dans une partie pliée la déplie.
- Pliage : si le curseur arrive dans une partie pliée (flèches, recherche, lien), elle se déplie au lieu de laisser écrire à l'aveugle. Ctrl+K propose « Tout replier » et « Tout déplier ». Ctrl+Z annule un pliage.
- Taille d'un passage : Petit, Grand, Très grand, Énorme, relatives au texte autour (elles suivent la taille générale). « Effacer la mise en forme » les retire. La police d'une page web ou d'un Word collés n'entre pas dans la note (seules les polices de Trame sont gardées, par exemple d'une note à l'autre).
- Les polices sont celles déjà présentes sur ton ordinateur ou ton téléphone : rien n'est téléchargé, Trame reste utilisable hors ligne.
- Liens Drive « toujours à jour » : Trame redépose le partage chiffré au même endroit (même lien) quelques secondes après une modification, au plus toutes les 30 s pendant que tu écris, quand elle est ouverte sur un de tes appareils connecté au Drive. La personne qui lit recharge la page pour voir la nouvelle version. « PDF autorisé » est rangé dans le partage chiffré ; décoché, l'impression du navigateur donne une page vide.
- PDF et impression : plus de bandes colorées sur le bord des tableaux (c'était l'ombre qui, à l'écran, montre qu'un tableau trop large peut défiler).
- Trame.exe : les pastilles de couleur du dessin (crayon, surligneur, fond des formes) étaient vides. Elles retrouvent leurs couleurs.
- Lien Drive : la page de lecture a son bouton « ↻ Actualiser », comme les liens en direct (la dernière version arrive sans perdre l'endroit où tu lis). Si la lecture échoue, la page réessaie seule puis donne la cause exacte au lieu d'un vague « connexion ? ».

## 0.3.8

### En bref

- **Tu vois enfin ce qui change** : au premier lancement après une mise à jour, une fenêtre « Quoi de neuf » résume les nouveautés en quelques lignes. Elle se rouvre à tout moment (numéro de version à côté de « Trame », `/nouveautes` dans Ctrl+K, ou « À propos »), et toutes les versions sont sur la nouvelle page trame.markcha.fr/nouveautes.
- **Une nouvelle version t'attend ?** Un badge discret « ⬆ Trame x.y.z disponible » reste dans la barre latérale, même après « Plus tard » (et une pastille sur ⟩⟩ quand elle est repliée), dans Trame.exe comme dans la version web, qui vérifie aussi pendant que tu travailles.
- **Trame se prépare à la 1.0** : un coffre enregistré par une version plus récente de Trame (sur un autre appareil) n'est plus ni ouvert, ni synchronisé par une version plus ancienne. Elle s'arrête sans rien toucher et te demande de la mettre à jour.
- **Plus fiable au quotidien** : tes anciennes versions ne s'effacent plus par erreur, l'assistant IA résiste mieux aux notes piégées, les adresses IP ne sont plus coupées dans les tableaux, l'écran saccade moins, et après un verrouillage tu retrouves ta note et ton dessin en cours.
- **Partage par lien plus solide** : la box ne garde plus de port ouvert pour quelqu'un qui ne prouve pas qu'il a le lien, et Trame.exe referme ses ports en quittant (et au démarrage s'il en restait d'avant). Les limites sont dites plus franchement à la création du lien.

### Détails

- Sauvegarde .zip : plus de limite à 65 535 fichiers, et le format accepte plus de 4 Go (avant, une très grosse sauvegarde pouvait être incomplète sans le dire). Une sauvegarde trop grosse pour être relue par le navigateur est signalée clairement.
- Petits soins : « Insérer après » de l'assistant vérifie que tu es toujours sur la même note ; « Jeter » un dessin récupéré peut s'annuler quelques secondes ; un dessin remis garde sa légende, sa largeur et son alignement ; sur téléphone, moins de raccourcis clavier affichés ; le panneau de l'assistant affiche le nom lisible du modèle.
- Dessin : « Mes icônes » et « Ma bibliothèque » sont maintenant chiffrées comme le reste du coffre, partent à la synchro dès qu'elles changent et se lisent sur tes autres appareils (elles y restaient vides). Ajoutées des deux côtés, ou reprises d'une sauvegarde, elles sont réunies au lieu de se remplacer. Un onglet en lecture seule n'y écrit plus. Celles déjà enregistrées sont chiffrées au démarrage, sans rien perdre. Fermer le dessin sans rien changer rend la main à la note.
- Dessin : un dessin pas encore terminé est enregistré dans la note avant que Trame se verrouille ou que tu fermes Trame.exe. Dans le navigateur, fermer l'onglet te le demande d'abord, et une copie de secours t'est reproposée. Ses menus restent toujours dans l'écran, même au bord.
- Verrouillage : verrouiller Trame dans un onglet (🔒, Ctrl+L ou verrouillage automatique) verrouille maintenant tous tes onglets Trame ouverts, et le temps d'inactivité compte pour tous les onglets.
- Import d'un dossier : les [[ ]] écrits dans un bloc de code restent tels quels. L'en-tête d'une note Obsidian (tags, alias) est gardé en tête de note, dans un bloc de code. Réimporter un dossier ajoute ce qui est nouveau (notes, images, fichiers) sans rien créer en double, et te signale ce qui a changé.
- Tableau de bord : le petit graphe ne fige plus l'écran au démarrage, même avec beaucoup de notes.
- Sur téléphone, le titre d'une nouvelle note reçoit bien ce que tu tapes (le texte partait dans la note).
- Partage : au plus 4 personnes reçoivent en même temps la version complète d'un même lien, et l'envoi est borné dans le temps : quelqu'un qui ouvre le lien sans rien lire ne garde plus la place 10 minutes. La 5ᵉ personne lit un message clair (« réessaie dans quelques minutes ») au lieu d'attendre.
- Partage : la fenêtre de création d'un lien et la page Confidentialité disent que l'adresse IPv6 publique du PC n'est pas masquée, et que le repérage « même box » peut se tromper.
- Page d'un lien : ⓘ ouvre l'explication dès le premier clic, un seul bandeau quand l'auteur est hors ligne, « 🔔 Me prévenir », pastilles plus contrastées, case cochée bien visible, noms à tirets (RTR-EDGE-01) qui ne sont plus coupés en deux dans les tableaux, plus de bande grise au bord des tableaux.
- Une création de lien abandonnée s'arrête vraiment ; le rangement des anciens partages ne fige plus l'écran au premier lancement.
- Synchro : une image retirée de cet appareil par « Alléger » revient toute seule dès qu'une note d'ici en a de nouveau besoin (elle était restée dans ton stockage). L'annulation de « Ranger mes notes » reste proposée après un rechargement, et elle est propre à chaque appareil.
- Démarrage un peu plus léger : la mise en page des liens partagés n'est chargée que quand tu crées un lien.
- Après un déverrouillage, le curseur revient dans la note, à sa place. La barre du haut tient sur une ligne entre 761 et 900 px de large, avec un menu des dossiers lisible.
- Petits défauts : ombre des tableaux visible en sombre, « 🚫 Image retirée » affiché dans le panneau de l'IA et plus dans la note, meilleurs contrastes (puce IA, « ✓ Terminer » du dessin), journal de diagnostic caché dans le dessin, l'aide du tableau de bord dit le bon raccourci (Ctrl+P partout, Ctrl+K hors du texte d'une note), tailles en Ko sous 1 Mo.
- Partage : une demande qui ne prouve pas en 15 s qu'elle a le lien est lâchée (avant, 8 fausses demandes bloquaient le partage 10 minutes). Seuls les ports que Windows donne à WebRTC (49152 à 65535) peuvent être ouverts sur la box.
- Partage : le choix « PDF autorisé » est rangé chiffré dans le lien : retoucher le lien ne le débloque plus. La réception de la version complète est plafonnée, et la page n'attend plus sans fin les aperçus d'images quand le navigateur ne sait pas les décoder.
- Partage : le point de rendez-vous met dehors les connexions qui ne se présentent pas. Il refuse les messages inconnus, efface les « Prévenez-moi » d'un lien révoqué et dit « expiré » plutôt qu'« introuvable » pour un lien échu.
- Suivi du déploiement (pour l'auteur de Trame) : le point de rendez-vous tient des compteurs ANONYMES (liens créés, ouverts, révoqués, blocages, demandes consommées), sans aucune adresse ni identifiant, lisibles seulement depuis le compte Cloudflare de l'auteur (aucune page publique). Rien n'est ajouté dans l'appli : aucun mouchard.
- Point de rendez-vous du partage : limite de débit par adresse (60 connexions de lecteurs par minute, 10 pour les appareils de l'auteur, 500 connexions de lecteurs par jour ; une connexion IPv6 compte pour tout son réseau), pour que personne ne puisse l'épuiser en le bombardant. La page du lien dit « attends une minute » au lieu de « injoignable ».
- Partage : les adresses de ton PC dans ton réseau local ne sont plus envoyées à la personne qui lit, sauf si le point de rendez-vous la voit derrière la même box que toi (l'adresse publique de la box reste visible, comme pour tout échange direct, et, si ta connexion a l'IPv6, l'adresse IPv6 publique du PC, qui sert à la connexion directe). Ce repérage de « la même box » peut se tromper (4G, certains fournisseurs) : la page Confidentialité le détaille.
- Coffre et sécurité : si tu choisis « jamais » pour le verrouillage automatique alors que Trame.exe garde des partages dans la barre des tâches, un avertissement le rappelle (les partages continuent même coffre verrouillé).
- Création d'un lien : ce que voit la personne est dit plus clairement : adresse réseau de ta box, images venues d'une adresse web, PDF qui gêne la copie sans l'empêcher. Un conseil apparaît si le mot de passe choisi est court.
- Historique : « Alléger » pendant une synchro n'efface plus jamais ces anciennes versions de ton stockage synchronisé ni de tes autres appareils ; dans un 2ᵉ onglet (lecture seule), « Libérer de la place » ne peut plus rien effacer et te demande de fermer l'autre onglet.
- Trame.exe : une ancienne version n'est retirée de l'appareil qu'une fois arrivée dans Google Drive, le NAS ou ton dossier en plus, pas seulement dans le coffre local. Un dossier de synchro réglé avant la 0.3.0 reste autorisé, s'il contient bien ton coffre.
- NAS : une modification faite au même moment sur un autre appareil ne peut plus passer inaperçue. Déplacer plusieurs notes ou renommer un dossier n'ajoute plus une version par note.
- Assistant IA : il ne montre plus et n'insère plus d'image, de vidéo ou d'autre média venu de l'extérieur dans ses réponses (une note piégée ne peut plus faire partir le contenu de tes notes par l'adresse d'une image). Avec l'abonnement Claude, Claude Code n'a plus aucun outil, pas même la lecture de fichiers : les images de la note lui sont envoyées dans la demande.
- Un 2ᵉ onglet de Trame (en lecture seule) ne peut plus changer ni lancer la synchro, ni le mot de passe, le PIN ou la clé de secours : le panneau ☁ dit que la synchro tourne dans l'autre onglet. La synchro ne réutilise plus jamais la base d'un autre endroit : une note pas encore envoyée ne peut plus disparaître de l'appareil.
- Google Agenda ou Drive : en les déconnectant, Trame te prévient si l'accès n'a pas pu être retiré chez Google et t'explique comment le retirer toi-même.
- Partage direct : quelqu'un qui n'a qu'un seul lien ne peut plus occuper toutes les places de ton appareil avec de fausses demandes. Le point de rendez-vous s'endort dès qu'il n'a plus rien à faire (moins de consommation chez Cloudflare).
- Tableaux : les adresses IP et les noms d'interface ne sont plus jamais coupés au milieu ; un tableau trop large défile, avec une ombre sur le bord. Taper dans une note pleine de tableaux ne saccade plus. Sur PC, la barre du tableau affiche tous ses boutons, et un dossier au nom long ne cache plus les boutons du haut de la note.
- Lien « toujours à jour » : la page partagée n'est refaite que quand une note du lien change (au plus toutes les 20 s pendant que tu écris, tout de suite quand tu quittes la fenêtre). L'écran ne se fige plus pendant que tu écris dans une note partagée avec des photos : seule la note modifiée est refaite, en arrière-plan. Créer un lien avec beaucoup de photos ne prend plus des centaines de Mo de mémoire.
- Démarrage plus léger : la fenêtre de lien, le QR code et l'assistant IA se chargent seulement quand on s'en sert.
- Pages partagées (lien et page web) : une seule case par tâche, le texte sur la même ligne. Message simple quand l'auteur d'un lien n'est pas connecté.
- « Créer un lien » est plus court : les explications sont repliées sous « Bon à savoir ». Sur téléphone, les titres longs passent à la ligne au lieu d'être coupés.
- Textes plus clairs : « Mon NAS ou mon cloud (kDrive, Nextcloud…) » à l'accueil, couleurs du dessin nommées, tableau de bord d'un coffre neuf.
- Trame.exe est maintenant lancée pour de vrai à chaque fabrication (écran du coffre et module de dessin vérifiés) avant toute publication.
- Lecteur PDF : pdf.js 6.
- WebDAV : l'aide du numéro de kDrive est placée sous son champ.
- Page d'accueil du site sous protection CSP (styles et script sortis de la page). Les vieux aperçus des PR fermées sont nettoyés automatiquement.

## 0.3.7

### En bref

- **Partage par lien en direct, sans rien déposer nulle part** : le lien contient une version allégée lisible tout de suite (texte, schémas, aperçus des images) ; la version complète (images au pixel près) arrive en direct de ton appareil quand Trame y est ouverte. Plus besoin de Google Drive pour partager.
- **Au moment de créer le lien, tu choisis** : durée (24 h, 7 jours, 30 jours, sans limite), « toujours à jour » ou « version figée », impression / PDF autorisés ou non (non par défaut), mot de passe facultatif, QR code.
- **Trame.exe reste dans la barre des tâches** tant qu'un partage est en cours : fermer la fenêtre ne coupe pas les partages (clic droit sur l'icône → Quitter pour tout arrêter).
- **Windows Hello ne se lance plus dans le vide après un verrouillage** : il attend que tu reviennes (souris, clavier, fenêtre qui reprend la main), et une simple annulation n'affiche plus d'erreur rouge.

### Ce qu'il faut savoir (limites, dites aussi dans Trame)

- La version complète n'arrive que si un de tes appareils a Trame ouverte (Trame.exe dans la barre des tâches suffit). Appareil éteint : la personne lit la version allégée et peut cliquer « Prévenez-moi » pour une notification quand il revient.
- Certains réseaux (entreprise, école, partage de connexion 4G) bloquent la connexion directe : la personne voit alors la version allégée. Pas de relais : rien ne passe par un serveur.
- Révoquer (ou l'échéance) rend le lien illisible pour tout le monde, version allégée comprise, sur tous tes appareils (même un Trame.exe resté ouvert et verrouillé ailleurs) : la clé du lien est coupée en deux, et la moitié gardée par le point de rendez-vous (32 octets, aucun contenu) est effacée. Une page déjà ouverte chez quelqu'un garde ce qu'elle affiche jusqu'à ce qu'elle soit rechargée ; une capture d'écran déjà faite ne s'efface pas.
- Pour s'ouvrir, un lien a besoin du point de rendez-vous de Trame : s'il est injoignable, le lien attend qu'il revienne.
- « Toujours à jour » : tes modifications sont servies quelques secondes après l'enregistrement, sur un appareil où le coffre est ouvert ; la personne les reçoit en rechargeant la page ou avec ↻ Actualiser.
- La personne qui a le lien voit l'adresse réseau de l'appareil qui le sert (comme pour tout échange direct).

### Détails

- Connexion directe chiffrée (WebRTC) ; un petit point de rendez-vous (Cloudflare, offre gratuite) met seulement en relation les deux appareils : aucun contenu n'y passe ni n'y reste, seulement l'adresse de notification d'un lecteur qui a demandé « Prévenez-moi » (effacée dès qu'elle a servi, au plus 7 jours). Preuve de travail (≈ 2 s de calcul) contre les abus.
- La clé est dans le lien, après le « # », jamais envoyée à un serveur ; avec un mot de passe (Argon2), sans lui personne ne lit rien, pas même la version allégée.
- Trame.exe demande à la box d'ouvrir un port (UPnP) quand la connexion directe en a besoin ; jamais de tunnel.
- « Mes liens de partage » refait : état du partage (en ligne ou non), type de lien, copier, QR code, révoquer. L'ancien mode (fichier chiffré déposé sur Google Drive) reste proposé quand le Drive est branché.
- Page du lien refaite dans le style de Trame, avec ↻ Réessayer / ↻ Actualiser, 🔔 Prévenez-moi, 📄 PDF (si autorisé) et ⓘ explications. Actualiser garde l'endroit où on en était, dit « Déjà à jour » ou la date de la nouvelle version, et une actualisation impossible garde la version reçue (avec son heure).
- Plusieurs de tes appareils en ligne : le point de rendez-vous garde la réponse de celui qui a la version la plus récente. Il retient les liens révoqués jusqu'à leur échéance, pour qu'aucun appareil en retard ne les serve encore.
- « Mes liens de partage » : un lien révoqué ou expiré se retire de la liste avec ✕.
- Horloge de l'appareil du lecteur décalée : corrigée toute seule, sinon un message clair (au lieu de « point de rendez-vous injoignable »).

## 0.3.6

### En bref

- **Complément de la 0.3.5 : les réponses de Claude Code (abonnement) s'affichent au fur et à mesure** dans Trame.exe, comme avec une clé API, et ⏹ Arrêter coupe vraiment Claude Code au lieu de le laisser finir en arrière-plan.

### Détails

- Trame.exe lit la réponse de Claude Code morceau par morceau (`--output-format stream-json`) ; avec une ancienne version de Claude Code qui ne connaît pas ces options, la réponse arrive d'un bloc comme avant.
- Publication : la nouvelle version est bien marquée « dernière version » sur GitHub (la 0.3.5 ne l'avait pas été : la liste des versions était lue un instant trop tôt).

## 0.3.5

### En bref

- **Synchro plus sûre** : renommer un dossier ou « Ranger » sur un appareil ne retire plus le texte tapé sur un autre, même pour les notes d'avant la 0.3.2. Quand une version part quand même dans l'historique après un conflit, un message le dit.
- **« Alléger l'historique » ne supprime plus les versions pas encore envoyées** au stockage synchronisé, et dit combien attendent la synchro.
- **Assistant IA refait** : il s'ouvre sous la barre du haut (Sommaire, Versions, Partager… restent visibles), les réponses s'affichent au fur et à mesure avec un bouton ⏹ Arrêter, et la zone de saisie grandit avec le texte (Entrée envoie, Maj+Entrée va à la ligne).
- **Tableaux** : les adresses IP et les noms d'interface ne sont plus coupés au milieu sur PC.
- **« Largeur du texte » marche aussi avec le sommaire** : s'il manque de place, le sommaire passe dans le bouton 📑 Sommaire.

### Détails

- Si une nouvelle clé de secours créée sur cet appareil est annulée par un changement de mot de passe fait sur un autre, Trame prévient et propose d'en créer une nouvelle.
- Au redémarrage, le journal de secours garde dans l'historique la version qu'il remplace.
- Synchro plus légère : une note qui n'a pas changé n'est plus déchiffrée de nouveau à chaque passage.
- « Questions à mes notes » répond plus vite sur un gros carnet : la recherche se prépare dès l'ouverture du panneau, en même temps que les mots-clés. On voit quelles notes partent à l'IA, et les notes citées s'ouvrent au clavier.
- Menu Sommaire utilisable au clavier (Échap pour fermer) ; cases des tâches annoncées en français ; boutons de l'astuce du dessin lisibles ; compteur du dossier choisi plus lisible en sombre ; avec l'empreinte, le bouton de déverrouillage a le focus ; « Ranger les notes cochées » grisé quand rien n'est coché.
- Publication : une version de Trame.exe n'est publiée, et le site mis en ligne, qu'après la réussite de tous les essais (e2e, lint, vérification des dépendances, Rust, fabrication Windows) ; la clé de signature des mises à jour n'est plus accessible que depuis main, dans l'environnement GitHub « publication ».

## 0.3.4

### En bref

- **« Questions à mes notes » trouve enfin les bonnes notes** : une question comme « comment contruire un bon cv » ramène la fiche CV, et plus deux longs cours Linux en PDF. L'IA transforme d'abord ta question en mots-clés (synonymes, sigles, fautes corrigées), affichés sous ta question.

### Détails

- Recherche de l'assistant : les mots de question (comment, bon, faire…) sont ignorés ; les sigles courts (cv, ip, nat, vlan) sont gardés et cherchés en mot entier ; un seul mot suffit, fautes de frappe tolérées.
- Le titre, le dossier et les #tags comptent double : une fiche dont c'est le sujet passe devant un cours qui en parle en passant.
- Les longues notes (PDF de cours) sont découpées en passages : leur longueur ne leur donne plus d'avantage, et l'IA reçoit le début de la note et ses passages utiles, plus seulement les premières pages.
- Les autres notes du dossier de la meilleure note (s'il en compte 15 au plus) sont jointes aussi, en court (« FICHE 5 » → fiches 1 à 4).
- Sans réponse de l'IA pour les mots-clés (20 s), la recherche se fait avec la question seule.

## 0.3.3

### En bref

- **Graphe des liens en couleurs** : « Couleur automatique par dossier » donne enfin une couleur à chaque dossier, sous-dossiers compris (avant, tout ce qui était rangé sous un même dossier avait la même couleur). Une légende montre quel dossier a quelle couleur.

### Détails

- Graphe : la couleur suit le dossier exact de la note ; au-delà des 10 couleurs de base, Trame calcule des teintes bien séparées, plus claires en thème sombre. La légende (dans ⚙ du graphe, « Groupes de couleurs ») donne le nombre de notes par dossier ; le chemin complet s'affiche au survol. Les couleurs suivent le changement de thème sans rouvrir le graphe.

## 0.3.2

### En bref

- **Tableau de bord en pleine largeur** : 3 colonnes sur un portable, jusqu'à 6 sur un grand écran. Nouveau réglage **« Largeur du texte »** des notes (confort, large, pleine largeur) dans 🎨 Thème.
- **Tes données mieux protégées** : deux cas rares d'écrasement corrigés, une note rangée sur un appareil et modifiée sur un autre garde les deux changements, et « Alléger l'historique » ne touche plus que cet appareil.
- **Ranger mes notes** ne modifie plus les notes (l'ordre « Reprendre » ne bouge pas) et Ctrl+Z annule vraiment.
- **Calendrier** utilisable au clavier ; Google Agenda ne raccourcit plus un rendez-vous sur plusieurs jours.
- **Sécurité** : ton mot de passe est redemandé avant de créer une clé de secours, un PIN ou une empreinte ; mises à jour de Trame.exe signées avec leur numéro de version.

### Détails

- Données : une écriture lente ne retire plus du journal de secours la toute dernière frappe (perdue si la page était tuée juste après). Même coffre ouvert dans deux onglets : l'onglet en lecture seule n'écrit plus rien (avant, renommer un dossier depuis cet onglet pouvait remettre une copie périmée d'une note).
- Synchro : une note rangée ou épinglée sur un appareil et modifiée sur un autre garde les deux changements ; si le texte a été modifié des deux côtés, le plus récent gagne et l'autre reste dans l'historique. Elle ne se relance plus toute seule chaque seconde : environ 1 s après un enregistrement, puis au plus toutes les 4 s pendant une longue frappe.
- Libérer de la place : « Alléger l'historique » ne retire les anciennes versions que de cet appareil ; Google Drive, le NAS ou le dossier synchronisé et tes autres appareils gardent tout, et Trame va y chercher une ancienne version quand tu l'ouvres. Dès que la place revient, les notes en attente s'enregistrent tout de suite.
- Ranger mes notes : pas de version en plus, Ctrl+Z pendant le message annule, l'annulation ne supprime plus un dossier recréé sur un autre appareil, nombre de dossiers créés juste.
- Google Agenda (essai) : modifier un rendez-vous sur plusieurs jours ou de nuit ne le raccourcit plus ; tous les rendez-vous d'un agenda chargé s'affichent ; « Déconnecter » (et l'arrêt de Google Drive) efface vraiment l'accès sur l'appareil et le retire chez Google.
- Calendrier : flèches, Début/Fin, Pg préc./suiv., mieux lu par les lecteurs d'écran, jours des autres mois plus lisibles, plus de rendez-vous du mauvais mois quand on clique vite. Échéances sans année (« 📅 20/06 ») : elles valent pour l'année en cours, une tâche en retard le reste, et « 29/02 » n'est plus perdu. « À faire » : Entrée dans la date ajoute la tâche.
- Modèles : champs en gras ou en italique remplis, le code n'est plus pris pour des champs, {Date} marche dans la note du jour, plus de note appelée « {hôte} » ; « Nouvelle note » pendant qu'un modèle est ouvert crée une vraie note.
- « ⚡ En commande » : réseau et masque 0.0.0.0 deviennent deux variables ; le curseur va sur le champ à corriger.
- Interface : formulaire WebDAV sans champs inutiles, messages qui gardent les noms des services ; liens lisibles dans tous les thèmes ; sur téléphone, la barre des blocs de code ne cache plus la première ligne, les grands tableaux défilent, boutons plus faciles à toucher ; en lecture seule, la barre de mise en forme est désactivée ; notes de version lisibles au clavier.
- Trame.exe : message clair quand le coffre a disparu d'un dossier de synchro ; déplacer le coffre local vers un dossier qui contient déjà une copie demande confirmation ; bibliothèques internes à jour (zip, sha2).
- Démarrage un peu plus léger : calendrier, modèles et rangement par l'IA se chargent quand on s'en sert.
- Fabrication : tous les essais automatiques (modèles, agenda, empreinte, IA, NAS, PDF) tournent avant chaque fusion, vérification des dépendances, mise en ligne avec wrangler 4.

## 0.3.0

### En bref

- **Modèles de note** : compte rendu de TP, fiche équipement (interfaces, IP, VLAN), procédure, réunion, journal du jour, ou les tiens. Champs à remplir (`{date}`, `{hôte}`…), dossier de rangement choisi. Depuis le tableau de bord, `/modele` ou clic droit sur un dossier.
- **Calendrier et « À faire »** : calendrier du mois sur le tableau de bord, clic sur un jour pour y ajouter une tâche ou ouvrir sa note ; tâches à échéance (📅) rangées par date. **Google Agenda** arrive bientôt (en attente de validation par Google).
- **✨ Ranger mes notes** : l'IA propose un plan de dossiers et des déplacements ; tu coches, et Ctrl+Z annule tout.
- **Bloc de code → commande** : « ⚡ En commande » repère IP, masques, interfaces, VLAN et noms d'hôtes et en fait une commande à variables.
- **Empreinte, Windows Hello ou passkey** pour déverrouiller (en plus du PIN), et **phrase de passe** proposée (6 mots).
- **Services WebDAV prêts** : kDrive, Nextcloud, ownCloud, Leviia, pCloud, Koofr (avec Trame.exe).

### Depuis la 0.2.0, en bref

- **Tableau de bord** personnalisable, **palette Ctrl+K**, **graphe des liens**, **thèmes de couleur**, **blocs de code colorés**, **sommaire** de la note.
- **Sous-dossiers** et import d'un dossier entier ; vidéos **YouTube** dans la note ; raccourcis clavier (F1).
- **Synchro** cumulée dans Trame.exe (coffre local + Drive, NAS ou dossier), plus rapide, et même note ouverte dans deux onglets suivie en direct.
- **Trame.exe** : mise à jour proposée au démarrage, fichiers `.trame` ouverts d'un double-clic, glisser-déposer, PDF et partage par lien réparés.
- **Plus solide** : données protégées (conflits, suppressions en masse, stockage plein, fermeture brutale), sécurité renforcée, accessibilité.

### Détails

- Modèles : notes normales rangées dans le dossier « Modèles » (synchronisées et chiffrées comme les autres), titre à motif (`{note-du-jour}`, `{hôte}`…), champs à choix (`{site=Paris|Lyon}`), `{{ }}` pour écrire une accolade. Un modèle « Journal du jour » sert aussi à la note du jour. Module « 📋 Modèles de note ».
- Calendrier : module « 📆 Calendrier », widget sur le tableau de bord et `/agenda` ; jour cliqué : tâches, note de ce jour. Google Agenda (lire et modifier ses agendas) est prêt mais en **essai** tant que Google n'a pas validé l'appli : option « 🧪 Essais » dans ⚙ Modules (ou `/google-agenda-essai`), à cocher sur chaque appareil ; l'accès n'est demandé qu'à la connexion.
- Ranger mes notes : l'IA ne reçoit que les titres, les dossiers et le début de chaque note (300 notes au plus), on le dit avant d'envoyer ; jamais les modèles ni le journal ; « Annuler » ne remet en place que les notes restées où l'IA les avait mises.
- Empreinte / passkey (WebAuthn, extension PRF) : la passkey donne, après ton empreinte ou Windows Hello, une clé qui ouvre le coffre, comme le PIN ; valable sur cet appareil seulement, jamais synchronisée, vérifiée à l'activation. Il faut un appareil et un navigateur récents (Android, Windows 11 à jour avec Chrome ou Edge, Bitwarden récent). Le mot de passe et la clé de secours marchent toujours.
- Mises à jour : notes de version lisibles dans la fenêtre « Mettre à jour » de Trame.exe, sur la page d'accueil et dans les versions GitHub.
- Surligneur et couleur du texte : un clic applique la dernière couleur choisie (▾ pour en changer, couleur perso comprise) ; texte surligné lisible en thème sombre.
- Dépendance Rust `base64` 0.23.

## 0.2.23

- **Même note ouverte dans deux onglets** : l'onglet en lecture seule montre aussitôt (moins d'une demi-seconde) ce qui est enregistré dans l'onglet qui écrit : texte, titre, nouvelles notes, dossiers, et aussi ce que la synchro y apporte. La lecture reste à sa place. Cet onglet n'écrit jamais rien, il ne peut donc rien écraser. Quand l'onglet qui écrivait se ferme, l'autre relit tout puis devient modifiable tout seul.
- **Synchro plus rapide entre appareils** (Trame.exe et le site, deux PC…) : envoi environ 1 s après l'enregistrement (au lieu de 4 s, sans attendre la fin d'une longue frappe), et relecture de l'endroit toutes les 10 s quand une note est affichée dans une fenêtre visible (au lieu de 60 s ; passage éclair d'une requête si rien n'a bougé). Toujours : dernier gagne, l'autre version part dans l'historique, une note en cours de frappe n'est jamais remplacée.

## 0.2.22

- **Dessin indisponible dans Trame.exe** (« Cannot read properties of undefined (reading 'open') », depuis 0.2.18) : les empreintes qui autorisent les scripts du dessin étaient calculées sur le fichier en fins de ligne Windows (Trame.exe est fabriqué sous Windows), alors que le navigateur les lit en fins de ligne Unix : tous les scripts du dessin étaient bloqués. Empreintes calculées sur le texte tel que le navigateur le lit. Si le dessin ne démarre pas, le message le dit clairement et le prochain essai recharge le module.
- Essais : empreintes identiques en LF et en CRLF ; nouvel essai e2e bloquant « dessin-appli » (insérer un dessin puis le rouvrir et le modifier, dans l'appli fabriquée, fichier du dessin en fins de ligne Windows comme pour l'exe).

## 0.2.21

Autres corrections :

- **Stockage plein** : alerte bien visible dès 90 % de la place du navigateur ; au-delà de 97 % (ou dès qu'une écriture est refusée faute de place), les notes passent en lecture seule AVANT d'écrire, avec un bandeau ; essayer de taper explique pourquoi. Rien n'est perdu : ce qui n'était pas encore écrit reste en mémoire et dans le journal de secours, et s'enregistre dès que la place revient. « Libérer de la place » : alléger l'historique (garder les N dernières versions de chaque note, place gagnée affichée avant de valider, versions de sauvetage et de conflit toujours gardées), notes les plus lourdes (ouvrir, supprimer), installer Trame.exe. La dernière note ouverte est retenue après l'affichage, sans jamais bloquer l'ouverture.
- **Fermeture** : le journal de secours chiffré est écrit sans attendre à la fermeture ou à la mise en arrière-plan (pas de journal à chaque frappe) ; l'enregistrement suit la frappe de plus près (environ une demi-seconde, et au moins toutes les 1,5 s pendant une longue frappe) ; Trame.exe écrit aussi le journal en fermant. Essai e2e « fermeture » revu et bloquant : onglet fermé et mise en arrière-plan à 0 ms, arrêt brutal garanti à partir de 700 ms.
- **Fenêtres** : focus rendu au contenu principal quand l'élément d'origine a disparu ; un clic à côté ferme la fenêtre même après avoir coché ou choisi, et ne demande confirmation que s'il reste du texte tapé non validé.
- **Rouge des alertes** plus foncé en texte (contraste 6,5 sur blanc, rouge clair en thème sombre).
- **Note du jour en double** (créée hors ligne sur deux appareils) : la plus récente du dossier Journal est ouverte et le doublon signalé.
- **Modules** : un appareil pas à jour garde les modules qu'il ne connaît pas (le tableau de bord et le graphe ne se réactivent plus ailleurs).
- **Graphe** au clavier (flèches de point en point, Entrée ouvre, Maj+flèches déplace la vue, annonce pour lecteurs d'écran) ; onglets des tableaux de bord complets (flèches, Début, Fin, panneau relié) ; graphe et couleurs du code chargés à la demande (démarrage plus léger) ; filtres, groupes et vues du graphe rangés dans le coffre (chiffrés, synchronisés), repris une fois de l'ancien réglage du navigateur.

## 0.2.20

- **Ouvrir une note ne la modifie plus** : la date « modifiée » ne change plus à la simple ouverture (passage lecture / écriture), aucune version d'historique ni synchro sans vrai changement. Un appareil qui n'avait pas encore reçu une modification faite ailleurs pouvait la remplacer par son ancien contenu, et « Reprendre » listait les notes seulement consultées.

## 0.2.19

- **Tableau de bord** (nouvelle page d'accueil, clic sur « Trame » en haut à gauche) : widgets Recherche, Raccourcis, Reprendre, Épinglées, Cases à cocher (cochables sur place), Note du jour (dossier Journal), Calcul IP, Commandes favorites, État, Graphe et Réglages et outils. « ✎ Modifier » : glisser, agrandir, masquer, ajouter, plusieurs tableaux (Cours, Boulot…), ouvrir Trame sur le tableau ou sur la dernière note. Module « Tableau de bord » dans ⚙ Modules.
- **Barre latérale allégée** : import, sauvegarde, modules, thème, coffre et version bureau passent dans « ⚙ Réglages et outils » (sur le tableau de bord, ou en fenêtre depuis une note).
- **Palette** (Ctrl+K hors du texte, Ctrl+P partout) : chercher une note, ou « / » pour une commande (/synchro, /theme sombre, /graphe, /jour…) avec suggestions, Tab pour compléter, flèches et Entrée. Le « / » marche aussi dans la recherche de la barre latérale.
- **Graphe des liens** (Alt+G, module « Graphe ») : notes et liens `[[ ]]`, tout le carnet ou autour de la note, zoom, déplacement, voisins au survol ; filtres (dossiers, tags, orphelines, pièces jointes, équipements des schémas réseau), groupes de couleurs, affichage, forces et vues enregistrées dans un panneau replié.
- **Blocs de code colorés** : PowerShell, Cisco IOS, bash, cmd, Python, SQL, YAML, JSON… (choix du langage ou « Auto »), bouton Copier ; couleurs aussi dans les pages partagées et l'aperçu.
- **Thèmes** : fonds clair, sombre, papier, nuit noire ou comme le système, et couleur des boutons au choix (9 prêtes ou libre), contrastes vérifiés.

## 0.2.18

Corrections :

- **Données** : garde-fou de suppression en masse compté sur les notes (un sous-dossier disparu arrête la synchro) ; horloges décalées sans conflits à répétition ; la version perdante d'un conflit toujours gardée ; frappe pendant une synchro, modification contre suppression ailleurs, synchro interrompue ; journal de secours jamais effacé et écrit à la fermeture ; restauration complète (partages, modules, modèles) ; note d'une version plus récente ouverte en lecture seule ; historique éclairci (tout sur 24 h, 1 par jour sur un mois, 1 par semaine jusqu'à 3 mois, conflits gardés 30 jours).
- **Synchro plus rapide** : se reconnecter au même endroit ne relit plus tout ; images et versions jamais retéléchargées ; empreintes md5 de Drive ; lectures en parallèle adaptatives ; démarrage sans relire les images.
- **Sécurité** : styles des notes en liste blanche (plus de calque invisible), Trame.exe ne quitte plus jamais l'appli, nettoyeur HTML sans réanalyse (mXSS), module de dessin échappé et sous CSP, relais de capture fermé au réseau local, pisteurs retirés des partages reçus, Claude Code restreint, dossiers du coffre limités.
- **Interface** : fenêtres Partager / Capturer / Mot de passe accessibles (Échap, Entrée sur Annuler n'agit plus), palettes de couleur sur téléphone et au clavier, bandeau d'arrêt lisible, contrastes, vignettes.

- **CI et outillage** : outils NSIS de Tauri en cache et 2ᵉ essai de fabrication de Trame.exe ; publication
  seulement depuis `main` (plus de déclencheur sur les tags) ; un brouillon de version laissé par un envoi
  interrompu ne bloque plus la publication ; lint bloquant en cliquet (`--max-warnings`) ; essais e2e du coffre
  et de la synchro bloquants, `e2e/run.mjs` qui résume les échecs, essai « fermeture brutale » (non bloquant
  pour l'instant) ; concordance des versions vérifiée dès la PR ; `window.trame` réservé au développement et
  aux essais ; dépendances inutilisées retirées (`@tiptap/extension-bubble-menu`, `@tiptap/extension-image`).

## 0.2.17

Corrections :

- **Données** (lot 1) : ne plus perdre de notes : synchro stoppée si le coffre disparaît, suppressions en masse confirmées, conflits et horloges décalées gérés, versions de sauvetage gardées.
- **Sécurité** (lot 2) : un seul nettoyeur HTML à liste blanche (un lien piégé ne s'exécute plus), CSP stricte (web et Trame.exe), Trame.exe n'écrit que les fichiers du coffre, en-tête du coffre scellé, clipper sans accès au réseau local, PIN sur clé USB durci.
- **Publication** (lot 3) : mises à jour sûres (empreintes SHA-256 signées, téléchargement vérifié, retour arrière), CI en lecture seule et actions épinglées.
- **Performances** (lot 4) : images libérées de la mémoire, synchro qui ne relit que les nouvelles images, liste au-delà de 400 notes, déverrouillage 1,2 s → 0,7 s, captures en WebP sans perte, vignettes à la demande.
- **Accessibilité** (lot 5) : barre latérale au clavier, fenêtres modales accessibles, contrastes, noms des boutons, téléphone.
- **Outillage** (lot 6) : ESLint et Prettier, filet global d'erreurs, essais e2e en CI, pdf.js 4 copié au build, guide du contributeur.
