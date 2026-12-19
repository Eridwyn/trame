/**
 * Suivi du déploiement (0.3.8) : des compteurs ANONYMES par jour, pour savoir quand l'offre gratuite de
 * Cloudflare ne suffira plus. Aucune adresse IP, aucun identifiant de lien ou d'appareil, rien sur le
 * contenu : seulement des nombres (« 12 liens créés le 19/12 »). Rien n'est ajouté dans l'appli.
 */
import type { Stat } from './room'

export type Counts = Partial<Record<Stat, number>>
export type Day = { day: string; c: Counts }

/** jours gardés */
export const KEEP_DAYS = 400
/** une instance n'envoie ses compteurs qu'une fois par minute au plus (chaque envoi coûte une demande) */
export const FLUSH_EVERY = 60_000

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
  return { worker: g('req_worker'), objets: Math.ceil(g('req_salon') + g('msg_salon') / 20 + g('req_compteur') + g('req_suivi')) }
}

const esc = (s: string) => s.replace(/[&<>"]/g, (x) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[x]!))
const nf = (n: number) => Math.round(n).toLocaleString('fr-FR')

export interface Official { day: string; worker: number; objets: number; trameWorker: number; trameObjets: number; pages: number | null }
export interface Download { tag: string; date: string; files: { name: string; n: number }[] }

export const FREE = { worker: 100_000, objets: 100_000 }

/** Page du tableau de suivi (HTML seul, sans script ni ressource extérieure). */
export function page(o: { days: Day[]; official: Official[] | null; downloads: Download[] | null; now: number }): string {
  const days = [...o.days].sort((a, b) => b.day.localeCompare(a.day)).slice(0, 30)
  const t = today(o.now)
  const off = o.official ? [...o.official].sort((a, b) => b.day.localeCompare(a.day)) : null
  const offToday = off?.find((x) => x.day === t) ?? null
  const mine = estimate(days.find((d) => d.day === t)?.c ?? {})
  // marge : chiffres officiels (compte entier, tous les Workers) si on les a, sinon notre estimation
  const usedW = offToday ? offToday.worker : mine.worker
  const usedO = offToday ? offToday.objets : mine.objets
  const hours = Math.max(1, (o.now - Date.parse(t)) / 3600e3)
  const proj = (n: number) => Math.round(n * 24 / hours)
  const bar = (used: number, max: number) => {
    const p = Math.min(100, used / max * 100)
    return `<div class="bar"><span style="width:${p.toFixed(1)}%" class="${p > 80 ? 'hot' : p > 50 ? 'warm' : ''}"></span></div>`
  }
  const row = (cells: (string | number)[], th = false) => `<tr>${cells.map((c) => th ? `<th>${c}</th>` : `<td>${typeof c === 'number' ? nf(c) : c}</td>`).join('')}</tr>`
  const g = (c: Counts, k: Stat) => c[k] ?? 0
  // coût moyen d'une ouverture et d'un appareil, d'après les 30 derniers jours
  const sum = days.reduce<Counts>((a, d) => merge(a, d.c), {})
  const cost = estimate(sum)
  const opens = g(sum, 'ouverture') + g(sum, 'auteur_absent') + g(sum, 'complet')
  const total = cost.worker + cost.objets
  const dl = o.downloads ?? []
  const exe = (r: Download) => r.files.filter((x) => /^Trame-(setup\.exe|windows\.zip)$/.test(x.name)).reduce((a, x) => a + x.n, 0)
  const dlTotal = dl.reduce((a, r) => a + exe(r), 0)
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>Trame : suivi du déploiement</title><style>
body{font:15px/1.5 system-ui,sans-serif;max-width:980px;margin:24px auto;padding:0 16px;color:#1f2430;background:#fafaf7}
h1{font-size:22px}h2{font-size:17px;margin-top:28px}table{border-collapse:collapse;width:100%;font-size:14px}
th,td{padding:5px 8px;border-bottom:1px solid #e4e2da;text-align:right}th:first-child,td:first-child{text-align:left;white-space:nowrap}
th{color:#5b6070;font-weight:600}.muted{color:#6b7080;font-size:13px}.card{background:#fff;border:1px solid #e4e2da;border-radius:10px;padding:14px 16px;margin:10px 0}
.bar{height:10px;background:#eceae2;border-radius:5px;overflow:hidden;margin:6px 0}.bar span{display:block;height:100%;background:#6b5bd6}
.bar span.warm{background:#d99a2b}.bar span.hot{background:#c8423b}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:10px}
.big{font-size:22px;font-weight:650}</style></head><body>
<h1>Trame : suivi du déploiement</h1>
<p class="muted">Compteurs anonymes (aucune adresse, aucun identifiant, rien sur le contenu). Mis à jour à chaque visite ; jour = UTC. Page à ne pas partager.</p>
<h2>Marge sur l'offre gratuite Cloudflare aujourd'hui</h2>
<div class="grid">
<div class="card">Demandes Workers ${offToday ? '(compte entier, tous tes Workers)' : '(estimation, point de rendez-vous seul)'}<div class="big">${nf(usedW)} / ${nf(FREE.worker)}</div>${bar(usedW, FREE.worker)}<span class="muted">À ce rythme : ~${nf(proj(usedW))} sur la journée</span></div>
<div class="card">Demandes Durable Objects ${offToday ? '(compte entier)' : '(estimation)'}<div class="big">${nf(usedO)} / ${nf(FREE.objets)}</div>${bar(usedO, FREE.objets)}<span class="muted">À ce rythme : ~${nf(proj(usedO))} sur la journée</span></div>
</div>
${off ? '' : '<p class="muted">Chiffres officiels de Cloudflare indisponibles (jeton de lecture des statistiques non branché) : estimation d\'après nos propres compteurs.</p>'}
<div class="card"><b>Ce que coûte Trame en moyenne (30 derniers jours)</b><br>
${opens ? `Une ouverture de lien : ~${(total / Math.max(1, opens)).toFixed(1)} demandes, tout compris (appareils connectés inclus).` : 'Pas encore assez d\'ouvertures de lien pour une moyenne.'}
${opens ? `<br>Au rythme actuel, l'offre gratuite tient jusqu'à ~${nf(FREE.objets / Math.max(1, total / Math.max(1, opens)))} ouvertures de lien par jour (hors autres Workers du compte).` : ''}</div>
<h2>Point de rendez-vous, par jour</h2>
<table>${row(['Jour', 'Liens créés', 'Ouvertures', 'Version complète servie', 'Auteur hors ligne', 'Révocations', 'Appareils connectés', 'Bloqués (minute / jour)', 'Demandes estimées'], true)}
${days.map((d) => { const e = estimate(d.c); return row([d.day, g(d.c, 'lien_cree'), g(d.c, 'ouverture'), g(d.c, 'complet'), g(d.c, 'auteur_absent'), g(d.c, 'revoque'), g(d.c, 'appareil_connecte'), `${nf(g(d.c, 'limite_minute'))} / ${nf(g(d.c, 'limite_jour'))}`, e.worker + e.objets]) }).join('')}
</table>
${off ? `<h2>Chiffres officiels Cloudflare</h2><table>${row(['Jour', 'Workers (compte)', 'dont rendez-vous', 'Durable Objects (compte)', 'dont rendez-vous', 'Pages vues trame.markcha.fr'], true)}
${off.map((x) => row([x.day, x.worker, x.trameWorker, x.objets, x.trameObjets, x.pages ?? '–'])).join('')}</table>
<p class="muted">Pages vues = pages HTML servies par trame.markcha.fr (statistiques du domaine chez Cloudflare, sans cookie ni script sur le site).</p>` : ''}
<h2>Téléchargements de Trame.exe (GitHub)</h2>
${o.downloads ? `<p>${nf(dlTotal)} téléchargements de Trame.exe en tout.</p><table>${row(['Version', 'Publiée le', 'Installation (setup)', 'Portable (zip)', 'dont mises à jour auto (~)', 'Total'], true)}
${dl.map((r) => { const f = (n: string) => r.files.find((x) => x.name === n)?.n ?? 0; return row([esc(r.tag), r.date, f('Trame-setup.exe'), f('Trame-windows.zip'), f('SHA256SUMS.version.sig'), exe(r)]) }).join('')}</table>
<p class="muted">« Mises à jour auto » : Trame.exe télécharge la signature de la version avant de se mettre à jour, on la compte (à peu près). Les aperçus de PR ne sont pas comptés.</p>` : '<p class="muted">GitHub injoignable pour l\'instant.</p>'}
</body></html>`
}
