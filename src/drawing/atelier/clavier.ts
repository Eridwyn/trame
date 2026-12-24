/** Écrire le réseau au clavier : le texte et le schéma restent d'accord. */
import { fromText, toText } from '../net/saisie'
import type { Atelier } from './atelier'

const EX: [string, string][] = [['PC-01..03 > SW1 vlan 10', 'Trois postes d\'un coup'], ['SW1 > SW2 trunk 10,20', 'Un switch de plus'], ['vlan 40 Wifi 192.168.40.0/24\nAP1 > SW1 vlan 40', 'Un VLAN et sa borne']]

export class Clavier {
  private t: ReturnType<typeof setTimeout> | undefined
  /** schéma tel qu'il était au début de la saisie : chaque frappe repart de lui, une seule annulation à la fin */
  private base: string | null = null
  constructor(private at: Atelier, private el: HTMLElement) {
    el.innerHTML = `<textarea id="kbT" spellcheck="false" autocapitalize="off" autocomplete="off" aria-label="Description du réseau"></textarea><div class="err" role="status"></div><div class="lab">Essaie, d'un clic</div><div class="ex">${EX.map((x, i) => `<button type="button" data-x="${i}">${at.E.esc(x[0])}<small>${x[1]}</small></button>`).join('')}</div><p>Une ligne par câble. Le port et l'adresse se remplissent seuls si tu ne les écris pas.</p>`
    this.ta.addEventListener('input', () => { clearTimeout(this.t); this.t = setTimeout(() => this.typed(), 250) })
    this.ta.addEventListener('blur', () => { if (this.t) { clearTimeout(this.t); this.t = undefined; this.typed() } this.base = null })
    el.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-x]')
      if (!b) return
      this.ta.value = (this.ta.value.trimEnd() + '\n' + EX[+b.dataset.x!][0]).trim()
      this.ta.scrollTop = 1e6
      this.typed(); this.base = null
    })
  }
  private get ta() { return this.el.querySelector('textarea')! }
  open() { this.fill(); setTimeout(() => { if (innerWidth > 900) this.ta.focus() }, 0) }
  close() { clearTimeout(this.t); this.t = undefined; this.base = null; this.el.hidden = true }
  /** le schéma a changé ailleurs (annuler, glisser) : le texte suit, sauf pendant qu'on écrit */
  sync() { if (!this.el.hidden && document.activeElement !== this.ta && !this.t) { const s = toText(this.at.doc, this.at.E.kname); if (s !== this.ta.value.trim()) this.fill() } }
  private fill() { this.ta.value = toText(this.at.doc, this.at.E.kname); this.err('') }
  private err(s: string) { this.el.querySelector('.err')!.textContent = s }
  private typed() {
    this.t = undefined
    const { E } = this.at, first = this.base == null
    this.at.settle()
    if (first) this.base = E.snap(); else E.restore(this.base!)
    const { errors, fresh } = fromText(this.at.doc, E.kname, this.ta.value)
    this.err(errors.length ? `Ligne ${errors[0].line + 1} : ${errors[0].msg}.` : '')
    E.sel = []
    this.at.relabel()
    if (first) E.pushU(this.base!); else E.touch()
    E.render() // la mise en page suit le nouveau texte avant de ranger
    this.at.go(fresh, true, true)
  }
  /** le même langage, sans passer par le champ (modèles) */
  apply(text: string) {
    let fresh = new Set<string>()
    this.at.change(() => { fresh = fromText(this.at.doc, this.at.E.kname, text).fresh }, { tidy: false })
    this.at.go(fresh, true, true)
    this.sync()
  }
}
