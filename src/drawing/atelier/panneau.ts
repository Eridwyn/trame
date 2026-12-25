/** Le panneau de droite : réglages de ce qui est sélectionné, ou de l'outil en cours. */
import { isHost, isOutside, isRouter, isStamp, isSwitch, type Iface, type InkEl, type Look } from '../net/types'
import { CABLE_LOOK, ZONE_COLORS, zoneText } from '../net/look'
import { setTrunk, type Issue } from '../net/issues'
import { newAddress } from '../net/fix'
import { newIfaceId } from '../net/migrate'
import { ipNum, maskBits } from '../net/ip'
import { portLabel, vlanNum } from '../net/graph'
import { Sim } from '../net/sim'
import { press } from './moteur'
import type { Atelier } from './atelier'

const PLAIN = 'Calculé à partir du schéma seul. Pas pris en compte : pare-feu et ACL, routes entre plusieurs routeurs, NAT, DHCP, Spanning Tree.'
const SHOW: [string, string][] = [['gw', 'Passerelle'], ['role', 'Rôle'], ['os', 'Système'], ['mac', 'Adresse MAC'], ['note', 'Remarque']]
const SHOW_OLD: [string, string][] = [['name', 'Nom'], ['ip', 'Adresses IP'], ['mask', 'Masque'], ['vlan', 'VLAN'], ...SHOW]
const SIZES: Record<string, [number, string][]> = { ink: [[2, 'Fin'], [3, 'Moyen'], [6, 'Épais']], hl: [[10, 'Fin'], [16, 'Moyen'], [28, 'Large']], text: [[4, 'Petit'], [6, 'Moyen'], [11, 'Grand']], eraser: [[8, 'Petite'], [14, 'Moyenne'], [30, 'Grande']] }

export class Panneau {
  /** rien à montrer : la feuille prend la place (mode Dessin au repos sur téléphone) */
  idle = false
  private last = ''
  private before: string | null = null
  private down = false
  private hold = false
  private open = new Set<string>()
  private fixes: Issue[] = []

  constructor(private at: Atelier, private el: HTMLElement) {
    el.addEventListener('pointerdown', () => { this.down = true; addEventListener('pointerup', () => setTimeout(() => { this.down = false; this.refresh() }, 0), { once: true }) })
    el.addEventListener('focusin', (e) => { if (this.live(e.target)) { this.at.settle(); this.before ??= this.at.E.snap() } })
    el.addEventListener('input', (e) => { const t = e.target as HTMLInputElement; if (this.live(t)) { this.type(t); this.at.E.render() } })
    el.addEventListener('change', (e) => this.changed(e.target as HTMLInputElement))
    el.addEventListener('focusout', (e) => { if (this.live(e.target)) setTimeout(() => { if (!this.live(document.activeElement)) { this.flush(); this.refresh() } }, 0) })
    el.addEventListener('click', (e) => { const b = (e.target as HTMLElement).closest('button'); if (b) this.click(b) })
    el.addEventListener('toggle', (e) => { const d = e.target as HTMLDetailsElement; if (d.dataset.k) { if (d.open) this.open.add(d.dataset.k); else this.open.delete(d.dataset.k) } }, true)
  }
  private get E() { return this.at.E }
  private live(t: EventTarget | null): boolean { return t instanceof HTMLElement && !!t.dataset?.f && this.el.contains(t) }

  /** enregistre ce qui vient d'être tapé */
  flush(tidy = true) {
    const b = this.before
    this.before = null
    if (b == null) return
    this.at.relabel()
    if (this.E.snap() !== b) { this.E.commit(b); if (tidy) this.at.changed() }
  }
  draw() { if (this.hold) return; this.last = ''; this.refresh() }
  refresh(force = false) {
    if (!this.E.isOpen || this.hold) return
    const a = document.activeElement as HTMLInputElement | null
    if (this.last && !force && (this.down || (this.live(a) && this.before != null))) return
    const h = this.html()
    if (h === this.last) return
    const id = a && this.el.contains(a) ? a.id : '', at = id && 'selectionStart' in a! ? [a!.selectionStart, a!.selectionEnd] : null, y = this.last ? this.el.scrollTop : 0
    this.last = h
    const b = this.before
    this.el.innerHTML = h
    this.before = b
    this.el.scrollTop = y
    if (id) { const n = this.el.querySelector<HTMLInputElement>('#' + CSS.escape(id)); n?.focus(); if (at) try { n?.setSelectionRange(at[0], at[1]) } catch { /* pas un texte */ } }
  }
  focusFirst() { const f = this.el.querySelector<HTMLInputElement>('[data-f=name],[data-f=zname],[data-f=text],[data-f=pa]'); f?.focus(); f?.select?.(); f?.scrollIntoView({ block: 'nearest' }) }
  /** au téléphone, le panneau est sous la feuille : on y va */
  show() { if (innerWidth <= 900) this.el.scrollIntoView({ block: 'nearest', behavior: 'smooth' }) }
  reveal() { this.el.querySelector('.iss.cur')?.scrollIntoView({ block: 'nearest' }) }

  // ------------------------------------------------------------------ contenu
  private f(k: string, label: string, v: string, o: { ph?: string; id?: string; after?: string } = {}) {
    const e = this.E.esc, id = 'pf-' + k + (o.id || '')
    return `<label for="${id}">${label}</label><div class="fr"><input class="in" id="${id}" data-f="${k}"${o.id ? ` data-i="${e(o.id)}"` : ''} value="${e(v)}" placeholder="${e(o.ph || '')}" autocomplete="off" spellcheck="false">${o.after || ''}</div>`
  }
  private fold(k: string, title: string, body: string) { return `<details data-k="${k}"${this.open.has(k) ? ' open' : ''}><summary>${title}</summary>${body}</details>` }
  private colors(L: string[], cur: string, k: string) { return `<div class="sws">${L.map((c) => `<button type="button" class="sw" data-${k}="${c}" style="background:${c}" aria-label="${this.E.COLOR_NAMES[c] || 'Couleur'}" title="${this.E.COLOR_NAMES[c] || 'Couleur'}" aria-pressed="${c === cur}"></button>`).join('')}<label class="swc" title="Autre couleur"><input type="color" data-${k}c="1" value="${/^#[0-9a-f]{6}$/i.test(cur) ? cur : '#1d2033'}" aria-label="Autre couleur"></label></div>` }
  private issue(i: Issue, cur = false, go = false) {
    const e = this.E.esc, n = this.fixes.push(i) - 1
    return `<div class="iss ${i.tip ? 'w' : ''} ${cur ? 'cur' : ''}"><b>${e(i.msg)}</b><div>${e(i.why)}</div>${i.fix ? `<button type="button" class="fx" data-fx="${n}">${e(i.fix.t)}</button>` : ''}${go ? `<button type="button" data-go="${e(i.at)}">Voir</button>` : ''}</div>`
  }
  private acts(dup = false) { return `<div class="act">${dup ? '<button type="button" data-s="dup">Dupliquer</button>' : ''}<button type="button" class="del" data-s="del">Supprimer</button></div>` }

  private html(): string {
    const { E, at } = this, m = E.mode, sel = E.sel
    this.fixes = []
    this.idle = false
    if (at.page) return this.pageHtml()
    if (m === 'v') return at.toolId === 'way' ? this.way() : at.toolId === 'cut' ? this.cut() : this.check()
    if (sel.length > 1) return this.many(sel)
    const n = sel[0]
    if (n) {
      const L = at.issues.filter((i) => i.at === n.id)
      return (L.length && m === 's' ? `<div class="top">${L.map((i) => this.issue(i)).join('')}</div>` : '') + (isStamp(n) ? this.node(n) : E.isConn(n) && (n.a1 || n.cb) ? this.link(n) : n.t === 'rect' && n.lb && (n.ns || E.isZone(n)) ? this.zone(n) : this.plain(n))
    }
    return m === 'c' ? this.pen() : at.fresh ? this.look() : this.oldLook()
  }

  private node(n: InkEl) {
    const { E, at } = this, e = E.esc, p = n.p || {}, F = n.ifs || [], g = at.graph(), one = isHost(n) && F.length < 2, f = F[0], pv = n.pv || E.PDEF
    const free = (i: string) => `<button type="button" class="mini" data-free="${e(i)}" title="Prochaine adresse libre du réseau">Libre</button>`, addr = (x?: Iface) => (x?.ip ? x.ip + (maskBits(x.mask) == null ? '' : '/' + maskBits(x.mask)) : '')
    let h = `<h2>${e(E.kname(n.k))}</h2>${this.f('name', 'Nom', p.name || (F.length || n.p ? '' : g.name(n) === E.kname(n.k) ? '' : g.name(n)), { ph: 'SRV-AD01' })}`
    if (isOutside(n)) h += ''
    else if (one) h += this.f('ip', 'Adresse IP', addr(f), { ph: '192.168.10.11/24', after: free(f?.id || '') }) + this.f('gw', 'Passerelle', p.gw || '', { ph: '192.168.10.254' })
    if (!one && !isOutside(n)) {
      h += '<div class="lab">Interfaces</div>' + F.map((x) => {
        const l = g.linksOf(n).find((q) => g.portOf(q, n) === x), port = isSwitch(n) && !x.ip, v = port ? (x.trunk ? 'trunk ' + (/tous|all/i.test(x.trunk) ? '' : x.trunk) : vlanNum(x.vlan) ? 'VLAN ' + vlanNum(x.vlan) : '') : addr(x), k = 'if-' + x.id
        return `<div class="ifr"><input class="in" id="pf-in${e(x.id)}" data-f="in" data-i="${e(x.id)}" value="${e(x.name || '')}" aria-label="Interface" placeholder="Gi0/1" spellcheck="false"><input class="in" id="pf-iv${e(x.id)}" data-f="iv" data-i="${e(x.id)}" value="${e(v.trim())}" aria-label="${port ? 'VLAN ou adresse' : 'Adresse'}" placeholder="${isSwitch(n) ? 'VLAN 10' : '192.168.10.254/24'}" spellcheck="false"><button type="button" class="mini" data-more="${e(k)}" aria-expanded="${this.open.has(k)}" aria-label="Détails de l'interface" title="Détails">…</button></div>` +
          (this.open.has(k) ? `<div class="ifx">${l ? `<p>Branchée vers ${e(g.name(g.other(l, n)))}</p>` : ''}${isRouter(n) ? this.f('vlan', 'VLAN', x.vlan || '', { id: x.id, ph: '10' }) : ''}${this.f('mac', 'Adresse MAC', x.mac || '', { id: x.id })}${this.f('desc', 'Description', x.desc || '', { id: x.id })}<button type="button" class="lk" data-ifdel="${e(x.id)}">Retirer cette interface</button></div>` : '')
      }).join('') + '<button type="button" class="opt full" data-ifadd="1">Ajouter une interface</button>'
      if (!isRouter(n)) h += this.f('gw', 'Passerelle', p.gw || '')
    }
    const Z = at.zoneNames(), z = g.zone(n)
    if (Z.length && !isOutside(n)) h += `<label for="pf-zone">Zone</label><select class="in" id="pf-zone" data-c="zone"><option value="">Aucune</option>${Z.map((q) => `<option value="${e(q.z.id!)}"${q.z === z ? ' selected' : ''}>${e(q.name)}</option>`).join('')}</select>`
    if (!isOutside(n)) h += this.f('role', 'Rôle', p.role || '', { ph: 'AD DS, DNS, DHCP' })
    h += this.f('note', 'Remarque, pour toi seul', p.note || '')
    if (n.ns) h += `<label class="ck gap"><input type="checkbox" data-c="pin"${n.pin ? ' checked' : ''}>Garder ici quand je range</label>`
    const more = (one && f ? this.f('in', 'Nom de l\'interface', f.name || '', { id: f.id, ph: 'eth0' }) + this.f('mac', 'Adresse MAC', f.mac || '', { id: f.id }) + this.f('vlan', 'VLAN', f.vlan || '', { id: f.id }) : '') + (one ? '<button type="button" class="lk" data-ifadd="1">Ajouter une carte réseau</button>' : '') +
      this.f('os', 'Système, modèle', p.os || '', { ph: 'Windows Server 2022' }) +
      `<label for="pf-nl">Note liée</label><select class="in" id="pf-nl" data-c="nl">${E.noteOpts(String(n.nl || ''))}</select>${n.nl ? '<button type="button" class="lk" data-nl="1">Ouvrir la note liée</button>' : ''}`
    h += this.fold('det', 'Plus de détails', more)
    h += this.fold('show', 'Écrire aussi sur le schéma', (n.ns ? SHOW : SHOW_OLD).map(([k, s]) => `<label class="ck"><input type="checkbox" data-c="pv" value="${k}"${pv.includes(k) ? ' checked' : ''}>${s}</label>`).join(''))
    h += this.fold('col', 'Couleur de l\'icône', this.colors(E.INK_COLORS.filter((c) => c !== '#ffffff'), n.c || '', 'ec'))
    if (!isOutside(n)) h += '<button type="button" class="opt full" data-cfg="1">Générer sa configuration</button>'
    return h + this.arrange(n) + this.acts(true)
  }
  private arrange(n?: InkEl) {
    const E = this.E, B = (a: string, s: string) => `<button type="button" class="opt" data-s="${a}">${s}</button>`
    return this.fold('arr', 'Autres actions', `<div class="grid2">${B('front', 'Au premier plan')}${B('back', 'À l\'arrière')}${E.sel.length > 1 ? B('group', 'Grouper') : ''}${E.sel.some((e) => e.g) ? B('ungroup', 'Dégrouper') : ''}${B('lock', 'Verrouiller')}${n?.lk ? B('unlock', 'Déverrouiller') : ''}${n && isStamp(n) ? B('rot', 'Tourner') : ''}<button type="button" class="opt" data-x="similar">Prendre les semblables</button><button type="button" class="opt" data-x="copy">Copier le style</button>${E.styleClip ? '<button type="button" class="opt" data-x="paste">Appliquer le style</button>' : ''}<button type="button" class="opt" data-x="lib">Ranger dans ma bibliothèque</button></div>`)
  }

  private link(c: InkEl) {
    const { E, at } = this, e = E.esc, g = at.graph(), l = g.links.find((x) => x.c === c), a = g.byId.get(c.a1 || ''), b = g.byId.get(c.a2 || ''), nm = (n?: InkEl) => (n ? (isStamp(n) ? g.name(n) : String(n.lb || 'Forme').split('\n')[0]) : 'libre')
    let h = `<h2>Liaison</h2><p>${e(nm(a))} vers ${e(nm(b))}</p><div class="lab">Type</div><div class="grid2">${Object.entries(CABLE_LOOK).map(([k, s]) => `<button type="button" class="opt" data-cb="${k}" aria-pressed="${k === c.cb}"><i style="border-color:${c.ns ? s.c : E.CABLES[k]?.c || s.c};${s.d ? 'border-top-style:dashed' : ''}"></i>${s.n}</button>`).join('')}</div>`
    if (a && isStamp(a)) h += this.f('pa', 'Port côté ' + e(nm(a)), l ? portLabel(l, 'a') : c.l1 || '', { ph: isSwitch(a) ? 'Fa0/1' : 'eth0' })
    if (b && isStamp(b)) h += this.f('pb', 'Port côté ' + e(nm(b)), l ? portLabel(l, 'b') : c.l2 || '', { ph: isSwitch(b) ? 'Fa0/1' : 'eth0' })
    if (l?.trunk) h += this.f('allow', 'VLAN autorisés (vide : tous)', g.allowed(l), { ph: '10,20,30' })
    else if (l && [l.fa, l.fb].some((f, i) => f && isSwitch(i ? l.b : l.a))) { const f = isSwitch(l.a) && l.fa ? l.fa : l.fb!; h += this.f('acc', 'VLAN du port', vlanNum(f.vlan), { ph: '10' }) }
    h += this.f('lm', 'Texte sur le câble', c.lm || '', { ph: '10 Gb/s' })
    const o = l && [l.a, l.b].find((n) => isHost(n) && !g.zone(n)), Z = at.zoneNames()
    if (o && Z.length) h += `<div class="lab">Dans quelle zone mettre ${e(g.name(o))} ?</div><div class="chips">${Z.map((q) => `<button type="button" data-vz="${e(q.z.id!)}">${e(q.name)}</button>`).join('')}</div>`
    if (!c.ns) h += `<div class="lab">Tracé</div><div class="seg">${press('rt', 'straight', c.rt || 'straight', 'Droit') + press('rt', 'elbow', c.rt || 'straight', 'Coudé') + press('rt', 'curve', c.rt || 'straight', 'Courbe')}</div>${(c.wp as unknown[] | undefined)?.length || c.s1 || c.s2 ? '<button type="button" class="lk" data-a="straighten">Remettre le tracé d\'origine</button>' : ''}<div class="lab">Couleur</div>${this.colors(E.INK_COLORS, c.c || '', 'ec')}${this.heads(c)}`
    return h + this.acts()
  }
  private heads(c?: InkEl) { const S = this.E.S, v = c ? (c.t === 'arrow' ? Number(c.hd) || 1 : 0) : S.hd; return `<div class="lab">Pointes de flèche</div><div class="seg">${(c ? press('hd', 0, v, 'Aucune') : '') + press('hd', 1, v, 'Une') + press('hd', 2, v, 'Deux')}</div>` }

  private zone(z: InkEl) {
    const t = zoneText(z), g = this.at.graph(), k = g.members(z).length
    return `<h2>Zone</h2><p>${z.ns ? `Elle entoure ${k > 1 ? `ses ${k} équipements` : k ? 'son équipement' : 'ses équipements'} et grandit avec ${k === 1 ? 'lui' : 'eux'}.` : 'Un cadre autour de tes équipements.'}</p>${this.f('zname', 'Nom', t.name, { ph: 'VLAN 10 Compta' })}${this.f('znet', 'Réseau', t.net, { ph: '192.168.10.0/24' })}<div class="lab">Couleur</div>${this.colors(ZONE_COLORS, z.c || '', 'ec')}` +
      (z.ns ? '' : this.shape(z)) + this.arrange(z) + this.acts()
  }
  private shape(q?: InkEl) {
    const S = this.E.S, f = q ? !!q.f : S.fill, d = q ? !!q.dash : S.dash
    return `<label class="ck gap"><input type="checkbox" data-c="fill"${f ? ' checked' : ''}>Fond teinté</label><label class="ck"><input type="checkbox" data-c="dash"${d ? ' checked' : ''}>Trait en pointillés</label>`
  }
  /** trait, forme, texte ou image */
  private plain(q: InkEl) {
    const { E } = this, T: Record<string, string> = { ink: 'Trait', text: 'Texte', rect: 'Cadre', ell: 'Cercle', line: 'Ligne', arrow: 'Flèche', img: 'Image', legend: 'Légende' }, u = E.U1()
    let h = `<h2>${T[q.t] || 'Élément'}</h2><p>Tu peux le glisser ailleurs, ou l'agrandir par ses poignées.</p>`
    if (q.t === 'text') h += `<label for="pf-text">Contenu</label><textarea class="in" id="pf-text" data-f="text" rows="3">${E.esc(q.s || '')}</textarea>`
    if (q.t === 'rect' || q.t === 'ell') h += this.f('lb', 'Texte à l\'intérieur', String(q.lb || '').replace(/\n/g, ' '))
    if (q.t !== 'img' && q.t !== 'legend') h += '<div class="lab">Couleur</div>' + this.colors(q.hl ? E.HL_COLORS2 : E.INK_COLORS, q.c || '', 'ec') + this.sizes(q.t === 'text' ? 'text' : q.hl ? 'hl' : 'ink', q.t === 'text' ? Math.round((Number(q.fs) / u - 8) / 3) : Math.round((q.w || 0) / u))
    if (q.t === 'rect' || q.t === 'ell') h += this.shape(q)
    if (q.t === 'line' || q.t === 'arrow') h += this.heads(q) + `<label class="ck gap"><input type="checkbox" data-c="dash"${q.dash ? ' checked' : ''}>Trait en pointillés</label>`
    return h + this.arrange(q) + this.acts(true)
  }
  private sizes(g: string, v: number) { return `<div class="lab">${g === 'text' ? 'Taille' : 'Épaisseur'}</div><div class="seg">${SIZES[g].map(([k, s]) => press('w', k, v, s)).join('')}</div>` }
  /** réglages de l'outil de dessin en cours */
  private pen() {
    const { E } = this, S = E.S, t = S.tool
    const P = this.at.doc.els.some((e) => e.t === 'stamp') ? 'Par-dessus le schéma, sans jamais le déplacer. Ce que tu traces près d\'un équipement le suit quand il bouge.' : 'À main levée ou avec des formes, au stylet, à la souris ou au doigt.'
    if (t === 'select') { this.idle = innerWidth <= 900; return `<h2>Dessin</h2><p>${P}</p><p>Clique sur un trait, une forme ou un texte pour le régler.</p><button type="button" class="opt full" data-page="stylet">Réglages du stylet</button>` }
    if (t === 'eraser') return `<h2>Gomme</h2><p>Elle n'efface que ton dessin, jamais les équipements ni les câbles.</p>${this.sizes('eraser', S.size.eraser)}<div class="lab">Effacer</div><div class="seg">${press('er', 'stroke', S.eraseMode, 'Le trait entier') + press('er', 'part', S.eraseMode, 'Le passage')}</div>`
    const g = t === 'hl' ? 'hl' : t === 'text' ? 'text' : 'ink', T: Record<string, string> = { pen: 'Stylo', hl: 'Surligneur', text: 'Texte', arrow: 'Flèche', line: 'Ligne', rect: 'Cadre', ell: 'Cercle', dia: 'Losange', rrect: 'Cadre' }
    return `<h2>${T[t] || 'Dessin'}</h2><p>${P}</p><div class="lab">Couleur</div>${this.colors(t === 'hl' ? E.HL_COLORS2 : E.INK_COLORS, t === 'hl' ? S.hlColor : S.color, 'pc')}${this.sizes(g, S.size[t === 'pen' ? 'pen' : t === 'hl' ? 'hl' : t === 'text' ? 'text' : 'shape'])}` +
      (['rect', 'ell', 'dia', 'rrect'].includes(t) ? this.shape() : '') + (t === 'arrow' ? this.heads() : '') + (['arrow', 'line'].includes(t) ? `<label class="ck gap"><input type="checkbox" data-c="dash"${S.dash ? ' checked' : ''}>Trait en pointillés</label>` : '') +
      (t === 'pen' ? '<button type="button" class="opt full" data-page="stylet">Réglages du stylet</button>' : '')
  }

  private many(sel: InkEl[]) {
    const { E, at } = this, g = at.graph(), N = sel.filter(isStamp), H = N.filter((n) => isHost(n)), e = E.esc, Z = at.zoneNames()
    let h = N.length === sel.length ? `<h2>${N.length} équipements</h2><p>${N.slice(0, 6).map((n) => e(g.name(n))).join(', ')}${N.length > 6 ? ` et ${N.length - 6} de plus` : ''}</p>` : `<h2>${sel.length} éléments</h2><p>Ils bougent ensemble.</p>`
    if (N.length > 1) h += '<div class="lab">Aligner</div><div class="grid2"><button type="button" class="opt" data-ln="h">En ligne</button><button type="button" class="opt" data-ln="v">En colonne</button></div>'
    else if (sel.length > 1) h += `<div class="lab">Aligner</div><div class="grid2">${[['L', 'À gauche'], ['R', 'À droite'], ['T', 'En haut'], ['B', 'En bas'], ['CX', 'Centrer'], ['CY', 'Au milieu']].map(([k, s]) => `<button type="button" class="opt" data-al="${k}">${s}</button>`).join('')}</div>`
    if (H.length && Z.length) h += `<label for="pf-gz">Mettre ${H.length > 1 ? `les ${H.length} machines` : 'la machine'} dans</label><select class="in" id="pf-gz" data-c="gzone"><option value="">Choisir une zone</option>${Z.map((q) => `<option value="${e(q.z.id!)}">${e(q.name)}</option>`).join('')}</select>`
    return h + this.arrange() + this.acts(true)
  }

  private look() {
    const { E, at } = this, L = at.look, ck = (k: keyof Look, s: string) => `<label class="ck"><input type="checkbox" data-c="look" value="${k}"${L[k] ? ' checked' : ''}>${s}</label>`
    return `<h2>Affichage</h2><p>Clique sur un élément pour voir ses réglages ici.</p><div class="lab">Équipements</div><div class="seg">${press('card', 1, +L.card, 'En cartes') + press('card', 0, +L.card, 'Sans cadre')}</div><div class="lab">Couleur des câbles</div><div class="seg">${press('byv', 1, +L.byV, 'Par VLAN') + press('byv', 0, +L.byV, 'Par type')}</div><div class="lab">Afficher</div>${ck('ip', 'Adresses IP') + ck('port', 'Noms des ports') + ck('leg', 'Légende')}<label class="ck"><input type="checkbox" data-c="grid"${E.S.grid ? ' checked' : ''}>Grille</label>${ck('auto', 'Ranger au fur et à mesure')}<p>Ce que tu déplaces à la main reste où tu l'as mis.</p>${at.doc.els.some((n) => n.pin) ? '<button type="button" class="opt full" data-freeall="1">Libérer les équipements épinglés</button>' : ''}${this.paper()}`
  }
  private paper() { const E = this.E; return `<div class="lab">Fond de la feuille</div><div class="chips">${[['white', 'Blanc'], ['grid', 'Quadrillé'], ['dots', 'Points'], ['lines', 'Lignes'], ['none', 'Transparent']].map(([k, s]) => press('bg', k, at0(E.doc.bg), s)).join('')}</div>` }
  private oldLook() {
    const { E, at } = this, D = at.doc, ck = (k: string, on: boolean, s: string) => `<label class="ck"><input type="checkbox" data-c="old" value="${k}"${on ? ' checked' : ''}>${s}</label>`
    return `<h2>Affichage</h2><p>Clique sur un élément pour voir ses réglages ici.</p>${ck('vlanc', !!D.vc, 'Colorer les icônes par VLAN')}${ck('jmp', D.jmp !== 0, 'Petit pont quand deux câbles se croisent')}${ck('grid', E.S.grid, 'Grille')}<button type="button" class="opt full" data-a="legend">Ajouter la légende</button><button type="button" class="t main full gap" data-new="1">Passer au nouveau style</button>${this.paper()}`
  }
  private pageHtml() {
    const { E, at } = this, S = E.S, back = '<button type="button" class="lk back" data-page="">Retour</button>', ck = (k: string, on: boolean, s: string, d = '') => `<label class="ck"><input type="checkbox" data-c="set" value="${k}"${on ? ' checked' : ''}><span>${s}${d ? `<small>${d}</small>` : ''}</span></label>`
    if (at.page === 'affichage') return back + (at.fresh ? this.look() : this.oldLook()).replace(/<p>Clique.*?<\/p>/, '')
    if (at.page === 'calques') {
      const D = at.doc, H = D.lh || []
      return `${back}<h2>Calques</h2><p>Un nouvel élément va dans le calque choisi. Décoche pour masquer.</p>${E.LAYERS.map(([k, n]) => `<div class="lyr"><input type="checkbox" data-c="lay" value="${k}" aria-label="Montrer ${E.esc(n)}"${H.includes(k) ? '' : ' checked'}><button type="button" class="opt" data-lay="${k}" aria-pressed="${(D.la || 'base') === k}">${E.esc(n)}<span>${D.els.filter((e) => (e.ly || 'base') === k).length}</span></button></div>`).join('')}${E.sel.length ? '' : '<p>Pour ranger des éléments dans un calque : sélectionne-les, puis reviens ici.</p>'}${E.sel.length ? `<div class="lab">Mettre la sélection dans</div><div class="chips">${E.LAYERS.map(([k, n]) => `<button type="button" data-to="${k}">${E.esc(n)}</button>`).join('')}</div>` : ''}`
    }
    return `${back}<h2>Stylet</h2><p>Gardé sur cet appareil.</p>${ck('pressure', S.pressure, 'Épaisseur selon la pression')}${ck('snap', S.snap, 'Redresser les formes', 'Garde le stylet immobile à la fin du trait')}${ck('palm', S.palm, 'Stylet seulement', 'Le doigt et la paume déplacent la feuille')}${ck('penErase', S.penErase !== false, 'Bouton du stylet = gomme')}<label for="pf-smooth">Lissage du trait</label><input type="range" id="pf-smooth" data-c="smooth" min="0" max="80" step="5" value="${S.smooth}">`
  }

  // ------------------------------------------------------------------ vérifier
  private check() {
    const { at } = this, L = [...at.issues].sort((a, b) => +!!a.tip - +!!b.tip), k = L.filter((i) => i.fix).length, n = at.errors(), any = at.doc.els.some(isStamp)
    return `<h2>Vérification</h2><p>${!any ? 'Pose des équipements : Trame relit le schéma à chaque changement.' : L.length ? 'Trame relit le schéma à chaque changement.' : 'Adresses, masques, passerelles, VLAN, ports et câbles : rien à signaler.'}</p>${k > 1 ? `<button type="button" class="t main full" data-all="1">Tout corriger (${k})</button>` : ''}${L.map((i, j) => (j === n && n && i.tip ? '<div class="lab">Conseils</div>' : '') + this.issue(i, i.at === at.scene.focus, true)).join('')}`
  }
  private way() {
    const { at, E } = this, S = at.scene, T = S.trace, e = E.esc, g = at.graph(), L = S.targets(), op = (cur: string, out: boolean) => '<option value="">Choisir…</option>' + L.filter((n) => out || !isOutside(n)).map((n) => `<option value="${e(n.id!)}"${n.id === cur ? ' selected' : ''}>${e(g.name(n))}</option>`).join('')
    if (L.length < 2) return '<h2>A joint B ?</h2><p>Il faut au moins deux machines avec une adresse.</p>'
    const H = S.hop(), i = S.step
    let h = `<h2>A joint B ?</h2><p>Choisis ici, ou clique sur deux machines du schéma.</p><label for="pf-qa">De</label><select class="in" id="pf-qa" data-c="qa">${op(S.a, false)}</select><label for="pf-qb">Vers</label><select class="in" id="pf-qb" data-c="qb">${op(S.b, true)}</select>`
    if (T) {
      h += `<div class="verd ${T.ok ? 'ok' : 'bad'}" role="status">${T.ok ? 'Oui, ça passe' : 'Non, ça bloque'}</div>${T.ok ? '' : `<div>${e(T.why)}</div>`}${this.wayFix() ? `<button type="button" class="t main full" data-wayfix="1">${e(this.wayFix()!.t)}</button>` : ''}`
      if (T.steps.length) h += `<div class="act"><button type="button" data-st="-1"${i == null ? ' disabled' : ''}>Précédent</button><button type="button" data-st="1">${i == null ? 'Pas à pas' : i < T.steps.length - 1 ? 'Suivant' : 'Terminer'}</button></div><ol>${T.steps.map((s, j) => `<li${j === i ? ' class="on"' : ''}>${e(s.t)}${j === i && H ? `<div>${H.tag ? 'Trame étiquetée VLAN ' + e(H.vlan || '?') : H.vlan ? 'Trame sans étiquette, VLAN ' + e(H.vlan) : 'Sans VLAN'}<br>MAC : ${e(H.mf)} vers ${e(H.mt)}<br>IP : ${e(H.src)} vers ${e(H.dst)}</div>` : ''}</li>`).join('')}</ol>`
    } else h += '<p class="gap">Choisis deux machines différentes.</p>'
    return h + `<p class="gap">${PLAIN}</p>`
  }
  /** ce qui débloque le trajet : la correction du trajet lui-même, sinon celle d'une des deux machines ou de sa zone (passerelle) */
  private wayFix() {
    const { at } = this, T = at.scene.trace
    if (!T || T.ok || T.fix) return T?.fix
    const g = at.graph(), ids = [at.scene.a, at.scene.b].flatMap((id) => [id, g.zone(g.byId.get(id)!)?.id])
    return at.issues.find((i) => i.fix && ids.includes(i.at))?.fix
  }
  private cut() {
    const { at, E } = this, S = at.scene, e = E.esc, g = at.graph(), nm = (id: string) => { const l = g.links.find((x) => x.c.id === id); return l ? `Câble ${g.name(l.a)} vers ${g.name(l.b)}` : g.name(g.byId.get(id)) }
    let h = '<h2>Et si je coupe ?</h2><p>Clique sur un équipement ou un câble pour le couper, puis reclique pour le remettre.</p>'
    if (S.off.size) {
      const { hit, total } = Sim.impact(g, S.off)
      // les machines isolées d'abord ; une longue liste de noms ne se lit pas
      hit.sort((a, b) => +b.all - +a.all)
      const names = (L: InkEl[]) => (L.length > 5 ? `${L.slice(0, 3).map((n) => g.name(n)).join(', ')} et ${L.length - 3} autres` : L.map((n) => g.name(n)).join(', '))
      h += `<div class="lab">Coupé</div>${[...S.off].map((i) => `<button type="button" class="opt full sp" data-cut="${e(i)}">${e(nm(i))}<span>Remettre</span></button>`).join('')}<div class="verd ${hit.length ? 'bad' : 'ok'}" role="status">${hit.length ? `${hit.length} machine${hit.length > 1 ? 's' : ''} sur ${total} touchée${hit.length > 1 ? 's' : ''}` : 'Personne d\'autre n\'est touché'}</div>${hit.map((x) => `<div class="iss p"><strong>${e(g.name(x.n))}</strong><div>${x.all ? 'Ne joint plus personne' : 'Ne joint plus ' + e(names(x.lost))}</div></div>`).join('')}`
    } else { const l = g.links.find((x) => isSwitch(x.a) && isSwitch(x.b)) || g.links[0]; if (l) h += `<button type="button" class="opt full" data-cut="${e(l.c.id!)}">Essayer : couper ${isSwitch(l.a) && isSwitch(l.b) ? 'le câble entre les switchs' : 'le câble ' + e(g.name(l.a)) + ' vers ' + e(g.name(l.b))}</button>` }
    return h + `<p class="gap">${PLAIN}</p>`
  }

  // ------------------------------------------------------------------ saisie
  /** écrit la valeur dans le schéma, sans l'enregistrer encore */
  private type(t: HTMLInputElement) {
    const { E, at } = this, n = E.sel[0], k = t.dataset.f!, v = t.value, s = v.trim()
    if (!n) return
    const p = (key: 'name' | 'gw' | 'os' | 'role' | 'note') => { const q = { ...(n.p || {}) }; if (s) q[key] = s; else delete q[key]; n.p = q }
    if (isStamp(n) && !n.pv) n.pv = E.PDEF.slice()
    const f = (n.ifs || []).find((x) => x.id === t.dataset.i), put = (q: Iface, a: 'name' | 'mac' | 'desc' | 'vlan') => { if (s) q[a] = s; else delete q[a] }
    switch (k) {
      case 'name': case 'gw': case 'os': case 'role': case 'note': p(k); break
      case 'ip': { let q = n.ifs?.[0]; if (!q) { if (!s) break; q = { id: newIfaceId() }; n.ifs = [q] } setAddr(q, s); break }
      case 'in': if (f) put(f, 'name'); break
      case 'mac': case 'desc': case 'vlan': if (f) put(f, k); break
      case 'iv': if (f) { const m = /^(?:vlan\s*)?(\d{1,4})$/i.exec(s), tr = /^trunk\s*(.*)$/i.exec(s); if (isSwitch(n) && (m || tr)) { delete f.ip; delete f.mask; if (m) { f.vlan = m[1]; delete f.trunk } else { f.trunk = tr![1].trim() || 'tous'; delete f.vlan } } else if (isSwitch(n) && !s) { if (f.ip) { delete f.ip; delete f.mask } else { delete f.vlan; delete f.trunk } } else if (!isSwitch(n) || ipNum(s.split('/')[0]) != null) setAddr(f, s) } break
      case 'pa': case 'pb': if (n.a1 || n.a2) this.port(n, k === 'pa' ? 1 : 2, s); break
      case 'allow': { const l = at.graph().links.find((x) => x.c === n); if (l) { for (const q of [l.fa, l.fb]) if (q?.trunk) q.trunk = s || 'tous'; if (![l.fa, l.fb].some((q) => q?.trunk)) setTrunk(l, s || 'tous') } break }
      case 'acc': { const l = at.graph().links.find((x) => x.c === n); if (l) for (const [m, q] of [[l.a, l.fa], [l.b, l.fb]] as const) if (q && isSwitch(m)) { if (vlanNum(s)) q.vlan = vlanNum(s); else delete q.vlan } break }
      case 'lm': if (s) { n.lm = s; if (!n.ns && !n.lfs) n.lfs = 13 * E.U1() } else delete n.lm; break
      case 'zname': case 'znet': { const o = zoneText(n), g = this.el.querySelector<HTMLInputElement>('[data-f=znet]')?.value.trim() ?? o.net; at.setZone(n, this.el.querySelector<HTMLInputElement>('[data-f=zname]')?.value ?? o.name, g); break }
      case 'text': n.s = v as never; break
      case 'lb': if (s) n.lb = s; else delete n.lb; break
    }
    at.relabel()
    E.inval(n)
  }
  /** nom du port d'un bout de câble : prend l'interface de ce nom, ou renomme celle qui est branchée */
  private port(c: InkEl, w: 1 | 2, s: string) {
    const n = this.at.doc.els.find((e) => e.id === (w === 1 ? c.a1 : c.a2)), i = w === 1 ? 'i1' : 'i2', l = w === 1 ? 'l1' : 'l2'
    if (!n || !isStamp(n)) return
    const F = (n.ifs ??= []), cur = F.find((f) => f.id === c[i])
    if (!s) { if (cur) delete cur.name; delete c[l]; return }
    const other = F.find((f) => f !== cur && (f.name || '').toLowerCase() === s.toLowerCase())
    if (cur && !other) cur.name = s
    else if (other) { c[i] = other.id; if (cur && !cur.ip && !cur.mac && !cur.desc && !this.at.doc.els.some((e) => e !== c && (e.i1 === cur.id || e.i2 === cur.id))) n.ifs = F.filter((f) => f !== cur) } else { const f: Iface = isHost(n) && F.length === 1 && !F[0].name ? F[0] : { id: newIfaceId() }; f.name = s; if (!F.includes(f)) F.push(f); c[i] = f.id }
    c[l] = s
  }

  private changed(t: HTMLInputElement) {
    // le champ suivant est sur le point de prendre la main : le panneau n'est refait qu'ensuite
    if (this.live(t)) { this.hold = true; this.flush(); setTimeout(() => { this.hold = false; this.refresh(true) }, 0); return }
    const k = t.dataset.c, { E, at } = this, n = E.sel[0], D = at.doc
    if (t.type === 'color') { if (t.dataset.pcc) E.setColor(t.value); else this.paint(t.value); return }
    if (!k) return
    if (k === 'zone' && n) at.putInZone([n], t.value)
    else if (k === 'gzone' && t.value) at.putInZone(E.sel.filter((x) => isHost(x)), t.value)
    else if (k === 'pin' && n) at.change(() => { if (t.checked) n.pin = 1; else delete n.pin }, { tidy: !t.checked })
    else if (k === 'pv' && n) at.change(() => { const s = new Set(n.pv || E.PDEF); if (t.checked) s.add(t.value); else s.delete(t.value); n.pv = [...s] })
    else if (k === 'nl' && n) at.change(() => { if (t.value) n.nl = t.value; else delete n.nl }, { tidy: false })
    else if (k === 'look') at.setLook(t.value as keyof Look, t.checked)
    else if (k === 'grid') E.actBar('grid')
    else if (k === 'old') E.actBar(t.value)
    else if (k === 'fill') E.setOpt('fc', t.checked ? 'light' : 'none')
    else if (k === 'dash') E.setOpt('dash', t.checked)
    else if (k === 'set') { E.S[t.value] = t.checked; E.saveS() } else if (k === 'smooth') { E.S.smooth = +t.value; E.saveS() } else if (k === 'lay') { const H = new Set(D.lh || []); if (t.checked) H.delete(t.value); else H.add(t.value); D.lh = [...H]; if (!H.size) delete D.lh; E.sel = []; E.touch(); E.render() } else if (k === 'qa') at.scene.pick(t.value, at.scene.b === t.value ? '' : at.scene.b)
    else if (k === 'qb') at.scene.pick(at.scene.a, t.value)
  }
  private paint(c: string) { const L = this.E.sel; this.at.change(() => { for (const e of L) { e.c = c; if (e.fc && e.f) delete e.fc; this.E.inval(e) } }, { tidy: false }) }

  private click(b: HTMLButtonElement) {
    const d = b.dataset, { E, at } = this, n = E.sel[0]
    if (d.a) return // confié au moteur
    if (d.s) { if (d.s === 'dup' && E.sel.length > 1 && E.NL) { at.change(() => { const L = [...E.sel]; E.selAct('dup'); void L }); return } const k = E.sel.length; E.selAct(d.s); if (d.s === 'del' && k > 1) E.toast(`${k} éléments supprimés. Annuler les remet.`); return }
    if (d.x) { if (d.x === 'similar') E.selSimilar(); if (d.x === 'copy') E.styleCopy(); if (d.x === 'paste') E.stylePaste(); if (d.x === 'lib') E.libAdd(); this.last = ' '; this.refresh(); return }
    if (d.fx) { const i = this.fixes[+d.fx]; if (i) at.fix(i); return }
    if (d.all) { at.fixEverything(); return }
    if (d.go) { const e = at.scene.el(d.go); if (e) { at.scene.focus = d.go; E.centerOn(e); at.scene.changed() } return }
    if (d.free != null && n) { at.change(() => { const f = n.ifs?.find((x) => x.id === d.free) || n.ifs?.[0]; if (newAddress(at.graph(), n, undefined, f)) return; const q = f || { id: newIfaceId() }, a = E.freeFor(n, q); if (!a) { E.toast('Donne d\'abord un réseau : mets l\'équipement dans une zone.'); return } q.ip = a.ip; q.mask = a.mask; if (!f) n.ifs = [q] }, { tidy: false }); return }
    if (d.more) { if (this.open.has(d.more)) this.open.delete(d.more); else this.open.add(d.more); this.last = ' '; this.refresh(); return }
    if (d.ifadd && n) { const id = newIfaceId(); at.change(() => { n.ifs = [...(n.ifs || []), { id, name: isSwitch(n) ? nextPort(n) : (n.ifs || []).length ? isHost(n) ? 'eth' + n.ifs!.length : 'Gi0/' + n.ifs!.length : isHost(n) ? 'eth0' : 'Gi0/0' }] }, { tidy: false }); this.last = ' '; this.refresh(); this.el.querySelector<HTMLInputElement>('#pf-iv' + CSS.escape(id))?.focus(); return }
    if (d.ifdel && n) { at.change(() => { n.ifs = (n.ifs || []).filter((f) => f.id !== d.ifdel) }); return }
    if (d.nl && n) { E.openLinked(n); return }
    if (d.cfg && n) { this.flush(); E.showConfig(n); return }
    if (d.cb && n) { this.cable(n, d.cb); return }
    if (d.vz && n) { const l = at.graph().links.find((x) => x.c === n), h = l && [l.a, l.b].find((x) => isHost(x)); if (h) at.putInZone([h], d.vz); return }
    if (d.ec) { this.paint(d.ec); return }
    if (d.pc) { E.setColor(d.pc); return }
    if (d.w) { E.setOpt('size', +d.w); return }
    if (d.hd) { E.setOpt('hd', +d.hd); return }
    if (d.rt) { E.setOpt('rt', d.rt); return }
    if (d.er) { E.S.eraseMode = d.er; E.saveS(); this.last = ' '; this.refresh(); return }
    if (d.ln) { at.line(d.ln as 'h' | 'v'); return }
    if (d.al) { E.alignSel(d.al); return }
    if (d.card) { at.setLook('card', d.card === '1'); return }
    if (d.byv) { at.setLook('byV', d.byv === '1'); return }
    if (d.bg) { E.setBg(d.bg); return }
    if (d.freeall) { at.change(() => { for (const e of at.doc.els) delete e.pin }); return }
    if (d.new) { at.page = ''; at.toNewLook(); return }
    if (d.page != null) { at.page = d.page as 'stylet' | ''; at.refresh(); return }
    if (d.lay) { at.doc.la = d.lay; E.touch(); this.refresh(); return }
    if (d.to) { at.change(() => { for (const e of E.sel) { if (d.to === 'base') delete e.ly; else e.ly = d.to } }, { tidy: false }); return }
    if (d.cut) { at.scene.toggle(d.cut); return }
    if (d.st) { at.scene.walk(+d.st as 1 | -1); return }
    if (d.wayfix) { const f = this.wayFix(); if (f) { at.scene.step = null; at.change(() => f.run()); at.scene.changed() } }
  }
  private cable(c: InkEl, k: string) {
    const { E, at } = this
    at.change(() => {
      const l = at.graph().links.find((x) => x.c === c), was = l?.trunk || c.cb === 'trunk'
      if (l && k === 'trunk') setTrunk(l, 'tous')
      else if (l && was) for (const f of [l.fa, l.fb]) if (f?.trunk) delete f.trunk
      c.cb = k
      if (!c.ns) c.c = E.CABLES[k]?.c || c.c
    }, { tidy: false })
  }
}
const at0 = (b?: string) => b || 'white'
const setAddr = (f: Iface, s: string) => {
  const [a, m] = s.split(/[/\s]+/)
  if (a) f.ip = a; else delete f.ip
  if (m) f.mask = maskBits(m) == null ? m : '/' + maskBits(m); else if (!a) delete f.mask
}
const nextPort = (n: InkEl) => { const u = new Set((n.ifs || []).map((f) => f.name)); let i = 1; while (u.has('Fa0/' + i)) i++; return 'Fa0/' + i }
