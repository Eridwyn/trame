/**
 * L'écran de l'outil dessin / schéma (0.3.15) : trois modes sur la même feuille (Schéma, Dessin, Vérifier), chacun avec
 * ses seules options. Le moteur (feuille, stylet, annuler, enregistrement) reste dans legacy/dessin.html.
 */
import { isConn, isHost, isRouter, isStamp, isSwitch, lookFull, type Iface, type InkEl, type Layer, type Look } from '../net/types'
import { Graph, portLabel, vlanNum } from '../net/graph'
import { ICON, ZONE_COLORS, isBlankNet, settleZones, zoneLabel, zoneText } from '../net/look'
import { applyPlaces, spaced, tidy, type Places } from '../net/tidy'
import { connect, fixAll, issuesOf, type Issue } from '../net/issues'
import { followDns, gatewayOf, isDns, newAddress, portFor } from '../net/fix'
import { stampLabel, endLabel } from '../net/label'
import { ipNum, netOf } from '../net/ip'
import { restyle } from '../net/style'
import { PART_DEFAULT, blurEl, canBlur, hasBlur, isBlurred, isMask, partsOf, type Part } from '../net/blur'
import { svgi, type Engine, type Mode } from './moteur'
import { Along, Ride, riders } from './suivre'
import { Panneau } from './panneau'
import { Scene } from './scene'
import { Clavier } from './clavier'
import { NETS } from '../net/exemples'
import { pasteConf } from './coller'
import { Dossier } from './dossier'

const TOOLS: Record<Mode, [string, string][]> = {
  s: [['select', 'Sélection'], ['link', 'Relier'], ['zone', 'Zone'], ['text', 'Texte']],
  c: [['select', 'Sélection'], ['pen', 'Stylo'], ['hl', 'Surligneur'], ['arrow', 'Flèche'], ['line', 'Ligne'], ['rect', 'Cadre'], ['ell', 'Cercle'], ['dia', 'Losange'], ['text', 'Texte'], ['mask', 'Flouter une zone'], ['eraser', 'Gomme']],
  v: [['chk', 'Contrôles'], ['way', 'A joint B ?'], ['cut', 'Et si je coupe ?']],
}
const KEYS: Record<string, string> = { select: 'V', link: 'C', zone: 'Z', text: 'T', pen: 'P', hl: 'H', arrow: 'A', line: 'L', rect: 'R', ell: 'O', dia: 'D', mask: 'F', eraser: 'E' }
const HINT: Record<string, string> = {
  select: 'Glisse un équipement, ou entoure-en plusieurs pour les déplacer ensemble.', link: 'Clique sur un équipement, puis sur celui à relier.', zone: 'Entoure les équipements à regrouper.', text: 'Clique là où tu veux écrire.',
  cselect: 'Clique sur un trait, une forme ou un texte pour le déplacer.', chk: 'Clique sur une pastille pour lire ce qui ne va pas.', way: 'Clique sur deux machines pour suivre le trajet.', cut: 'Clique sur un câble ou un équipement pour le couper.',
  mask: 'Glisse sur ce qu\'il faut cacher : ce sera retiré de tout ce qui sort de Trame.',
  pen: 'Dessine à main levée, par-dessus le schéma.', hl: 'Surligne une partie du schéma.', eraser: 'Passe sur un trait pour l\'effacer. Le schéma ne risque rien.', arrow: 'Glisse vers ce que tu veux montrer.', line: 'Glisse pour tracer une ligne.', rect: 'Glisse pour tracer un cadre.', ell: 'Glisse pour entourer.', dia: 'Glisse pour tracer un losange.', hand: 'Glisse pour déplacer la feuille.',
}
const COMMON = ['pc', 'laptop', 'server', 'switch', 'router', 'firewall', 'ap', 'nas', 'printer', 'globe']
const PREFIX: Record<string, string> = { pc: 'PC-', laptop: 'PORTABLE-', server: 'SRV-', switch: 'SW', l3switch: 'SW', router: 'R', firewall: 'FW', ap: 'AP', nas: 'NAS', globe: 'Internet', cloud: 'Cloud', printer: 'IMP-', dc: 'DC-', user: 'Utilisateur-', users: 'Équipe-' }
const LAYERS: [Layer, string][] = [['all', 'Tout'], ['cab', 'Câblage'], ['vlan', 'VLAN'], ['ip', 'Adresses IP']]
const MODE_NAME: Record<Mode, string> = { s: 'Schéma', c: 'Dessin', v: 'Vérifier' }
const SAMPLE = NETS[0].t

type Action = [name: string, words: string, run: () => void, modes: string, sub?: string]

/** l'étiquette d'un bout de câble dit déjà la bonne chose : on ne la réécrit pas (un ancien schéma garde la sienne) */
const says = (l: string | undefined, f: Iface) => {
  const w = String(l || '').trim().split(/[\s()|,]+/).filter(Boolean), ips = w.filter((x) => /^\d+\.\d+\.\d+\.\d+/.test(x))
  return (!f.name || String(l).includes(f.name)) && ips.length > 0 && ips.every((x) => x.split('/')[0] === f.ip) && (!!f.name || !w.some((x) => !ips.includes(x)))
}
/** le port du switch où arrive cette machine passe dans le VLAN de sa zone ; `only` : seulement s'il n'en a pas, ou avait celui-là */
function joinVlan(g: Graph, n: InkEl, z: InkEl, only?: string) {
  const v = g.zoneVlan(z)
  if (v) for (const l of g.linksOf(n)) {
    const o = g.other(l, n), f = g.portOf(l, o), k = n.k === 'ipphone' && f?.voice ? 'voice' : 'vlan'
    if (isSwitch(o) && f && !f.trunk && !f.ip && (only == null || !f[k] || vlanNum(f[k]) === only)) f[k] = v
  }
}

export class Atelier {
  issues: Issue[] = []
  /** page affichée à droite à la place des réglages de la sélection */
  page: '' | 'stylet' | 'calques' | 'affichage' = ''
  lm: 'ico' | 'txt' = 'ico'
  readonly scene: Scene
  readonly panel: Panneau
  readonly keys: Clavier
  readonly dossier: Dossier
  private hits: { t: string; s: string; run: () => void }[] = []
  private hi = 0
  private key = ''
  private iver = -1
  private queued = 0
  private anim: { stop: (jump: boolean) => void } | null = null
  private drag: { zones: Map<string, { x: number; y: number; X: number; Y: number }>; free: Map<InkEl, string>; all: boolean } | null = null
  private rezoned: InkEl[] = []
  private lastTap: [number, InkEl | null] = [0, null]
  private oldHidden = false
  private refit = false

  constructor(readonly E: Engine) {
    this.shell()
    this.scene = new Scene(this)
    this.panel = new Panneau(this, this.$('#inkProp'))
    this.keys = new Clavier(this, this.$('#kb'))
    this.dossier = new Dossier(this)
    this.wire()
  }

  $<T extends HTMLElement = HTMLElement>(s: string): T { return this.E.ov.querySelector(s) as T }
  get doc() { return this.E.doc }
  get mode() { return this.E.mode }
  get toolId() { return this.E.S.tool }
  /** la feuille est au nouveau style, ou le sera au premier équipement posé */
  get fresh() { return !!this.E.NL || isBlankNet(this.doc) }
  get look(): Look { return lookFull(this.doc) }
  graph() { return new Graph(this.doc, this.E.kname) }

  // ------------------------------------------------------------------ squelette
  private shell() {
    const { bar, stage } = this.E
    bar.innerHTML = `<div class="seg" id="inkMode" role="group" aria-label="Mode">${(['s', 'c', 'v'] as Mode[]).map((m, i) => `<button type="button" data-m="${m}" title="${MODE_NAME[m]} (touche ${i + 1})">${MODE_NAME[m]}</button>`).join('')}</div>
      <div class="tools" id="inkTools" role="toolbar" aria-label="Outils"></div><span class="grow"></span>
      <div class="pop fnd"><input id="inkFind" type="search" placeholder="Chercher…" aria-label="Chercher une action, un équipement ou une adresse" title="Chercher (Ctrl+K)" autocomplete="off" spellcheck="false"><div class="menu" id="inkRes" hidden></div></div>
      <button type="button" class="t" id="inkUndo" aria-label="Annuler" title="Annuler (Ctrl+Z)">${svgi('undo')}</button><button type="button" class="t" id="inkRedo" aria-label="Rétablir" title="Rétablir (Ctrl+Y)">${svgi('redo')}</button>
      <button type="button" class="t" id="inkEye" hidden></button><button type="button" class="t" id="inkChk"></button>
      <div class="pop r"><button type="button" class="t edge" id="inkMore" aria-haspopup="true">Plus</button><div class="menu" id="inkMoreM" hidden></div></div>
      <button type="button" class="t edge" data-a="cancel" title="Fermer sans enregistrer (Échap)">Fermer</button><button type="button" class="t main" data-a="done" title="Enregistrer dans la note (Ctrl+Entrée)">Terminer</button>`
    bar.insertAdjacentHTML('afterend', `<div class="inkold" id="inkOld" hidden><span>Ce schéma garde son aspect d'origine. Tu peux le passer au nouveau style : mêmes équipements, mêmes adresses, présentation refaite.</span><button type="button" class="t main" id="inkOldGo">Passer au nouveau style</button><button type="button" class="t" id="inkOldNo">Plus tard</button></div>`)
    this.$('#inkLib').innerHTML = `<div class="seg" id="inkLm" role="group"><button type="button" data-lm="ico">Icônes</button><button type="button" data-lm="txt">Clavier</button></div>
      <div id="kb" hidden></div><input class="in" id="inkQ" type="search" placeholder="Chercher" aria-label="Chercher un équipement" autocomplete="off"><div id="inkList"></div>`
    stage.insertAdjacentHTML('beforeend', `<div class="seg" id="inkLayer" role="group" aria-label="Ce qui est montré">${LAYERS.map(([k, n]) => `<button type="button" data-y="${k}">${n}</button>`).join('')}</div>
      <div class="hint" id="inkHint"></div>
      <div class="emp" id="inkEmpty" hidden><b>Ta feuille est vide</b><p>Glisse un équipement sur la feuille, écris ton réseau au clavier, ou pars d'un modèle.</p><div><button type="button" class="t main" data-e="k">Écrire au clavier</button><button type="button" class="t edge" data-e="m">Petit bureau</button><button type="button" class="t edge" data-e="c">Coller une configuration</button></div></div>
      <div class="zoom" id="inkZoom"><button type="button" data-z="-" aria-label="Réduire" title="Réduire">−</button><button type="button" data-z="0" id="inkZv" title="Tout voir (0)">100 %</button><button type="button" data-z="+" aria-label="Agrandir" title="Agrandir">+</button></div>`)
  }

  private wire() {
    const { E } = this, on = (s: string, ev: string, f: (e: Event) => void) => this.$(s).addEventListener(ev, f)
    const btn = (e: Event) => (e.target as HTMLElement).closest('button') as HTMLButtonElement | null
    // les boutons ne prennent pas le focus à la feuille (les raccourcis restent actifs), les champs si
    E.bar.addEventListener('pointerdown', (e) => { if (!(e.target as HTMLElement).closest('input,select,textarea')) e.preventDefault() })
    on('#inkMode', 'click', (e) => { const m = btn(e)?.dataset.m; if (m) this.setMode(m as Mode) })
    on('#inkTools', 'click', (e) => { const b = btn(e); if (!b) return; if (b.id === 'inkTidy') this.doTidy(); else if (b.dataset.t) { E.setTool(b.dataset.t); this.toSheet() } })
    on('#inkUndo', 'click', () => { this.finish(); E.undo(); this.keys.sync(true) })
    on('#inkRedo', 'click', () => { this.finish(); E.redo(); this.keys.sync(true) })
    on('#inkChk', 'click', () => E.setTool('chk'))
    on('#inkEye', 'click', () => { if (E.shown) this.hidden(); else void this.reveal() })
    // l'écran quitté des yeux : ce qui était montré ne le reste pas
    document.addEventListener('visibilitychange', () => { if (document.hidden && E.isOpen && E.shown) this.hidden() })
    on('#inkMore', 'click', () => { const m = this.$('#inkMoreM'), o = m.hidden; this.closeMenus(); if (o) { this.moreMenu(); m.hidden = false } })
    on('#inkMoreM', 'click', (e) => { const i = btn(e)?.dataset.i; if (i == null) return; this.closeMenus(); this.more()[+i][2]() })
    on('#inkOldGo', 'click', () => this.toNewLook())
    on('#inkOldNo', 'click', () => { this.oldHidden = true; this.refresh() })
    on('#inkLayer', 'click', (e) => { const y = btn(e)?.dataset.y as Layer | undefined; if (!y) return; E.layer = y; if (y === 'ip' && (this.toolId === 'way' || this.toolId === 'cut')) E.setTool('chk'); E.sel = []; E.render(); this.refresh() })
    on('#inkZoom', 'click', (e) => { const z = btn(e)?.dataset.z, [w, h] = E.size; if (z === '0') E.fit(); else if (z) E.zoomAt(w / 2, h / 2, z === '+' ? 1.2 : 1 / 1.2) })
    on('#inkEmpty', 'click', (e) => { const k = btn(e)?.dataset.e; if (k === 'k') this.setLm('txt'); if (k === 'c') pasteConf(this); if (k === 'm') this.sample() })
    // la bibliothèque : un clic pose l'équipement, ou on le glisse où on veut
    on('#inkQ', 'input', () => this.lib())
    on('#inkLm', 'click', (e) => { const k = btn(e)?.dataset.lm; if (k) this.setLm(k as 'ico' | 'txt') })
    on('#inkList', 'pointerdown', (e) => this.dragItem(e as PointerEvent))
    on('#inkList', 'click', (e) => {
      const t = e.target as HTMLElement, x = t.closest<HTMLElement>('[data-del]')
      if (x) { void this.forget(x.dataset.k!, x.dataset.del!); return }
      const b = btn(e)
      if (b?.dataset.k && !b.dataset.drag) this.addItem(b.dataset.k)
    })
    // recherche
    const f = this.$<HTMLInputElement>('#inkFind')
    f.addEventListener('input', () => this.find())
    f.addEventListener('focus', () => this.find())
    f.addEventListener('blur', () => { if (!f.value) E.bar.classList.remove('find') })
    on('#inkRes', 'pointerdown', (e) => e.preventDefault())
    on('#inkRes', 'click', (e) => { const h = btn(e)?.dataset.h; if (h != null) this.run(+h) })
    E.ov.addEventListener('pointerdown', (e) => { if (!(e.target as HTMLElement).closest('.pop')) this.closeMenus() }, true)
    // un menu reste toujours entier à l'écran, où que soit son bouton (une barre peut passer à la ligne)
    for (const m of E.ov.querySelectorAll<HTMLElement>('.menu')) new MutationObserver(() => keepIn(m)).observe(m, { attributes: true, attributeFilter: ['hidden'], childList: true })
    addEventListener('resize', () => { if (E.isOpen) this.squeeze(); for (const m of E.ov.querySelectorAll<HTMLElement>('.menu')) keepIn(m) })
  }

  // ------------------------------------------------------------------ appelé par le moteur
  /** la place de la feuille vient de changer */
  resized() { if (this.refit) { this.refit = false; this.E.fit() } }
  over(c: CanvasRenderingContext2D) { this.scene.over(c) }
  live(c: CanvasRenderingContext2D) { this.scene.live(c) }
  down(e: PointerEvent, x: number, y: number) { this.settle(); this.panel.flush(); return this.scene.down(e, x, y) }
  move(_e: PointerEvent, x: number, y: number) { this.scene.move(x, y) }
  up(_e: PointerEvent, x: number, y: number, cancelled: boolean) { this.scene.up(x, y, cancelled) }
  opened(isNew: boolean) {
    const { E } = this, D = this.doc
    this.anim = null; this.page = ''; this.oldHidden = false; this.key = ''; this.iver = -1; this.issues = []
    this.scene.reset(); this.keys.close()
    this.lm = 'ico'
    const net = D.els.some((e) => E.isNet(e))
    // une image à annoter, ou un dessin sans rien de réseau : on arrive avec le stylo
    const m: Mode = isNew ? (E.S.mode === 'c' ? 'c' : 's') : net ? 's' : 'c'
    E.mode = m
    E.S.tool = m === 's' ? 'select' : D.els.length ? 'select' : 'pen'
    this.$('#inkLm').querySelectorAll<HTMLElement>('[data-lm]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.lm === 'ico')))
    for (const s of ['#inkQ', '#inkList']) this.$(s).hidden = false
    this.lib(); this.tool()
  }
  // ------------------------------------------------------------------ flou
  /** montre les données floutées, après vérification si l'option le demande ; faux : refusé */
  async reveal(): Promise<boolean> {
    const { E } = this
    if (!this.doc || E.shown || !hasBlur(this.doc)) return !!this.doc
    const D = this.doc
    if (!(await askParent()) || this.doc !== D) return false
    E.shown = true
    this.key = ''; this.refresh()
    return true
  }
  /** les cache de nouveau */
  hidden() {
    const { E } = this
    this.finish()
    if (this.lm === 'txt') this.setLm('ico')
    this.E.ov.querySelector('.inkcfg')?.remove()
    E.shown = false
    this.scene.hide(); this.key = ''; this.refresh()
  }
  /** « Flouter » : la sélection, ou une partie d'un équipement ; déjà flouté : redevient lisible, après vérification */
  async blur(part?: Part) {
    const { E } = this, L = E.sel.filter(canBlur)
    if (!E.sel.length) { if (this.mode === 'c') E.setTool('mask'); else E.toast('Choisis d\'abord ce qu\'il faut flouter.'); return }
    if (!L.length) { E.toast(E.sel.some(isConn) ? 'Ce câble ne porte aucun texte à flouter.' : 'Rien à flouter ici.'); return }
    const on = part ? partsOf(L[0]).includes(part) : L.every(isBlurred)
    if (on && !(await this.reveal())) return
    if (L.some((e) => !this.doc?.els.includes(e))) return
    const masks = L.filter(isMask)
    this.change(() => {
      for (const e of L) {
        if (part) { const k = new Set(partsOf(e)); if (on) k.delete(part); else k.add(part); blurEl(e, [...k]) } else if (!on) { if (!isBlurred(e)) blurEl(e, PART_DEFAULT) } else if (!isMask(e)) delete e.fl
        E.inval(e)
      }
      if (on && masks.length) { this.doc.els = this.doc.els.filter((e) => !masks.includes(e)); E.sel = E.sel.filter((e) => !masks.includes(e)) }
    }, { tidy: false })
    if (!on) this.hidden(); else { this.key = ''; this.refresh() }
    if (!on && !this.told) { this.told = true; E.toast('Flouté. L\'œil en haut le montre. Rien n\'en sort : ni PDF, ni lien, ni image.') }
  }
  private told = false
  /** arrivée directe depuis la note : « Simuler », « Dossier », « Flouter » */
  start(view: string) { if (view === 'flou') this.E.setTool('mask'); else if (view === 'dossier') this.dossier.open(); else if (view === 'way') this.E.setTool('way') }
  closed() { this.anim = null; this.panel.drop(); this.keys.close(); this.closeMenus(); this.dossier.close(); this.scene.reset(); for (const d of this.E.ov.querySelectorAll('.inkdlg,.inkcfg')) d.remove() }
  /** avant d'enregistrer : rien ne reste à moitié déplacé */
  leave() { this.finish(); this.keys.sync() }
  /** ce qui est en train d'être tapé ou rangé est terminé */
  finish() { this.settle(); this.panel.flush(); this.keys.flush(); this.settle() }
  /** une saisie n'est pas encore enregistrée dans le dessin */
  typing() { return this.panel.typing || this.keys.typing }

  rendered(viewOnly: boolean) {
    this.$('#inkZv').textContent = Math.round(this.E.view.z * 100) + ' %'
    if (!viewOnly) this.queue()
  }
  private queue() { if (this.queued) return; this.queued = requestAnimationFrame(() => { this.queued = 0; if (this.E.isOpen) this.refresh() }) }

  /** remet la barre et le panneau d'accord avec le dessin */
  refresh() {
    const { E } = this
    if (!E.isOpen || !this.doc) return
    this.check()
    const D = this.doc, S = E.S, errs = this.errors(), old = !this.fresh
    E.bar.querySelectorAll<HTMLElement>('#inkTools [data-t]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.t === S.tool)))
    E.bar.querySelectorAll<HTMLElement>('#inkMode [data-m]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.m === E.mode)))
    this.$<HTMLButtonElement>('#inkUndo').disabled = !E.canUndo
    this.$<HTMLButtonElement>('#inkRedo').disabled = !E.canRedo
    const c = this.$('#inkChk'), tips = this.issues.length - errs, txt = errs ? `${errs} à vérifier` : tips ? `${tips} conseil${tips > 1 ? 's' : ''}` : 'Tout est bon'
    c.hidden = E.mode === 'c' || !D.els.some(isStamp)
    c.className = 't ' + (errs ? 'bad' : tips ? '' : 'ok')
    if (c.dataset.s !== txt) { c.dataset.s = txt; c.innerHTML = svgi(errs ? 'bad' : 'chk') + `<span class="l2">${txt}</span>`; c.title = txt; c.setAttribute('aria-label', errs ? `${errs} point${errs > 1 ? 's' : ''} à vérifier` : tips ? `Vérification : ${txt}` : 'Vérification : tout est bon'); this.squeeze() }
    const eye = this.$('#inkEye'), seen2 = E.shown ? 'on' : 'off'
    const none = !hasBlur(D), came = eye.hidden !== none
    eye.hidden = none
    if (eye.dataset.s !== seen2) { eye.dataset.s = seen2; const t = E.shown ? 'Cacher les données floutées' : 'Voir les données floutées'; eye.innerHTML = svgi(E.shown ? 'eyeoff' : 'eye') + `<span class="l2">${E.shown ? 'Cacher' : 'Voir'}</span>`; eye.title = t; eye.setAttribute('aria-label', t); this.squeeze() } else if (came) this.squeeze()
    this.$('#inkOld').hidden = !old || this.oldHidden || E.mode === 'c'
    this.$('#inkLayer').hidden = E.mode === 'c' || !E.NL
    this.$('#inkLayer').querySelectorAll<HTMLElement>('[data-y]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.y === E.layer)))
    this.$('#inkEmpty').hidden = D.els.length > 0 || !!D.img || E.mode !== 's' || this.lm === 'txt'
    const h = E.mode === 'c' && S.tool === 'select' ? 'cselect' : S.tool, hint = this.$('#inkHint')
    if (hint.textContent !== HINT[h]) hint.textContent = HINT[h] || ''
    const work = this.$('#inkWork'), cls = work.className, seen = this.sheetSeen()
    work.classList.toggle('nolib', E.mode !== 's')
    work.classList.toggle('txt', this.lm === 'txt')
    // le panneau n'est refait que si ce qu'il montre a changé, et jamais sous les doigts de celui qui écrit
    const key = [E.mode, S.tool, this.page, E.sel.map((e) => E.nid(e)).join(','), E.layer, this.scene.key].join('|')
    if (key !== this.key) { this.key = key; this.panel.draw() } else this.panel.refresh()
    work.classList.toggle('noprop', this.panel.idle)
    this.keys.sync()
    // la place de la feuille a changé : si on la voyait en entier, on la voit toujours en entier
    if (cls !== work.className && seen && !E.act) this.refit = true
  }
  /** la barre d'outils change avec le mode */
  tool() {
    const { E } = this, m = E.mode
    this.scene.toolChanged()
    if (E.S.mode !== m && m !== 'v') { E.S.mode = m; E.saveS() }
    if (m === 'c') E.layer = 'all'
    this.page = ''
    this.$('#inkTools').innerHTML = TOOLS[m].map(([k, n]) => `<button type="button" class="t" data-t="${k}" aria-pressed="${E.S.tool === k}" aria-label="${n}" title="${n}${KEYS[k] ? ` (${KEYS[k]})` : ''}">${svgi(k)}<span class="l">${n}</span></button>`).join('') +
      (m === 's' ? `<span class="sep"></span><button type="button" class="t edge" id="inkTidy" title="Range le schéma : les réseaux côte à côte, les câbles sans croisement">${svgi('tidy')}<span class="lk">Ranger</span></button>` : '')
    this.squeeze()
  }
  /** les noms des outils s'effacent si la barre ne tient plus sur une ligne */
  private squeeze() { const b = this.E.bar; b.classList.remove('tight', 'tight2'); if (innerWidth > 900) for (const c of ['tight', 'tight2']) if (b.offsetHeight > 62) b.classList.add(c)
    const t = this.$('#inkTools'); b.classList.toggle('more', t.scrollWidth > t.clientWidth + 2) }
  /** au téléphone, choisir un outil ramène à la feuille : c'est là qu'il sert */
  private toSheet() { if (innerWidth <= 900) this.E.bar.parentElement!.scrollTo({ top: 0, behavior: 'smooth' }) }
  setMode(m: Mode) { this.E.setTool({ s: 'select', c: 'pen', v: 'chk' }[m], m); this.toSheet() }
  closeMenus() { for (const m of this.E.ov.querySelectorAll<HTMLElement>('.menu')) m.hidden = true }
  escape() {
    if ([...this.E.ov.querySelectorAll<HTMLElement>('.menu')].some((m) => !m.hidden)) { this.closeMenus(); return true }
    if (this.dossier.close()) return true
    const d = this.E.ov.querySelector('.inkdlg,.inkcfg'); if (d) { d.remove(); return true }
    if (this.page) { this.page = ''; this.refresh(); return true }
    return this.scene.escape()
  }
  /** touche tapée dans un champ ; vrai : déjà traitée */
  field(e: KeyboardEvent): boolean {
    const t = e.target as HTMLElement
    if (t.id === 'inkFind') {
      if (e.key === 'Enter') { this.run(this.hi); return true }
      if (e.key === 'Escape') { this.closeMenus(); (t as HTMLInputElement).value = ''; t.blur(); return true }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { const n = this.hits.length || 1; this.hi = (this.hi + (e.key === 'ArrowDown' ? 1 : -1) + n) % n; this.showHits(); return true }
      return false
    }
    if (this.keys.tab(e)) return true
    if (e.key === 'Escape') { if (!t.closest('.inkdlg') || !this.escape()) t.blur(); return true }
    if (e.key === 'Enter' && t.tagName === 'INPUT' && t.closest('.inkprop')) { t.blur(); return true }
    if (e.key === 'Enter' && t.id === 'inkQ') { this.$('#inkList').querySelector<HTMLButtonElement>('button[data-k]')?.click(); return true }
    return false
  }
  /** champ à remplir en premier dans le panneau (double-clic, F2, élément posé) */
  edit() { this.refresh(); this.panel.focusFirst() }
  tap(el: InkEl) {
    const n = performance.now(), dbl = this.lastTap[1] === el && n - this.lastTap[0] < 400
    this.lastTap = [dbl ? 0 : n, el]
    if (dbl) this.E.editEl(el)
  }

  // ------------------------------------------------------------------ vérification
  private check() {
    if (this.iver === this.E.ver) return
    this.iver = this.E.ver
    this.scene.remark()
    this.issues = this.doc.els.some(isStamp) ? issuesOf(this.doc, this.E.kname) : []
    this.E.render(true)
  }
  errors() { return this.issues.filter((i) => !i.tip).length }
  fix(i: Issue) { this.change(() => i.fix!.run()) }
  fixEverything() {
    let n = 0
    this.change(() => { n = fixAll(this.doc, this.E.kname) })
    const k = issuesOf(this.doc, this.E.kname).filter((i) => i.fix && !i.tip).length
    this.E.toast(`${n} correction${n > 1 ? 's' : ''} faite${n > 1 ? 's' : ''}${k ? `, ${k} à décider une par une` : ''}. Annuler les retire toutes.`)
  }

  // ------------------------------------------------------------------ modifier
  /** étiquettes d'accord avec les fiches (c'est aussi ce que lit un Trame plus ancien) */
  relabel(before?: string | null) {
    // un ancien schéma garde ses étiquettes : seul ce qui vient de changer est réécrit
    const was = !this.fresh && before ? new Map((JSON.parse(before) as { els: InkEl[] }).els.filter((e) => e.id).map((e) => [e.id!, JSON.stringify(e)])) : null
    const same = (e?: InkEl) => !!e?.id && was!.get(e.id) === JSON.stringify(e, (k, v) => (k[0] === '_' ? undefined : v)), kept = was && new Set(this.doc.els.filter(same).map((e) => e.id))
    for (const n of this.doc.els) if (isStamp(n) && (n.p || n.ifs) && !kept?.has(n.id)) { const lb = stampLabel(n.p || {}, n.ifs || [], n.pv || this.E.PDEF); if (lb) n.lb = lb; else delete n.lb; this.E.inval(n) }
    const id = new Map(this.doc.els.filter((e) => e.id).map((e) => [e.id!, e]))
    for (const c of this.doc.els) if (isConn(c) && !(kept?.has(c.id) && [c.a1, c.a2].every((x) => !x || kept.has(x)))) {
      for (const [a, i, l] of [['a1', 'i1', 'l1'], ['a2', 'i2', 'l2']] as const) {
        const f = c[i] ? id.get(c[a] || '')?.ifs?.find((x) => x.id === c[i]) : undefined
        if (c[i] && !f) { delete c[i]; delete c[l] } else if (f) { if (!says(c[l], f)) { const t = endLabel(f); if (t) c[l] = t; else delete c[l] } }
      }
      if (!c.ns && (c.l1 || c.l2 || c.lm) && !c.lfs) c.lfs = 13 * this.E.U1()
      this.E.inval(c)
    }
  }
  /** une modification, annulable d'un coup, puis rangée si c'est demandé */
  change(f: () => void, o: { tidy?: boolean; fresh?: Set<string>; quiet?: boolean } = {}) {
    this.settle()
    const b = this.E.snap(), seen = this.sheetSeen()
    f()
    this.relabel(b)
    if (this.E.snap() === b) { this.E.render(); return }
    this.key = ''
    this.E.commit(b)
    if (o.tidy !== false && this.E.NL && this.look.auto) this.go(o.fresh, seen)
    else { this.E.render(); if (seen) this.E.fit() }
  }
  /** le schéma a changé : il se range tout seul, si l'option est cochée */
  changed(fresh?: Set<string>) { this.E.render(); if (this.E.NL && this.look.auto) this.go(fresh) }
  doTidy() {
    if (!this.fresh) { this.toNewLook(); return }
    if (!this.E.NL) return
    const k = this.doc.els.filter((n) => isStamp(n) && n.pin).length
    this.settle(); this.E.pushU(this.E.snap()); this.go(undefined, true)
    if (k) this.E.toast(k > 1 ? `${k} équipements épinglés sont restés en place.` : 'Un équipement épinglé est resté en place.')
  }
  /** déplace doucement chacun vers sa place */
  go(fresh?: Set<string>, view = false, now = false, at?: Places) {
    const { E } = this, D = this.doc
    this.settle()
    if (!E.NL) return
    const N = D.els.filter((n) => isStamp(n) && n.ns && n.id), from = N.map((n) => [n.x!, n.y!]), all = view || this.sheetSeen()
    // rangement décoché : écrire au clavier ne place que les nouveaux venus
    const hold = fresh && !this.look.auto && N.some((n) => !fresh.has(n.id!)) ? N.filter((n) => !fresh.has(n.id!) && !n.pin) : []
    for (const n of hold) n.pin = 1
    const P = at || tidy(D, E.kname, E.meas, fresh)
    for (const n of hold) delete n.pin
    const shoved = applyPlaces(D, E.kname, P, E.meas)
    const to = N.map((n) => [n.x!, n.y!])
    // rien n'a bougé, mais une zone neuve peut dépasser de la feuille
    const over = D.els.some((z) => z.t === 'rect' && z.ns && Math.max(z.x1!, z.x2!) > D.W!)
    if (!shoved && to.every((p, i) => Math.abs(p[0] - from[i][0]) < 1 && Math.abs(p[1] - from[i][1]) < 1)) { N.forEach((n, i) => { [n.x, n.y] = from[i] }); if (over) { E.growToFit(); E.touch() } if (all) E.fit(); if (over) E.render(); return }
    const along = new Along(E, N, from, to, fresh)
    const put = (k: number) => { N.forEach((n, i) => { n.x = from[i][0] + (to[i][0] - from[i][0]) * k; n.y = from[i][1] + (to[i][1] - from[i][1]) * k; E.inval(n) }); along.at(k) }
    const end = () => { this.anim = null; put(1); E.growToFit(); E.touch(); if (all) E.fit(); E.render() }
    if (now || matchMedia('(prefers-reduced-motion:reduce)').matches || N.length > 150) { end(); return }
    let raf = 0, t0 = 0
    const step = (t: number) => {
      t0 ||= t
      const k = Math.min(1, (t - t0) / 380)
      if (k >= 1) { end(); return }
      put(1 - (1 - k) ** 3)
      E.render()
      raf = requestAnimationFrame(step)
    }
    put(0)
    this.anim = { stop: () => { cancelAnimationFrame(raf); if (this.doc === D && N.every((n) => D.els.includes(n))) end(); else this.anim = null } }
    raf = requestAnimationFrame(step)
  }
  /** fin immédiate d'un rangement en cours */
  /** le schéma est en train de se ranger à l'écran */
  get tidying() { return !!this.anim }
  settle() { const a = this.anim; this.anim = null; a?.stop(true) }
  private sheetSeen() {
    const [w, h] = this.E.size, [x, y] = this.E.toScr(0, 0), [X, Y] = this.E.toScr(this.doc.W, this.doc.H)
    return x > -40 && y > -40 && X < w + 40 && Y < h + 40
  }

  toNewLook() {
    const D = this.doc, still = (n: InkEl) => !!D.img || (!!n.g && D.els.some((e) => e.g === n.g && !isStamp(e) && !isConn(e)))
    let k = 0
    this.change(() => {
      // posé sur une photo, ou groupé avec un dessin (une baie) : sa place veut dire quelque chose
      for (const n of D.els) if (isStamp(n) && still(n)) { n.pin = 1; k++ }
      restyle(D); this.E.relay(); settleZones(D, true)
    }, { tidy: false })
    const kept = !D.img && !k && this.keepLayout()
    if (D.img) { this.E.render(); this.E.fit() } else if (!kept) this.go(undefined, true)
    this.E.toast(kept ? 'Nouveau style, avec ta disposition. « Ranger » la refait. Annuler (Ctrl+Z) rend l\'ancien.' : k ? 'Nouveau style, sans déplacer ce qui est posé sur le dessin. Annuler (Ctrl+Z) rend l\'ancien.' : 'Nouveau style. Annuler (Ctrl+Z) rend l\'ancien.')
  }
  /** l'ancienne disposition se garde si les cartes, plus larges que les icônes, y tiennent sans se gêner */
  private keepLayout(): boolean {
    const { E } = this, D = this.doc, P = spaced(D, E.kname, E.meas)
    if (!P) return false
    // la suite aussi se fait à la main : un ajout ne doit pas tout redistribuer
    this.doc.lk2 = { ...this.doc.lk2, auto: false }
    this.go(undefined, true, false, P)
    return true
  }
  sample() { this.keys.apply(SAMPLE); this.E.toast('Un petit bureau, à adapter.') }

  /** place libre pour une carte, au plus près du point voulu */
  private freeSpot(n: InkEl) {
    const { E } = this, u = E.U1()
    E.relay()
    for (let i = 0; i < 40; i++) {
      const b = E.bbox(n), m = this.doc.els.find((q) => { if (q === n || !isStamp(q)) return false; const c = E.bbox(q); return b.x < c.X + 12 * u && c.x < b.X + 12 * u && b.y < c.Y + 12 * u && c.y < b.Y + 12 * u })
      if (!m) return
      E.moveEl(n, E.bbox(m).X + 16 * u - b.x, 0)
      if (n.zn && n.zn === m.zn) E.moveEl(n, 0, E.bbox(m).y - E.bbox(n).y)
    }
  }
  private newName(k: string) {
    const names = new Set(this.doc.els.filter(isStamp).map((n) => (n.p?.name || '').toLowerCase())), p = PREFIX[k] || this.E.kname(k).split(/[ /(]/)[0].toUpperCase() + '-'
    if (!/\d|-$/.test(p) && p.length > 3 && !names.has(p.toLowerCase())) return p
    for (let i = 1; ; i++) { const s = p + (p.endsWith('-') ? String(i).padStart(2, '0') : i); if (!names.has(s.toLowerCase())) return s }
  }
  addItem(k: string, at?: [number, number]) {
    const { E } = this, u = E.U1(), D = this.doc
    this.settle()
    if (E.mode !== 's' || this.toolId !== 'select') E.setTool('select', 's')
    const [w, h] = E.size, mid = E.toDoc(...this.client(w / 2, h / 2))
    if (k.startsWith('lib:')) { const p = at || mid; E.placeLib(k.slice(4), p[0], p[1]); this.changed(new Set(E.sel.map((e) => e.id!).filter(Boolean))); return }
    const neu = this.fresh, s = (neu ? ICON : 36 + 12 * (E.S.size.stamp || 3)) * u
    let p = at
    if (!p) { const b = D.els.filter(isStamp).map((n) => E.bbox(n)); p = b.length ? [Math.max(...b.map((q) => q.X)) + 110 * u, (Math.min(...b.map((q) => q.y)) + Math.max(...b.map((q) => q.Y))) / 2] : mid }
    const n: InkEl = { t: 'stamp', k, c: '#1d2033', x: p[0] - s / 2, y: p[1] - s / 2, s, p: { name: this.newName(k) }, pv: neu ? ['name', 'ip', 'mask'] : E.PDEF.slice() }
    if (k.startsWith('u_') && !E.customStamp(n)) return
    if (neu) n.ns = 1
    E.nid(n)
    let said = ''
    this.change(() => {
      const z = at ? this.zoneAt(at[0], at[1]) : undefined
      D.els.push(n)
      if (z && neu && !isSwitch(n) && !isRouter(n)) { n.zn = z.id; if (isHost(n) && newAddress(this.graph(), n, z)) said = `${n.p!.name} reçoit la première adresse libre : ${n.ifs![0].ip}` }
      if (neu) this.freeSpot(n)
      E.sel = [n]
    }, { fresh: new Set([n.id!]) })
    if (said) E.toast(said)
    this.refresh()
  }
  private client(x: number, y: number): [number, number] { const r = this.E.stage.getBoundingClientRect(); return [r.left + x, r.top + y] }
  zoneAt(x: number, y: number, not?: string): InkEl | undefined {
    return this.doc.els.filter((z) => z.t === 'rect' && z.ns && z.id !== not && E_in(this.E.bbox(z), x, y)).sort((a, b) => area(this.E.bbox(a)) - area(this.E.bbox(b)))[0]
  }

  join(a: InkEl, b: InkEl) {
    const { E } = this, both = isStamp(a) && isStamp(b)
    if (a === b) return
    const ia = E.nid(a), ib = E.nid(b)
    if (both && this.doc.els.some((c) => isConn(c) && ((c.a1 === ia && c.a2 === ib) || (c.a1 === ib && c.a2 === ia))) && !(isSwitch(a) && isSwitch(b))) { E.toast('Ces deux équipements sont déjà reliés.'); return }
    let c: InkEl | null = null
    this.change(() => {
      c = both ? connect(this.doc, E.kname, ia, ib) : { t: 'line', id: 'l' + Math.random().toString(36).slice(2, 9), c: E.S.color, w: (E.S.size.shape || 3) * E.U1(), a1: ia, a2: ib, x1: 0, y1: 0, x2: 1, y2: 1 }
      if (!c) return
      if (!both) this.doc.els.push(c)
      if (!c.ns) { c.w = 3 * E.U1(); if (c.cb) c.c = E.CABLES[c.cb]?.c || c.c; if (E.S.rt !== 'straight') c.rt = E.S.rt }
      E.sel = [c]
    })
    const l = this.graph().links.find((x) => x.c === c), p = l && [[l.a, portLabel(l, 'a')], [l.b, portLabel(l, 'b')]].filter(([, s]) => s).map(([n, l]) => `${this.graph().name(n as InkEl)} ${l}`).join(', ')
    if (p) E.toast('Port choisi : ' + p)
    this.refresh()
  }
  /** un bout de câble rebranché ailleurs */
  rewire(c: InkEl, w: 1 | 2, to: InkEl) {
    const g = this.graph(), a = w === 1 ? 'a1' : 'a2', i = w === 1 ? 'i1' : 'i2', l = w === 1 ? 'l1' : 'l2', from = g.byId.get(c[a] || ''), other = g.byId.get((w === 1 ? c.a2 : c.a1) || '')
    // le port libéré d'un switch disparaît avec son câble, s'il ne portait rien d'autre
    if (from && isSwitch(from) && c[i]) from.ifs = (from.ifs || []).filter((f) => f.id !== c[i] || f.ip || f.desc || f.mac)
    const cur = isSwitch(from) ? g.iface(from!, c[i]) : undefined
    c[a] = this.E.nid(to); delete c[i]; delete c[l]
    const f = other && portFor(this.graph(), to, other, c.cb === 'trunk' || !!cur?.trunk)
    // le nouveau port reprend les réglages de l'ancien : VLAN, trunk, voix, natif
    if (f && cur && !cur.ip && isSwitch(to)) for (const k of ['vlan', 'trunk', 'voice', 'native'] as const) if (cur[k]) f[k] = cur[k]; else if (cur.vlan || cur.trunk) delete f[k]
    if (f) { c[i] = f.id; c[l] = f.name }
    this.relabel()
  }
  dup(n: InkEl) {
    const { E } = this, u = E.U1(), m = JSON.parse(JSON.stringify(n, (k, v) => (k[0] === '_' ? undefined : v))) as InkEl, q = /^(.*?)(\d+)$/.exec(n.p?.name || '')
    const names = new Set(this.doc.els.filter(isStamp).map((x) => (x.p?.name || '').toLowerCase()))
    let i = q ? +q[2] + 1 : 2
    const nm = () => (q ? q[1] + String(i).padStart(q[2].length, '0') : (n.p?.name || E.kname(n.k)) + '-' + i)
    while (names.has(nm().toLowerCase())) i++
    m.id = 'n' + Math.random().toString(36).slice(2, 9)
    m.p = { ...m.p, name: nm() }
    delete m.p.note; delete m.pin; delete m.g; delete m.nl
    const g = this.graph(), host = isHost(n), sw = g.linksOf(n).map((l) => ({ o: g.other(l, n), cb: l.c.cb })).find((x) => isSwitch(x.o))
    // la copie garde ses cartes, ses ports et leurs réglages ; jamais les adresses, qui seraient en double
    m.ifs = (n.ifs || []).filter((f) => host || f.name).map((f) => { const q = { ...f, id: 'if' + Math.random().toString(36).slice(2, 10) }; for (const k of ['ip', 'mask', 'mac', 'vr', 'vip', 'vgrp', 'vprio', 'vtrk', 'vdec', 'desc', 'off', 'lag'] as const) delete q[k]; return q })
    if (!m.ifs.length) delete m.ifs
    if (!host) { delete m.routes; delete m.p.gw }
    m.x = n.x! + (E.bbox(n).X - E.bbox(n).x) + 16 * u
    this.change(() => {
      this.doc.els.push(m)
      if (host) { if (!m.ifs?.some((f) => f.dhcp)) newAddress(this.graph(), m, g.zone(n)); if (sw) { const c = connect(this.doc, E.kname, sw.o.id!, m.id!, sw.cb); const p = g.linksOf(n).find((l) => g.other(l, n) === sw.o); const f = c && p && g.portOf(p, sw.o), nf = c && sw.o.ifs?.find((x) => x.id === c.i1); if (nf && f) for (const k of ['vlan', 'voice'] as const) if (f[k] && !nf.trunk) nf[k] = f[k] } }
      this.freeSpot(m)
      E.sel = [m]
    }, { fresh: new Set([m.id]) })
    E.toast(m.ifs?.[0]?.ip ? `${m.p.name}, ${m.ifs[0].ip}` : `${m.p.name} ajouté.`)
  }
  /** zone autour des équipements entourés */
  makeZone(x0: number, y0: number, x1: number, y1: number) {
    const { E } = this, u = E.U1(), N = this.doc.els.filter((n) => isStamp(n) && E.vis(n) && (() => { const b = E.bbox(n), x = (b.x + b.X) / 2, y = (b.y + b.Y) / 2; return x > x0 && x < x1 && y > y0 && y < y1 })())
    const empty = !N.length
    if (empty && (x1 - x0 < 60 * u || y1 - y0 < 40 * u)) { E.toast('Entoure au moins un équipement.'); return }
    const used = new Set(this.doc.els.map((e) => e.c)), c = ZONE_COLORS.find((q) => !used.has(q)) || ZONE_COLORS[this.doc.els.filter((e) => e.t === 'rect').length % ZONE_COLORS.length]
    const z: InkEl = { t: 'rect', id: 'z' + Math.random().toString(36).slice(2, 9), c, w: 1.5 * u, f: 1, x1: x0, y1: y0, x2: x1, y2: y1, lb: 'Nouvelle zone' }
    if (this.fresh) z.ns = 1; else { z.dash = 1; z.lfs = 16 * u }
    this.change(() => {
      if (z.ns) for (const n of N) n.zn = z.id
      // une zone vidée par la nouvelle n'a plus de raison d'être
      const i = this.doc.els.findIndex((e) => E.isNet(e))
      this.doc.els.splice(i < 0 ? this.doc.els.length : i, 0, z)
    }, { tidy: !empty })
    E.setTool('select', 's')
    E.sel = [z]
    this.edit()
  }
  zoneNames() { return this.doc.els.filter((z) => z.t === 'rect' && z.id && z.lb && (z.ns || this.E.isZone(z))).map((z) => ({ z, name: zoneText(z).name || zoneText(z).net })) }
  /** met des équipements dans une zone, avec une adresse de son réseau */
  putInZone(N: InkEl[], id: string) {
    const z = this.doc.els.find((e) => e.id === id), said: string[] = []
    this.change(() => {
      for (const n of N) {
        if (z) n.zn = z.id; else delete n.zn
        delete n.pin
        if (z && this.renumber(n, z)) said.push(`${n.p?.name || this.E.kname(n.k)} : ${n.ifs![0].ip}`)
      }
      // hors de toute zone : on la pose à côté, sinon elle serait encore dedans
      if (!z) for (const n of N) { const q = this.zoneAt(n.x! + n.s! / 2, n.y! + n.s! / 2); if (q) this.E.moveEl(n, this.E.bbox(q).X + 60 * this.E.U1() - n.x!, 0) }
    })
    if (said.length) this.E.toast(said.length > 1 ? `${said.length} machines ont une nouvelle adresse.` : said[0])
  }
  /** adresse de la zone, si l'ancienne n'en est pas */
  renumber(n: InkEl, z: InkEl) {
    if (!isHost(n)) return false
    const g = this.graph(), w = g.zoneNet(z), a = g.addrs(n)[0]
    joinVlan(g, n, z)
    if (!w) return false
    if (a && netOf(a.ip, w.bits) === netOf(w.net, w.bits)) { const q = ipNum(n.p?.gw), r = gatewayOf(g, z); if (r && (q == null || netOf(q, w.bits) !== netOf(w.net, w.bits))) n.p = { ...n.p, gw: r }; return false }
    if (n.ifs?.[0]?.dhcp) return false
    const was = n.ifs?.[0]?.ip, ok = newAddress(g, n, z)
    // un serveur DNS qui change de réseau : ses clients le suivent
    if (ok && isDns(g, n)) followDns(g, was, n.ifs![0].ip, n)
    return ok
  }
  setZone(z: InkEl, name: string, net: string) {
    const was = this.graph().zoneVlan(z)
    z.lb = zoneLabel(name || 'Zone', net); this.E.inval(z)
    // la zone prend un VLAN, ou en change : les ports de ses machines suivent
    const g = this.graph()
    if (g.zoneVlan(z) !== was) for (const n of g.members(z)) if (isHost(n)) joinVlan(g, n, z, was)
  }

  // ------------------------------------------------------------------ déplacer
  /** tout ce qui part avec la sélection : le contenu des zones, et les annotations des équipements */
  carry(sel: InkEl[]): InkEl[] {
    this.settle()
    const { E } = this, D = this.doc, out = new Set(sel.filter((e) => !(e.ns && isConn(e))))
    if (!E.NL) { this.drag = null; return [...out] }
    const zn = new Set<string>()
    for (let k = 0; k < 4; k++) for (const e of [...out]) if (e.ns && e.t === 'rect' && e.id && !zn.has(e.id)) { zn.add(e.id); for (const q of D.els) if (q.zn === e.id) out.add(q) }
    for (const [r, n] of riders(E)) if (out.has(n)) out.add(r)
    const S = D.els.filter((n) => isStamp(n) && n.ns)
    this.drag = {
      zones: new Map(D.els.filter((z) => z.t === 'rect' && z.ns && z.id && !out.has(z)).map((z) => [z.id!, E.bbox(z)])),
      free: new Map([...out].filter((n) => isStamp(n) && n.ns && !(n.zn && zn.has(n.zn)) && !isSwitch(n) && !isRouter(n)).map((n) => [n, n.zn || ''])),
      all: S.length > 0 && S.every((n) => out.has(n)),
    }
    return [...out]
  }
  /** pendant le déplacement : la zone sous l'équipement s'ouvre, celle qu'il quitte se referme */
  moving() {
    const d = this.drag
    if (!d || d.all) return
    for (const [n, was] of d.free) {
      const b = this.E.bbox(n), x = (b.x + b.X) / 2, y = (b.y + b.Y) / 2, m = 30 * this.E.U1(), own = d.zones.get(was)
      if (own && E_in({ x: own.x - m, y: own.y - m, X: own.X + m, Y: own.Y + m }, x, y)) { n.zn = was; continue }
      const hit = [...d.zones].filter(([id, q]) => id !== was && E_in(q, x, y)).sort((p, q) => area(p[1]) - area(q[1]))[0]
      if (hit) n.zn = hit[0]; else delete n.zn
    }
  }
  dropped(mv: InkEl[]) {
    const d = this.drag
    this.drag = null; this.rezoned = []
    if (!d || !this.E.NL) return
    const g = this.graph(), said: string[] = []
    for (const [n, was] of d.free) {
      if ((n.zn || '') === was) continue
      const z = n.zn ? g.byId.get(n.zn) : undefined
      this.rezoned.push(n)
      delete n.pin
      if (z) { const ok = this.renumber(n, z); said.push(`${g.name(n)} passe dans ${zoneText(z).name || 'la zone'}${ok ? ' : ' + n.ifs![0].ip : '.'}`) } else { said.push(`${g.name(n)} sort de ${zoneText(g.byId.get(was) || {} as InkEl).name || 'la zone'}.`); n.pin = 1 }
    }
    const moved = mv.filter((n) => isStamp(n) && n.ns)
    if (!d.all) {
      const k = moved.filter((n) => !this.rezoned.includes(n) && !n.pin)
      k.forEach((n) => { n.pin = 1 })
      if (k.length && !said.length) said.push(k.length > 1 ? `${k.length} équipements resteront ici quand le reste se range.` : `${g.name(k[0])} restera ici quand le reste se range.`)
    }
    this.relabel()
    if (said.length) this.E.toast(said.length > 2 ? `${said.length} équipements ont changé de zone.` : said.join(' '))
  }
  after() { this.key = ''; if (this.rezoned.some((n) => n.zn)) this.changed(); this.rezoned = []; this.refresh() }
  nudged(L: InkEl[]) { this.moving(); this.drag = null; for (const n of L) if (isStamp(n) && n.ns) n.pin = 1 }
  /** aligne une sélection d'équipements, avec des espaces égaux */
  line(k: 'h' | 'v') {
    const { E } = this, u = E.U1(), L = E.sel.filter(isStamp)
    this.change(() => {
      const R = new Ride(E), B = new Map(L.map((n) => [n, E.bbox(n)])), w = (n: InkEl) => B.get(n)!.X - B.get(n)!.x, h = (n: InkEl) => B.get(n)!.Y - B.get(n)!.y
      const mid = L.reduce((s, n) => { const b = B.get(n)!; return s + (k === 'h' ? b.y + b.Y : b.x + b.X) / 2 }, 0) / L.length
      L.sort((a, b) => (k === 'h' ? B.get(a)!.x - B.get(b)!.x : B.get(a)!.y - B.get(b)!.y))
      let p = k === 'h' ? B.get(L[0])!.x : B.get(L[0])!.y
      for (const n of L) {
        const b = B.get(n)!
        if (k === 'h') { E.moveEl(n, p - b.x, mid - h(n) / 2 - b.y); p += w(n) + 30 * u } else { E.moveEl(n, mid - w(n) / 2 - b.x, p - b.y); p += h(n) + 44 * u }
        if (n.ns) n.pin = 1
      }
      R.ride()
    }, { tidy: false })
  }
  setLook(k: keyof Look, v: boolean) { this.change(() => { this.doc.lk2 = { ...this.doc.lk2, [k]: v } }, { tidy: k === 'auto' || k === 'ip' }) }

  // ------------------------------------------------------------------ bibliothèque
  lib() {
    const { E } = this, esc = E.esc, q = E.fold(this.$<HTMLInputElement>('#inkQ').value.trim())
    const it = (k: string) => `<button type="button" class="item" data-k="${k}" title="Clique ou glisse sur la feuille"><svg viewBox="0 0 64 64" aria-hidden="true"><path d="${E.STAMPS[k][1]}"/></svg><span>${esc(E.STAMPS[k][0])}</span></button>`
    const groups: [string, string[]][] = q ? E.STAMP_CATS : [['Les plus utilisés', COMMON], ...E.STAMP_CATS]
    let h = groups.map(([c, ks], gi) => { const L = ks.filter((k) => E.STAMPS[k] && (q ? E.fold(E.STAMPS[k][0] + ' ' + k).includes(q) : gi === 0 || !COMMON.includes(k))); return L.length ? `<h2>${esc(c)}</h2>` + L.map(it).join('') : '' }).join('')
    const mine = E.icons.filter((i) => typeof i.name === 'string' && (!q || E.fold(i.name).includes(q))), libs = E.library.filter((l) => !q || E.fold(l.name || '').includes(q))
    if (!q || mine.length) h += '<h2>Mes icônes</h2>' + mine.map((i) => `<button type="button" class="item" data-k="u_${esc(i.id)}"><img src="${esc(E.safeImg(i.src))}" alt=""><span>${esc(i.name)}</span><i data-del="${esc(i.id)}" data-k="inkIcons" title="Retirer de mes icônes">✕</i></button>`).join('') + (q ? '' : '<button type="button" class="item add" data-a="icoimp">Importer une icône…</button>')
    if (libs.length) h += '<h2>Ma bibliothèque</h2>' + libs.map((l) => `<button type="button" class="item" data-k="lib:${esc(l.id)}"><span>${esc(l.name)}</span><i data-del="${esc(l.id)}" data-k="inkLib" title="Retirer de ma bibliothèque">✕</i></button>`).join('')
    this.$('#inkList').innerHTML = h || '<p class="none">Rien à ce nom.</p>'
  }
  private async forget(k: string, id: string) {
    const key = k as 'inkIcons' | 'inkLib'
    if (this.E.mineReady(key) && await this.E.changeMine(key, (l) => l.filter((x) => x.id !== id))) this.E.toast(key === 'inkIcons' ? 'Icône retirée. Les schémas qui l\'utilisent la gardent.' : 'Retiré de ta bibliothèque.')
  }
  focusLib() { if (this.mode !== 's') this.setMode('s'); this.setLm('ico'); this.$<HTMLInputElement>('#inkQ').focus() }
  setLm(v: 'ico' | 'txt') {
    if (v === 'txt' && !this.fresh) { this.E.toast('L\'écriture au clavier demande le nouveau style.'); this.oldHidden = false; this.refresh(); return }
    // le texte dit tout du schéma : il ne s'ouvre qu'une fois ses données montrées
    if (v === 'txt' && hasBlur(this.doc) && !this.E.shown) { void this.reveal().then((ok) => { if (ok) this.setLm('txt') }); return }
    this.lm = v
    this.$('#kb').hidden = v !== 'txt'
    for (const s of ['#inkQ', '#inkList']) this.$(s).hidden = v === 'txt'
    this.$('#inkLm').querySelectorAll<HTMLElement>('[data-lm]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.lm === v)))
    if (v === 'txt') { if (this.mode !== 's') this.setMode('s'); this.keys.open() }
    this.refresh()
  }
  private dragItem(e: PointerEvent) {
    const b = (e.target as HTMLElement).closest<HTMLElement>('.item[data-k]')
    if (!b || e.pointerType === 'touch' || e.button || (e.target as HTMLElement).closest('[data-del]')) return
    let g: HTMLElement | null = null
    const mv = (m: PointerEvent) => {
      if (!g && Math.hypot(m.clientX - e.clientX, m.clientY - e.clientY) > 6) { g = document.createElement('div'); g.className = 'inkghost'; g.textContent = b.textContent!.replace('✕', ''); this.E.ov.append(g) }
      if (g) { g.style.left = m.clientX + 8 + 'px'; g.style.top = m.clientY + 8 + 'px' }
    }
    const up = (m: PointerEvent) => {
      removeEventListener('pointermove', mv); removeEventListener('pointerup', up); removeEventListener('pointercancel', up)
      if (!g) return
      g.remove()
      b.dataset.drag = '1'; setTimeout(() => delete b.dataset.drag)
      const r = this.E.stage.getBoundingClientRect()
      if (m.type === 'pointerup' && m.clientX > r.left && m.clientX < r.right && m.clientY > r.top && m.clientY < r.bottom) this.addItem(b.dataset.k!, this.E.toDoc(m.clientX, m.clientY))
    }
    addEventListener('pointermove', mv); addEventListener('pointerup', up); addEventListener('pointercancel', up)
  }

  // ------------------------------------------------------------------ menu Plus et recherche
  /** nom, précision, action, modes où il est proposé */
  private more(): [string, string, () => void, string][] {
    const { E } = this, a = (k: string) => () => E.actBar(k), page = (p: Atelier['page']) => () => { E.sel = []; this.page = p; E.render(); this.refresh(); this.panel.show() }
    const L: [string, string, () => void, string, boolean?][] = [
      ['Chercher', 'Une action, un équipement, une adresse', () => this.search(), 'scv', innerWidth <= 620],
      ['Coller une configuration', 'Ajoute ou met à jour un équipement', () => pasteConf(this), 's'],
      ['Dossier technique', 'Schéma, adressage, câblage, configurations', () => this.dossier.open(), 'sv'],
      [E.wantPlan ? 'Ne plus ajouter le tableau d\'adressage' : 'Ajouter le tableau d\'adressage', E.wantPlan ? 'Il devait suivre le schéma dans la note' : 'Sous le schéma, dans la note', a('planIns'), 'sv'],
      ['Copier le tableau d\'adressage', 'Pour Word ou Excel', a('planCopy'), 'sv'],
      ['Affichage de la feuille', 'Cartes, légende, grille, fond', page('affichage'), 'sc'],
      ['Calques', 'Masquer ou isoler une partie du schéma', page('calques'), 'sc'],
      ['Réglages du stylet', 'Pression, lissage, bouton latéral, gomme', page('stylet'), 'c'],
      ['Insérer une image', 'Capture, photo de baie', a('imgins'), 'sc'],
      ['Effacer tout le dessin', 'Le schéma reste intact', a('clearAll'), 'c'],
      ['Copier l\'image', 'Pour Word ou un mail', a('expCopy'), 'scv'],
      ['Télécharger en PNG', 'Une image', a('expPng'), 'scv'],
      ['Télécharger en SVG', 'Net à toute taille', a('expSvg'), 'scv'],
      ['Exporter pour draw.io', 'Fichier .drawio', a('drawio'), 's'],
      ['Imprimer avec cartouche', 'A4 ou A3, ou PDF', a('print'), 'scv'],
    ]
    return L.filter((m) => m[4] !== false) as [string, string, () => void, string][]
  }
  private moreMenu() { this.$('#inkMoreM').innerHTML = this.more().map((m, i) => (m[3].includes(this.mode) ? `<button type="button" data-i="${i}">${m[0]}<small>${m[1]}</small></button>` : '')).join('') }

  private actions(): Action[] {
    const { E } = this, t = (k: string) => () => E.setTool(k), lk = (k: keyof Look) => () => this.setLook(k, !this.look[k])
    return [
      ['Ranger le schéma', 'aligner placer auto propre', () => { if (this.mode !== 's') this.setMode('s'); this.doTidy() }, 's'], ['Relier deux équipements', 'cable liaison ligne trunk fibre', t('link'), 's'], ['Créer une zone ou un VLAN', 'rectangle vlan cadre', t('zone'), 's'],
      ['Écrire le réseau au clavier', 'texte rapide', () => this.setLm('txt'), 's'], ['Écrire un texte', 'note titre', t('text'), 'sc'], ['Dessiner à main levée', 'stylo stylet croquis crayon', t('pen'), 'c'], ['Surligner', 'fluo', t('hl'), 'c'], ['Tracer une flèche', 'fleche montrer', t('arrow'), 'c'], ['Tracer une ligne', 'trait droit', t('line'), 'c'],
      ['Entourer', 'cercle ovale rond ellipse', t('ell'), 'c'], ['Encadrer', 'rectangle carre forme', t('rect'), 'c'], ['Flouter ce qui est choisi', 'cacher masquer secret confidentiel mot de passe', () => void this.blur(), 'sc'], ['Flouter une zone', 'cacher masquer secret confidentiel rectangle', t('mask'), 'c'], ['Tracer un losange', 'decision organigramme', t('dia'), 'c'], ['Gommer', 'effacer gomme', t('eraser'), 'c'],
      ['Contrôler l\'adressage', 'verifier ip doublon erreur', t('chk'), 'v'], ['Est-ce que A joint B ?', 'tester ping chemin simulation simuler', t('way'), 'v'], ['Et si je coupais ?', 'panne coupure simulation simuler eteindre', t('cut'), 'v'],
      ...(E.NL ? ([['Afficher ou masquer la légende', 'legende', lk('leg'), 's'], ['Afficher ou masquer les adresses', 'ip', lk('ip'), 's'], ['Afficher ou masquer les ports', 'interface', lk('port'), 's'], ['Colorer les câbles par VLAN ou par type', 'couleur', lk('byV'), 's']] as Action[]) : []),
      ['Afficher ou masquer la grille', 'aimant points', () => E.actBar('grid'), 'sc'], ['Tout voir', 'zoom ajuster', () => E.fit(), 'scv'],
      ...(this.fresh ? [] : ([['Passer au nouveau style', 'moderne cartes', () => this.toNewLook(), 's']] as Action[])),
      ...this.more().map((m): Action => [m[0], m[1] + ' export png svg pdf', m[2], m[3]]),
    ]
  }
  search() { this.E.bar.classList.add('find'); const f = this.$<HTMLInputElement>('#inkFind'); f.focus(); f.select(); this.find() }
  private find() {
    const { E } = this, F = E.face(), q = E.fold(this.$<HTMLInputElement>('#inkFind').value.trim()), g = new Graph(F, E.kname), m = this.mode, real = (e: InkEl) => (e._r as InkEl | undefined) ?? e
    const els = q ? F.els.filter((e) => E.vis(e) && (isStamp(e) || (e.t === 'rect' && e.lb) || e.t === 'text') && E.fold(E.findText(e) + ' ' + g.name(e)).includes(q)).slice(0, 8) : []
    const seen = new Set<string>()
    this.hits = [
      ...els.map((e) => ({ t: isStamp(e) ? g.name(e) : String(e.s || e.lb || '').replace(/\n/g, ' ').slice(0, 50), s: isStamp(e) ? (e.ifs || []).map((f) => f.ip).filter(Boolean).join(', ') || E.kname(e.k) : e.t === 'text' ? 'Texte' : 'Zone', run: () => { if (m !== 's') this.setMode('s'); this.E.sel = [real(e)]; E.centerOn(real(e)); E.render(); this.refresh() } })),
      ...this.actions().filter((a) => (q ? E.fold(a[0] + ' ' + a[1]).includes(q) : a[3].includes(m))).filter((a) => !seen.has(a[0]) && !!seen.add(a[0])).sort((a, b) => +b[3].includes(m) - +a[3].includes(m)).map((a) => ({ t: a[0], s: a[3].includes(m) ? '' : 'Mode ' + MODE_NAME[a[3][0] as Mode], run: a[2] })),
    ].slice(0, q ? 12 : 9)
    this.hi = 0
    this.showHits()
  }
  private showHits() {
    const r = this.$('#inkRes')
    r.innerHTML = this.hits.map((h, i) => `<button type="button" data-h="${i}" class="${i === this.hi ? 'on' : ''}">${this.E.esc(h.t)}${h.s ? `<small>${this.E.esc(h.s)}</small>` : ''}</button>`).join('') || '<p class="none">Rien trouvé.</p>'
    r.hidden = false
  }
  private run(i: number) {
    const h = this.hits[i], f = this.$<HTMLInputElement>('#inkFind')
    if (!h) return
    this.closeMenus(); f.value = ''; f.blur()
    h.run()
  }
}

const E_in = (b: { x: number; y: number; X: number; Y: number }, x: number, y: number) => x > b.x && x < b.X && y > b.y && y < b.Y
const area = (b: { x: number; y: number; X: number; Y: number }) => (b.X - b.x) * (b.Y - b.y)

/** recale un menu ouvert dans la fenêtre : décalé pour tenir en largeur, défilant s'il est trop haut */
export function keepIn(m: HTMLElement) {
  m.style.transform = m.style.maxHeight = m.style.overflow = ''
  if (m.hidden) return
  const r = m.getBoundingClientRect(), W = document.documentElement.clientWidth, x = r.left < 8 ? 8 - r.left : r.right > W - 8 ? Math.max(8 - r.left, W - 8 - r.right) : 0
  if (x) m.style.transform = `translateX(${x}px)`
  if (r.bottom > innerHeight - 8) { m.style.maxHeight = Math.max(160, innerHeight - 8 - r.top) + 'px'; m.style.overflow = 'auto' }
}

/** demande à Trame si on a le droit de montrer (mot de passe, PIN ou empreinte, si l'option est allumée) */
let asked = 0
const askParent = (): Promise<boolean> => (parent === window ? Promise.resolve(true) : new Promise((ok) => {
  const n = ++asked
  const on = (e: MessageEvent) => { if (e.source !== parent || e.origin !== location.origin || e.data?.trame !== 'inkAllowRes' || e.data.n !== n) return; removeEventListener('message', on); ok(e.data.ok === true) }
  addEventListener('message', on)
  parent.postMessage({ trame: 'inkAllow', n }, location.origin)
}))

declare global { interface Window { InkEngine?: Engine; Atelier?: Atelier } }
