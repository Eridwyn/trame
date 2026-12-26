/** Écrire le réseau au clavier : le texte et le schéma restent d'accord. */
import { fromText, toText } from '../net/saisie'
import { CASES, NETS, RULES, WORDS } from '../net/exemples'
import { propose, type Tip } from '../net/propose'
import { beside, parse, withNotes, type TextError } from '../net/texte'
import { isConn, isStamp, type InkDoc, type InkEl } from '../net/types'
import type { Atelier } from './atelier'

/** empreinte courte du texte produit : tant qu'elle ne bouge pas, le texte écrit par la personne reste le sien */
const print = (s: string) => { let h = 5381; for (let i = 0; i < s.length; i++) h = (h * 33 ^ s.charCodeAt(i)) >>> 0; return h.toString(36) + s.length }
const SHOWN = 4
/** les deux équipements d'un câble, par leur nom ; avec leurs ports s'ils sont reliés plusieurs fois */
const ends2 = (els: InkEl[], c: InkEl) => {
  const name = (id?: string) => (els.find((e) => e.id === id)?.p?.name || '').toLowerCase(), N = [c.a1, c.a2].map(name), both = [...N].sort().join('|')
  if (!N.every(Boolean)) return ''
  const twin = els.some((e) => e !== c && isConn(e) && [name(e.a1), name(e.a2)].sort().join('|') === both)
  return twin ? N.map((n, i) => `${n} ${String((i ? c.l2 : c.l1) || '').toLowerCase()}`).sort().join('|') : both
}

export class Clavier {
  private t: ReturnType<typeof setTimeout> | undefined
  private late: ReturnType<typeof setTimeout> | undefined
  /** schéma tel qu'il était au début de la saisie : chaque frappe repart de lui, une seule annulation à la fin */
  private base: string | null = null
  /** le texte qui décrivait ce schéma-là */
  private was = ''
  /** texte appliqué, à garder dès que le schéma ne bouge plus */
  private wrote: string | null = null
  private busy = false
  /** textes appliqués avec une ligne pas comprise : ce qui en a été effacé depuis s'effacera quand tout sera compris */
  private owed: string[] = []
  private gone = new Map<string, InkEl>()
  /** textes écrits sur les câbles effacés, par paire d'équipements */
  private notes = new Map<string, string>()
  private tips: Tip[] = []
  private word = ''
  private errors: TextError[] = []
  constructor(private at: Atelier, private el: HTMLElement) {
    const { esc } = at.E
    el.innerHTML = `<div class="sug" role="group" aria-label="Mots proposés"></div><textarea id="kbT" spellcheck="false" autocapitalize="off" autocomplete="off" autocorrect="off" aria-label="Description du réseau"></textarea><div class="err" role="status"></div>
      <details class="memo"><summary>Aide-mémoire</summary><div class="lab">Réseaux tout prêts</div><div class="nets">${NETS.map((n) => `<button type="button" data-net="${n.id}" title="${esc(n.d)}">${esc(n.name)}</button>`).join('')}</div>
      <div class="lab">Exemples : un clic les ajoute à ton texte</div>${CASES.map((c, i) => `<details class="cas"${i ? '' : ' open'}><summary>${esc(c.name)}</summary><div class="ex">${c.list.map((x, j) => `<button type="button" data-x="${i}.${j}"><small>${esc(x.d)}</small>${esc(x.t)}</button>`).join('')}</div></details>`).join('')}
      <details class="cas"><summary>Tous les mots</summary><dl>${WORDS.map(([a, b]) => `<dt><code>${esc(a)}</code></dt><dd>${esc(b)}</dd>`).join('')}</dl></details>
      <details class="cas"><summary>Les cinq règles</summary><dl>${RULES.map(([a, b]) => `<dt>${esc(a)}</dt><dd>${esc(b)}</dd>`).join('')}</dl></details>
      <p>Le port et l'adresse se remplissent seuls si tu ne les écris pas.</p></details>`
    const ta = this.ta
    ta.addEventListener('input', () => { clearTimeout(this.t); this.t = setTimeout(() => this.typed(), 250); this.suggest() })
    ta.addEventListener('blur', () => { this.flush(); this.showErr(true) })
    for (const k of ['keyup', 'click', 'focus']) ta.addEventListener(k, () => { if (this.at.doc) this.suggest() })
    el.addEventListener('pointerdown', (e) => { if ((e.target as HTMLElement).closest('.sug button')) e.preventDefault() }) // le champ garde la main
    el.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('button')
      if (!b) return
      if (b.dataset.s) this.put(this.tips[+b.dataset.s].w)
      else if (b.dataset.l) this.pick(+b.dataset.l, +b.dataset.l)
      else if (b.dataset.net) this.net(NETS.find((n) => n.id === b.dataset.net)!.t)
      else if (b.dataset.x) { const [i, j] = b.dataset.x.split('.'); this.add(CASES[+i].list[+j].t) }
    })
  }
  private get ta() { return this.el.querySelector('textarea')! }
  open() { this.el.querySelector<HTMLDetailsElement>('.memo')!.open = innerWidth > 900; this.fill(); setTimeout(() => { if (innerWidth > 900) this.ta.focus() }, 0) }
  close() { clearTimeout(this.t); this.t = undefined; this.base = this.wrote = null; this.gone.clear(); this.notes.clear(); this.el.hidden = true }
  get typing() { return !!this.t }
  /** ce qui vient d'être tapé est appliqué tout de suite, et cette saisie est finie */
  flush() { if (this.t) { clearTimeout(this.t); this.t = undefined; this.typed() } if (this.base != null) {
      this.owed = this.debt()
      this.was = this.ta.value
      // ce que le texte vient d'effacer est gardé de côté : si la ligne revient (Ctrl+Z), sa fiche revient avec
      const have = new Set(this.at.doc.els.map((e) => e.id))
      for (const n of (JSON.parse(this.base) as { els: InkEl[] }).els) if (isStamp(n) && n.id && !have.has(n.id) && n.p?.name) this.gone.set(n.p.name.toLowerCase(), n)
      const was = (JSON.parse(this.base) as { els: InkEl[] }).els
      // un texte retiré exprès ne revient pas
      for (const c of this.at.doc.els) if (isConn(c) && !c.lm) this.notes.delete(ends2(this.at.doc.els, c))
      for (const c of was) if (isConn(c) && c.lm && !have.has(c.id)) { const k = ends2(was, c); if (k) this.notes.set(k, String(c.lm)) }
    }
    this.base = null
  }
  /** textes dont ce qui a été effacé n'est pas encore parti du schéma : le premier compte le plus, il disait tout */
  private debt() { const L = this.errors.length ? [...new Set([...this.owed, this.was])] : []; return L.length > 12 ? [L[0], ...L.slice(-11)] : L }
  /** le schéma a changé ailleurs (annuler, glisser) : le texte suit, sauf pendant qu'on écrit */
  sync(force = false) {
    if (this.busy || this.at.tidying) return
    this.keep()
    if (!this.el.hidden && (force || document.activeElement !== this.ta) && !this.t && this.text() !== this.ta.value) this.fill()
  }
  /** le texte à montrer : celui de la personne tant que le schéma n'a pas changé ailleurs, sinon le nôtre avec ses commentaires */
  private text() {
    const D = this.at.doc, s = toText(D, this.at.E.kname), x = D.tx
    if (!x) return s
    if (x.c === print(s)) return x.t
    return withNotes(x.t, s)
  }
  private fill() {
    this.ta.value = this.was = this.text()
    const D = this.at.doc, x = D.tx, kn = this.at.E.kname
    // un schéma refermé avec une ligne en erreur : elle est montrée tout de suite, et ce qui restait à effacer s'effacera
    this.errors = x ? fromText(JSON.parse(this.at.E.snap()) as InkDoc, kn, this.was, this.was).errors : []
    this.owed = x?.o && this.errors.length && x.t === this.was ? [...x.o] : []
    this.showErr(true); this.suggest()
  }
  private pick(from: number, to: number) {
    const L = this.ta.value.split('\n'), a = L.slice(0, from).join('\n').length + (from ? 1 : 0), b = L.slice(0, to + 1).join('\n').length
    this.ta.focus()
    this.ta.setSelectionRange(a, b)
    this.ta.scrollTop = Math.max(0, (from - 3) * parseFloat(getComputedStyle(this.ta).lineHeight))
  }
  /** un réseau tout prêt remplit un texte vide, ou remplace un autre réseau tout prêt resté intact ; mêlé à un vrai réseau, il en changerait les adresses */
  private net(text: string) {
    this.flush()
    const now = this.ta.value.trim(), same = NETS.some((n) => n.t.trim() === now)
    if (now && !same && parse(now).items.length + parse(now).errors.length) { this.at.E.toast('Ton texte décrit déjà un réseau, et celui-ci en changerait les adresses. Pour l\'essayer, commence un nouveau schéma.'); return }
    if (same) { if (innerWidth > 900) this.write(0, this.ta.value.length, ''); else this.ta.value = ''; clearTimeout(this.t) }
    this.add(text)
  }
  /** ajoute un exemple à la fin, et le montre */
  private add(sample: string) {
    this.flush()
    const { text, renamed } = beside(this.ta.value, sample)
    if (renamed.length) this.at.E.toast(renamed.map(([a, b]) => `${a} existe déjà avec d'autres réglages : dans l'exemple, il s'appelle ${b}.`).join(' '))
    const v = this.ta.value.trimEnd(), L = v.split('\n'), have = new Set(L.map((l) => l.trim())), pair = (a: string, b: string) => [a, b].map((s) => s.toLowerCase()).sort().join('|')
    // deux équipements déjà reliés ne reçoivent pas un second câble par mégarde
    const linked = new Map(parse(v).items.flatMap((it) => (it.k === 'eq' && it.b ? [[pair(it.a.n, it.b.n), it.line] as const] : [])))
    let at = -1
    const neu = text.split('\n').filter((l) => {
      if (!l.trim()) return true
      const twice = parse(l).items.map((it) => (it.k === 'eq' && it.b ? linked.get(pair(it.a.n, it.b.n)) : undefined)).find((x) => x != null) ?? (have.has(l.trim()) ? L.findIndex((x) => x.trim() === l.trim()) : undefined)
      if (twice != null) at = twice
      return twice == null
    }).join('\n').trim()
    if (!neu) { this.at.E.toast('Ces équipements sont déjà reliés dans ton texte : change les noms, ou modifie la ligne.'); if (at >= 0 && innerWidth > 900) this.pick(at, at); return }
    if (innerWidth > 900) this.write(v.length, this.ta.value.length, (v ? '\n' : '') + neu); else this.ta.value = (v ? v + '\n' : '') + neu
    clearTimeout(this.t)
    this.typed(); this.flush()
    const n = v ? v.split('\n').length : 0
    if (innerWidth > 900) this.pick(n, n + neu.split('\n').length - 1)
    this.showErr(true)
  }
  /** met un mot proposé à la place de celui qui est commencé */
  private put(w: string) {
    const ta = this.ta, p = ta.selectionStart
    this.write(p - this.word.length, p, w + (/[^\S\n]/.test(ta.value[p] || '') ? '' : ' '))
  }
  /** écrit comme si on tapait : Ctrl+Z dans le champ sait revenir en arrière */
  private write(from: number, to: number, text: string) {
    const ta = this.ta
    ta.focus()
    ta.setSelectionRange(from, to)
    if (!document.execCommand('insertText', false, text)) { ta.setRangeText(text, from, to, 'end'); ta.dispatchEvent(new Event('input', { bubbles: true })) }
  }
  /** Tab finit le mot commencé ; sans mot commencé, il passe au bouton suivant comme partout */
  tab(e: KeyboardEvent): boolean {
    if (e.target !== this.ta || e.key !== 'Tab' || e.shiftKey || e.ctrlKey || e.altKey || !this.word || !this.tips.length) return false
    this.put(this.tips[0].w)
    return true
  }
  private suggest() {
    const ta = this.ta, box = this.el.querySelector<HTMLElement>('.sug')!, { esc } = this.at.E
    const p = ta.selectionStart, rest = ta.value.slice(p).split('\n')[0], r = document.activeElement === ta && p === ta.selectionEnd && !/^\S/.test(rest) ? propose(this.at.doc, this.at.E.kname, ta.value.slice(0, p).split('\n').pop()!) : { word: '', tips: [] }
    this.word = r.word; this.tips = r.tips
    const h = r.tips.length ? r.tips.map((x, i) => `<button type="button" tabindex="-1" data-s="${i}" title="${esc(x.d)}">${esc(x.w)}</button>`).join('') + (r.word ? '<span>Tab</span>' : '') : '<span>Des mots te sont proposés ici pendant que tu écris.</span>'
    if (box.innerHTML !== h) box.innerHTML = h
  }
  private caretLine() { return document.activeElement === this.ta ? this.ta.value.slice(0, this.ta.selectionStart).split('\n').length - 1 : -1 }
  /** la ligne en cours d'écriture n'est signalée qu'après une petite pause */
  private showErr(all: boolean) {
    clearTimeout(this.late)
    const cur = all ? -1 : this.caretLine(), L = this.errors.filter((e) => e.line !== cur), { esc } = this.at.E
    this.el.querySelector('.err')!.innerHTML = L.slice(0, SHOWN).map((e) => `<button type="button" data-l="${e.line}"><b>Ligne ${e.line + 1}</b> : ${esc(e.msg)}${/[?!]$/.test(e.msg) ? '' : '.'}${e.ex ? `<code>${esc(e.ex)}</code>` : ''}</button>`).join('') + (L.length > SHOWN ? `<p>Et ${L.length - SHOWN} autre${L.length - SHOWN > 1 ? 's' : ''}.</p>` : '')
    if (L.length < this.errors.length) this.late = setTimeout(() => this.showErr(true), 1300)
  }
  private typed() {
    this.t = undefined
    this.busy = true
    const { E } = this.at, first = this.base == null
    this.at.settle()
    if (first) this.base = E.snap(); else E.restore(this.base!)
    this.back()
    const { errors, fresh } = fromText(this.at.doc, E.kname, this.ta.value, this.was, this.owed)
    this.errors = errors
    if (this.notes.size) {
      const had = new Set((JSON.parse(this.base!) as { els: InkEl[] }).els.map((e) => e.id)), els = this.at.doc.els
      for (const c of els) if (isConn(c) && !had.has(c.id) && !c.lm) { const s = this.notes.get(ends2(els, c)); if (s) c.lm = s }
    }
    E.sel = []
    this.at.relabel()
    if (first) E.pushU(this.base!); else E.touch()
    E.render() // la mise en page suit le nouveau texte avant de ranger
    this.wrote = this.ta.value
    this.at.go(fresh, true, true)
    this.busy = false
    if (!this.at.tidying) this.keep()
    this.showErr(false)
    this.suggest()
  }
  /** remet les fiches des équipements dont la ligne vient de revenir ; ce que le texte sait dire (adresses, ports, routes) vient de lui */
  private back() {
    if (!this.gone.size) return
    const D = this.at.doc, names = new Set(D.els.filter(isStamp).map((n) => (n.p?.name || '').toLowerCase())), ids = new Set(D.els.map((e) => e.id))
    const said = new Set(parse(this.ta.value).items.flatMap((it) => (it.k === 'eq' ? [it.a.n, it.b?.n || ''] : it.k === 'zone' ? [] : [it.n])).map((s) => s.toLowerCase()))
    for (const [k, n] of this.gone) if (said.has(k) && !names.has(k) && !ids.has(n.id)) { const c = structuredClone(n), F = (n.ifs || []).filter((f) => f.desc).map(({ id, name, desc }) => ({ id, ...(name ? { name } : {}), desc })); delete c.routes; delete c.ssid; if (F.length) c.ifs = F; else delete c.ifs; if (c.p) for (const x of ['gw', 'os', 'role'] as const) delete c.p[x]; if (c.zn && !ids.has(c.zn)) delete c.zn; D.els.push(c) }
  }
  /** garde les commentaires et les plages tels qu'ils sont écrits, une fois le schéma rangé (une place peut décider d'une zone) */
  private keep() {
    const t = this.wrote
    if (t == null) return
    this.wrote = null
    const D = this.at.doc, s = toText(D, this.at.E.kname)
    if (t.trim() === s.trim() || !t.trim()) delete D.tx; else { const o = this.debt(); D.tx = { t, c: print(s), ...(o.length ? { o } : {}) } }
  }
  /** le même langage, sans passer par le champ (modèles) */
  apply(text: string) {
    let fresh = new Set<string>()
    this.at.change(() => { fresh = fromText(this.at.doc, this.at.E.kname, text).fresh }, { tidy: false })
    this.at.go(fresh, true, true)
    this.sync()
  }
}
