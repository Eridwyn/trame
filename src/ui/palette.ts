/**
 * Palette (Ctrl+K) : un seul champ.
 * - du texte : recherche dans les notes (Entrée ouvre la première, ou crée la note si rien ne correspond) ;
 * - « / » en tête : les commandes de Trame (/synchro, /theme sombre, /graphe…), proposées sous le champ pendant la frappe :
 *   Tab complète, ↑ ↓ choisissent, Entrée lance, Échap ferme.
 * Le même comportement sert au champ de recherche de la barre latérale (commandes seulement : la liste des notes
 * y fait déjà office de résultats) et au widget « Recherche » du tableau de bord.
 */
import type { App } from './app'
import { h, fold, fmtDate, modal } from './dom'
import { isOn, type ModuleId } from '../modules/modules'
import { isDesktop } from '../platform/desktop'
import { findPorts, loadPorts, type MyPort } from '../tools/ports'
import { helpTopics, openHelp } from './lazy'

export interface Command {
  name: string
  icon: string
  label: string
  /** autres mots qui la trouvent */
  also?: string[]
  /** réglages proposés après un espace (ex. /theme sombre) */
  args?: { name: string; label: string }[]
  mod?: ModuleId
  /** visible seulement si… */
  when?: (app: App) => boolean
  run: (app: App, arg: string) => void
}

let commands: Command[] = []
/** Les commandes sont fournies par l'appli (évite que la palette importe tout Trame). */
export function setCommands(list: Command[]) { commands = list }
export const available = (app: App) => commands.filter((c) => (!c.mod || isOn(c.mod)) && (!c.when || c.when(app)) && !(c.name === 'version-bureau' && isDesktop()))

interface Item { kind: 'cmd' | 'arg' | 'note' | 'help' | 'port' | 'new'; label: string; sub?: string; icon: string; complete?: string; run: () => void }

/** Commandes qui correspondent à ce qui suit le « / ». */
export function matchCommands(list: Command[], q: string): Command[] {
  const k = fold(q.trim())
  if (!k) return list
  // le nom d'abord, puis les synonymes, puis n'importe où ; le nom entier passe devant tout (« /ranger » puis Entrée)
  const rank = (c: Command) => {
    const name = fold(c.name), also = (c.also ?? []).map(fold)
    return name === k ? 0 : name.startsWith(k) ? 1 : also.some((a) => a.startsWith(k)) ? 2 : name.includes(k) || fold(c.label).includes(k) || also.some((a) => a.includes(k)) ? 3 : 4
  }
  return list.map((c) => [rank(c), c] as const).filter(([r]) => r < 4).sort((a, b) => a[0] - b[0]).map(([, c]) => c)
}

/** Mode commande : « / » seul, ou « / » + un mot qui correspond à une commande (sinon c'est une recherche, ex. /etc/hosts). */
export function cmdMode(app: App, v: string): boolean {
  if (!v.startsWith('/')) return false
  const word = v.slice(1).split(' ')[0]
  if (!word) return true
  if (/[/\\.:]/.test(word)) return false
  return matchCommands(available(app), word).length > 0
}

/**
 * Logique commune : un champ, une liste. `notes` : chercher aussi dans les notes (sinon, sans « / », rien n'est proposé).
 * Renvoie une fonction de nettoyage.
 */
export function attachPalette(app: App, input: HTMLInputElement, list: HTMLElement, opts: { notes: boolean; done?: () => void; limit?: number; recent?: boolean }): { refresh: () => void; active: () => boolean; destroy: () => void } {
  let items: Item[] = []
  let sel = 0
  let myPorts: MyPort[] = []
  const readPorts = () => { if (opts.notes && isOn('reseau')) loadPorts().then((l) => { myPorts = l; if (l.length && !timer && input.isConnected && input.value.trim()) refresh() }).catch((e) => console.warn('Trame : ports ajoutés illisibles', e)) }
  const id = (list.id ||= 'pal-' + Math.random().toString(36).slice(2, 8))
  list.setAttribute('role', 'listbox')
  input.setAttribute('aria-controls', id)
  input.setAttribute('aria-autocomplete', 'list')
  input.setAttribute('role', 'combobox')
  input.setAttribute('aria-expanded', 'false')
  // « / » + un mot qui ressemble à une commande ; « /etc/hosts », « /var/log » restent des recherches
  const isCmd = () => cmdMode(app, input.value)

  const compute = (): Item[] => {
    const v = input.value
    if (cmdMode(app, v)) {
      const [word, ...rest] = v.slice(1).split(' ')
      const arg = rest.join(' ')
      const all = available(app)
      const exact = all.find((c) => fold(c.name) === fold(word) || (c.also ?? []).some((a) => fold(a) === fold(word)))
      // « /theme » + espace : on passe aux réglages de la commande
      if (exact?.args && v.includes(' ')) {
        const k = fold(arg.trim())
        return exact.args.filter((a) => !k || fold(a.name).startsWith(k) || fold(a.label).includes(k)).map((a) => ({
          kind: 'arg', icon: exact.icon, label: `/${exact.name} ${a.name}`, sub: a.label, complete: `/${exact.name} ${a.name}`,
          run: () => exact.run(app, a.name),
        }))
      }
      return matchCommands(all, word).slice(0, opts.limit ?? 12).map((c) => ({
        kind: 'cmd', icon: c.icon, label: '/' + c.name, sub: c.label, complete: '/' + c.name + (c.args ? ' ' : ''),
        run: () => c.run(app, c === exact ? arg.trim() : ''),
      }))
    }
    if (!opts.notes) return []
    const q = v.trim()
    const limit = opts.limit ?? 8
    if (!q) {
      if (opts.recent === false) return []
      return [...app.store.active].sort((a, b) => b.updated - a.updated).slice(0, limit).map((n) => ({
        kind: 'note', icon: n.pinned ? '📌' : '📝', label: n.title || 'Sans titre', sub: `${n.folder} · ${fmtDate(n.updated)}`, run: () => app.open(n.id),
      }))
    }
    app.search.sync([...app.store.notes.values()])
    const hits = (app.search.run(q)?.hits ?? []).filter((x) => !x.trashed).slice(0, limit)
    const out: Item[] = hits.map((x) => { const n = app.store.get(x.id)!; return { kind: 'note' as const, icon: '📝', label: n.title || 'Sans titre', sub: n.folder, run: () => app.open(n.id) } }).filter((x) => x.label)
    // « comment faire… » : deux fiches de l'aide au plus, après les notes (dans une fenêtre séparée, l'aide n'y est pas)
    if (q.length > 2 && !app.solo) for (const t of helpTopics(q, () => { if (input.value === v && input.isConnected) refresh(true) }).slice(0, 2)) out.push({ kind: 'help', icon: '❔', label: t.title, sub: 'Aide', run: () => void openHelp(app, t.id) })
    if (!app.readOnly && !/^[-"#]|:/.test(q)) out.push({ kind: 'new', icon: '＋', label: `Créer la note « ${q} »`, run: () => app.newNote(q) })
    // « 3389 », « rdp » : la réponse en haut, lisible sans rien ouvrir (Entrée garde la première note, voir firstSel)
    const ports = available(app).find((c) => c.name === 'ports')
    if (ports) out.unshift(...findPorts(myPorts, q).map((r) => ({ kind: 'port' as const, icon: '🔌', label: `${r.port} ${r.proto} · ${r.service}`, sub: r.usage, run: () => ports.run(app, r.port) })))
    if (!hits.length && 'commande'.startsWith(fold(q))) out.unshift({ kind: 'cmd', icon: '/', label: 'Tape / pour les commandes', run: () => { input.value = '/'; refresh() } })
    return out
  }

  /** Un port affiché en haut ne prend pas la place de la première note : Entrée l'ouvre toujours. */
  const firstSel = () => (items[0]?.kind === 'port' ? Math.max(0, items.findIndex((x) => x.kind === 'note')) : 0)

  const render = () => {
    list.replaceChildren()
    list.hidden = !items.length
    input.setAttribute('aria-expanded', String(!!items.length))
    items.forEach((it, i) => {
      const row = h('div', { class: 'pal-item' + (i === sel ? ' on' : '') + ' ' + it.kind, id: `${id}-${i}` })
      row.setAttribute('role', 'option')
      row.setAttribute('aria-selected', String(i === sel))
      row.append(h('span', { class: 'pal-ic', textContent: it.icon }), h('span', { class: 'pal-l', textContent: it.label }), it.sub ? h('span', { class: 'pal-s', textContent: it.sub }) : '')
      row.onmousedown = (e) => e.preventDefault() // le champ garde le focus
      row.onclick = () => { sel = i; go() }
      list.append(row)
    })
    if (items.length) input.setAttribute('aria-activedescendant', `${id}-${sel}`)
    else input.removeAttribute('aria-activedescendant')
    list.querySelector('.pal-item.on')?.scrollIntoView({ block: 'nearest' })
  }
  let timer: ReturnType<typeof setTimeout> | null = null
  const refresh = (keep = false) => { if (timer) { clearTimeout(timer); timer = null } items = compute(); sel = keep ? Math.min(sel, Math.max(0, items.length - 1)) : firstSel(); render() }
  const go = () => {
    const it = items[sel]
    if (!it) return
    // commande à réglages tapée sans réglage : on propose les réglages au lieu de lancer
    if (it.kind === 'cmd' && it.complete?.endsWith(' ') && !input.value.includes(' ')) { input.value = it.complete; refresh(); return }
    input.value = ''
    items = []; render()
    opts.done?.()
    it.run()
  }
  // recherche dans les notes : un court délai pendant la frappe (commandes : tout de suite)
  const onInput = () => {
    if (!opts.notes || isCmd() || !input.value.trim()) { refresh(); return }
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => refresh(), 80)
  }
  const onKey = (e: KeyboardEvent) => {
    if (!opts.notes && !isCmd()) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!items.length) return
      e.preventDefault()
      sel = (sel + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
      render()
    } else if (e.key === 'Tab' && !e.shiftKey && items[sel]?.complete && input.value !== items[sel].complete) {
      e.preventDefault()
      input.value = items[sel].complete!
      refresh()
    } else if (e.key === 'Enter') {
      if (timer) refresh() // Entrée tapée avant la fin du délai : résultats à jour
      if (!items.length) return
      e.preventDefault(); e.stopPropagation()
      go()
    } else if (e.key === 'Escape' && isCmd() && !opts.done) {
      e.preventDefault(); e.stopPropagation()
      input.value = ''; items = []; render()
      input.dispatchEvent(new Event('input'))
    }
  }
  input.addEventListener('input', onInput)
  input.addEventListener('keydown', onKey)
  const blur = () => { if (!opts.done && isCmd()) setTimeout(() => { if (document.activeElement !== input) { items = []; render() } }, 150) }
  const focus = () => { readPorts(); if (isCmd()) refresh() }
  input.addEventListener('blur', blur)
  input.addEventListener('focus', focus)
  list.hidden = true
  readPorts()
  return {
    refresh: () => refresh(),
    active: isCmd,
    destroy: () => { if (timer) clearTimeout(timer); input.removeEventListener('input', onInput); input.removeEventListener('keydown', onKey); input.removeEventListener('blur', blur); input.removeEventListener('focus', focus) },
  }
}

// ------------------------------------------------------------------ fenêtre Ctrl+K
let openPal: (() => void) | null = null
export function openPalette(app: App, start = '') {
  if (openPal) { openPal(); return }
  const input = h('input', { type: 'text', class: 'pal-in', placeholder: 'Chercher une note… ou / pour une commande', autocomplete: 'off', spellcheck: false })
  input.setAttribute('aria-label', 'Chercher une note ou lancer une commande')
  const list = h('div', { class: 'pal-list' })
  const hint = h('div', { class: 'pal-hint', textContent: '↑ ↓ choisir · Tab compléter · Entrée ouvrir ou lancer · Échap fermer' })
  const box = h('div', { class: 'cmdpal' }, h('h2', { class: 'sr-only', textContent: 'Palette' }), input, list, hint)
  const ov = h('div', { class: 'overlay pal-ov' }, box)
  const done = () => { p.destroy(); release(); openPal = null }
  const release = modal(ov, box, done)
  const p = attachPalette(app, input, list, { notes: true, done })
  openPal = done
  input.value = start
  p.refresh()
  input.focus()
}

/**
 * Ctrl+K hors du texte de la note (dans la note, Ctrl+K reste « lien web »), et Ctrl+P partout
 * (comme Obsidian et VS Code ; pour imprimer : 📤 Partager › PDF).
 */
export function wirePalette(app: App) {
  document.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return
    const k = e.key.toLowerCase()
    if (k !== 'k' && k !== 'p') return
    const ed = app.editor?.view.dom
    if (k === 'k' && ed && ed.contains(e.target as Node)) return
    // une autre fenêtre est ouverte : pas de palette, mais pas non plus l'impression du navigateur
    if (document.querySelector('.overlay:not(.pal-ov)')) { if (k === 'p') e.preventDefault(); return }
    e.preventDefault(); e.stopPropagation()
    openPalette(app)
  }, true)
}
