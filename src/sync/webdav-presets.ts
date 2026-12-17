/**
 * Préréglages WebDAV : les services de stockage en ligne les plus courants (surtout européens),
 * pour ne pas avoir à chercher leur adresse WebDAV. Chacun construit l'adresse à partir de ce
 * qu'on sait déjà (identifiant, serveur, numéro de kDrive) ; Trame y range son coffre dans un
 * dossier « Trame » (créé au premier essai).
 *
 * Ces services n'autorisent pas les appels directs d'une page web (CORS) : ils passent par le relais
 * de Trame.exe ou du serveur local. Trame en ligne et le téléphone ne peuvent donc s'en servir que
 * via un relais (voir l'avertissement du formulaire).
 */
export interface DavPreset {
  id: string
  name: string
  /** champ en plus de l'identifiant : serveur (Nextcloud) ou numéro (kDrive) ; absent = adresse fixe */
  server?: { label: string; placeholder: string; help?: string }
  userLabel: string
  userPh: string
  /** conseil pour le mot de passe (mot de passe d'application…) */
  passHelp: string
  /** adresse WebDAV du dossier de Trame */
  url(server: string, user: string): string
  /** pour reconnaître une adresse déjà enregistrée */
  match(url: string): boolean
}

export const TRAME_DIR = 'Trame'
const enc = (s: string) => encodeURIComponent(s.trim())
/** « https://cloud.exemple.fr/ » → « https://cloud.exemple.fr » ; « cloud.exemple.fr » → « https://cloud.exemple.fr » */
export function serverBase(s: string): string {
  const t = s.trim().replace(/\/+$/, '')
  if (!t) return ''
  return /^https?:\/\//i.test(t) ? t : 'https://' + t
}

export const PRESETS: DavPreset[] = [
  {
    id: 'kdrive', name: 'kDrive (Infomaniak)',
    server: { label: 'Numéro du kDrive', placeholder: '123456', help: 'Le nombre après « /drive/ » dans l’adresse de ton kDrive sur le web. WebDAV n’existe pas dans les offres kSuite gratuites.' },
    userLabel: 'Adresse e-mail Infomaniak', userPh: 'toi@exemple.fr',
    passHelp: 'Avec la double authentification, crée un « mot de passe d’application » dans ton compte Infomaniak.',
    url: (s, _u) => `https://${s.trim().replace(/\D/g, '')}.connect.kdrive.infomaniak.com/${TRAME_DIR}`,
    match: (u) => /\.connect\.kdrive\.infomaniak\.com/i.test(u),
  },
  {
    id: 'nextcloud', name: 'Nextcloud',
    server: { label: 'Adresse du serveur', placeholder: 'cloud.exemple.fr', help: 'Identifiant : celui qui figure dans l’adresse WebDAV de Nextcloud (Fichiers › Paramètres de fichiers), pas forcément ton e-mail. Trame range ton coffre (chiffré) dans un dossier « Trame ».' },
    userLabel: 'Identifiant', userPh: 'ton identifiant Nextcloud',
    passHelp: 'Conseillé : un mot de passe d’application (Paramètres › Sécurité › « Créer un mot de passe d’application »).',
    url: (s, u) => `${serverBase(s)}/remote.php/dav/files/${enc(u)}/${TRAME_DIR}`,
    match: (u) => /\/remote\.php\/dav\/files\//i.test(u) && !/cloud\.leviia\.com/i.test(u),
  },
  {
    id: 'owncloud', name: 'ownCloud',
    server: { label: 'Adresse du serveur', placeholder: 'owncloud.exemple.fr' },
    userLabel: 'Identifiant', userPh: 'ton identifiant ownCloud',
    passHelp: 'Conseillé : un mot de passe d’application (Paramètres › Sécurité).',
    url: (s, _u) => `${serverBase(s)}/remote.php/webdav/${TRAME_DIR}`,
    match: (u) => /\/remote\.php\/webdav\//i.test(u),
  },
  {
    id: 'leviia', name: 'Leviia',
    userLabel: 'Identifiant Leviia', userPh: 'ton identifiant Leviia',
    passHelp: 'Ton mot de passe Leviia, ou un mot de passe d’application si la double authentification est active.',
    url: (_s, u) => `https://cloud.leviia.com/remote.php/dav/files/${enc(u)}/${TRAME_DIR}`,
    match: (u) => /cloud\.leviia\.com/i.test(u),
  },
  {
    id: 'pcloud-eu', name: 'pCloud (Europe)',
    userLabel: 'Adresse e-mail pCloud', userPh: 'toi@exemple.fr',
    passHelp: 'Ton mot de passe pCloud. Compte créé aux États-Unis : choisis « pCloud (États-Unis) ».',
    url: () => `https://ewebdav.pcloud.com/${TRAME_DIR}`,
    match: (u) => /\/\/ewebdav\.pcloud\.com/i.test(u),
  },
  {
    id: 'pcloud-us', name: 'pCloud (États-Unis)',
    userLabel: 'Adresse e-mail pCloud', userPh: 'toi@exemple.fr',
    passHelp: 'Ton mot de passe pCloud.',
    url: () => `https://webdav.pcloud.com/${TRAME_DIR}`,
    match: (u) => /\/\/webdav\.pcloud\.com/i.test(u),
  },
  {
    id: 'koofr', name: 'Koofr',
    userLabel: 'Adresse e-mail Koofr', userPh: 'toi@exemple.fr',
    passHelp: 'Koofr demande un mot de passe d’application : Préférences › Mots de passe › « Générer un mot de passe ».',
    url: () => `https://app.koofr.net/dav/Koofr/${TRAME_DIR}`,
    match: (u) => /app\.koofr\.net\/dav\//i.test(u),
  },
]

/** Le préréglage qui correspond à une adresse enregistrée (null : NAS, autre serveur WebDAV ou adresse personnalisée). */
export function presetOf(url: string | undefined, user?: string): DavPreset | null {
  if (!url) return null
  const p = PRESETS.find((x) => x.match(url)) ?? null
  // avec l'identifiant : seulement si le formulaire du service redonne EXACTEMENT la même adresse
  // (sinon, réenregistrer changerait de dossier en silence : on montre l'adresse complète, comme pour un NAS)
  if (p && user !== undefined && p.url(serverOf(p, url), user) !== url) return null
  return p
}

/** Ce qu'on peut relire d'une adresse enregistrée pour pré-remplir le champ « serveur ». */
export function serverOf(p: DavPreset, url: string): string {
  if (p.id === 'kdrive') return url.match(/\/\/(\d+)\.connect\.kdrive/i)?.[1] ?? ''
  if (p.id === 'nextcloud' || p.id === 'owncloud') return url.replace(/\/remote\.php\/.*$/i, '').replace(/^https:\/\//i, '')
  return ''
}

/** « Numéro du kDrive » → « numéro du kDrive » : seule la 1re lettre baisse (les marques gardent leurs majuscules). */
const lower1 = (s: string) => s.charAt(0).toLowerCase() + s.slice(1)

/** Vérifie les champs d'un préréglage ; rend le message d'erreur et le champ à corriger, ou null. */
export function presetProblem(p: DavPreset, server: string, user: string): { msg: string; field: 'server' | 'user' } | null {
  if (p.server && !server.trim()) return { msg: `Indique : ${lower1(p.server.label)}.`, field: 'server' }
  if (p.id === 'kdrive' && !/^\d+$/.test(server.trim())) return { msg: 'Le numéro du kDrive ne contient que des chiffres (ex. 123456).', field: 'server' }
  if (p.server && p.id !== 'kdrive') { try { new URL(serverBase(server)) } catch { return { msg: 'Adresse du serveur invalide.', field: 'server' } } }
  if (!user.trim()) return { msg: `Indique : ${lower1(p.userLabel)}.`, field: 'user' }
  return null
}

/** Vérifie les champs d'un préréglage ; rend un message d'erreur ou null. */
export function presetError(p: DavPreset, server: string, user: string): string | null {
  return presetProblem(p, server, user)?.msg ?? null
}
