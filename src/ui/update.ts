/**
 * Trame.exe : nouvelle version ? Vérifiée à chaque démarrage puis toutes les 3 h (bandeau « Mettre à
 * jour »), ou à la demande dans « Coffre et sécurité ». La mise à jour remplace l'exe sur la clé et relance Trame.
 */
import { h, dialog, toast } from './dom'
import { checkUpdate, installUpdate, type UpdateInfo } from '../platform/desktop'
import { updateBadge } from './whatsnew'

const LAST = 'trame:maj:last'

interface Host {
  commitEditor(): void
  store: { flush(): Promise<void> }
  sync: { syncNow(): Promise<void> }
  closeWindows?(): Promise<void>
  banner(msg: string, kind: 'warn' | 'error', id?: string): HTMLElement
}

/** Parties « En bref » des notes (toutes si aucune). Même découpe que scripts/notes.mjs. */
export function brief(md: string): string {
  const parts = md.replace(/\r\n/g, '\n').split(/^(?=### )/m)
  const keep = parts.filter((p) => /^### .*en bref/i.test(p))
  return (keep.length ? keep.join('\n') : md).trim()
}

/** Notes de version (markdown simple : ### titres, listes, **gras**, `code`) en éléments, sans HTML venu d'ailleurs. */
/**
 * Typographie des notes : espace insécable après « et avant » (le guillemet ne passe plus seul à la ligne),
 * apostrophe courbe entre deux lettres (audit 0.3.8 v5, interface M4). Pas dans le `code`.
 */
export const typo = (s: string) => s.replace(/« /g, '«\u00a0').replace(/ »/g, '\u00a0»').replace(/(\p{L})'(?=[\p{L}«])/gu, '$1’')

export function releaseNotes(md: string): Node[] {
  const inline = (s: string) => {
    const out: (Node | string)[] = []
    for (const [i, part] of s.split(/(\*\*[^*]+\*\*|`[^`]+`)/).entries()) {
      if (!part) continue
      if (i % 2 === 0) out.push(typo(part))
      else out.push(part.startsWith('**') ? h('b', { textContent: typo(part.slice(2, -2)) }) : h('code', { textContent: part.slice(1, -1) }))
    }
    return out
  }
  const nodes: Node[] = []
  let list: HTMLElement | null = null
  for (const raw of brief(md).split('\n')) {
    const l = raw.trim()
    if (!l) { list = null; continue }
    if (l.startsWith('### ')) { list = null; nodes.push(h('h4', {}, ...inline(l.slice(4)))); continue }
    if (l.startsWith('- ') || l.startsWith('* ')) {
      if (!list) { list = h('ul'); nodes.push(list) }
      list.append(h('li', {}, ...inline(l.slice(2))))
      continue
    }
    list = null
    nodes.push(h('p', {}, ...inline(l)))
  }
  return nodes.slice(0, 60)
}

/** Notes de version : zone qui défile, atteignable au clavier (Tab puis flèches) et nommée. */
export function notesBox(notes: string): HTMLElement {
  const box = h('div', { class: 'maj-notes', tabIndex: 0 }, ...releaseNotes(notes))
  box.setAttribute('role', 'region')
  box.setAttribute('aria-label', 'Notes de version')
  return box
}

async function install(app: Host, info: UpdateInfo) {
  const ok = await dialog({
    title: `Mettre à jour vers Trame ${info.derniere} ?`,
    body: h('div', {},
      h('p', { textContent: `Tu as la version ${info.actuelle}. Trame enregistre tout, range le coffre, remplace Trame.exe sur la clé puis se relance (quelques secondes).` }),
      info.notes ? notesBox(info.notes) : null,
    ),
    ok: 'Mettre à jour',
  })
  if (!ok) return
  toast('Mise à jour : téléchargement…', 60000)
  // plus rien ne peut être tapé pendant le téléchargement : Trame se ferme juste après, sans repasser par la fermeture
  const veil = h('div', { class: 'maj-veil', role: 'status', textContent: 'Mise à jour de Trame en cours… (tout est enregistré)' })
  const frozen = [...document.body.children].filter((x) => x !== veil)
  ;(document.activeElement as HTMLElement | null)?.blur?.()
  frozen.forEach((x) => x.setAttribute('inert', ''))
  document.body.append(veil)
  try {
    await app.closeWindows?.() // notes ouvertes à part : enregistrées, puis fermées (pas rouvertes au retour)
    app.commitEditor()
    await app.store.flush()
    await app.sync.syncNow()
    app.commitEditor()
    await app.store.flush()
    await installUpdate(info.url!)
  } catch (e) {
    frozen.forEach((x) => x.removeAttribute('inert')); veil.remove()
    await dialog({ title: 'Mise à jour impossible', body: String(e) + '. Rien n’a changé : ta version actuelle est intacte.', cancel: false })
  }
}

/** pendant que Trame tourne : nouveau coup d'œil toutes les 3 h (GitHub accepte 60 demandes par heure) */
const EVERY = 3 * 3600_000
/** version déjà annoncée par le bandeau (pas de nouveau bandeau pour la même) */
let shown = ''

/** Regarde s'il y a une nouvelle version ; si oui, bandeau « Mettre à jour ». Rien s'il n'y a rien. */
export async function updateCheck(app: Host) {
  if (document.getElementById('majBanner')) return
  try {
    const info = await checkUpdate()
    localStorage.setItem(LAST, String(Date.now()))
    if (!info.plusRecente || !info.url) return
    // badge discret : reste tant que la mise à jour n'est pas faite (même après « Plus tard »)
    updateBadge(info.derniere, () => void install(app, info))
    if (info.derniere === shown) return
    shown = info.derniere
    const b = app.banner(`Trame ${info.derniere} est disponible (tu as la ${info.actuelle}). `, 'warn', 'majBanner')
    b.append(
      h('button', { class: 'btn small', type: 'button', textContent: 'Mettre à jour', onclick: () => { b.remove(); void install(app, info) } }),
      ' ',
      // « Plus tard » : on n'en reparle qu'au prochain démarrage (ou pour une version encore plus récente)
      h('button', { class: 'btn small', type: 'button', textContent: 'Plus tard', onclick: () => b.remove() }),
    )
  } catch { /* hors ligne… : on réessaiera au prochain coup d'œil */ }
}

/** À chaque démarrage (après quelques secondes), puis toutes les 3 h tant que Trame est ouverte. */
export function watchUpdates(app: Host, firstAfter = 20_000) {
  setTimeout(() => void updateCheck(app), firstAfter)
  setInterval(() => void updateCheck(app), EVERY)
}

/** Bouton « Rechercher une mise à jour ». */
export async function manualUpdateCheck(app: Host) {
  toast('Recherche d’une mise à jour…')
  try {
    const info = await checkUpdate()
    localStorage.setItem(LAST, String(Date.now()))
    if (info.plusRecente && info.url) await install(app, info)
    else toast(`Trame est à jour (version ${info.actuelle}).`)
  } catch (e) {
    toast(String(e), 6000)
  }
}
