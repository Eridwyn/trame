/**
 * Suivi du déploiement (0.3.8) : des compteurs ANONYMES par jour, pour savoir quand l'offre gratuite de
 * Cloudflare ne suffira plus. Aucune adresse IP, aucun identifiant de lien ou d'appareil, rien sur le
 * contenu : seulement des nombres (« 12 liens créés le 19/12 »). Rien n'est ajouté dans l'appli.
 * Écrits dans Analytics Engine (gratuit, ne coûte aucune demande), lisibles seulement par l'API Cloudflare
 * du compte : aucune page, aucun point d'accès public.
 */
import type { Stat } from './room'

export type Counts = Partial<Record<Stat, number>>
export type Day = { day: string; c: Counts }

/**
 * Ordre des nombres dans un point de données Analytics Engine (double1, double2…) : NE JAMAIS réordonner,
 * seulement ajouter à la fin (les relevés passés en dépendent). Voir rdv/LISEZ-MOI.md pour la requête.
 */
export const ORDER: Stat[] = ['req_worker', 'req_salon', 'msg_salon', 'req_compteur', 'lien_cree', 'ouverture', 'complet', 'auteur_absent', 'sans_reponse', 'revoque', 'notif_demandee', 'appareil_connecte', 'limite_minute', 'limite_jour']
/**
 * Écart minimal entre deux envois. Analytics Engine ne coûte aucune demande : envoi à la fin de chaque
 * événement (audit 0.3.8 : sinon ce qui restait en mémoire quand le salon s'endormait était perdu).
 */
export const FLUSH_EVERY = 0

export const today = (now = Date.now()) => new Date(now).toISOString().slice(0, 10)

/** Compteurs en mémoire d'une instance, envoyés par paquets au compteur central. */
export class Tally {
  private c: Counts = {}
  private last = 0
  add(k: Stat, n = 1) { this.c[k] = (this.c[k] ?? 0) + n }
  /** les compteurs à envoyer maintenant (et remis à zéro), ou null s'il est trop tôt ou qu'il n'y a rien */
  take(now = Date.now(), force = false): Counts | null {
    if (!force && now - this.last < FLUSH_EVERY) return null
    if (!Object.keys(this.c).length) return null
    const out = this.c
    this.c = {}
    this.last = now
    return out
  }
  /** envoi raté : on garde les compteurs pour la fois suivante */
  putBack(c: Counts) { for (const [k, n] of Object.entries(c)) this.add(k as Stat, n) }
}

/** Ajoute un paquet au jour donné. */
export function merge(into: Counts, add: Counts): Counts {
  const out = { ...into }
  for (const [k, n] of Object.entries(add)) if (typeof n === 'number' && Number.isFinite(n) && n > 0) out[k as Stat] = (out[k as Stat] ?? 0) + Math.floor(n)
  return out
}

/**
 * Demandes Cloudflare estimées d'après nos propres compteurs (à défaut des chiffres officiels) :
 * Worker = chaque appel ; Durable Objects = connexions + messages reçus / 20 (règle de facturation) + appels internes.
 */
export function estimate(c: Counts): { worker: number; objets: number } {
  const g = (k: Stat) => c[k] ?? 0
  return { worker: g('req_worker'), objets: Math.ceil(g('req_salon') + g('msg_salon') / 20 + g('req_compteur')) }
}
