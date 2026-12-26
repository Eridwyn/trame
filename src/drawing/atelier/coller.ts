/** « Coller une configuration » : un « show running-config » ou un « ipconfig /all » ajoute l'équipement, ou le met à jour. */
import { applyConf, diffConf, readConf, type Conf } from '../net/conf'
import { isSwitch } from '../net/types'
import type { Atelier } from './atelier'

export function pasteConf(at: Atelier) {
  const { E } = at, esc = E.esc, w = document.createElement('div')
  if (!at.fresh) { E.toast('Passe d\'abord ce schéma au nouveau style.'); return }
  w.className = 'inkdlg'
  w.innerHTML = `<form role="dialog" aria-modal="true" aria-labelledby="cfT"><h2 id="cfT">Coller une configuration</h2><p>Pour un switch ou un routeur Cisco : <code>show running-config</code>. Pour un PC ou un serveur Windows : <code>ipconfig /all</code>. L'équipement apparaît avec ses interfaces, ou se met à jour s'il existe déjà.</p>
    <textarea spellcheck="false" autocomplete="off" aria-label="Configuration" placeholder="hostname SW3&#10;!&#10;interface GigabitEthernet0/1&#10; switchport mode trunk"></textarea><div class="res" role="status"></div><div class="act"><button type="button" class="t edge" data-no="1">Fermer</button><button class="t main" disabled>Ajouter au schéma</button></div></form>`
  E.ov.append(w)
  const ta = w.querySelector('textarea')!, r = w.querySelector<HTMLElement>('.res')!, ok = w.querySelector<HTMLButtonElement>('.main')!
  let c: Conf | null = null
  ta.oninput = () => {
    c = readConf(ta.value)
    ok.disabled = !c?.name || !!c.several || (!!c.host && !c.ifs.length)
    if (!c) { r.textContent = ta.value.trim() ? 'Il manque le nom (hostname) ou les interfaces.' : ''; return }
    if (c.several) { r.textContent = `Ce texte contient ${c.several.length} équipements (${c.several.join(', ')}) : colle-les un par un.`; return }
    if (!c.name) { r.textContent = 'Il manque le nom du PC : lance « ipconfig /all », et copie tout depuis le début.'; return }
    if (c.host && !c.ifs.length) { r.textContent = 'Aucune carte réseau branchée dans ce texte.'; return }
    const skip = c.skipped?.length ? `<br><small>Laissé de côté (débranché ou virtuel) : ${c.skipped.map(esc).join(', ')}.</small>` : ''
    const note = (t: string, L: string[]) => (L.length ? `<br><small>${t} : ${L.map(esc).join(', ')}.</small>` : ''), unread = c.unread, more = (names: string[]) => skip + note('Noms de VLAN non repris, aucune zone du schéma n’a ces VLAN', names) + note('Vu, mais pas repris sur le schéma', unread)
    const d = diffConf(at.doc, E.kname, c)
    ok.textContent = d.node ? 'Mettre à jour' : 'Ajouter au schéma'
    if (d.node) { ok.disabled = !d.lines.length; r.innerHTML = `<b>${esc(c.name)} est déjà sur le schéma.</b> ${d.lines.length ? d.lines.map(esc).join('<br>') : (d.kept.length ? 'Rien à mettre à jour.' : 'Rien ne diffère.')}${d.kept.length ? `<br><small>${d.kept.map(esc).join('<br>')}</small>` : ''}${more(d.names)}`; return }
    const ip = c.ifs.filter((f) => f.ip).length, tr = c.ifs.filter((f) => f.trunk).length, ac = c.ifs.filter((f) => !f.ip && !f.trunk && f.vlan).length, s = (n: number, a: string, b: string) => (n ? `, ${n} ${n > 1 ? b : a}` : '')
    if (c.host) { r.innerHTML = `<b>${esc(c.name)}</b>, ${esc(E.kname(c.kind))} : ${c.ifs.map((f) => `${esc(f.name || '')} ${esc(f.ip || '')}${esc(f.mask || '')}${f.dhcp ? ' (DHCP)' : ''}`).join(', ')}.${more([])}`; return }
    r.innerHTML = `<b>${esc(c.name)}</b>, ${esc(E.kname(c.kind).toLowerCase())}${s(ip, 'interface avec adresse', 'interfaces avec adresse')}${s(tr, 'trunk', 'trunks')}${s(ac, 'port d\'accès', 'ports d\'accès')}.${more(d.names)}`
  }
  w.onclick = (e) => { if (e.target === w || (e.target as HTMLElement).closest('[data-no]')) w.remove() }
  w.querySelector('form')!.onsubmit = (e) => {
    e.preventDefault()
    if (!c) return
    const conf = c
    let res: ReturnType<typeof applyConf> | null = null
    if (at.mode !== 's') at.setMode('s')
    at.change(() => { res = applyConf(at.doc, E.kname, conf); E.sel = [res.node] })
    const { node, added } = res!
    w.remove()
    if (added && at.doc.els.filter((x) => x.t === 'stamp').length > 1) { at.scene.linkFrom(node); E.toast(`${conf.name} est ajouté. Clique sur l'équipement auquel il est relié.`) } else E.toast(added ? `${conf.name} est ajouté${isSwitch(node) ? ', avec ses ports' : ''}.` : `${conf.name} est à jour.`)
    at.refresh()
  }
  setTimeout(() => ta.focus(), 0)
}
