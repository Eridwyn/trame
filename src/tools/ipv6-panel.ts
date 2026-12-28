/** Onglet « IPv6 » des Outils réseau : abréger, développer et découper un préfixe. */
import { h } from '../ui/dom'
import { parseIp6, calcNet6, shortIp6, longIp6, ip6Type, macOf, ptrOf, countTxt, split6 } from './ipv6'

/** Saisie gardée tant que Trame est ouverte, comme les autres onglets (jamais écrite sur le disque). */
const mem = { ip: '2001:db8:acad::10/48', mode: 'p' as 'p' | 's', p: '64', s: '4' }

/** Champs de saisie ; `render` recalcule à chaque frappe. */
export function ipv6Fields(render: () => void): HTMLElement[] {
  const ip = h('input', { class: 'dlg-in', placeholder: 'ex : 2001:db8:acad::/48  ou  fe80::1', value: mem.ip, spellcheck: false, ariaLabel: 'Adresse IPv6 avec son préfixe' })
  ip.oninput = () => { mem.ip = ip.value; render() }
  const n = h('input', { class: 'dlg-in small', type: 'number', min: '1', max: mem.mode === 'p' ? '128' : '', value: mem[mem.mode], ariaLabel: 'Taille ou nombre' })
  n.oninput = () => { mem[mem.mode] = n.value; render() }
  const mode = h('select', { class: 'dlg-in small', ariaLabel: 'Façon de découper' }, h('option', { value: 'p', textContent: 'réseaux /' }), h('option', { value: 's', textContent: 'sous-réseaux :' }))
  mode.value = mem.mode
  mode.onchange = () => { mem.mode = mode.value as 'p' | 's'; n.max = mem.mode === 'p' ? '128' : ''; n.value = mem[mem.mode]; render() }
  return [ip, h('div', { class: 'tl-split' }, '✂ Découper en ', mode, n)]
}

/** `html` va dans la fenêtre, `result` (sans les messages) dans la note. */
export function ipv6Result(): { html: string; result: { title: string; html: string } | null } {
  if (!mem.ip.trim()) return { html: '<p class="muted">Tape une adresse IPv6, avec ou sans son préfixe…</p>', result: null }
  const r = parseIp6(mem.ip)
  if ('err' in r) return { html: `<p class="merr">${r.err}</p>`, result: null }
  const c = calcNet6(r.ip, r.p), mac = macOf(r.ip)
  const rows: [string, string][] = [
    ['Adresse abrégée', `<b>${shortIp6(r.ip)}</b>`],
    ['Adresse développée', `<code>${longIp6(r.ip)}</code>`],
    ['Réseau (préfixe)', `<b>${shortIp6(c.net)}/${r.p}</b>`],
    ['Première adresse', shortIp6(c.net)],
    ['Dernière adresse', shortIp6(c.last)],
    ['Nombre d’adresses', countTxt(c.count)],
    ...(r.p < 64 ? [['Réseaux /64 possibles', `<b>${countTxt(1n << BigInt(64 - r.p))}</b>`] as [string, string]] : []),
    ['Type', ip6Type(r.ip)],
    ...(mac ? [['Adresse MAC (EUI-64)', mac] as [string, string]] : []),
    ['DNS inverse (PTR)', ptrOf(r.ip)],
  ]
  const html = `<table><tbody>${rows.map(([k, v]) => `<tr><th>${k}</th><td>${v}</td></tr>`).join('')}</tbody></table>`
  const s = split6(c.net, r.p, mem[mem.mode] === '' ? NaN : +mem[mem.mode], mem.mode)
  let split = '', msg = ''
  if ('err' in s) msg = `<p class="muted">✂ ${s.err}</p>`
  else if (s.count > 1n) {
    split = `<p>Découpage en <b>${countTxt(s.count)}</b> sous-réseaux /${s.np}${s.count > BigInt(s.rows.length) ? ` (${s.rows.length} premiers affichés)` : ''} :</p>`
      + `<table><thead><tr><th>#</th><th>Réseau</th><th>Dernière adresse</th></tr></thead><tbody>${s.rows.map((x) => `<tr><td>${x.n}</td><td><b>${x.net}</b></td><td>${x.last}</td></tr>`).join('')}</tbody></table>`
    if (s.np > 64) msg = '<p class="muted">⚠️ Plus petit qu’un /64, les machines ne peuvent plus créer leur adresse toutes seules (SLAAC).</p>'
  }
  return {
    html: `<div class="v6">${r.note ? `<p class="merr">⚠️ ${r.note}</p>` : ''}${html}${msg}${split}</div>`,
    result: { title: `🧮 Calcul IPv6 — ${shortIp6(r.ip)}/${r.p}`, html: html + split },
  }
}
