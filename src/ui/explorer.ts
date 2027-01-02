/**
 * Barre latérale repliable / élargissable, et « mode exploration » : toutes les notes en pleine page,
 * façon explorateur de fichiers (cartes ou liste, tri, filtre, aperçu, sélection multiple,
 * glisser vers un dossier). Repris de l'ancien carnet.
 */
import { placeForNew } from '../projets/projets'
import type { JSONContent } from '@tiptap/core'
import type { App } from './app'
import type { Note } from '../model'
import { h, toast, dialog, fold } from './dom'
import { isPhone } from './phone'
import { altKey, ctrlKey } from './keys'
import { folderTree, inFolder, leafName, parentName, renamedIn, ancestors } from '../clip/folder'
import * as media from '../store/media'
import { noteBodyNode } from '../share/render'
import { AfterPaint, appendInChunks } from './later'
import { maskDoc } from '../secret/mask'
import { blurredUrl, HIDDEN_IMAGE, zoned } from '../secret/redact'
import { visibleDoc } from '../editor/table/visible'
import { nearLoader, thumbUrl } from './thumbs'

const ls = (k: string, d: string) => localStorage.getItem(k) ?? d
const save = (k: string, v: string) => localStorage.setItem(k, v)

// ------------------------------------------------------------------ barre latérale
/** ⟨⟨ / ⟩⟩ / Ctrl+² pour masquer ou montrer, poignée pour élargir (largeur retenue). */
export function wireSide(app: App) {
  const root = document.documentElement
  const side = document.querySelector<HTMLElement>('.side')!
  const maxW = () => Math.max(320, Math.round(innerWidth * 0.7))
  let w = Number(ls('trame-sidew', '300')) || 300
  const applyW = () => { w = Math.min(Math.max(w, 220), maxW()); root.style.setProperty('--sidew', w + 'px') }
  applyW()
  const setCol = (c: boolean) => { document.body.classList.toggle('sidecol', c); save('trame-sidecol', c ? '1' : '0') }
  if (ls('trame-sidecol', '0') === '1') setCol(true)
  document.getElementById('sideTog')!.onclick = () => setCol(true)
  document.getElementById('sideOpen')!.onclick = () => setCol(false)
  const grip = document.getElementById('sgrip')!
  grip.addEventListener('pointerdown', (e) => {
    e.preventDefault(); grip.setPointerCapture(e.pointerId); document.body.classList.add('sresizing')
    const x0 = e.clientX, w0 = side.getBoundingClientRect().width
    const mv = (ev: PointerEvent) => { const nw = w0 + ev.clientX - x0; if (nw < 140) { setCol(true); up(); return } w = nw; applyW() }
    const up = () => { grip.removeEventListener('pointermove', mv); grip.removeEventListener('pointerup', up); document.body.classList.remove('sresizing'); save('trame-sidew', String(Math.round(w))) }
    grip.addEventListener('pointermove', mv); grip.addEventListener('pointerup', up)
  })
  grip.addEventListener('dblclick', () => { w = w > 360 ? 300 : Math.round(innerWidth * 0.45); applyW(); save('trame-sidew', String(w)) })
  addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && (e.code === 'Backquote' || e.code === 'Backslash' || e.code === 'IntlBackslash')) {
      if (isPhone()) return
      e.preventDefault(); setCol(!document.body.classList.contains('sidecol'))
    }
  }, true)
  addEventListener('resize', () => { if (w > maxW()) applyW() })
  // Alt+E : explorateur pleine page (Ctrl+Maj+E reste à « Centrer » dans la note)
  document.addEventListener('keydown', (e) => {
    if (altKey(e, 'e') && !isPhone() && !document.querySelector('.overlay')) {
      e.preventDefault(); e.stopPropagation()
      if (current?.opened) current.hide(); else openExplorer(app)
    }
  }, true)
}

// ------------------------------------------------------------------ explorateur
const ALL = '__all', RECENT = '__recent', PIN = '__pin'
type Sort = 'upd' | 'cre' | 'az' | 'za' | 'len' | 'fold'
const label = (f: string) => f === ALL ? '📚 Toutes les notes' : f === PIN ? '📌 Épinglées' : f === RECENT ? '🕒 Récentes (7 jours)' : '📁 ' + f
const recent = (n: Note) => n.updated > Date.now() - 7 * 864e5
const short = (t: number) => new Date(t).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' })
const plural = (k: number) => (k > 1 ? 's' : '')

/** Première image (ou dessin) de la note, pour la vignette. */
function firstImage(d: JSONContent): JSONContent | null {
  if ((d.type === 'image' || d.type === 'drawing' || d.type === 'inkImage') && typeof d.attrs?.src === 'string') return d
  for (const c of d.content ?? []) { const s = firstImage(c); if (s) return s }
  return null
}
function icon(d: JSONContent): string {
  const types = new Set<string>()
  const walk = (n: JSONContent) => { if (n.type) types.add(n.type); n.content?.forEach(walk) }
  walk(d)
  return types.has('codeBlock') ? '💻' : types.has('table') ? '📊' : types.has('youtube') ? '🎬' : types.has('taskList') ? '☑️' : '📝'
}

let current: Explorer | null = null
export function openExplorer(app: App) {
  if (app.solo) { app.solo.ask('command', 'explorateur'); return }
  if (isPhone()) return
  current ??= new Explorer(app)
  current.show()
}

class Explorer {
  private xf = ls('trame-xpf', ALL)
  private view = ls('trame-xpv', 'grid') as 'grid' | 'list'
  private sort = ls('trame-xps', 'upd') as Sort
  private pv = ls('trame-xppv', '1') === '1'
  private sel = new Set<string>()
  private anchor: string | null = null
  private shown: Note[] = []
  /** filtre tapé : la lettre s'affiche d'abord, les cartes juste après (la dernière frappe gagne) */
  private typed = new AfterPaint(() => this.renderMain())
  private stopMain: (() => void) | null = null
  private near: ReturnType<typeof nearLoader> | null = null
  private isOpen = false
  private dragIds: string[] | null = null
  private dragFolder: string | null = null
  private root: HTMLElement
  private tree: HTMLElement
  private main: HTMLElement
  private prev: HTMLElement
  private body: HTMLElement
  private q: HTMLInputElement
  private msel: HTMLSelectElement
  private sortSel: HTMLSelectElement

  constructor(private app: App) {
    const btn = (id: string, text: string, title: string, cls = 'xbtn') => h('button', { class: cls, id, type: 'button', textContent: text, title })
    this.q = h('input', { id: 'xpQ', type: 'search', placeholder: 'Filtrer les notes… (titre, contenu, dossier)', autocomplete: 'off' })
    this.msel = h('select', { class: 'xp-msel', title: 'Dossier' })
    this.sortSel = h('select', { title: 'Trier par' })
    for (const [v, t] of [['upd', 'Modifiée récemment'], ['cre', 'Créée récemment'], ['az', 'Titre A → Z'], ['za', 'Titre Z → A'], ['len', 'Plus longues'], ['fold', 'Par dossier']]) this.sortSel.append(h('option', { value: v, textContent: t }))
    this.sortSel.value = this.sort
    this.tree = h('nav', { class: 'xp-tree' })
    this.main = h('div', { class: 'xp-main', tabIndex: 0 })
    this.prev = h('aside', { class: 'xp-prev' }); this.prev.setAttribute('aria-label', 'Aperçu de la note')
    this.body = h('div', { class: 'xp-body' }, this.tree, this.main, this.prev)
    const grid = btn('xpGrid', '▦', 'Vue en cartes'), list = btn('xpList', '☰', 'Vue en liste')
    const pvB = btn('xpPv', '👁 Aperçu', 'Afficher / masquer l’aperçu'), newF = btn('xpNewF', '＋ Dossier', 'Nouveau dossier')
    const newN = btn('xpNewN', '＋ Note', 'Nouvelle note dans ce dossier', 'xbtn pri'), close = btn('xpClose', '✕', 'Fermer (Échap)')
    this.root = h('div', { class: 'xp', id: 'xp' },
      h('div', { class: 'xp-head' }, h('h2', { textContent: '🗂 Mes notes' }), this.msel, h('div', { class: 'xs' }, h('span', { textContent: '⌕' }), this.q), this.sortSel,
        h('span', { class: 'xseg' }, grid, list), pvB, newF, newN, close),
      this.body)
    this.root.setAttribute('role', 'dialog'); this.root.setAttribute('aria-label', 'Exploration des notes')
    document.body.append(this.root)

    close.onclick = () => this.hide()
    grid.onclick = () => { this.view = 'grid'; save('trame-xpv', 'grid'); this.renderMain() }
    list.onclick = () => { this.view = 'list'; save('trame-xpv', 'list'); this.renderMain() }
    pvB.onclick = () => { this.pv = !this.pv; save('trame-xppv', this.pv ? '1' : '0'); this.renderMain() }
    this.sortSel.onchange = () => { this.sort = this.sortSel.value as Sort; save('trame-xps', this.sort); this.renderMain() }
    this.q.oninput = () => this.typed.schedule()
    this.msel.onchange = () => this.go(this.msel.value)
    newF.onclick = async () => { const f = await this.app.addFolder(); if (f) this.go(f) }
    newN.onclick = () => this.newHere()
    this.tree.onclick = (e) => {
      const t = e.target as HTMLElement
      const act = t.closest<HTMLElement>('[data-fsub],[data-fren],[data-fdel]')
      if (act) { e.stopPropagation(); void this.folderAction(act); return }
      const f = t.closest<HTMLElement>('[data-xf]'); if (f) this.go(f.dataset.xf!)
    }
    this.body.addEventListener('click', (e) => this.onClick(e))
    this.body.addEventListener('contextmenu', (e) => {
      const f = (e.target as HTMLElement).closest<HTMLElement>('[data-fdrag], .xfold[data-xf]')
      const k = f?.dataset.fdrag ?? f?.dataset.xf
      if (k && !k.startsWith('__')) this.app.folderMenu(k, e)
    })
    this.body.addEventListener('change', (e) => {
      const s = e.target as HTMLSelectElement
      if (s.matches('select[data-act="move"]') && s.value) void this.moveTo(this.selIds(), s.value)
    })
    this.main.addEventListener('dblclick', (e) => { const it = (e.target as HTMLElement).closest<HTMLElement>('[data-id]'); if (it) this.openNote(it.dataset.id!) })
    this.wireDrag()
    document.addEventListener('keydown', (e) => this.onKey(e), true)
    app.store.onChange(() => { if (this.isOpen) this.render() })
  }

  show() {
    this.app.commitEditor()
    this.isOpen = true
    document.body.classList.add('xpon')
    const cur = this.app.current
    if (cur && !cur.trashed && !this.sel.size) { this.sel = new Set([cur.id]); this.anchor = cur.id }
    this.render()
    setTimeout(() => { this.main.focus({ preventScroll: true }); this.main.querySelector('.sel')?.scrollIntoView({ block: 'nearest' }) }, 30)
  }
  hide() { this.isOpen = false; document.body.classList.remove('xpon'); this.near?.stop(); this.near = null }
  get opened() { return this.isOpen }

  private notes() { return this.app.store.active }
  private folders() { return folderTree(this.app.allFolders()).map((r) => r.key) }
  private words(n: Note) { return this.app.search.words(n.id) }

  private list(): { l: Note[]; q: string } {
    this.app.search.sync([...this.app.store.notes.values()])
    const qRaw = this.q.value.trim()
    if (!(this.xf.startsWith('__') || this.folders().includes(this.xf))) this.xf = ALL
    let l = this.notes().filter((n) => this.xf === ALL || (this.xf === PIN ? n.pinned : this.xf === RECENT ? recent(n) : n.folder === this.xf))
    if (qRaw) {
      const ids = new Set(this.app.search.query(qRaw).map((r) => r.id))
      const fq = fold(qRaw)
      l = l.filter((n) => ids.has(n.id) || fold(n.title + ' ' + n.folder).includes(fq))
    }
    const tt = (n: Note) => (n.title || 'Sans titre').toLocaleLowerCase('fr')
    const cmp: Record<Sort, (a: Note, b: Note) => number> = {
      upd: (a, b) => b.updated - a.updated, cre: (a, b) => b.created - a.created,
      az: (a, b) => tt(a).localeCompare(tt(b), 'fr'), za: (a, b) => tt(b).localeCompare(tt(a), 'fr'),
      len: (a, b) => this.words(b) - this.words(a), fold: (a, b) => a.folder.localeCompare(b.folder, 'fr') || b.updated - a.updated,
    }
    const c = cmp[this.sort] ?? cmp.upd
    l.sort((a, b) => ((this.sort === 'upd' || this.sort === 'cre') ? Number(b.pinned) - Number(a.pinned) : 0) || c(a, b))
    return { l, q: qRaw }
  }

  private render() {
    if (!this.isOpen) return
    if (!this.xf.startsWith('__') && !this.app.allFolders().includes(this.xf)) this.xf = this.app.folder.startsWith('__') ? ALL : this.app.folder
    this.renderTree(); this.renderMain()
  }

  private folderActs(f: string) {
    return h('span', { class: 'xfa' },
      h('button', { type: 'button', textContent: '＋', title: 'Nouveau sous-dossier', data: { fsub: f } }),
      h('button', { type: 'button', textContent: '✎', title: 'Renommer le dossier', data: { fren: f } }),
      h('button', { type: 'button', textContent: '×', title: 'Supprimer le dossier (vide)', data: { fdel: f } }))
  }

  private renderTree() {
    const counts = new Map<string, number>()
    for (const n of this.notes()) counts.set(n.folder, (counts.get(n.folder) ?? 0) + 1)
    const item = (f: string, c: number, depth = 0) => {
      const d = h('div', { class: 'xf' + (this.xf === f ? ' active' : '') }, h('span', { class: 'n', textContent: depth ? '📁 ' + leafName(f) : label(f) }), h('span', { class: 'c', textContent: String(c) }))
      d.dataset.xf = f
      if (depth) d.style.paddingLeft = 10 + depth * 14 + 'px'
      if (f !== ALL && f !== RECENT) d.dataset.drop = '1'
      if (!f.startsWith('__')) { d.append(this.folderActs(f)); d.title = f + ' · clic droit : options · glisse-le sur un autre dossier pour l’y ranger'; d.draggable = true; d.dataset.fdrag = f }
      return d
    }
    const notes = this.notes()
    this.tree.replaceChildren(item(ALL, notes.length), item(RECENT, notes.filter(recent).length), item(PIN, notes.filter((n) => n.pinned).length), h('hr'),
      ...folderTree(this.app.allFolders()).map((r) => item(r.key, counts.get(r.key) ?? 0, r.depth)))
    this.msel.replaceChildren(...[ALL, RECENT, PIN, ...this.folders()].map((f) => h('option', { value: f, textContent: label(f), selected: f === this.xf })))
  }

  private renderMain() {
    const { l, q } = this.list()
    this.shown = l
    for (const id of [...this.sel]) if (!l.some((n) => n.id === id)) this.sel.delete(id)
    const counts = new Map<string, number>()
    for (const n of this.notes()) counts.set(n.folder, (counts.get(n.folder) ?? 0) + 1)
    const out: Node[] = []
    const crumb = h('div', { class: 'xp-crumb' })
    if (this.xf === ALL) crumb.append(h('b', { textContent: '📚 Toutes les notes' }))
    else {
      crumb.append(h('a', { textContent: '📚 Toutes', data: { go: ALL } }))
      if (!this.xf.startsWith('__')) for (const a of ancestors(this.xf)) crumb.append(' › ', h('a', { textContent: leafName(a), data: { go: a } }))
      crumb.append(' › ', h('b', { textContent: this.xf.startsWith('__') ? label(this.xf) : '📁 ' + leafName(this.xf) }))
    }
    crumb.append(` · ${l.length} note${plural(l.length)}${q ? ' trouvée' + plural(l.length) : ''}`)
    out.push(crumb, h('div', { class: 'xp-sel', id: 'xpSel' }))
    // dossiers du niveau affiché : ceux du premier niveau sur « Toutes les notes », les sous-dossiers dans un dossier
    const kids = q || (this.xf.startsWith('__') && this.xf !== ALL) ? [] : this.folders().filter((f) => parentName(f) === (this.xf === ALL ? null : this.xf))
    if (kids.length) {
      out.push(h('div', { class: 'xp-h', textContent: this.xf === ALL ? 'Dossiers' : 'Sous-dossiers' }))
      out.push(h('div', { class: 'xp-folders' }, ...kids.map((f) => {
        const k = counts.get(f) ?? 0
        const d = h('div', { class: 'xfold', title: 'Ouvrir le dossier · glisse une note ici pour l’y déplacer' },
          h('span', { class: 'ic', textContent: '📁' }), h('div', { class: 'fx' }, h('div', { class: 'nm', textContent: leafName(f) }), h('div', { class: 'ct', textContent: `${k} note${plural(k)}` })), this.folderActs(f))
        d.dataset.xf = f; d.dataset.drop = '1'; d.dataset.fdrag = f; d.draggable = true
        return d
      })))
      out.push(h('div', { class: 'xp-h', textContent: 'Notes' }))
    }
    const showFolder = this.xf.startsWith('__')
    let fill: [HTMLElement, (n: Note) => Node] | null = null
    if (!l.length) {
      out.push(h('div', { class: 'xp-empty' }, q ? `Aucune note ne correspond à « ${q} »` : kids.length ? 'Aucune note directement dans ce dossier.' : 'Ce dossier est vide.',
        q ? null : h('div', {}, h('button', { class: 'xbtn pri', type: 'button', textContent: '＋ Créer une note ici', data: { act: 'new' } }))))
    } else if (this.view === 'grid') {
      // l'ancienne grille est remplacée : ses vignettes pas encore chargées ne le seront jamais
      this.near?.stop()
      const near = this.near = nearLoader()
      fill = [h('div', { class: 'xp-grid' }), (n: Note) => {
        const th = h('div', { class: 'th', textContent: icon(n.doc) })
        const pic = firstImage(maskDoc(n.doc)), src = pic?.attrs?.src as string | undefined
        // vignette chargée seulement à l'approche de l'écran
        if (src) near.watch(th, () => void (zoned(pic!) ? blurredUrl(src, pic!.attrs!.cls) : thumbUrl(src)).then((u) => { if (u) th.replaceChildren(h('img', { src: u, alt: '', decoding: 'async' })) }).catch(() => {}))
        const card = h('div', { class: 'xcard' + (this.sel.has(n.id) ? ' sel' : ''), draggable: true, title: 'Double-clic pour ouvrir' },
          n.pinned ? h('span', { class: 'pin', textContent: '📌' }) : null, th,
          h('div', { class: 'bd' }, h('div', { class: 't', textContent: n.title || 'Sans titre' }), h('div', { class: 's', textContent: this.snippet(n, q) }),
            h('div', { class: 'd' }, showFolder ? h('span', { class: 'tag', textContent: n.folder }) : null, h('span', { textContent: short(n.updated) }), h('span', { textContent: `· ${this.words(n)} mots` }))))
        card.dataset.id = n.id
        return card
      }]
      out.push(fill[0])
    } else {
      const ar = (k: Sort) => (this.sort === k ? ' ▾' : '')
      const th = (k: Sort, text: string, cls = '') => { const e = h('th', { class: cls, textContent: text }); e.dataset.sort = k; return e }
      const head = h('tr', {}, th('az', 'Titre' + (this.sort === 'az' ? ' ▴' : this.sort === 'za' ? ' ▾' : ''), 'tt'), th('fold', 'Dossier' + ar('fold'), 'hm'), th('upd', 'Modifiée' + ar('upd')), th('cre', 'Créée' + ar('cre'), 'hm'), th('len', 'Mots' + ar('len'), 'num hm'))
      const body = h('tbody')
      fill = [body, (n: Note) => {
        const r = h('tr', { class: 'xr' + (this.sel.has(n.id) ? ' sel' : ''), draggable: true },
          h('td', { class: 'tt', textContent: `${n.pinned ? '📌 ' : ''}${icon(n.doc)} ${n.title || 'Sans titre'}` }), h('td', { class: 'hm', textContent: n.folder }),
          h('td', { textContent: short(n.updated) }), h('td', { class: 'hm', textContent: short(n.created || n.updated) }), h('td', { class: 'num hm', textContent: String(this.words(n)) }))
        r.dataset.id = n.id
        return r
      }]
      out.push(h('table', { class: 'xp-list' }, h('thead', {}, head), body))
    }
    this.stopMain?.()
    this.stopMain = null
    this.main.replaceChildren(...out)
    // les premières cartes tout de suite, la suite par morceaux : la saisie n'attend jamais la liste entière
    if (fill) this.stopMain = appendInChunks(fill[0], l, fill[1], { done: () => { this.stopMain = null } })
    this.renderSelBar(); this.renderPrev()
    this.root.querySelector('#xpGrid')!.classList.toggle('on', this.view === 'grid')
    this.root.querySelector('#xpList')!.classList.toggle('on', this.view === 'list')
    this.root.querySelector('#xpPv')!.classList.toggle('on', this.pv)
    this.body.classList.toggle('nopv', !this.pv)
  }

  private snippet(n: Note, q: string) {
    const t = this.app.search.text(n.id).replace(/\s+/g, ' ').trim()
    if (!t) return 'Vide'
    if (!q) return t.slice(0, 220)
    const i = fold(t).indexOf(fold(q))
    if (i < 0) return t.slice(0, 220)
    const s = Math.max(0, i - 60)
    return (s ? '…' : '') + t.slice(s, s + 220)
  }

  private renderSelBar() {
    const b = this.main.querySelector<HTMLElement>('#xpSel')
    for (const e of this.main.querySelectorAll<HTMLElement>('[data-id]')) e.classList.toggle('sel', this.sel.has(e.dataset.id!))
    if (!b) return
    const n = this.sel.size
    b.classList.toggle('show', n > 0)
    if (!n) { b.replaceChildren(); return }
    const act = (a: string, text: string, cls = 'xbtn') => h('button', { class: cls, type: 'button', textContent: text, data: { act: a } })
    const move = h('select', { data: { act: 'move' } }, h('option', { value: '', textContent: '📂 Déplacer vers…' }), ...this.folders().map((f) => h('option', { value: f, textContent: f })), h('option', { value: '__new', textContent: '＋ Nouveau dossier…' }))
    move.setAttribute('aria-label', 'Déplacer la sélection vers un dossier')
    const none = act('none', 'Désélectionner'); none.style.marginLeft = 'auto'
    b.replaceChildren(h('b', { textContent: `${n} sélectionnée${plural(n)}` }), n === 1 ? act('open', '↗ Ouvrir', 'xbtn pri') : '', move, act('pin', '📌 Épingler / désépingler'), act('del', '🗑 Corbeille', 'xbtn danger'), none)
  }

  private prevToken = 0
  private renderPrev() {
    if (!this.pv) return
    const id = this.sel.size === 1 ? [...this.sel][0] : null
    const n = id ? this.app.store.get(id) : undefined
    const tok = ++this.prevToken
    if (!n) {
      this.prev.replaceChildren(h('div', { class: 'none' },
        h('p', {}, this.sel.size > 1 ? h('b', { textContent: `${this.sel.size} notes sélectionnées` }) : 'Clique sur une note pour la prévisualiser. Double-clic ou Entrée pour l’ouvrir.'),
        h('small', { textContent: 'Ctrl / Maj + clic = sélection multiple · Ctrl+A = tout · glisse une note sur un dossier pour la déplacer · Suppr = corbeille · Échap = fermer' })))
      return
    }
    const open = h('button', { class: 'xbtn pri', type: 'button', textContent: '↗ Ouvrir la note', data: { act: 'open' } })
    const box = h('div', { class: 'editor pvb-in' })
    try { box.replaceChildren(...document.importNode(noteBodyNode(n.doc, new Set()), true).childNodes) } catch { box.textContent = this.app.search.text(n.id) }
    // sommaire de la note : on va au titre dans l'aperçu, sans toucher à l'adresse de l'appli
    for (const a of box.querySelectorAll<HTMLAnchorElement>('a.som-a')) {
      a.onclick = (e) => { e.preventDefault(); box.querySelector('#' + CSS.escape(a.getAttribute('href')!.slice(1)))?.scrollIntoView({ block: 'start' }) }
    }
    this.prev.replaceChildren(
      h('div', { class: 'pvh' }, h('h3', { textContent: n.title || 'Sans titre' }), h('div', { class: 'm', textContent: `📁 ${n.folder} · modifiée le ${new Date(n.updated).toLocaleString('fr-FR')} · ${this.words(n)} mots` }), open),
      h('div', { class: 'pvb' }, box))
    // images floutées : leur version floutée, à la place du cache
    const blurred: JSONContent[] = [], find = (d: JSONContent) => { if (zoned(d)) blurred.push(d); d.content?.forEach(find) }
    find(maskDoc(visibleDoc(n.doc)))
    ;[...box.querySelectorAll<HTMLImageElement>('img')].filter((i) => i.getAttribute('src') === HIDDEN_IMAGE).forEach((img, i) => { const d = blurred[i]; if (d) void blurredUrl(d.attrs!.src as string, d.attrs!.cls).then((u) => { if (tok === this.prevToken) img.src = u }) })
    // images et dessins rangés à part : chargés à la demande
    for (const img of box.querySelectorAll<HTMLImageElement>('img[src]')) {
      const src = img.getAttribute('src')!
      if (src.startsWith('asset:') || src.startsWith('data:image/svg')) void media.displayUrl(src).then((u) => { if (tok === this.prevToken && u) img.src = u }).catch(() => {})
    }
  }

  private go(f: string) { this.xf = f; save('trame-xpf', f); this.sel.clear(); this.anchor = null; this.main.scrollTop = 0; this.render() }
  private selIds() { return [...this.sel].filter((id) => this.app.store.get(id)) }

  private openNote(id: string) {
    const n = this.app.store.get(id)
    if (!n) return
    this.hide()
    if (this.app.folder !== '__all' && this.app.folder !== n.folder) { this.app.folder = n.folder; this.app.renderSide() }
    this.app.open(id)
  }

  private newHere() {
    const keep = this.app.folder
    this.app.folder = this.xf.startsWith('__') ? (placeForNew(this.app) ?? this.app.current?.folder ?? this.app.store.folders[0] ?? 'Général') : this.xf
    this.hide()
    this.app.newNote()
    if (keep === '__all') { this.app.folder = keep; this.app.renderSide() }
  }

  private async moveTo(ids: string[], f: string) {
    if (f === '__new') { const nf = await this.app.addFolder(); if (!nf) { this.render(); return } f = nf }
    this.app.commitEditor()
    // audit 0.3.8 (M3 de 0.3.4) : une seule écriture, sans une version par note ni nouvelle date (comme le rangement)
    const k = (await this.app.store.move(ids.map((id) => ({ id, folder: f })))).length
    if (k) { toast(`${k} note${plural(k)} déplacée${plural(k)} vers « ${f} »`); this.app.renderTop() }
    this.render()
  }

  private togglePin(ids: string[]) {
    if (!ids.length) return
    const all = ids.every((id) => this.app.store.get(id)?.pinned)
    for (const id of ids) this.app.store.update(id, { pinned: !all })
    this.app.renderTop(); this.render()
    toast(all ? 'Désépinglée(s)' : 'Épinglée(s) 📌')
  }

  private async trash(ids: string[]) {
    if (!ids.length) return
    const t1 = this.app.store.get(ids[0])?.title || 'Sans titre'
    const ok = await dialog({ title: '🗑 Mettre à la corbeille', body: ids.length === 1 ? `« ${t1} » ira dans la corbeille (récupérable).` : `${ids.length} notes iront dans la corbeille (récupérables).`, ok: 'Mettre à la corbeille', danger: true })
    if (!ok) return
    this.app.commitEditor()
    const now = Date.now()
    for (const id of ids) this.app.store.update(id, { trashed: now })
    await this.app.store.flush()
    if (this.app.current && ids.includes(this.app.current.id)) this.app.showEmpty()
    this.sel.clear()
    this.app.renderSide(); this.render()
    toast(`${ids.length} note${plural(ids.length)} mise${plural(ids.length)} à la corbeille (récupérable)`)
  }

  private async folderAction(el: HTMLElement) {
    if (el.dataset.fsub !== undefined) {
      const nf = await this.app.addFolder(el.dataset.fsub)
      if (nf) { this.go(nf); return }
    } else if (el.dataset.fren !== undefined) {
      const f = el.dataset.fren, before = new Set(this.app.store.folders)
      await this.app.renameFolder(f)
      const added = this.app.store.folders.find((x) => !before.has(x))
      if (this.xf === f && added) { this.xf = added; save('trame-xpf', added) }
    } else await this.app.deleteFolder(el.dataset.fdel!)
    if (!this.folders().includes(this.xf) && !this.xf.startsWith('__')) this.xf = ALL
    this.render()
  }

  private pick(id: string, e?: MouseEvent | KeyboardEvent) {
    if (e && (e.ctrlKey || e.metaKey)) { if (this.sel.has(id)) this.sel.delete(id); else this.sel.add(id); this.anchor = id }
    else if (e?.shiftKey && this.anchor) {
      const a = this.shown.findIndex((n) => n.id === this.anchor), b = this.shown.findIndex((n) => n.id === id)
      if (a >= 0 && b >= 0) this.sel = new Set(this.shown.slice(Math.min(a, b), Math.max(a, b) + 1).map((n) => n.id))
    } else { this.sel = new Set([id]); this.anchor = id }
    this.renderSelBar(); this.renderPrev()
  }

  private onClick(e: MouseEvent) {
    const t = e.target as HTMLElement
    const a = t.closest<HTMLElement>('[data-act]')
    if (a) {
      if (a.tagName === 'SELECT') return
      const k = a.dataset.act, ids = this.selIds()
      if (k === 'open' && ids[0]) this.openNote(this.anchor && this.sel.has(this.anchor) ? this.anchor : ids[0])
      else if (k === 'pin') this.togglePin(ids)
      else if (k === 'del') void this.trash(ids)
      else if (k === 'new') this.newHere()
      else if (k === 'none') { this.sel.clear(); this.renderSelBar(); this.renderPrev() }
      return
    }
    if (t.closest('.xp-prev') || t.closest('.xp-tree')) return
    const fa = t.closest<HTMLElement>('[data-fsub],[data-fren],[data-fdel]')
    if (fa) { e.stopPropagation(); void this.folderAction(fa); return }
    const g = t.closest<HTMLElement>('[data-go]'); if (g) { this.go(g.dataset.go!); return }
    const th = t.closest<HTMLElement>('th[data-sort]')
    if (th) { let s = th.dataset.sort as Sort; if (s === 'az' && this.sort === 'az') s = 'za'; this.sort = s; this.sortSel.value = s; save('trame-xps', s); this.renderMain(); return }
    const fo = t.closest<HTMLElement>('.xfold'); if (fo) { this.go(fo.dataset.xf!); return }
    const it = t.closest<HTMLElement>('.xp-main [data-id]'); if (it) { this.pick(it.dataset.id!, e); return }
    if (t.closest('.xp-main') && !t.closest('.xp-sel')) { this.sel.clear(); this.renderSelBar(); this.renderPrev() }
  }

  private wireDrag() {
    const clear = () => this.root.querySelectorAll('.drop').forEach((x) => x.classList.remove('drop'))
    this.body.addEventListener('dragstart', (e) => {
      const fd = (e.target as HTMLElement).closest<HTMLElement>('[data-fdrag]')
      if (fd) {
        this.dragFolder = fd.dataset.fdrag!
        e.dataTransfer!.effectAllowed = 'move'
        try { e.dataTransfer!.setData('text/plain', this.dragFolder) } catch { /* rien */ }
        return
      }
      const it = (e.target as HTMLElement).closest<HTMLElement>('[data-id]')
      if (!it) return
      if (!this.sel.has(it.dataset.id!)) { this.sel = new Set([it.dataset.id!]); this.anchor = it.dataset.id!; this.renderSelBar(); this.renderPrev() }
      this.dragIds = this.selIds()
      e.dataTransfer!.effectAllowed = 'move'
      try { e.dataTransfer!.setData('text/plain', this.dragIds.length + ' note(s)') } catch { /* rien */ }
    })
    this.body.addEventListener('dragend', () => { this.dragIds = null; this.dragFolder = null; clear() })
    // un dossier se dépose sur un autre dossier (ou sur « Toutes les notes » = premier niveau)
    const folderDest = (e: DragEvent): string | null | undefined => {
      const f = this.dragFolder
      const t = (e.target as HTMLElement).closest<HTMLElement>('[data-xf]')
      if (!f || !t) return undefined
      const k = t.dataset.xf!
      if (k === ALL) return parentName(f) ? null : undefined
      if (k.startsWith('__') || inFolder(k, f) || parentName(f) === k) return undefined
      return k
    }
    this.body.addEventListener('dragover', (e) => {
      if (this.dragFolder) {
        const d = folderDest(e)
        if (d === undefined) { clear(); return }
        e.preventDefault(); e.dataTransfer!.dropEffect = 'move'
        const t = (e.target as HTMLElement).closest<HTMLElement>('[data-xf]')!
        if (!t.classList.contains('drop')) { clear(); t.classList.add('drop') }
        return
      }
      if (!this.dragIds) return
      const t = (e.target as HTMLElement).closest<HTMLElement>('[data-drop]')
      if (!t) { clear(); return }
      e.preventDefault(); e.dataTransfer!.dropEffect = 'move'
      if (!t.classList.contains('drop')) { clear(); t.classList.add('drop') }
    })
    this.body.addEventListener('drop', async (e) => {
      if (this.dragFolder) {
        const d = folderDest(e), f = this.dragFolder
        this.dragFolder = null; clear()
        if (d === undefined) return
        e.preventDefault()
        const to = await this.app.moveFolder(f, d)
        if (to && inFolder(this.xf, f)) { this.xf = renamedIn(this.xf, f, to); save('trame-xpf', this.xf) }
        this.render()
        return
      }
      const t = (e.target as HTMLElement).closest<HTMLElement>('[data-drop]')
      if (!this.dragIds || !t) return
      e.preventDefault(); clear()
      const ids = this.dragIds; this.dragIds = null
      if (t.dataset.xf === PIN) { const un = ids.filter((id) => !this.app.store.get(id)?.pinned); this.togglePin(un.length ? un : ids) }
      else void this.moveTo(ids, t.dataset.xf!)
    })
  }

  private cols() {
    if (this.view !== 'grid') return 1
    const c = [...this.main.querySelectorAll<HTMLElement>('.xcard')]
    if (c.length < 2) return 1
    const top = c[0].offsetTop
    let k = 0
    while (k < c.length && c[k].offsetTop === top) k++
    return k || 1
  }

  private onKey(e: KeyboardEvent) {
    if (!this.isOpen || document.querySelector('.overlay')) return
    const t = e.target as HTMLElement
    const inField = t.matches?.('input,select,textarea')
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (t === this.q && this.q.value) { this.typed.cancel(); this.q.value = ''; this.renderMain() } else this.hide(); return }
    if (ctrlKey(e, 'f')) { e.preventDefault(); e.stopPropagation(); this.q.focus(); this.q.select(); return }
    if (inField) {
      if (t === this.q && (e.key === 'ArrowDown' || e.key === 'Enter')) this.typed.flush()
      if (t === this.q && e.key === 'ArrowDown') { e.preventDefault(); this.main.focus(); if (!this.sel.size && this.shown[0]) this.pick(this.shown[0].id) }
      if (t === this.q && e.key === 'Enter' && this.shown[0]) { e.preventDefault(); this.openNote(this.sel.size === 1 ? [...this.sel][0] : this.shown[0].id) }
      return
    }
    e.stopPropagation() // l'éditeur caché derrière ne reçoit rien
    if (ctrlKey(e, 'a')) { e.preventDefault(); this.sel = new Set(this.shown.map((n) => n.id)); this.renderSelBar(); this.renderPrev(); return }
    if (e.key === 'Enter' && this.sel.size) { e.preventDefault(); this.openNote(this.anchor && this.sel.has(this.anchor) ? this.anchor : [...this.sel][0]); return }
    if (e.key === 'Delete' && this.sel.size) { e.preventDefault(); void this.trash(this.selIds()); return }
    const st = ({ ArrowDown: this.cols(), ArrowUp: -this.cols(), ArrowRight: this.view === 'grid' ? 1 : 0, ArrowLeft: this.view === 'grid' ? -1 : 0 } as Record<string, number>)[e.key]
    if (st !== undefined && this.shown.length) {
      e.preventDefault()
      if (!st) return
      let i = this.shown.findIndex((n) => n.id === this.anchor)
      i = i < 0 ? 0 : Math.min(Math.max(i + st, 0), this.shown.length - 1)
      const id = this.shown[i].id
      if (e.shiftKey) { this.sel.add(id); this.anchor = id; this.renderSelBar(); this.renderPrev() } else this.pick(id)
      this.main.querySelector(`[data-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest' })
    }
  }
}
