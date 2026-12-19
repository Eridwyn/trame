/**
 * Limites de débit du point de rendez-vous (audit 0.3.8) : personne ne doit pouvoir épuiser le quota gratuit
 * de Cloudflare (100 000 demandes par jour) en le bombardant. Strictes mais au-dessus d'un usage normal :
 * ouvrir un lien coûte 1 à 3 connexions, un appareil de l'auteur se reconnecte rarement.
 */
export const LIMITS = {
  /** connexions de lecteurs, par adresse IP et par minute */
  reader: 60,
  /** connexions d'appareils de l'auteur (création, révocation des liens), par adresse IP et par minute */
  host: 10,
  /** plafond de connexions (lecteurs + appareils de l'auteur) par adresse IP et par jour (UTC) */
  day: 500,
  /** messages d'une connexion de lecteur, par minute (une ouverture en envoie moins de 5) */
  readerMsgs: 30,
  /** messages d'une connexion d'appareil de l'auteur, par minute (une réponse par lecteur, révocations) */
  hostMsgs: 600,
} as const
export const MINUTE = 60_000

/** Fenêtre glissante simple en mémoire (secours quand la limite Cloudflare n'est pas branchée, essais locaux). */
export class Window<K> {
  private hits = new Map<K, number[]>()
  constructor(private max: number, private ms = MINUTE, private now: () => number = Date.now) {}
  /** nombre de clés suivies (essais) */
  get size() { return this.hits.size }
  /** connexion fermée : on l'oublie */
  forget(key: K) { this.hits.delete(key) }
  /** vrai si l'action passe ; faux si la limite est atteinte */
  hit(key: K): boolean {
    const t = this.now()
    const list = (this.hits.get(key) ?? []).filter((x) => t - x < this.ms)
    if (list.length >= this.max) { this.hits.set(key, list); return false }
    list.push(t)
    this.hits.set(key, list)
    if (this.hits.size > 10_000) for (const [k, v] of this.hits) if (!v.some((x) => t - x < this.ms)) this.hits.delete(k)
    return true
  }
}

/** Compteur du jour pour une adresse : rend le nouveau total (remis à zéro chaque jour, UTC). */
export function countDay(prev: { day: string; n: number } | undefined, now: number): { day: string; n: number } {
  const day = new Date(now).toISOString().slice(0, 10)
  return { day, n: prev?.day === day ? prev.n + 1 : 1 }
}
