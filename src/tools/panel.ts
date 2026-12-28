/** Fenêtre « Outils réseau » : calcul IP + découpage, VLSM, mémo (ports, OSI, CIDR). Insère le résultat dans la note. */
import { ipv6Fields, ipv6Result } from './ipv6-panel'
import type { Editor } from '@tiptap/core'
import { h, esc, toast, modal } from '../ui/dom'
import { parseIp, calcNet, i2ip, ipClass, ipType, binTxt, maskOf, splitEqual, vlsm, parseNeeds, PORTS, OSI, type SubnetRow } from './reseau'

type Tab = 'ip' | 'ipv6' | 'vlsm' | 'ports' | 'osi' | 'cidr'
let last: Tab = 'ip'
const mem = { ip: '192.168.1.10/24', n: '4', mode: 's', vnet: '192.168.10.0/24', needs: 'Admin 50\nCompta 20\nWAN 2', q: '' }

const table = (head: string[], rows: (string | number)[][]) =>
  `<table><thead><tr>${head.map((x) => `<th>${x}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((x) => `<td>${x}</td>`).join('')}</tr>`).join('')}</tbody></table>`
const subnetTable = (rows: SubnetRow[], named = false) =>
  table([...(named ? ['Nom', 'Besoin'] : ['#']), 'Réseau', 'Masque', '1ʳᵉ adresse', 'Dernière', 'Broadcast', 'Hôtes'],
    rows.map((r) => [...(named ? [esc(r.name || ''), String(r.need ?? '')] : [String(r.n)]), `<b>${r.net}</b>`, r.mask, r.first, r.last, r.bc, r.hosts.toLocaleString('fr-FR')]))

export function openTools(editor: Editor, start?: Tab) {
  let tab: Tab = start ?? last
  let result: { title: string; html: string } | null = null
  const tabs = h('div', { class: 'tl-tabs' })
  const body = h('div', { class: 'tl-body' })
  const out = h('div', { class: 'tl-out' })
  const ins = h('button', { class: 'btn primary', textContent: '📥 Insérer dans la note', disabled: !editor.isEditable, title: editor.isEditable ? '' : 'Ouvre une note pour y insérer le résultat' })
  const close = h('button', { class: 'btn', textContent: 'Fermer' })
  const box = h('div', { class: 'dlg wide tools' }, h('h3', { textContent: '🧰 Outils réseau' }), tabs, body, out, h('div', { class: 'dlg-btns' }, close, ins))
  const ov = h('div', { class: 'overlay' }, box)
  const labels: [Tab, string][] = [['ip', '🧮 Calcul IP'], ['ipv6', '🌐 IPv6'], ['vlsm', '📐 VLSM'], ['ports', '🔌 Ports'], ['osi', '🧱 OSI / TCP-IP'], ['cidr', '🎭 Masques CIDR']]
  for (const [k, l] of labels) {
    const b = h('button', { type: 'button', textContent: l, data: { t: k } })
    b.onclick = () => { tab = k; last = k; build() }
    tabs.append(b)
  }
  const input = (key: keyof typeof mem, ph: string, area = false) => {
    const e = area ? h('textarea', { class: 'dlg-in', rows: 4, placeholder: ph }) : h('input', { class: 'dlg-in', placeholder: ph, spellcheck: false })
    e.value = mem[key]
    e.oninput = () => { mem[key] = e.value; render() }
    return e
  }

  function build() {
    tabs.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.t === tab))
    body.innerHTML = ''
    if (tab === 'ip') {
      const n = input('n', '4'); n.setAttribute('type', 'number'); n.className = 'dlg-in small'
      const mode = h('select', { class: 'dlg-in small' }, h('option', { value: 's', textContent: 'sous-réseaux' }), h('option', { value: 'h', textContent: 'hôtes min. par sous-réseau' }))
      mode.value = mem.mode; mode.onchange = () => { mem.mode = mode.value; render() }
      body.append(input('ip', 'ex : 192.168.1.10/26  ou  10.0.0.5 255.255.255.0'), h('div', { class: 'tl-split' }, '✂ Découper en ', n, mode))
    } else if (tab === 'ipv6') {
      body.append(...ipv6Fields(render))
    } else if (tab === 'vlsm') {
      body.append(input('vnet', 'Réseau à découper, ex : 192.168.10.0/24'), h('p', { class: 'muted', textContent: 'Besoins : un par ligne (ou séparés par des virgules), nom puis nombre d’hôtes.' }), input('needs', 'Admin 50\nCompta 20\nWAN 2', true))
    } else if (tab === 'ports') {
      body.append(input('q', 'Filtrer : dns, 443, mail, udp…'))
    }
    render()
    ;(body.querySelector('input,textarea') as HTMLElement | null)?.focus()
  }

  function render() {
    result = null
    if (tab === 'ip') {
      const r = parseIp(mem.ip)
      if (!mem.ip.trim()) { out.innerHTML = '<p class="muted">Tape une adresse avec son masque…</p>'; return }
      if ('err' in r) { out.innerHTML = `<p class="merr">${r.err}</p>`; return }
      const c = calcNet(r.ipN, r.p)
      const rows: [string, string][] = [['Adresse IP', i2ip(r.ipN)], ['Masque', `${i2ip(c.m)} (/${r.p})`], ['Masque inverse (wildcard)', i2ip(c.wild)],
        ['Adresse réseau', `<b>${i2ip(c.net)}/${r.p}</b>`], ['Broadcast', i2ip(c.bc)], ['1ʳᵉ adresse utilisable', i2ip(c.first)], ['Dernière adresse utilisable', i2ip(c.last)],
        ["Nombre d'hôtes", `<b>${c.hosts.toLocaleString('fr-FR')}</b>`], ['Classe', ipClass(r.ipN)], ['Type', ipType(r.ipN)],
        ['IP en binaire', `<code>${binTxt(r.ipN)}</code>`], ['Masque en binaire', `<code>${binTxt(c.m)}</code>`]]
      const html = `<table><tbody>${rows.map(([k, v]) => `<tr><th>${k}</th><td>${v}</td></tr>`).join('')}</tbody></table>`
      const s = splitEqual(c.net, r.p, +mem.n, mem.mode as 's' | 'h')
      let split = ''
      if ('err' in s) split = `<p class="merr">${s.err}</p>`
      else if (s.count > 1) split = `<p>Découpage en <b>${s.count}</b> sous-réseaux /${s.np} — masque ${i2ip(maskOf(s.np))} (${s.rows[0].hosts} hôtes chacun)${s.count > s.rows.length ? ` — ${s.rows.length} premiers affichés` : ''} :</p>` + subnetTable(s.rows)
      out.innerHTML = (r.note ? `<p class="merr">⚠️ ${r.note}</p>` : '') + html + split
      result = { title: `🧮 Calcul IP — ${i2ip(r.ipN)}/${r.p}`, html: html + ('err' in s ? '' : split) }
    } else if (tab === 'ipv6') {
      const r = ipv6Result()
      out.innerHTML = r.html
      result = r.result
    } else if (tab === 'vlsm') {
      const r = parseIp(mem.vnet)
      if ('err' in r) { out.innerHTML = `<p class="merr">${r.err}</p>`; return }
      const net = calcNet(r.ipN, r.p).net
      const v = vlsm(net, r.p, parseNeeds(mem.needs))
      if ('err' in v) { out.innerHTML = `<p class="merr">${v.err}</p>`; return }
      const html = subnetTable(v.rows, true) + `<p>Espace libre restant : <b>${v.free.toLocaleString('fr-FR')}</b> adresse(s) à partir de ${i2ip(net + v.used)}.</p>`
      out.innerHTML = html
      result = { title: `📐 Plan VLSM — ${i2ip(net)}/${r.p}`, html }
    } else if (tab === 'ports') {
      const q = mem.q.trim().toLowerCase()
      const list = PORTS.filter((p) => !q || p.join(' ').toLowerCase().includes(q))
      const html = table(['Port', 'Protocole', 'Service', 'Usage'], list.map((p) => [`<b>${p[0]}</b>`, p[1], p[2], p[3]]))
      out.innerHTML = list.length ? html : '<p class="muted">Aucun résultat</p>'
      result = list.length ? { title: '🔌 Ports courants', html } : null
    } else if (tab === 'osi') {
      const html = table(['#', 'Couche OSI', 'TCP/IP', 'PDU', 'Protocoles / adressage', 'Matériel'], OSI.map((r) => r.map((x, i) => (i < 2 ? `<b>${x}</b>` : String(x)))))
        + '<div class="callout info"><p>💡 Moyen mnémotechnique (1 → 7) : <b>P</b>our <b>L</b>es <b>R</b>éseaux, <b>T</b>out <b>S</b>e <b>P</b>asse <b>A</b>utomatiquement</p></div>'
      out.innerHTML = html
      result = { title: '🧱 Modèle OSI / TCP-IP', html }
    } else {
      const rows = []
      for (let p = 8; p <= 32; p++) { const n = 2 ** (32 - p); rows.push([`<b>/${p}</b>`, i2ip(maskOf(p)), n.toLocaleString('fr-FR'), (p >= 31 ? (p === 32 ? 1 : 2) : n - 2).toLocaleString('fr-FR')]) }
      const html = table(['CIDR', 'Masque', 'Adresses', 'Hôtes utilisables'], rows)
        + '<div class="callout info"><p>💡 Plages privées : <b>10.0.0.0/8</b> · <b>172.16.0.0/12</b> · <b>192.168.0.0/16</b> — APIPA : 169.254.0.0/16 — Loopback : 127.0.0.0/8</p></div>'
      out.innerHTML = html
      result = { title: '🎭 Masques CIDR', html }
    }
  }

  const sel = editor.state.selection
  ins.onclick = () => {
    if (!result) { toast('Rien à insérer'); return }
    editor.chain().focus().setTextSelection(sel.from).insertContent(`<h3>${result.title}</h3>${result.html}<p></p>`).run()
    done()
    toast('Inséré dans la note ✅')
  }
  const done: () => void = modal(ov, box, () => done())
  close.onclick = () => done()
  build()
  body.querySelector<HTMLElement>('input,select,textarea')?.focus()
}
