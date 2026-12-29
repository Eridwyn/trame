/** Fenêtre « Outils réseau » : calcul IP + découpage, VLSM, mémo (ports, OSI, CIDR). Insère le résultat dans la note. */
import { ipv6Fields, ipv6Result } from './ipv6-panel'
import type { Editor } from '@tiptap/core'
import { h, esc, toast, modal, dialog } from '../ui/dom'
import { parseIp, calcNet, i2ip, ipClass, ipType, binTxt, maskOf, splitEqual, vlsm, parseNeeds, OSI, type SubnetRow } from './reseau'
import { memoTab } from './memo-ui'
import { setText, textTab } from './text-tab'
import { loadPorts, savePort, deletePort, parsePort, portRows, PROTOS, type MyPort } from './ports'

type Tab = 'ip' | 'ipv6' | 'vlsm' | 'ports' | 'osi' | 'cidr' | 'memos' | 'texte'
let last: Tab = 'ip'
const mem = { ip: '192.168.1.10/24', n: '4', mode: 's', vnet: '192.168.10.0/24', needs: 'Admin 50\nCompta 20\nWAN 2', q: '' }

const table = (head: string[], rows: (string | number)[][]) =>
  `<table><thead><tr>${head.map((x) => `<th>${x}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((x) => `<td>${x}</td>`).join('')}</tr>`).join('')}</tbody></table>`
const subnetTable = (rows: SubnetRow[], named = false) =>
  table([...(named ? ['Nom', 'Besoin'] : ['#']), 'Réseau', 'Masque', '1ʳᵉ adresse', 'Dernière', 'Broadcast', 'Hôtes'],
    rows.map((r) => [...(named ? [esc(r.name || ''), String(r.need ?? '')] : [String(r.n)]), `<b>${r.net}</b>`, r.mask, r.first, r.last, r.bc, r.hosts.toLocaleString('fr-FR')]))

/** Formulaire « ajouter un port à sa liste », ou modifier un des siens (`old`). */
function portForm(old: MyPort | undefined, cancel: () => void, saved: (list: MyPort[], port: string) => void): HTMLFormElement {
  const port = h('input', { class: 'dlg-in', placeholder: 'ex : 8006', value: old?.port ?? '', spellcheck: false })
  const proto = h('select', { class: 'dlg-in' }, ...PROTOS.map((p) => h('option', { value: p, textContent: p })))
  proto.value = old?.proto ?? 'TCP'
  const service = h('input', { class: 'dlg-in', placeholder: 'ex : Proxmox', value: old?.service ?? '', maxLength: 80, spellcheck: false })
  const usage = h('input', { class: 'dlg-in', placeholder: 'ex : Interface web', value: old?.usage ?? '', maxLength: 200 })
  const err = h('p', { class: 'merr', role: 'alert' })
  const ok = h('button', { type: 'submit', class: 'btn primary', textContent: old ? 'Enregistrer' : 'Ajouter' })
  const no = h('button', { type: 'button', class: 'btn', textContent: 'Annuler' })
  const field = (label: string, e: HTMLElement) => h('label', {}, h('span', { textContent: label }), e)
  const form = h('form', { class: 'tl-port' }, field('Port', port), field('Protocole', proto), field('Service', service), field('Usage', usage), err, h('div', { class: 'dlg-btns' }, no, ok))
  const fail = (msg: string, e: HTMLElement) => { err.textContent = msg; e.focus() }
  no.onclick = cancel
  // Échap ferme le formulaire, pas toute la fenêtre
  form.onkeydown = (e) => { if (e.key === 'Escape') { e.preventDefault(); cancel() } }
  form.onsubmit = async (e) => {
    e.preventDefault()
    if (ok.disabled) return
    const n = parsePort(port.value)
    if (!n) { fail('Le port va de 1 à 65535. Pour une plage : 5000-5010.', port); return }
    if (!service.value.trim()) { fail('Donne un nom au service.', service); return }
    ok.disabled = true
    let list: MyPort[]
    try {
      list = await savePort({ port: n, proto: proto.value, service: service.value.trim(), usage: usage.value.trim() }, old)
    } catch (x) {
      console.warn('Trame : port non enregistré', x)
      ok.disabled = false
      fail('Le port n’a pas pu être enregistré : ' + (x instanceof Error ? x.message : String(x)), port)
      return
    }
    toast(old ? `Port ${n} modifié` : `Port ${n} ajouté à ta liste`)
    saved(list, n)
  }
  return form
}

/** `q` : filtre de départ de l'onglet Ports, ou texte de départ de « Texte en tableau ». */
export function openTools(editor: Editor, start?: Tab, q?: string) {
  if (q !== undefined) { if (start === 'texte') setText(q); else mem.q = q }
  let tab: Tab = start ?? last
  let ports: MyPort[] = []
  let result: { title: string; html: string } | null = null
  const tabs = h('div', { class: 'tl-tabs' })
  const body = h('div', { class: 'tl-body' })
  const out = h('div', { class: 'tl-out' })
  const ins = h('button', { class: 'btn primary', textContent: '📥 Insérer dans la note', disabled: !editor.isEditable, title: editor.isEditable ? '' : 'Ouvre une note pour y insérer le résultat' })
  const close = h('button', { class: 'btn', textContent: 'Fermer' })
  const box = h('div', { class: 'dlg wide tools' }, h('h3', { textContent: '🧰 Outils réseau' }), tabs, body, out, h('div', { class: 'dlg-btns' }, close, ins))
  const ov = h('div', { class: 'overlay' }, box)
  const labels: [Tab, string][] = [['ip', '🧮 Calcul IP'], ['ipv6', '🌐 IPv6'], ['vlsm', '📐 VLSM'], ['ports', '🔌 Ports'], ['osi', '🧱 OSI / TCP-IP'], ['cidr', '🎭 Masques CIDR'], ['memos', '📋 Mémos'], ['texte', '▦ Texte en tableau']]
  for (const [k, l] of labels) {
    const b = h('button', { type: 'button', textContent: l, data: { t: k } })
    b.onclick = async () => { if (await memos.leave()) { tab = k; last = k; build() } }
    tabs.append(b)
  }
  const memos = memoTab({ body, out, result: (r) => { result = r } })
  const raw = textTab({ body, out, result: (r) => { result = r } })
  const input = (key: keyof typeof mem, ph: string, area = false) => {
    const e = area ? h('textarea', { class: 'dlg-in', rows: 4, placeholder: ph }) : h('input', { class: 'dlg-in', placeholder: ph, spellcheck: false })
    e.value = mem[key]
    e.oninput = () => { mem[key] = e.value; render() }
    return e
  }

  function build() {
    tabs.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.t === tab))
    body.innerHTML = ''
    out.classList.toggle('ports', tab === 'ports')
    if (tab === 'memos') { memos.build(); return }
    if (tab === 'texte') { raw.build(); return }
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
      const add = h('button', { type: 'button', class: 'btn', textContent: '＋ Ajouter un port' })
      add.onclick = () => editPort()
      body.append(h('div', { class: 'tl-row' }, input('q', 'Filtrer : dns, 443, mail, udp…'), add))
    }
    render()
    ;(body.querySelector('input,textarea') as HTMLElement | null)?.focus()
  }

  /** Le formulaire prend la place du filtre, le temps d'ajouter ou de modifier un port. */
  function editPort(old?: MyPort) {
    const form = portForm(old, build, (list, n) => {
      ports = list
      if (tab !== 'ports' || !form.isConnected) return
      const at = () => portRows(ports, mem.q).findIndex((r) => r.mine?.port === n)
      if (at() < 0) mem.q = '' // sinon le filtre le cacherait
      build()
      out.querySelectorAll('tbody tr')[at()]?.scrollIntoView({ block: 'center' })
    })
    body.replaceChildren(form)
    form.querySelector('input')!.focus()
  }

  async function removePort(p: MyPort) {
    if (!(await dialog({ title: 'Supprimer ce port ?', body: `« ${p.port} ${p.service} » sera supprimé (sur tous tes appareils).`, ok: 'Supprimer', danger: true }))) return
    try { ports = await deletePort(p) } catch (x) {
      console.warn('Trame : port non supprimé', x)
      toast('Le port n’a pas pu être supprimé : ' + (x instanceof Error ? x.message : String(x)))
      return
    }
    if (tab === 'ports') build()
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
      const list = portRows(ports, mem.q)
      const html = table(['Port', 'Protocole', 'Service', 'Usage'], list.map((p) => [`<b>${esc(p.port)}</b>`, esc(p.proto), esc(p.service), esc(p.usage)]))
      out.innerHTML = list.length ? html : '<p class="muted">Aucun résultat. « ＋ Ajouter un port » le met dans ta liste.</p>'
      // les boutons ne sont que dans la fenêtre : `html`, inséré dans la note, n'en a pas
      out.querySelectorAll('tbody tr').forEach((tr, i) => {
        const mine = list[i].mine
        if (!mine) return
        tr.classList.add('mine')
        const ed = h('button', { type: 'button', textContent: '✎', title: 'Modifier ce port', ariaLabel: `Modifier le port ${mine.port}` })
        const del = h('button', { type: 'button', textContent: '🗑', title: 'Supprimer ce port', ariaLabel: `Supprimer le port ${mine.port}` })
        ed.onclick = () => editPort(mine)
        del.onclick = () => void removePort(mine)
        tr.lastElementChild!.append(h('span', { class: 'tl-acts' }, ed, del))
      })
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
    editor.chain().focus().setTextSelection(tab === 'texte' && !sel.empty && sel.$to.depth ? sel.$to.end() : sel.from).insertContent(`${result.title ? `<h3>${result.title}</h3>` : ''}${result.html}<p></p>`).run()
    done()
    toast('Inséré dans la note ✅')
  }
  const done: () => void = modal(ov, box, () => void quit())
  const quit = async () => { if (await memos.leave()) done() }
  close.onclick = () => void quit()
  build()
  loadPorts().then((l) => { ports = l; if (tab === 'ports') render() }).catch((x) => { console.warn('Trame : ports ajoutés illisibles', x); toast('Tes ports ajoutés n’ont pas pu être lus') })
  body.querySelector<HTMLElement>('input,select,textarea')?.focus()
}
