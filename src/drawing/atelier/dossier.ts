/** Dossier technique : le schéma, l'adressage, le câblage et les configurations, prêts à enregistrer en PDF. */
import { isConn, isHost, isRouter, isStamp, isSwitch, shownIn, type InkDoc } from '../net/types'
import { Graph, portLabel } from '../net/graph'
import { issuesOf, type Issue } from '../net/issues'
import { CABLE_LOOK, layout, pieces, svgOf, zoneText } from '../net/look'
import { gatewayOf } from '../net/fix'
import { VR_NAME, allVlans, netText, routesOf, vlanText, vlanList } from '../net/extra'
import { netOf } from '../net/ip'
import { genConfig } from '../net/config'
import { maskBits } from '../net/ip'
import type { Atelier } from './atelier'

const SEC = [['sch', 'Schéma et réseaux'], ['adr', 'Adressage'], ['cab', 'Câblage'], ['cfg', 'Configurations']] as const
/** une page A4 : la même à l'écran et à l'impression (unités relatives à la largeur de la page) */
const CSS = `.a4{background:#fff;color:#1d2033;width:210mm;height:296.5mm;padding:15mm;box-sizing:border-box;display:flex;flex-direction:column;font:10pt/1.45 "Segoe UI",system-ui,sans-serif;overflow:hidden}
.a4 h3{font-size:19pt;line-height:1.2;font-weight:600;margin:0 0 1mm}.a4 h4{font-size:12pt;margin:6mm 0 2mm}.a4 p{margin:0}.a4 .sub{color:#5d6283;margin:0 0 5mm}
.a4 table{width:100%;border-collapse:collapse;font-size:9pt}.a4 th,.a4 td{text-align:left;padding:1.3mm 1.6mm;border-bottom:.2mm solid #dfe2ee;overflow-wrap:anywhere;vertical-align:top}.a4 th{color:#5d6283;font-weight:600}
.a4 .k{white-space:nowrap}.a4 .fix{table-layout:fixed}.a4 th{white-space:nowrap}.a4 .fig{flex:0 1 auto;min-height:0;display:flex;justify-content:center;margin:0 0 2mm}.a4 .fig svg{max-width:100%;height:auto;max-height:120mm}
.a4 pre{font:8.5pt/1.5 ui-monospace,Consolas,monospace;background:#f3f4fa;padding:4mm;margin:0;white-space:pre-wrap}.a4 footer{margin-top:auto;padding-top:4mm;color:#5d6283;font-size:8.5pt;display:flex;justify-content:space-between}`

/** le schéma sans ses calques masqués, ni les câbles qui y mènent ; `all` : rien n'est masqué */
export function visible(doc: InkDoc): { D: InkDoc; all: boolean } {
  const show = shownIn(doc), out = new Set(doc.els.filter((e) => !show(e)).map((e) => e.id))
  if (!out.size) return { D: doc, all: true }
  return { D: { ...doc, els: doc.els.filter((e) => show(e) && !(isConn(e) && (out.has(e.a1) || out.has(e.a2)))) }, all: false }
}

export class Dossier {
  private w: HTMLElement | null = null
  private on = new Set<string>(SEC.map((s) => s[0]))
  constructor(private at: Atelier) {}

  open() {
    const { E } = this.at, esc = E.esc
    if (!this.at.doc.els.some(isStamp)) { E.toast('Pose d\'abord des équipements.'); return }
    this.close()
    const get = (k: string) => { try { return localStorage.getItem(k) || '' } catch { return '' } }
    const w = this.w = document.createElement('div')
    w.className = 'inkdlg dossier'
    w.innerHTML = `<div class="box" role="dialog" aria-modal="true" aria-label="Dossier technique"><div class="hd"><h2>Dossier technique</h2><button type="button" class="t edge" data-no="1">Fermer</button></div><div class="bd"><aside><label for="doT">Titre</label><input class="in" id="doT" value="${esc(E.title || 'Schéma réseau')}"><label for="doC">Client</label><input class="in" id="doC" placeholder="Nom du client"><label for="doA">Auteur</label><input class="in" id="doA" value="${esc(get('tssr_author'))}" placeholder="Ton nom"><div class="lab">Contenu</div>${SEC.map(([k, s]) => `<label class="ck"><input type="checkbox" value="${k}"${this.on.has(k) ? ' checked' : ''}>${s}</label>`).join('')}<button type="button" class="t main full" data-pdf="1">Enregistrer en PDF</button><p>Dans la fenêtre d'impression, choisis « Enregistrer au format PDF ».</p></aside><div class="pages"></div></div></div>`
    E.ov.append(w)
    const upd = () => this.draw()
    w.addEventListener('input', (e) => { const t = e.target as HTMLInputElement; if (t.type === 'checkbox') { if (t.checked) this.on.add(t.value); else this.on.delete(t.value) } upd() })
    w.addEventListener('click', (e) => { const t = e.target as HTMLElement; if (t === w || t.closest('[data-no]')) this.close(); else if (t.closest('[data-pdf]')) this.print() })
    upd()
    new ResizeObserver(() => this.fit()).observe(w.querySelector('.pages')!)
  }
  close() { const w = this.w; this.w = null; w?.remove(); return !!w }

  /** le dossier est fait pour sortir : ce qui est flouté n'y est jamais, même montré à l'écran */
  private html(): string {
    const { at } = this, { E } = at, { D, all } = visible(at.doc)
    // relu sur le vrai schéma (une barre n'est pas une adresse fausse), puis ses phrases sont couvertes
    const issues = (all ? at.issues : issuesOf(D, E.kname)).map((x) => ({ ...x, msg: E.covered(x.msg, true), why: E.covered(x.why, true) }))
    return E.leaving(() => this.pages(issues))
  }
  private pages(issues: Issue[]): string {
    const { at } = this, { E } = at, esc = E.esc, sheet = this.on.has('sch') ? E.exportSVG().svg : '', v = (s: string) => this.w!.querySelector<HTMLInputElement>(s)!.value.trim(), P: string[] = []
    // après l'image : elle refait les éléments du dessin. Un calque masqué n'est cité nulle part, comme dans l'image.
    const { D } = visible(at.doc), g = new Graph(D, E.kname)
    // une adresse ne se coupe jamais en deux
    const whole = (s: string) => s.replace(/\b\d{1,3}(?:\.\d{1,3}){3}(?:\/\d{1,2})?\b,?|\b(?:[\da-f]{2}[:-]){5}[\da-f]{2}\b/gi, '<span class="k">$&</span>')
    const cells = (r: string[]) => `<tr>${r.map((x) => `<td>${whole(esc(x))}</td>`).join('')}</tr>`
    const T = (h: string[], R: string[][], w?: number[]) => `<table${w ? ' class="fix"' : ''}>${w ? `<colgroup>${w.map((x) => `<col style="width:${x}%">`).join('')}</colgroup>` : ''}<tr>${h.map((x) => `<th>${x}</th>`).join('')}</tr>${R.map(cells).join('')}</table>`
    // une page est remplie d'après la hauteur réelle de ses lignes : rien ne dépasse, rien ne se perd
    const bd = this.w!.querySelector('.pages')!, probe = (x: string) => { const d = document.createElement('div'); d.style.cssText = 'position:absolute;left:0;top:0;visibility:hidden;pointer-events:none'; d.innerHTML = `<style>${CSS}</style><section class="a4" style="height:auto;min-height:0;overflow:visible">${x}</section>`; bd.append(d); return d }
    const full = () => { const d = probe(''), q = d.querySelector<HTMLElement>('.a4')!; q.style.height = '296.5mm'; const h = q.offsetHeight; d.remove(); return h }
    const cut = (heights: number[], room: number) => { const o: [number, number][] = []; let a = 0, u = 0; heights.forEach((x, k) => { if (u + x > room && k > a) { o.push([a, k]); a = k; u = 0 } u += x }); if (heights.length) o.push([a, heights.length]); return o }
    const paged = (title: string, sub: string, h: string[], all: string[][], first = '') => {
      if (!all.length) return
      // une colonne vide partout ne sert à rien
      const keep = h.map((_x, k) => k < 2 || all.some((r) => r[k])), H = h.filter((_x, k) => keep[k]), R = all.map((r) => r.filter((_x, k) => keep[k]))
      const head = (k: number) => `<h3>${title}${k ? ', suite' : ''}</h3><p class="sub">${sub}</p>`, d = probe(first + head(1) + T(H, R)), t = d.querySelector('table')!, th = [...t.querySelectorAll('th')].map((x) => x.getBoundingClientRect().width), W = th.reduce((a, b) => a + b, 0), w = th.map((x) => Math.round(x * 1000 / W) / 10)
      d.remove()
      const e = probe(first + head(1) + T(H, R, w) + '<footer><span>x</span></footer>'), sec = e.querySelector<HTMLElement>('.a4')!, rows = [...e.querySelectorAll<HTMLElement>('tr')].map((x) => x.getBoundingClientRect().height), rest = sec.offsetHeight - rows.reduce((a, b) => a + b, 0) + rows[0]
      e.remove()
      cut(rows.slice(1), full() - rest - 8).forEach(([a, b], k) => P.push(first + head(k) + T(H, R.slice(a, b), w)))
    }
    const n = (k: number, a: string, b: string) => `${k} ${k > 1 ? b : a}`
    const nets = g.zones.map((z) => ({ name: zoneText(z).name, net: zoneText(z).net, gw: gatewayOf(g, z), v: g.zoneVlan(z), k: g.members(z).length, q: g.zoneNet(z) }))
    // réseaux entre routeurs, sans zone dessinée
    const between = new Map<string, { a: string[] }>()
    for (const x of g.nodes) if (isRouter(x)) for (const a of g.addrs(x)) if (a.bits < 32 && !nets.some((z) => z.q && netOf(a.ip, z.q.bits) === netOf(z.q.net, z.q.bits))) { const k = netText(netOf(a.ip, a.bits), a.bits), o = between.get(k) || { a: [] }; o.a.push(g.name(x)); between.set(k, o) }
    if (this.on.has('sch')) {
      const tips = issues.filter((x) => x.tip).length, er = issues.length - tips
      const s = `<h3>${esc(v('#doT'))}</h3><p class="sub">${esc([v('#doC'), v('#doA')].filter(Boolean).join(', '))}</p><div class="fig">${sheet}</div><h4>En résumé</h4><p>${n(g.nodes.length, 'équipement', 'équipements')}, ${n(g.links.length, 'liaison', 'liaisons')}, ${n(g.zones.length, 'zone', 'zones')}. ${er ? n(er, 'point reste', 'points restent') + ' à vérifier' + (tips ? `, et ${n(tips, 'conseil', 'conseils')}` : '') + '.' : tips ? `Aucune erreur, ${n(tips, 'conseil', 'conseils')} à regarder.` : 'Vérifié par Trame, rien à signaler.'}</p>`
      const L = [...nets.map((z) => [z.name, z.net, z.v, z.gw, String(z.k)]), ...[...between].map(([k, o]) => [o.a.length > 1 ? `Entre ${[...new Set(o.a)].join(' et ')}` : `Derrière ${o.a[0]}`, k, '', '', String(o.a.length)])]
      P.push(s)
      if (er + tips) paged('Points à regarder', 'Ce que Trame a relevé en relisant le schéma', ['Point', 'Pourquoi'], [...issues].sort((a, b) => +!!a.tip - +!!b.tip).map((x) => [(x.tip ? 'Conseil : ' : '') + x.msg, x.why]))
      paged('Réseaux', 'Zones, et liaisons entre routeurs', ['Réseau', 'Adresse', 'VLAN', 'Passerelle', 'Équipements'], L)
      paged('Équipements', 'Ce que contient le schéma', ['Équipement', 'Type', 'Zone', 'Rôle', 'Système, modèle'], g.nodes.map((x) => { const z = g.zone(x); return [g.name(x), E.kname(x.k), z ? zoneText(z).name : '', x.p?.role || '', x.p?.os || ''] }))
      if (E.NL && g.zones.length > 1) { const L2 = layout(D, E.kname, 'ip', E.meas, (e) => !E.vis(e)), b = L2.bounds; P.push(`<h3>Vue logique</h3><p class="sub">Les réseaux et ce qui les relie, sans les switchs</p><div class="fig"><svg xmlns="http://www.w3.org/2000/svg" viewBox="${b.x - 12} ${b.y - 12} ${b.w + 24} ${b.h + 24}" width="${b.w + 24}" height="${b.h + 24}">${svgOf(pieces(L2), (e) => iconOf(at, e))}</svg></div>`) }
    }
    if (this.on.has('adr')) {
      paged('Adressage', 'Une ligne par interface', ['Équipement', 'Interface', 'Adresse', 'VLAN', 'Passerelle', 'DNS', 'Adresse MAC', 'Remarque'], g.nodes.filter((x) => isStamp(x) && (isHost(x) || (x.ifs || []).some((f) => f.ip || f.dhcp))).flatMap((x) => {
        const F = (x.ifs || []).filter((f) => f.ip || f.dhcp || (isHost(x) && (f.mac || f.name))), host = isHost(x)
        if (!F.length) return [[g.name(x), '', 'aucune', g.vlan(x), x.p?.gw || '', '', '', '']]
        return F.map((f) => [g.name(x), f.name || '', f.ip ? f.ip + (maskBits(f.mask) == null ? '' : '/' + maskBits(f.mask)) + (f.dhcp ? ' (DHCP)' : '') : f.dhcp ? 'par DHCP' : 'aucune', String((host ? g.vlan(x, f) : g.ifVlan(f)) || ''), x.p?.gw || '', (f.dns || '').replace(/[\s,;]+/g, ', '), f.mac || '', [f.vr && f.vip ? `${VR_NAME[f.vr]} ${f.vip}` : '', f.off ? 'éteinte' : '', f.desc || ''].filter(Boolean).join(', ')])
      }))
      paged('Routes', 'En plus de la passerelle par défaut', ['Équipement', 'Réseau', 'Par'], g.nodes.flatMap((x) => routesOf(x).map((q) => [g.name(x), q.r.net, q.r.via])))
      paged('Wi-Fi', 'Réseaux des bornes', ['Borne', 'Nom du réseau', 'VLAN'], g.nodes.flatMap((x) => (x.ssid || []).map((q) => [g.name(x), q.name, q.vlan || ''])))
    }
    if (this.on.has('cab')) {
      const set = (f?: { trunk?: string; vlan?: string; voice?: string; native?: string; off?: string }) => (!f ? '' : [f.trunk ? 'trunk ' + (allVlans(f.trunk) ? 'tous' : vlanText(vlanList(f.trunk))) : f.vlan ? 'VLAN ' + f.vlan : '', f.trunk && f.native ? 'natif ' + f.native : '', f.voice && !f.trunk ? 'voix ' + f.voice : '', f.off ? 'éteint' : ''].filter(Boolean).join(', '))
      paged('Câblage', 'Qui est branché où', ['De', 'Port', 'Vers', 'Port', 'Type', 'Réglage', 'Remarque'], g.links.map((l) => {
        const a = isSwitch(l.a) ? set(l.fa) : '', b = isSwitch(l.b) ? set(l.fb) : ''
        return [g.name(l.a), portLabel(l, 'a'), g.name(l.b), portLabel(l, 'b'), CABLE_LOOK[l.c.cb || '']?.n || '', a && b && a !== b ? `${a} / ${b}` : a || b, [String(l.c.lm || ''), l.fa?.desc || '', l.fb?.desc || ''].filter(Boolean).join(', ')]
      }))
    }
    if (this.on.has('cfg')) for (const x of g.nodes.filter((q) => isRouter(q) || isSwitch(q))) {
      const L = genConfig(D, x).split('\n'), head = (k: number) => `<h3>Configuration de ${esc(g.name(x))}${k ? ', suite' : ''}</h3><p class="sub">Déduite du schéma, à relire avant de l'appliquer</p>`
      const d = probe(head(1) + `<pre>${L.map((q) => `<div>${esc(q) || ' '}</div>`).join('')}</pre><footer><span>x</span></footer>`), hs = [...d.querySelectorAll<HTMLElement>('pre div')].map((q) => q.getBoundingClientRect().height), rest = d.querySelector<HTMLElement>('.a4')!.offsetHeight - hs.reduce((a, b) => a + b, 0)
      d.remove()
      cut(hs, full() - rest - 8).forEach(([a, b], k) => P.push(head(k) + `<pre>${esc(L.slice(a, b).join('\n'))}</pre>`))
    }
    const dt = new Date().toLocaleDateString('fr-FR')
    return P.map((x, i) => `<section class="a4">${x}<footer><span>${esc(v('#doT'))}</span><span>${dt}, page ${i + 1} sur ${P.length}</span></footer></section>`).join('')
  }
  private draw() { const p = this.w?.querySelector('.pages'); if (!p) return; p.innerHTML = `<style>${CSS}</style>` + this.html().replace(/<section[\s\S]*?<\/section>/g, (s) => `<div class="pg">${s}</div>`) || ''; if (!p.querySelector('.pg')) p.insertAdjacentHTML('beforeend', '<p>Coche au moins une partie.</p>'); this.fit() }
  /** réduit les pages à la place disponible */
  private fit() {
    const p = this.w?.querySelector<HTMLElement>('.pages'), W = p?.clientWidth
    if (!p || !W) return
    const k = Math.min(W > 760 ? (W - 26) / 2 : W, 640) / 793.7
    for (const g of p.querySelectorAll<HTMLElement>('.pg')) { g.style.width = 793.7 * k + 'px'; g.style.height = 1120.6 * k + 'px'; (g.firstElementChild as HTMLElement).style.transform = `scale(${k})` }
  }
  private print() {
    const { E } = this.at, body = this.html()
    if (!body) { E.toast('Coche au moins une partie.'); return }
    try { localStorage.setItem('tssr_author', this.w!.querySelector<HTMLInputElement>('#doA')!.value.trim()) } catch { /* stockage refusé */ }
    const f = document.createElement('iframe')
    f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0'
    document.body.append(f)
    const d = f.contentDocument!
    d.open()
    d.write(`<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>${E.esc(this.w!.querySelector<HTMLInputElement>('#doT')!.value || 'Dossier technique')}</title><style>@page{size:A4;margin:0;@top-center{content:""}@bottom-center{content:""}}html,body{margin:0;-webkit-print-color-adjust:exact;print-color-adjust:exact}.a4{break-after:page}.a4:last-child{break-after:auto}${CSS}</style></head><body>${body}</body></html>`)
    d.close()
    ;(window as unknown as { __lastPrint?: string }).__lastPrint = body
    setTimeout(() => { try { f.contentWindow!.focus(); f.contentWindow!.print() } catch { E.toast('Impression impossible') } setTimeout(() => f.remove(), 60000) }, 300)
  }
}
function iconOf(at: Atelier, e: { k?: string; ai?: unknown }) { return e.ai ? at.E.iconSVG(e as never) : `<path d='${(at.E.STAMPS[e.k || ''] || at.E.STAMPS.pc)[1]}'/>` }
