import type { Editor } from '@tiptap/core'
import { headings, depths, headingEl, type TocItem } from '../editor/toc'
import { isPhone } from './phone'
import { $, h } from './dom'

const PREF = 'trame-toc'
/** Largeur de la zone de la note en dessous de laquelle le sommaire ne tient plus à côté du texte (« Confort »). */
export const DOCK_MIN = 1080
/** Place prise par le sommaire à côté du texte (250 px + l'écart). */
const DOCK_W = 258

/**
 * Largeur de zone qu'il faut pour garder le sommaire à côté du texte, selon le réglage « Largeur du texte » :
 * le texte garde la largeur demandée (« Large » : 1 240 px ; « Pleine » : au moins autant), sinon le sommaire
 * passe dans le bouton 📑 Sommaire.
 */
export function dockMin(textWidth: string | undefined) {
  return textWidth === 'large' || textWidth === 'plein' ? 1240 + DOCK_W : DOCK_MIN
}

/**
 * Sommaire de la note : les titres H1-H3 en arbre.
 * Écran large : panneau à droite du texte (repliable, choix mémorisé).
 * Écran étroit ou téléphone : le bouton 📑 l'ouvre en menu par-dessus la note.
 */
export class Toc {
  private items: TocItem[] = []
  private els: (HTMLElement | null)[] = []
  private active = -1
  private folded = new Set<string>()
  private timer: ReturnType<typeof setTimeout> | null = null
  private lockUntil = 0
  private frame = 0
  readonly dock: HTMLElement
  readonly pop: HTMLElement
  readonly btn: HTMLButtonElement
  private scroll: HTMLElement

  constructor(private editor: () => Editor | null) {
    this.dock = $('#toc')
    this.pop = $('#tocPop')
    this.btn = $('#tocBtn') as HTMLButtonElement
    this.scroll = $('#scroll')
    this.btn.onclick = (e) => { e.stopPropagation(); this.toggle() }
    this.btn.setAttribute('aria-controls', 'tocPop')
    this.pop.setAttribute('role', 'dialog')
    this.pop.setAttribute('aria-label', 'Sommaire de la note')
    this.scroll.addEventListener('scroll', () => {
      if (this.frame) return
      this.frame = requestAnimationFrame(() => { this.frame = 0; this.track() })
    }, { passive: true })
    new ResizeObserver(() => this.paintState()).observe(this.scroll)
    // réglage « Largeur du texte » changé : le sommaire tient-il encore à côté ?
    new MutationObserver(() => this.paintState()).observe(document.documentElement, { attributes: true, attributeFilter: ['data-textw'] })
    document.addEventListener('pointerdown', (e) => { if (!this.pop.hidden && !this.pop.contains(e.target as Node) && !this.btn.contains(e.target as Node)) this.closePop() })
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || this.pop.hidden) return
      const inside = this.pop.contains(document.activeElement)
      this.closePop()
      // le focus revient au bouton qui a ouvert le menu
      if (inside) { e.preventDefault(); e.stopPropagation(); this.btn.focus() }
    }, true)
    // Tab hors du menu : il se referme
    this.pop.addEventListener('focusout', (e) => {
      const to = e.relatedTarget as Node | null
      if (to && !this.pop.contains(to) && to !== this.btn) this.closePop()
    })
    document.body.classList.toggle('toc-off', localStorage.getItem(PREF) === '0')
  }

  /** Le sommaire suit la frappe (petit délai pour ne pas ralentir l'écriture). */
  schedule() {
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => { this.timer = null; this.refresh() }, 150)
  }

  /** Relit les titres de la note affichée. */
  refresh(scrollTop = false) {
    if (this.timer) { clearTimeout(this.timer); this.timer = null }
    const ed = this.editor()
    const paper = document.querySelector('#scroll .paper') as HTMLElement | null
    this.items = ed && paper && !paper.hidden ? headings(ed.state.doc) : []
    this.els = ed ? this.items.map((it) => headingEl(ed, it.pos)) : []
    if (scrollTop) { this.active = -1; this.folded.clear() }
    this.render()
    this.track()
  }

  /** Panneau à côté du texte possible ? (assez de place, pas sur téléphone) */
  private dockable() { return !isPhone() && this.scroll.clientWidth >= dockMin(document.documentElement.dataset.textw) }

  private toggle() {
    if (!this.items.length) return
    if (this.dockable()) {
      const off = !document.body.classList.contains('toc-off')
      document.body.classList.toggle('toc-off', off)
      localStorage.setItem(PREF, off ? '0' : '1')
      this.paintState()
      if (!off) this.track()
    } else if (this.pop.hidden) this.openPop()
    else this.closePop()
  }

  private openPop() {
    const r = this.btn.getBoundingClientRect()
    this.pop.style.top = Math.round(r.bottom + 6) + 'px'
    this.pop.style.right = Math.max(8, Math.round(innerWidth - r.right)) + 'px'
    this.pop.style.left = ''
    this.pop.hidden = false
    this.paintState()
    const a = this.pop.querySelector('.toc-i.on') as HTMLElement | null
    a?.scrollIntoView({ block: 'nearest' })
    // au clavier : on arrive sur le titre courant (Tab / Maj+Tab pour les autres, Échap pour fermer)
    const link = (this.pop.querySelector('.toc-i.on .toc-a') ?? this.pop.querySelector('.toc-a')) as HTMLElement | null
    link?.focus({ preventScroll: true })
  }

  closePop() { if (!this.pop.hidden) { this.pop.hidden = true; this.paintState() } }

  /** Bouton 📑 : visible s'il y a des titres, enfoncé quand le sommaire est affiché. */
  private paintState() {
    const has = this.items.length > 0
    this.btn.hidden = !has
    document.body.classList.toggle('toc-has', has)
    const dock = this.dockable()
    document.body.classList.toggle('toc-float', !dock)
    const shown = has && (dock ? !document.body.classList.contains('toc-off') : !this.pop.hidden)
    this.btn.classList.toggle('on', shown)
    this.btn.setAttribute('aria-expanded', String(shown))
    this.btn.title = dock
      ? (shown ? 'Masquer le sommaire' : 'Afficher le sommaire (titres de la note)')
      : 'Sommaire : aller à un titre de la note'
    if (!has || dock) this.pop.hidden = true
  }

  private key(i: number) { return this.items[i].level + ':' + this.items[i].text }

  private render() {
    const d = depths(this.items)
    const hasKids = this.items.map((_, i) => i + 1 < this.items.length && d[i + 1] > d[i])
    // un titre est caché si l'un de ses parents est replié
    const hidden: boolean[] = []
    const stack: { depth: number; folded: boolean }[] = []
    this.items.forEach((_, i) => {
      while (stack.length && stack[stack.length - 1].depth >= d[i]) stack.pop()
      hidden.push(stack.some((s) => s.folded))
      stack.push({ depth: d[i], folded: hasKids[i] && this.folded.has(this.key(i)) })
    })
    const list = (forPop: boolean) => {
      const ul = h('div', { class: 'toc-list', role: 'list' })
      this.items.forEach((it, i) => {
        if (hidden[i]) return
        const row = h('div', { class: `toc-i toc-h${it.level}`, role: 'listitem' })
        row.dataset.i = String(i)
        row.style.setProperty('--d', String(d[i]))
        if (hasKids[i]) {
          const open = !this.folded.has(this.key(i))
          const tw = h('button', { class: 'toc-tw', textContent: open ? '▾' : '▸', title: open ? 'Replier' : 'Déplier' })
          tw.setAttribute('aria-expanded', String(open))
          tw.onclick = (e) => { e.stopPropagation(); const k = this.key(i); if (open) this.folded.add(k); else this.folded.delete(k); this.render(); this.paintActive() }
          row.append(tw)
        } else row.append(h('span', { class: 'toc-tw' }))
        const a = h('a', { class: 'toc-a', textContent: it.text, title: it.text, href: '#' })
        a.onclick = (e) => {
          e.preventDefault()
          this.go(i)
          if (!forPop) return
          // Entrée au clavier (detail 0) ; au doigt ou à la souris, pas de focus dans l'éditeur (clavier du téléphone)
          const kbd = (e as MouseEvent).detail === 0 && this.pop.contains(document.activeElement)
          this.closePop()
          // au clavier, le focus ne se perd pas avec le menu : curseur au titre choisi (ou retour au bouton)
          if (kbd) {
            const ed = this.editor()
            if (ed?.isEditable) ed.chain().setTextSelection(this.items[i].pos + 1).focus(undefined, { scrollIntoView: false }).run()
            else this.btn.focus()
          }
        }
        row.append(a)
        ul.append(row)
      })
      return ul
    }
    const head = h('div', { class: 'toc-t' }, h('span', { textContent: 'Sommaire' }))
    const hide = h('button', { class: 'toc-x', textContent: '⟩', title: 'Masquer le sommaire' })
    hide.onclick = () => this.toggle()
    head.append(hide)
    this.dock.replaceChildren(head, list(false))
    this.pop.replaceChildren(h('div', { class: 'toc-t' }, h('span', { textContent: 'Sommaire' })), list(true))
    this.paintState()
    this.paintActive()
  }

  /** Défile jusqu'au titre i (et le fait clignoter brièvement). */
  go(i: number) {
    const ed = this.editor()
    if (!ed) return
    const el = headingEl(ed, this.items[i].pos) ?? this.els[i]
    if (!el) return
    this.active = i
    this.lockUntil = Date.now() + 700
    this.paintActive()
    el.scrollIntoView({ behavior: 'smooth', block: 'start' })
    el.classList.remove('toc-flash')
    void el.offsetWidth
    el.classList.add('toc-flash')
    setTimeout(() => el.classList.remove('toc-flash'), 1300)
  }

  /** Titre courant : le dernier passé sous le haut de la zone de lecture. */
  private track() {
    if (Date.now() < this.lockUntil || !this.items.length) { if (!this.items.length) this.active = -1; return }
    const top = this.scroll.getBoundingClientRect().top + 90
    let cur = -1
    for (let i = 0; i < this.els.length; i++) {
      const el = this.els[i]
      if (!el || !el.isConnected) continue
      if (el.getBoundingClientRect().top <= top) cur = i
      else break
    }
    // tout en bas de la note : le dernier titre visible devient le courant
    if (this.scroll.scrollTop + this.scroll.clientHeight >= this.scroll.scrollHeight - 4) {
      const bottom = this.scroll.getBoundingClientRect().bottom
      for (let i = this.els.length - 1; i > cur; i--) { const r = this.els[i]?.getBoundingClientRect(); if (r && r.top < bottom) { cur = i; break } }
    }
    if (cur === -1 && this.items.length) cur = 0
    if (cur !== this.active) { this.active = cur; this.paintActive() }
  }

  private paintActive() {
    // si le titre courant est dans une partie repliée, on allume son parent visible
    for (const box of [this.dock, this.pop]) {
      const rows = [...box.querySelectorAll<HTMLElement>('.toc-i')]
      let on: HTMLElement | null = null
      for (const r of rows) { if (Number(r.dataset.i) <= this.active) on = r; r.classList.remove('on') }
      if (!on) continue
      on.classList.add('on')
      if (box === this.dock && !document.body.classList.contains('toc-off')) {
        // garde le titre courant visible dans le panneau, sans faire défiler la page
        const list = box.querySelector('.toc-list') as HTMLElement
        const lr = list.getBoundingClientRect(), r = on.getBoundingClientRect()
        if (r.top < lr.top) list.scrollTop -= lr.top - r.top + 8
        else if (r.bottom > lr.bottom) list.scrollTop += r.bottom - lr.bottom + 8
      }
    }
  }
}
