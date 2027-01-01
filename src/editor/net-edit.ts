/**
 * La fiche d'une machine, dans le schéma de la note, quand on la touche : ses adresses s'y changent sans ouvrir l'outil.
 * Le schéma est redessiné, et le fil propose ensuite de changer l'adresse ailleurs (ctx.drawingChanged).
 */
import type { Editor } from '@tiptap/core'
import { closeHistory } from '@tiptap/pm/history'
import { rewriteInk } from '../drawing/bridge'
import { ficheHtml, placeCard, type Fiche } from '../drawing/net/fiche'
import { ipNum, maskBits } from '../drawing/net/ip'
import { dataOf } from '../drawing/net/read'
import { slotsOf, type InkEdit } from '../drawing/net/rewrite'
import { isStamp } from '../drawing/net/types'
import { drawnText } from '../thread/find'
import { h } from '../ui/dom'
import { ctx } from './context'

interface Field { /** nom de la carte réseau, s'il y en a plusieurs */ name: string; key: string; ip: string; mask: string }
/** les adresses de cette machine qu'on peut changer ici : jamais une donnée floutée */
export function fieldsOf(src: string, f: Pick<Fiche, 'id' | 'name'>): Field[] {
  const d = dataOf(src, true)
  if (!d) return []
  // un ancien dessin n'a pas toujours d'identifiants : le nom suffit s'il est unique
  const named = d.els.filter((e) => isStamp(e) && e.p?.name === f.name), e = d.els.find((x) => isStamp(x) && x.id === f.id) ?? (named.length === 1 ? named[0] : undefined)
  if (!e) return []
  const head = `${d.els.indexOf(e)}.ifs.`, open = new Set(slotsOf(d, drawnText(src).join('\n')).flatMap((s) => s.keys)), L = e.ifs ?? [], several = L.filter((x) => x.ip).length > 1
  return L.flatMap((x, j) => (x.ip && open.has(`${head}${j}.ip`) ? [{ name: several ? x.name || `carte ${j + 1}` : '', key: head + j, ip: x.ip, mask: x.mask ?? '' }] : []))
}
const short = (f: Field) => (f.mask.startsWith('/') ? f.mask : '')
/** ce qu'il faut écrire pour cette saisie ; null : ce n'est pas une adresse */
export function editsFor(f: Field, typed: string): InkEdit[] | null {
  const [ip, bits, more] = typed.trim().split('/').map((x) => x.trim())
  if (more !== undefined || ipNum(ip) === null || (bits !== undefined && (!/^\d{1,2}$/.test(bits) || Number(bits) > 32))) return null
  // un masque écrit en entier (ou absent) se change dans l'outil ; le même, écrit en court, ne gêne pas
  if (bits !== undefined && !short(f) && maskBits(f.mask) !== Number(bits)) return null
  const put = (key: string, old: string, text: string): InkEdit[] => (old === text ? [] : [{ keys: [key], block: old, at: 0, size: old.length, text }])
  return [...put(f.key + '.ip', f.ip, ip), ...(bits !== undefined && short(f) ? put(f.key + '.mask', f.mask, '/' + bits) : [])]
}

let shut: (() => void) | null = null
export const closeEdit = () => shut?.()
/** Ouvre la fiche à remplir ; faux : rien à changer ici, la fiche simple suffit. `box` : où est la machine à l'écran */
export function openEdit(editor: Editor, src: string, at: () => number | undefined, f: Fiche, box: () => { left: number; right: number; top: number; bottom: number }): boolean {
  closeEdit()
  const F = fieldsOf(src, f)
  if (!F.length || document.body.classList.contains('fil-open')) return false
  const said = new Set(F.map((x) => x.ip))
  const inputs = F.map((x) => h('input', { type: 'text', value: x.ip + short(x), inputMode: 'decimal', autocomplete: 'off', spellcheck: false, enterKeyHint: 'done' }))
  const hint = h('small', {}), ok = h('button', { type: 'submit', class: 'btn primary', textContent: 'Enregistrer' })
  const form = h('form', { class: 'netcard netedit', noValidate: true }), rest = h('div', {})
  // le reste de la fiche se lit dessous, sans répéter les adresses qu'on a sous les yeux
  rest.innerHTML = ficheHtml({ ...f, rows: f.rows.filter(([, v]) => !said.has(v.split(/[/ ]/)[0])) })
  const [name, type, ...others] = rest.children
  form.append(name, type, ...F.map((x, i) => h('label', {}, x.name ? `Adresse de ${x.name}` : 'Adresse', inputs[i])), hint, ok, ...others)
  form.setAttribute('role', 'dialog'); form.setAttribute('aria-label', `Adresse de ${f.name}`)
  let gone = false, busy = false
  const view = window.visualViewport
  // au téléphone, le clavier prend le bas de l'écran : la fiche reste au-dessus
  const place = () => placeCard(form, box(), innerWidth, view ? view.offsetTop + view.height : innerHeight)
  const outside = (e: PointerEvent) => { if (!form.contains(e.target as Node)) close() }
  const close = () => {
    if (gone) return
    gone = true; shut = null; form.remove()
    document.removeEventListener('pointerdown', outside, true); document.removeEventListener('keydown', key, true); removeEventListener('scroll', place, true); removeEventListener('resize', place); view?.removeEventListener('resize', place)
  }
  const save = async () => {
    if (busy) return
    const L = F.map((x, i) => editsFor(x, inputs[i].value)), bad = L.indexOf(null)
    if (bad >= 0) { hint.textContent = short(F[bad]) ? 'Écris une adresse, comme 192.168.1.10/24.' : 'Écris l’adresse seule, comme 192.168.1.10.'; inputs[bad].focus(); place(); return }
    const edits = (L as InkEdit[][]).flat()
    if (!edits.length) { close(); return }
    busy = true; ok.disabled = true; ok.textContent = 'Un instant…'
    try {
      const r = await rewriteInk(src, edits), pos = at(), n = pos === undefined || editor.isDestroyed ? null : editor.state.doc.nodeAt(pos)
      // fermée, verrouillée ou changée pendant qu'on redessinait : on n'y touche pas
      if (!r || r.done.length < edits.length || !editor.isEditable || n?.type.name !== 'drawing' || n.attrs.src !== src) { ctx.toast('Le schéma a changé entre-temps : rien n’a été modifié.'); close(); return }
      close()
      editor.view.dispatch(closeHistory(editor.state.tr).setNodeAttribute(pos!, 'src', r.src))
      ctx.drawingChanged?.(src, r.src)
    } catch (e) { ctx.toast('Adresse pas modifiée : ' + (e instanceof Error ? e.message : String(e))); close() }
  }
  form.onsubmit = (e) => { e.preventDefault(); void save() }
  const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); ctx.focusEditor() } }
  document.body.append(form)
  place()
  document.addEventListener('pointerdown', outside, true); document.addEventListener('keydown', key, true); addEventListener('scroll', place, true); addEventListener('resize', place); view?.addEventListener('resize', place)
  shut = close
  // le clavier reste au schéma (Suppr, Ctrl+C) tant qu'on n'a pas choisi le champ ; y entrer prend toute l'adresse
  for (const i of inputs) i.addEventListener('focus', () => i.select())
  return true
}
