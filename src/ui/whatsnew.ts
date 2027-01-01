/**
 * Mises à jour visibles (0.3.8) :
 *  - « Quoi de neuf » : au premier lancement après une mise à jour (Trame.exe ou web), une fenêtre résume
 *    en quelques lignes ce qui a changé depuis la version qu'on avait ; rouvrable à tout moment
 *    (numéro de version à côté de « Trame », palette « /nouveautes », À propos) ;
 *  - badge « Nouvelle version » : discret, dans la barre latérale, tant qu'une version plus récente attend
 *    (il reste même après « Plus tard » sur le bandeau).
 */
import list from 'virtual:nouveautes'
import { version } from '../../package.json'
import { h, dialog } from './dom'
import { releaseNotes } from './update'

/** Dernière version dont on a montré (ou sauté, au tout premier lancement) les nouveautés. */
export const SEEN = 'trame-vu'
export const SITE_NEWS = 'https://trame.markcha.fr/nouveautes'

/** 0.3.10 > 0.3.9 ; une version illisible compte pour 0. */
export function cmpVersion(a: string, b: string): number {
  const p = (s: string) => s.split('.').map((x) => Number.parseInt(x, 10) || 0)
  const x = p(a), y = p(b)
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0)
    if (d) return Math.sign(d)
  }
  return 0
}

/** Les versions plus récentes que `seen`, jusqu'à `current` comprise (au plus `max`). */
export function newsSince(seen: string, current = version, all = list, max = 5) {
  return all.filter((x) => cmpVersion(x.v, seen) > 0 && cmpVersion(x.v, current) <= 0 && x.md).slice(0, max)
}

function body(items: { v: string; md: string }[]): HTMLElement {
  const box = h('div', { class: 'maj-notes news-notes', tabIndex: 0 })
  box.setAttribute('role', 'region')
  box.setAttribute('aria-label', 'Nouveautés')
  for (const it of items) box.append(h('h4', { textContent: `Version ${it.v}` }), ...releaseNotes(it.md))
  return h('div', {},
    box,
    h('p', { class: 'muted small' }, 'Toutes les versions : ', h('a', { href: SITE_NEWS, target: '_blank', rel: 'noopener', textContent: 'trame.markcha.fr/nouveautes' })))
}

/** Fenêtre « Quoi de neuf » : depuis `seen` (après une mise à jour) ou les dernières versions (à la demande). */
export function showWhatsNew(seen?: string): Promise<unknown> {
  const items = seen ? newsSince(seen) : list.filter((x) => x.md && cmpVersion(x.v, version) <= 0).slice(0, 3)
  return dialog({
    title: seen ? `✨ Quoi de neuf dans Trame ${version}` : `✨ Nouveautés de Trame`,
    body: items.length ? body(items) : h('p', { textContent: `Tu as Trame ${version}.` }),
    ok: 'C’est noté', cancel: false,
  })
}

/** La dernière version qui n'écrivait pas encore `trame-vu` (la clé existe depuis la 0.3.8). */
export const BEFORE_SEEN = '0.3.7'

/**
 * Au démarrage : rien au tout premier lancement (on note la version) ; la fenêtre une seule fois après
 * chaque mise à jour. Rend vrai si elle a été montrée.
 * existed : le coffre existait déjà avant ce lancement. Sans `trame-vu`, ce n'est alors pas un tout premier
 * lancement mais une mise à jour depuis la 0.3.7 ou avant (audit 0.3.8 v4, ci I1) : on montre depuis la 0.3.7.
 */
export async function whatsNewOnStart(existed = false, store: Pick<Storage, 'getItem' | 'setItem'> = localStorage): Promise<boolean> {
  const seen = store.getItem(SEEN) ?? (existed ? BEFORE_SEEN : null)
  store.setItem(SEEN, version)
  return showIfNews(seen)
}
/**
 * 0.3.11 : tout premier lancement (rien à montrer) : la version est notée TOUT DE SUITE. Avant, elle l'était
 * 1,5 s après l'ouverture : un coffre créé puis rouvert dans ce délai était pris pour une mise à jour depuis
 * la 0.3.7 (« Quoi de neuf » montré à tort). Rend la fonction à lancer plus tard (fenêtre, s'il y a du neuf).
 */
export function whatsNewLater(existed = false, store: Pick<Storage, 'getItem' | 'setItem'> = localStorage): () => Promise<boolean> {
  if (store.getItem(SEEN) === null && !existed) { store.setItem(SEEN, version); return async () => false }
  return () => whatsNewOnStart(existed, store)
}
async function showIfNews(seen: string | null): Promise<boolean> {
  if (!seen || cmpVersion(version, seen) <= 0 || !newsSince(seen).length) return false
  await showWhatsNew(seen)
  return true
}

let late: [string | null, (() => void)?] | null = null
/** La barre latérale vient d'être posée : le badge arrivé trop tôt s'y montre. */
export const lateBadge = () => { if (late) updateBadge(...late) }
/** Badge discret « Nouvelle version » (barre latérale) : `run` lance la mise à jour. '' = numéro inconnu (web), null = on le retire. */
export function updateBadge(next: string | null, run?: () => void) {
  const b = document.getElementById('majBadge') as HTMLButtonElement | null
  late = b ? null : [next, run] // Trame encore verrouillée : montré dès que la barre latérale existe
  if (!b) return
  b.hidden = next === null
  // audit 0.3.8 : barre latérale repliée, le badge est caché avec elle : une pastille sur ⟩⟩ signale la mise à jour
  const open = document.getElementById('sideOpen')
  if (open) {
    open.classList.toggle('has-maj', next !== null)
    open.setAttribute('aria-label', next === null ? 'Afficher la barre latérale' : 'Afficher la barre latérale (nouvelle version disponible)')
    open.title = next === null ? 'Afficher la barre latérale (Ctrl+²)' : 'Afficher la barre latérale (Ctrl+²) : une nouvelle version de Trame est disponible'
  }
  if (next === null) return
  b.textContent = next ? `⬆ Trame ${next} disponible` : '⬆ Nouvelle version prête'
  b.title = `Une nouvelle version de Trame${next ? ` (${next})` : ''} est prête : clique pour mettre à jour (tu as la ${version}).`
  b.onclick = () => run?.()
}

export { version as appVersion }
