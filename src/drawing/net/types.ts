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
}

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
  /** liaison : équipements aux deux bouts */
  a1?: string; a2?: string
  /** liaison : étiquettes d'interface aux deux bouts (texte affiché) */
  l1?: string; l2?: string
  /** liaison : interface rattachée aux deux bouts */
  i1?: string; i2?: string
  [k: string]: unknown
}

export interface InkDoc {
  els: InkEl[]
  /** version du modèle réseau (1 = interfaces) */
  nv?: number
  [k: string]: unknown
}

export const isStamp = (e: InkEl) => e.t === 'stamp'
export const isConn = (e: InkEl) => e.t === 'line' || e.t === 'arrow'

/** équipements qui routent (ont le droit d'être la passerelle, d'avoir plusieurs réseaux) */
export const ROUTERS = ['router', 'firewall', 'l3switch', 'modem', 'isp', 'loadbal', 'proxy', 'vpn']
/** équipements de niveau 2 : leurs ports sans IP relient les câbles entre eux (même domaine de diffusion) */
export const L2 = ['switch', 'l3switch', 'ap', 'rj45']
