/**
 * Les exemples de l'écriture d'un réseau : les mêmes dans l'aide-mémoire de l'outil et dans l'aide en ligne.
 * Ils sont tous essayés (tests/exemples.test.ts) : un exemple qui ne marche plus empêche de publier.
 */
export const RULES: [string, string][] = [
  ['Une ligne, une chose', 'Un VLAN, un équipement, un câble ou une route.'],
  ['Toujours le même ordre', 'Équipement, port, adresse, options. Puis « > » et l\'autre bout du câble.'],
  ['Une option, c\'est un mot et sa valeur', 'gw 192.168.10.254, vlan 10, role "AD, DNS". Un texte avec des espaces va entre guillemets.'],
  ['« .. » pour une plage', 'Partout : noms, adresses, ports et VLAN. Il en faut autant de chaque sorte.'],
  ['« # » pour un commentaire', 'Le reste de la ligne n\'est pas lu.'],
]

/** chaque mot de l'écriture : ce qu'on tape, puis ce que ça règle */
export const WORDS: [string, string][] = [
  ['gw 192.168.10.254', 'La passerelle.'],
  ['dns 192.168.30.11,9.9.9.9', 'Les serveurs DNS, séparés par une virgule.'],
  ['dhcp', 'Adresse automatique, à la place de l\'adresse.'],
  ['vlan 10', 'Le VLAN de la machine et de son port.'],
  ['voix 20', 'Le VLAN des téléphones, sur le même port.'],
  ['trunk 10,20..25', 'Un trunk et ses VLAN. « trunk » seul les laisse tous passer.'],
  ['natif 99', 'Le VLAN natif du trunk.'],
  ['lacp', 'Plusieurs câbles réunis en un seul lien. « lacp 2 » choisit le numéro du groupe.'],
  ['zone Bureau', 'Range la machine dans une zone sans VLAN.'],
  ['off', 'Port éteint.'],
  ['mac 00:15:5d:01:02:03', 'L\'adresse MAC.'],
  ['role "AD, DNS"', 'Le rôle de la machine.'],
  ['os "Debian 12"', 'Son système.'],
  ['type imprimante', 'Ce que c\'est, quand le nom ne le dit pas.'],
  ['port "Ethernet 2"', 'Un nom de port avec des espaces.'],
  ['hsrp 192.168.10.254', 'L\'adresse partagée par deux routeurs (ou « vrrp »). « prio 110 » dit lequel répond, « suivi Gi0/0 » passe la main si ce lien tombe.'],
  ['route 10.1.0.0/16 via 10.0.0.2', 'Une route, juste après le nom du routeur.'],
  ['ssid "Wifi Invités" vlan 30', 'Un réseau Wi-Fi, juste après le nom de la borne.'],
  ['fibre, wifi, vpn, console, internet', 'Le type de câble.'],
]

export interface Example { t: string; d: string }
/** les cas courants, rangés par question */
export const CASES: { id: string; name: string; list: Example[] }[] = [
  { id: 'poste', name: 'Postes et serveurs', list: [
    { t: 'PC-01 > SW1', d: 'Un poste branché sur un switch' },
    { t: 'PC-10..15 192.168.10.10..15/24 gw 192.168.10.254 > SW1 Fa0/5..10 vlan 10', d: 'Six postes d\'un coup, adresses et ports qui se suivent' },
    { t: 'PC-20 dhcp > SW1 Fa0/12 vlan 10', d: 'Un poste en adresse automatique' },
    { t: 'SRV-01 192.168.30.11/24 gw 192.168.30.254 dns 192.168.30.11,9.9.9.9 > SW1 vlan 30', d: 'Un serveur, sa passerelle et ses DNS' },
    { t: 'SRV-01 role "AD, DNS" os "Windows Server 2022"', d: 'Son rôle et son système' },
    { t: 'SRV-02 eth0 192.168.30.12/24 > SW1 vlan 30\nSRV-02 eth1 10.0.0.12/24', d: 'Un serveur à deux cartes réseau : une ligne par carte' },
    { t: 'HP-Compta type imprimante\nHP-Compta 192.168.10.50/24 > SW1 vlan 10', d: 'Un nom libre : on dit ce que c\'est' },
    { t: 'PC-30 mac 00:15:5d:01:02:03 > SW1', d: 'Une adresse MAC' },
  ] },
  { id: 'switch', name: 'Switchs et VLAN', list: [
    { t: 'vlan 10 Compta 192.168.10.0/24', d: 'Un VLAN, son nom et son réseau' },
    { t: 'SW1 Gi0/1 > SW2 Gi0/1 trunk 10,20', d: 'Un trunk entre deux switchs' },
    { t: 'SW1 Gi0/1 > SW2 Gi0/1 trunk 10,20,30..35 natif 99', d: 'Une plage de VLAN, et le VLAN natif' },
    { t: 'SW1 Gi0/1..2 > SW2 Gi0/1..2 lacp trunk 10,20', d: 'Deux câbles réunis en un seul lien' },
    { t: 'TEL-01 > SW1 Fa0/3 vlan 10 voix 20', d: 'Un téléphone, avec son VLAN voix' },
    { t: 'SW1 vlan99 192.168.99.2/24 gw 192.168.99.254', d: 'L\'adresse d\'administration du switch' },
    { t: 'SW1 Fa0/24 off', d: 'Un port éteint' },
  ] },
  { id: 'routeur', name: 'Routeurs et Internet', list: [
    { t: 'Internet > R1', d: 'La sortie vers Internet' },
    { t: 'R1 Gi0/1 > SW1 Gi0/1 trunk 10,20\nR1 Gi0/1.10 192.168.10.254/24\nR1 Gi0/1.20 192.168.20.254/24', d: 'Un routeur qui relie les VLAN : une adresse par VLAN' },
    { t: 'R1 Gi0/2 10.0.0.1/30 > R2 Gi0/2 10.0.0.2/30', d: 'Deux routeurs reliés, l\'adresse de chaque bout' },
    { t: 'R1 route 192.168.50.0/24 via 10.0.0.2', d: 'Une route vers un autre réseau' },
    { t: 'R1 Gi0/1.10 192.168.10.252/24 hsrp 192.168.10.254 prio 110 suivi Gi0/0\nR2 Gi0/1.10 192.168.10.253/24 hsrp 192.168.10.254', d: 'Deux routeurs, une passerelle de secours (hsrp ou vrrp)' },
    { t: 'FW1 > R1 fibre', d: 'Le type de câble : fibre, wifi, vpn, console, internet' },
  ] },
  { id: 'wifi', name: 'Wi-Fi', list: [
    { t: 'AP1 > SW1 trunk 10,30\nAP1 ssid Bureau vlan 10\nAP1 ssid "Wifi Invités" vlan 30', d: 'Une borne et ses deux réseaux' },
    { t: 'Portable-01 > AP1 wifi', d: 'Un portable relié en Wi-Fi' },
  ] },
  { id: 'zone', name: 'Zones et réseaux simples', list: [
    { t: 'zone Bureau 192.168.1.0/24', d: 'Une zone sans VLAN' },
    { t: 'PC-40 > SW1 zone Bureau', d: 'Un poste dans cette zone' },
  ] },
]

/** des réseaux entiers, sans rien à corriger */
export const NETS: { id: string; name: string; d: string; t: string }[] = [
  { id: 'bureau', name: 'Petit bureau', d: 'Une box, un switch, quelques postes', t: `# Un petit bureau derrière une box
zone Bureau 192.168.1.0/24
Internet > BOX
BOX type box
BOX eth0 192.168.1.254/24 > SW1
PC-01..04 192.168.1.11..14/24 gw 192.168.1.254 > SW1 zone Bureau
NAS-01 192.168.1.50/24 gw 192.168.1.254 > SW1 zone Bureau
IMP-01 192.168.1.60/24 gw 192.168.1.254 > SW1 zone Bureau` },
  { id: 'vlan', name: 'VLAN et routage', d: 'Trois VLAN reliés par un routeur', t: `# Les réseaux
vlan 10 Compta 192.168.10.0/24
vlan 20 Ventes 192.168.20.0/24
vlan 30 Serveurs 192.168.30.0/24

# Le routeur : une adresse par VLAN
Internet > R1 Gi0/0
R1 Gi0/1.10 192.168.10.254/24
R1 Gi0/1.20 192.168.20.254/24
R1 Gi0/1.30 192.168.30.254/24
R1 Gi0/1 > SW1 Gi0/1 trunk 10,20,30

# Les machines
PC-01..03 192.168.10.11..13/24 gw 192.168.10.254 dns 192.168.30.11 > SW1 Fa0/1..3 vlan 10
PC-04..06 192.168.20.11..13/24 gw 192.168.20.254 dns 192.168.30.11 > SW1 Fa0/4..6 vlan 20
SRV-01 192.168.30.11/24 gw 192.168.30.254 role "AD, DNS" > SW1 Fa0/20 vlan 30` },
  { id: 'secours', name: 'Deux routeurs en secours', d: 'HSRP et deux liens réunis', t: `# Les réseaux
vlan 10 Postes 192.168.10.0/24
vlan 30 Serveurs 192.168.30.0/24

# Deux routeurs, une seule passerelle vue des postes
Internet > R1 Gi0/0
Internet > R2 Gi0/0
R1 Gi0/1.10 192.168.10.252/24 hsrp 192.168.10.254 prio 110 suivi Gi0/0
R1 Gi0/1.30 192.168.30.252/24 hsrp 192.168.30.254 prio 110 suivi Gi0/0
R2 Gi0/1.10 192.168.10.253/24 hsrp 192.168.10.254
R2 Gi0/1.30 192.168.30.253/24 hsrp 192.168.30.254
R1 Gi0/1 > SW1 Gi0/24 trunk 10,30
R2 Gi0/1 > SW2 Gi0/24 trunk 10,30

# Deux câbles réunis entre les switchs
SW1 Gi0/1..2 > SW2 Gi0/1..2 lacp trunk 10,30

PC-01..03 192.168.10.11..13/24 gw 192.168.10.254 > SW1 Fa0/1..3 vlan 10
SRV-01 192.168.30.11/24 gw 192.168.30.254 > SW2 Fa0/1 vlan 30` },
  { id: 'sites', name: 'Deux sites', d: 'Deux routeurs et leurs routes', t: `# Le siège
zone Siege 192.168.10.0/24
R1 Gi0/1 192.168.10.254/24 > SW1 Gi0/1
PC-01..02 192.168.10.11..12/24 gw 192.168.10.254 > SW1 zone Siege

# L'agence
zone Agence 192.168.20.0/24
R2 Gi0/1 192.168.20.254/24 > SW2 Gi0/1
PC-11..12 192.168.20.11..12/24 gw 192.168.20.254 > SW2 zone Agence

# Entre les deux
R1 Gi0/0 10.0.0.1/30 > R2 Gi0/0 10.0.0.2/30
R1 route 192.168.20.0/24 via 10.0.0.2
R2 route 192.168.10.0/24 via 10.0.0.1` },
  { id: 'wifi', name: 'Wi-Fi et téléphones', d: 'Une borne, deux réseaux, la voix à part', t: `# Les réseaux
vlan 10 Bureau 192.168.10.0/24
vlan 20 Voix 192.168.20.0/24
vlan 30 Invités 192.168.30.0/24

Internet > R1 Gi0/0
R1 Gi0/1.10 192.168.10.254/24
R1 Gi0/1.20 192.168.20.254/24
R1 Gi0/1.30 192.168.30.254/24
R1 Gi0/1 > SW1 Gi0/1 trunk 10,20,30

# La borne diffuse deux réseaux
AP1 > SW1 Gi0/2 trunk 10,30
AP1 ssid Bureau vlan 10
AP1 ssid "Wifi Invités" vlan 30

TEL-01..02 192.168.20.11..12/24 gw 192.168.20.254 > SW1 Fa0/1..2 vlan 10 voix 20
PC-01..02 192.168.10.11..12/24 gw 192.168.10.254 > SW1 Fa0/3..4 vlan 10` },
]
