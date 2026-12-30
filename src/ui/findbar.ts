/**
 * Barre « Chercher dans la note » (Ctrl+F) avec remplacement (Ctrl+H).
 * Ouverte aussi depuis un résultat de recherche : les mots trouvés sont surlignés, ↑ ↓ passent de l'un à l'autre.
 */
import type { Editor } from '@tiptap/core'
import { h, toast } from './dom'
import { findState, goTo, nearest, replaceAll, replaceCurrent, revealCurrent, setFind, type FindQuery } from '../editor/find'
import type { Marks } from './search'
import { spotsOf } from '../secret/spots'

export class FindBar {
  el: HTMLDivElement
  private input: HTMLInputElement
  private rep: HTMLInputElement
  private count: HTMLSpanElement
  private repRow: HTMLDivElement
  private exactB: HTMLButtonElement
  private wordB: HTMLButtonElement
  private exact = false
  private word = false
  /** recherche venue de la barre latérale (mots surlignés) plutôt qu'un texte tapé ici */
  private marks: Marks | null = null

  constructor(private editor: () => Editor, private canEdit: () => boolean) {
    this.input = h('input', { type: 'text', placeholder: 'Chercher dans la note…', autocomplete: 'off', spellcheck: false, className: 'fb-in' })
    this.rep = h('input', { type: 'text', placeholder: 'Remplacer par…', autocomplete: 'off', spellcheck: false, className: 'fb-in' })
    this.count = h('span', { class: 'fb-count' })
    const btn = (label: string, title: string, fn: () => void) => { const b = h('button', { type: 'button', textContent: label, title }); b.onmousedown = (e) => e.preventDefault(); b.onclick = fn; return b }
    this.exactB = btn('Aa', 'Respecter majuscules et accents', () => { this.exact = !this.exact; this.exactB.classList.toggle('on', this.exact); this.run() })
    this.wordB = btn('« »', 'Mot entier', () => { this.word = !this.word; this.wordB.classList.toggle('on', this.word); this.run() })
    const repTog = btn('⇄', 'Remplacer (Ctrl+H)', () => this.toggleReplace())
    this.repRow = h('div', { class: 'fb-row fb-rep' }, this.rep,
      btn('Remplacer', 'Remplacer celui-ci (Entrée)', () => this.replaceOne()),
      btn('Tout remplacer', 'Remplacer partout dans la note (Ctrl+Alt+Entrée)', () => this.replaceEvery()))
    this.repRow.hidden = true
    this.el = h('div', { class: 'findbar', role: 'search' },
      h('div', { class: 'fb-row' }, h('span', { class: 'fb-ico', textContent: '🔎' }), this.input, this.count,
        btn('↑', 'Précédent (Maj+Entrée)', () => this.step(-1)), btn('↓', 'Suivant (Entrée)', () => this.step(1)),
        this.exactB, this.wordB, repTog, btn('✕', 'Fermer (Échap)', () => this.close())),
      this.repRow)
    this.el.hidden = true

    this.input.oninput = () => { this.marks = null; this.el.classList.remove('from-search'); this.run() }
    this.input.onkeydown = (e) => {
      if (e.key === 'Enter') { e.preventDefault(); this.step(e.shiftKey ? -1 : 1) }
      else if (e.key === 'Escape') { e.preventDefault(); this.close() }
    }
    this.rep.onkeydown = (e) => {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && e.altKey) { e.preventDefault(); this.replaceEvery() }
      else if (e.key === 'Enter') { e.preventDefault(); this.replaceOne() }
      else if (e.key === 'Escape') { e.preventDefault(); this.close() }
    }
  }

  get isOpen() { return !this.el.hidden }

  /** Ctrl+F / Ctrl+H : ouvre la barre, avec le texte sélectionné s'il y en a un. */
  open(replace = false) {
    const ed = this.editor()
    const { from, to } = ed.state.selection
    // une donnée floutée choisie s'afficherait ici en clair
    const sel = from !== to && !spotsOf(ed.state.doc).some((s) => s.from < to && s.to > from) ? ed.state.doc.textBetween(from, to, ' ') : ''
    if (sel && sel.length < 80 && !sel.includes('\n')) { this.input.value = sel; this.marks = null; this.el.classList.remove('from-search') }
    this.el.hidden = false
    if (replace && this.canEdit()) this.repRow.hidden = false
    this.run(true)
    this.input.focus(); this.input.select()
  }

  /** Depuis la recherche dans les notes : surligne les mots trouvés dans la note ouverte. */
  showSearch(raw: string, marks: Marks) {
    if (!marks.terms.length && !marks.phrases.length) { this.close(); return }
    this.marks = marks
    this.input.value = raw
    this.el.classList.add('from-search')
    this.el.hidden = false
    this.run(true, true)
  }

  close() {
    if (this.el.hidden) return
    this.el.hidden = true
    this.repRow.hidden = true
    this.marks = null
    this.el.classList.remove('from-search')
    setFind(this.editor(), null)
    this.editor().commands.focus()
  }

  /** Après le chargement d'une autre note : recalcule (la recherche reste active). */
  refresh() {
    if (this.el.hidden) return
    if (this.marks) this.run(true, true)
    else this.run(true)
  }

  private toggleReplace() {
    if (!this.canEdit()) { toast('Note en lecture seule'); return }
    this.repRow.hidden = !this.repRow.hidden
    if (!this.repRow.hidden) this.rep.focus()
  }

  private query(): FindQuery {
    if (this.marks) return { kind: 'marks', marks: this.marks }
    const t = this.input.value
    return t ? { kind: 'text', text: t, exact: this.exact, word: this.word } : null
  }

  private run(fromCursor = false, reveal = false) {
    const ed = this.editor()
    setFind(ed, this.query())
    if (fromCursor && !this.marks) { const i = nearest(ed); if (i >= 0) goTo(ed, i) }
    else if (reveal) revealCurrent(ed)
    this.render()
    if (!this.marks && this.input.value) revealCurrent(ed)
  }

  private render() {
    const st = findState(this.editor())
    const n = st?.matches.length ?? 0
    const has = !!this.input.value
    this.count.textContent = !has ? '' : n ? `${st!.current + 1} / ${n}` : 'Aucun'
    this.count.classList.toggle('none', has && !n)
  }

  private step(d: number) {
    const ed = this.editor()
    const st = findState(ed)
    if (!st?.matches.length) return
    goTo(ed, st.current + d)
    this.render()
  }

  private replaceOne() {
    if (!this.canEdit()) return
    if (this.marks) { this.marks = null; this.el.classList.remove('from-search'); this.run() }
    if (replaceCurrent(this.editor(), this.rep.value)) this.render()
  }

  private replaceEvery() {
    if (!this.canEdit()) return
    if (this.marks) { this.marks = null; this.el.classList.remove('from-search'); this.run() }
    const n = replaceAll(this.editor(), this.rep.value)
    this.render()
    if (n) this.editor().view.focus() // Ctrl+Z annule aussitôt
    toast(n ? `${n} remplacement${n > 1 ? 's' : ''} (Ctrl+Z pour annuler)` : 'Rien à remplacer')
  }
}
