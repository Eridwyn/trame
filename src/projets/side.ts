/** La barre latérale : À ranger, Projets, puis les dossiers ; dans un projet, seulement ce qui le concerne. */
import type { App } from '../ui/app'
import { h, popMenu } from '../ui/dom'
import { askProject, FOLDER } from './offer'
import { active, countByProject, dropProject, inbox, nameOf, project, projects } from './projets'

export function sideProjects(app: App, box: HTMLElement) {
  if (!active()) { box.replaceChildren(); return } // aucun projet : la barre reste celle d'avant
  const counts = countByProject(app)
  const row = (label: string, count: number | null, on: boolean, run: () => void, cls = '') => {
    const d = h('div', { class: 'folder pj-side ' + cls + (on ? ' active' : '') }, h('span', { class: 'pj-ic', innerHTML: cls.includes('box') || cls.includes('up') ? '' : FOLDER }), h('span', { class: 'fname', textContent: label }), count === null ? '' : h('span', { class: 'count', textContent: String(count) }))
    d.setAttribute('role', 'button'); d.tabIndex = 0; d.onclick = run
    d.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); run() } }
    return d
  }
  const at = app.pageKey
  if (app.scope) {
    const f = app.scope, p = project(f)
    box.replaceChildren(row('‹ Tout Trame', null, false, () => app.enter(null), 'up'), row(nameOf(f), counts.get(f) ?? 0, at === 'p:' + f, () => app.showProject(f), 'big'),
      ...(p?.links.length ? [h('div', { class: 'pj-sidelinks' }, h('span', { textContent: 'lié à' }), ...p.links.map((o) => h('button', { type: 'button', textContent: nameOf(o), onclick: () => app.showProject(o) })))] : []))
    return
  }
  const n = inbox(app).length, add = h('button', { textContent: '＋', title: 'Nouveau projet' })
  add.setAttribute('aria-label', 'Nouveau projet'); add.onclick = () => void askProject(app)
  box.replaceChildren(row('📥 À ranger', n, at === 'tri', () => app.showSort('ranger'), 'box' + (n ? ' some' : '')), h('div', { class: 'section-title' }, 'Projets ', app.readOnly ? '' : add), ...projects().map((p) => {
    const d = row(nameOf(p.f), counts.get(p.f) ?? 0, at === 'p:' + p.f, () => app.showProject(p.f))
    if (!app.readOnly) d.oncontextmenu = (e) => { e.preventDefault(); popMenu(e.clientX, e.clientY, [{ label: '✎ Renommer…', act: () => void app.renameFolder(p.f) }, { label: '📁 Redevenir un simple dossier', act: () => void dropProject(p.f).then(() => app.afterFiling()) }]) }
    return d
  }))
}
