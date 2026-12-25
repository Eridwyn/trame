/** Dossier technique : le schéma, l'adressage, le câblage et les configurations, prêts à enregistrer en PDF. */
import { isHost, isRouter, isStamp, isSwitch } from '../net/types'
import { portLabel } from '../net/graph'
import { CABLE_LOOK, layout, pieces, svgOf, zoneText } from '../net/look'
import { gatewayOf } from '../net/fix'
import { genConfig } from '../net/config'
import { maskBits } from '../net/ip'
import type { Atelier } from './atelier'

const SEC = [['sch', 'Schéma et réseaux'], ['adr', 'Adressage'], ['cab', 'Câblage'], ['cfg', 'Configurations']] as const
const ROWS = 34
/** une page A4 : la même à l'écran et à l'impression (unités relatives à la largeur de la page) */
const CSS = `.a4{background:#fff;color:#1d2033;width:210mm;height:296.5mm;padding:15mm;box-sizing:border-box;display:flex;flex-direction:column;font:10pt/1.45 "Segoe UI",system-ui,sans-serif;overflow:hidden}
.a4 h3{font-size:19pt;line-height:1.2;font-weight:600;margin:0 0 1mm}.a4 h4{font-size:12pt;margin:6mm 0 2mm}.a4 p{margin:0}.a4 .sub{color:#5d6283;margin:0 0 5mm}
.a4 table{width:100%;border-collapse:collapse;font-size:9pt}.a4 th,.a4 td{text-align:left;padding:1.3mm 1.6mm;border-bottom:.2mm solid #dfe2ee;overflow-wrap:anywhere;vertical-align:top}.a4 th{color:#5d6283;font-weight:600}
.a4 .fig{flex:0 1 auto;min-height:0;display:flex;justify-content:center;margin:0 0 2mm}.a4 .fig svg{max-width:100%;height:auto;max-height:120mm}
.a4 pre{font:8.5pt/1.5 ui-monospace,Consolas,monospace;background:#f3f4fa;padding:4mm;margin:0;white-space:pre-wrap}.a4 footer{margin-top:auto;padding-top:4mm;color:#5d6283;font-size:8.5pt;display:flex;justify-content:space-between}`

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

  private html(): string {
    const { at } = this, { E } = at, esc = E.esc, g = at.graph(), D = at.doc, v = (s: string) => this.w!.querySelector<HTMLInputElement>(s)!.value.trim(), P: string[] = []
    const T = (h: string[], R: string[][]) => `<table><tr>${h.map((x) => `<th>${x}</th>`).join('')}</tr>${R.map((r) => `<tr>${r.map((x) => `<td>${esc(x)}</td>`).join('')}</tr>`).join('')}</table>`
    const paged = (title: string, sub: string, h: string[], R: string[][]) => { for (let i = 0; i < R.length; i += ROWS) P.push(`<h3>${title}${i ? ', suite' : ''}</h3><p class="sub">${sub}</p>${T(h, R.slice(i, i + ROWS))}`) }
    const n = (k: number, a: string, b: string) => `${k} ${k > 1 ? b : a}`
    if (this.on.has('sch')) {
      const Z = g.zones.filter((z) => g.members(z).length), er = at.errors()
      let s = `<h3>${esc(v('#doT'))}</h3><p class="sub">${esc([v('#doC'), v('#doA')].filter(Boolean).join(', '))}</p><div class="fig">${E.exportSVG().svg}</div><h4>En résumé</h4><p>${n(g.nodes.length, 'équipement', 'équipements')}, ${n(g.links.length, 'liaison', 'liaisons')}, ${n(Z.length, 'zone', 'zones')}. ${er ? n(er, 'point reste', 'points restent') + ' à vérifier.' : 'Vérifié par Trame, rien à signaler.'}</p>`
      if (Z.length) s += '<h4>Réseaux</h4>' + T(['Zone', 'Réseau', 'Passerelle', 'Équipements'], Z.slice(0, 14).map((z) => [zoneText(z).name, zoneText(z).net, gatewayOf(g, z), String(g.members(z).length)]))
      P.push(s)
      if (E.NL && Z.length > 1) { const L = layout(D, E.kname, 'ip', E.meas, (e) => !E.vis(e)), b = L.bounds; P.push(`<h3>Vue logique</h3><p class="sub">Les réseaux et ce qui les relie, sans les switchs</p><div class="fig"><svg xmlns="http://www.w3.org/2000/svg" viewBox="${b.x - 12} ${b.y - 12} ${b.w + 24} ${b.h + 24}" width="${b.w + 24}" height="${b.h + 24}">${svgOf(pieces(L), (e) => iconOf(at, e))}</svg></div>`) }
    }
    if (this.on.has('adr')) paged('Adressage', 'Une ligne par interface', ['Équipement', 'Interface', 'Adresse', 'VLAN', 'Passerelle', 'Zone'], g.nodes.flatMap((x) => (x.ifs || []).filter((f) => f.ip).map((f) => { const z = isHost(x) ? g.zone(x) : undefined; return [g.name(x), f.name || '', f.ip + (maskBits(f.mask) == null ? '' : '/' + maskBits(f.mask)), String(f.vlan || g.zoneVlan(z) || ''), x.p?.gw || '', z ? zoneText(z).name : ''] })))
    if (this.on.has('cab')) paged('Câblage', 'Qui est branché où', ['De', 'Port', 'Vers', 'Port', 'Type'], g.links.map((l) => [g.name(l.a), portLabel(l, 'a'), g.name(l.b), portLabel(l, 'b'), (CABLE_LOOK[l.c.cb || '']?.n || '') + (l.trunk && g.allowed(l) ? ' ' + g.allowed(l) : '')]))
    if (this.on.has('cfg')) for (const x of g.nodes.filter((q) => isRouter(q) || isSwitch(q))) {
      const L = genConfig(D, x).split('\n'), K = 58
      for (let i = 0; i < L.length; i += K) P.push(`<h3>Configuration de ${esc(g.name(x))}${i ? ', suite' : ''}</h3><p class="sub">Déduite du schéma, à relire avant de l'appliquer</p><pre>${esc(L.slice(i, i + K).join('\n'))}</pre>`)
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
    d.write(`<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>${E.esc(this.w!.querySelector<HTMLInputElement>('#doT')!.value || 'Dossier technique')}</title><style>@page{size:A4;margin:0}html,body{margin:0;-webkit-print-color-adjust:exact;print-color-adjust:exact}.a4{break-after:page}.a4:last-child{break-after:auto}${CSS}</style></head><body>${body}</body></html>`)
    d.close()
    ;(window as unknown as { __lastPrint?: string }).__lastPrint = body
    setTimeout(() => { try { f.contentWindow!.focus(); f.contentWindow!.print() } catch { E.toast('Impression impossible') } setTimeout(() => f.remove(), 60000) }, 300)
  }
}
function iconOf(at: Atelier, e: { k?: string; ai?: unknown }) { return e.ai ? at.E.iconSVG(e as never) : `<path d='${(at.E.STAMPS[e.k || ''] || at.E.STAMPS.pc)[1]}'/>` }
