/**
 * Modèle réseau des schémas : un équipement (icône « stamp ») a une liste d'interfaces,
 * et chaque bout de liaison peut être rattaché à une interface.
 *
 * Ces données vivent dans le JSON du dessin (<metadata id="inkdata"> du SVG), à côté des
 * champs de l'ancien carnet qu'on garde tels quels (lb, l1, l2…) pour que le dessin s'affiche pareil.
 */

/** Une interface (carte réseau, port de switch, sous-interface, SVI, loopback…). */
export interface Iface {
  /** identifiant stable (les liaisons pointent dessus) */
  id: string
  /** nom : eth0, Gi0/1, vlan10… */
  name?: string
  ip?: string
  /** masque « /24 » ou « 255.255.255.0 » */
  mask?: string
  /** VLAN d'accès (port non étiqueté) ou VLAN d'une sous-interface / SVI */
  vlan?: string
  /** port trunk : liste des VLAN transportés (« 10,20,30 » ou « tous ») ; absent = port d'accès */
  trunk?: string
  mac?: string
  desc?: string
  /** adresse donnée par un serveur DHCP ('1') ; `ip` est alors la dernière adresse vue, si on la connaît */
  dhcp?: string
  /** serveurs DNS, séparés par des virgules */
  dns?: string
  /** trunk : VLAN natif (non étiqueté) ; absent = 1 */
  native?: string
  /** port d'accès : VLAN voix, pour un téléphone avec un PC derrière */
  voice?: string
  /** port éteint ('1') */
  off?: string
  /** numéro de groupe LACP lu dans une configuration ; sinon déduit des câbles */
  lag?: string
  /** passerelle de secours : protocole (hsrp, vrrp), adresse partagée, groupe (sinon le VLAN), priorité (sinon 100) */
  vr?: string; vip?: string; vgrp?: string; vprio?: string
  /** lien surveillé : quand ce port ne mène plus nulle part, la priorité baisse de `vdec` (sinon 20) et l'autre routeur prend le relais */
  vtrk?: string; vdec?: string
}
/** route statique : réseau à joindre (« 192.168.20.0/24 ») et routeur suivant */
export interface Route { net: string; via: string }
/** réseau Wi-Fi d'une borne */
export interface Ssid { name: string; vlan?: string }

/** Champs propres à l'équipement (le reste est sur les interfaces). */
export interface EquipProps {
  name?: string
  /** passerelle par défaut */
  gw?: string
  os?: string
  role?: string
  note?: string
}

/** Fiche de l'ancien carnet (avant interfaces). */
export interface LegacyProps extends EquipProps {
  ip?: string
  mask?: string
  vlan?: string
  mac?: string
}

/** Élément du dessin : seuls les champs utiles ici sont typés, le reste est conservé tel quel. */
export interface InkEl {
  t: string
  id?: string
  /** type d'icône (pc, switch, router…) */
  k?: string
  x?: number; y?: number; s?: number
  x1?: number; y1?: number; x2?: number; y2?: number
  /** étiquette (icône, zone) */
  lb?: string
  /** fiche de l'icône */
  p?: LegacyProps
  /** champs affichés sous l'icône */
  pv?: string[]
  /** interfaces de l'équipement */
  ifs?: Iface[]
  /** routes statiques (portées par l'élément, comme `ssid` : un Trame plus ancien les garde sans les connaître) */
  routes?: Route[]
  /** réseaux Wi-Fi d'une borne */
  ssid?: Ssid[]
  /** liaison : équipements aux deux bouts */
  a1?: string; a2?: string
  /** liaison : étiquettes d'interface aux deux bouts (texte affiché) */
  l1?: string; l2?: string
  /** liaison : interface rattachée aux deux bouts */
  i1?: string; i2?: string
  /** liaison : type de câble (eth, trunk…) et texte au milieu */
  cb?: string; lm?: string
  /** couleur, épaisseur */
  c?: string; w?: number
  /**
   * Nouveau style (0.3.15) : cartes, câbles à angle droit, zones ajustées. Porté par l'élément, jamais par le dessin :
   * un Trame plus ancien qui réenregistre garde les champs inconnus des éléments, mais pas ceux du dessin.
   */
  ns?: 1
  /** zone de l'équipement (ou zone qui contient cette zone) */
  zn?: string
  /** épinglé : « Ranger » ne le déplace pas */
  pin?: 1
  /** gros schéma : machine rangée en colonne, son câble arrive par le côté (posé par « Ranger ») */
  sq?: 1
  /** verrouillé */
  lk?: 1
  [k: string]: unknown
}

/** Réglages d'affichage d'un schéma au nouveau style. */
export interface Look {
  /** équipements en cartes (sinon sans cadre) */
  card: boolean
  /** câbles colorés par VLAN (sinon par type) */
  byV: boolean
  ip: boolean
  port: boolean
  leg: boolean
  /** ranger au fur et à mesure */
  auto: boolean
}
export const LOOK: Look = { card: true, byV: true, ip: true, port: true, leg: true, auto: true }

/** Ce qu'on regarde : tout, le câblage, les VLAN, ou les réseaux IP (les switchs s'effacent). */
export type Layer = 'all' | 'cab' | 'vlan' | 'ip'

export interface InkDoc {
  els: InkEl[]
  /** version du modèle réseau (1 = interfaces) */
  nv?: number
  /** unité du dessin (1 px écran à 100 %), plus grande sur une grosse image annotée */
  u?: number
  /** réglages d'affichage du nouveau style (perdus sans dommage par un Trame plus ancien : on reprend ceux par défaut) */
  lk2?: Partial<Look>
  /** texte tel qu'il a été écrit au clavier (commentaires, plages), avec l'empreinte du schéma qu'il décrit */
  tx?: { t: string; c: string; /** textes d'avant une ligne en erreur : ce qui en a été effacé reste à effacer */ o?: string[] }
  [k: string]: unknown
}

export const isStamp = (e: InkEl) => e.t === 'stamp'
export const isConn = (e: InkEl) => e.t === 'line' || e.t === 'arrow'

/** équipements qui routent (ont le droit d'être la passerelle, d'avoir plusieurs réseaux) */
export const ROUTERS = ['router', 'firewall', 'l3switch', 'modem', 'isp', 'loadbal', 'proxy', 'vpn']
/** équipements de niveau 2 : leurs ports sans IP relient les câbles entre eux (même domaine de diffusion) */
export const L2 = ['switch', 'l3switch', 'ap', 'rj45']

/** réglages d'affichage du dessin, avec les valeurs d'origine */
export const lookFull = (doc: InkDoc): Look => ({ ...LOOK, ...(doc.lk2 || {}) })

/** switchs : cartes en largeur, reliés entre eux */
export const SWITCHES = ['switch', 'l3switch']
export const isSwitch = (e?: InkEl) => SWITCHES.includes(e?.k || '')
export const isRouter = (e?: InkEl) => ROUTERS.includes(e?.k || '')
/** dehors : Internet, opérateur, nuage */
export const isOutside = (e?: InkEl) => ['globe', 'cloud', 'isp'].includes(e?.k || '')
/** machine : ni switch, ni routeur, ni borne, ni Internet, ni simple personne ou document */
const NOT_HOST = ['ap', 'rj45', 'globe', 'cloud', 'user', 'users', 'admin', 'support', 'lock', 'shield', 'key', 'rack', 'ups', 'building', 'doc', 'gear', 'backup']
export const isHost = (e?: InkEl) => !!e && isStamp(e) && !L2.includes(e.k || '') && !ROUTERS.includes(e.k || '') && !NOT_HOST.includes(e.k || '')
/** ce qui n'est pas sur un calque masqué (un calque masqué ne sort de l'outil sous aucune forme) */
export const shownIn = (doc: InkDoc) => { const H = (doc as { lh?: string[] }).lh; return (e: InkEl) => !H?.length || !H.includes(String((e as { ly?: string }).ly || 'base')) }
/** boucle locale (« lo0 », « Loopback1 »), pas une carte appelée LOM1 */
export const isLoop = (name = '') => /^lo(opback)?\s*[\d./]*$/i.test(name.trim())
/** agrégat ou pont (« Po1 », « bond0 », « br0 ») : sans prise à lui, il passe par les câbles de ses cartes */
export const isAggregate = (name = '') => /^(po|port-?channel|eth-?trunk|bond|team|lagg?|ae|trk|br|bridge|vmbr)\s*\d*(\.\d+)?$/i.test(name.trim())
/** interface sans prise : celle d'un VLAN, ou une boucle locale */
export const isVirtual = (name = '') => /^vlan/i.test(name) || isLoop(name)
