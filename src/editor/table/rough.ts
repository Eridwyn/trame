/**
 * Des notes prises à la volée → un tableau : une machine par ligne, dans n'importe quel ordre.
 * Rien ne se perd : ce qui n'est pas reconnu va dans « Notes », et les lignes sans donnée restent en texte.
 */
import type { Editor } from '@tiptap/core'
import { closeHistory } from '@tiptap/pm/history'
import { ctx } from '../context'
import { spotsOf } from '../../secret/spots'
import { whileSame } from './menus'
import { tableAround } from './model'
import { readTable, type Read } from './text'
import { device } from './values'

const NAME = /^[a-z][\w-]*\d$/i
const IP = /(?<=[\s,;=:(])((?:\d{1,3}\.){3}\d{1,3}(?:\s?\/\d{1,2})?)(?=[\s,;.)])/
const MAC = /(?<=[\s,;=:(])((?:[\da-f]{2}[:-]){5}[\da-f]{2}|(?:[\da-f]{4}\.){2}[\da-f]{4})(?=[\s,;.)])/i
const VLAN = /(?<=[\s,;(])(?:vlan|vl|v)\s?(\d{1,4})(?=[\s,;.)])/i
const PORT = /(?<=[\s,;(])(?:(?:port|sur|en)\s+)?((?:gigabitethernet|fastethernet|tengigabitethernet|gi|fa|te|eth|po)\s?\d+(?:\/\d+)*)(?=[\s,;.)])/i
const BARE_PORT = /(?<=[\s,;(])port\s+(\d+(?:\/\d+)*)(?=[\s,;.)])/i
const HUB = /(?<=[\s,;(])(sw[-_]?\w[\w-]*)(?=[\s,;.)])/i
const okIp = (x: string) => x.split('/')[0].split('.').every((n) => +n < 256) && +(x.split('/')[1] ?? 0) <= 32

export function readRough(text: string): Read | null {
  const lines = text.replace(/\r/g, '').split('\n').map((l) => l.trim()).filter(Boolean), rows: string[][] = [], before: string[] = [], hubs = new Set<string>()
  if (lines.length < 2) return null
  for (const line of lines) {
    let left = ` ${line.replace(/^([-*•]|\d+[.)])\s+/, '')} `
    const take = (re: RegExp, good: (x: string) => boolean = () => true) => {
      const m = re.exec(left)
      if (!m || !good(m[1])) return ''
      left = left.slice(0, m.index) + ' ' + left.slice(m.index + m[0].length)
      return m[1]
    }
    const mac = take(MAC), ip = take(IP, (x) => okIp(x.replace(/\s/g, ''))).replace(/\s/g, ''), vlan = take(VLAN, (x) => +x > 0 && +x < 4095), port = (take(PORT) || take(BARE_PORT)).replace(/\s/g, '').replace(/^./, (c) => c.toUpperCase())
    if (!ip && !mac && !vlan && !port) {
      const hub = HUB.exec(` ${line} `)?.[1]
      if (hub && /\d/.test(hub)) hubs.add(hub.toUpperCase())
      before.push(line)
      continue
    }
    const words = left.replace(/(^|\s)[,;=:.()-]+(?=\s|$)/g, ' ').replace(/[,;]+(?=\s)/g, ' ').trim().split(/\s+/).filter(Boolean)
    const first = (words[0] ?? '').replace(/[:=]$/, ''), name = device(first) || NAME.test(first) ? (words.shift(), first.toUpperCase()) : ''
    const note = words.join(' ')
    rows.push([name, ip, port, vlan, mac, note && note[0].toUpperCase() + note.slice(1)])
  }
  // des phrases qui citent une adresse ne sont pas une liste
  if (rows.length < 2 || rows.length < lines.length * 0.6 || rows.filter((r) => r[0]).length < rows.length * 0.5) return null
  const heads = ['Équipement', 'Adresse IP', hubs.size === 1 ? `Port ${[...hubs][0]}` : 'Port', 'VLAN', 'Adresse MAC', 'Notes'], keep = heads.flatMap((_, i) => (rows.some((r) => r[i]) ? [i] : []))
  return { rows: [heads, ...rows].map((r) => keep.map((i) => r[i])), before, after: [] }
}
/** du texte choisi exprès pour en faire un tableau : colonnes déjà rangées, ou notes à la volée */
export const readAny = (text: string): Read | null => { const r = readTable(text) ?? readRough(text); return r && r.rows.length > 1 ? r : null }

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
export const linesHtml = (L: string[]) => L.map((l) => `<p>${esc(l)}</p>`).join('')
export const tableHtml = (g: string[][], head: boolean) => `<table class="tr2"><tbody>${g.map((r, i) => `<tr>${r.map((c) => { const t = head && !i ? 'th' : 'td'; return `<${t}>${c.split('\n').map((l) => `<p>${esc(l)}</p>`).join('')}</${t}>` }).join('')}</tr>`).join('')}</tbody></table>`
export const hasHead = (g: string[][]) => g[0].every((c) => c.trim() && !/^[\d\s.,€%-]+$/.test(c))
export const readHtml = (r: Read) => linesHtml(r.before) + tableHtml(r.rows, hasHead(r.rows)) + linesHtml(r.after)

export interface Chosen { from: number; to: number; text: string; /** seulement du texte : le remplacer ne perd rien */ plain: boolean; /** contient une donnée floutée */ secret: boolean }
/** les lignes choisies, en entier */
export function chosen(editor: Editor): Chosen | null {
  const { doc, selection: s } = editor.state
  if (s.empty || tableAround(s.$from) || tableAround(s.$to) || !s.$from.depth || !s.$to.depth) return null
  const from = s.$from.before(1), to = s.$to.after(1), a = s.$from.before(), z = s.$to.after()
  // une partie seulement d'une liste : la remplacer en entier emporterait les lignes qui n'ont pas été choisies
  let plain = !doc.textBetween(from, a, '\n') && !doc.textBetween(z, to, '\n')
  doc.nodesBetween(from, to, (n) => {
    if (n.isText ? n.marks.some((m) => /link|comment/i.test(m.type.name)) : n.type.name !== 'hardBreak' && (n.isLeaf ? !n.isTextblock : !/^(paragraph|bulletList|orderedList|listItem)$/.test(n.type.name))) plain = false
    return true
  })
  return { from, to, plain, secret: spotsOf(doc).some((x) => x.from < to && x.to > from), text: doc.textBetween(a, z, '\n', (n) => (n.type.name === 'hardBreak' ? '\n' : '')) }
}
/** « Ranger le texte choisi en tableau » : à la même place. Rend faux s'il faut passer par la fenêtre */
export function turnChosen(editor: Editor): boolean {
  const c = chosen(editor)
  // réécrit en texte simple, il perdrait son flou, et la fenêtre le montrerait en clair
  if (c?.secret) { ctx.toast('Ce texte contient une donnée floutée. Retire son flou, range le texte en tableau, puis floute-la de nouveau.', 7000); return true }
  const r = c?.plain ? readAny(c.text) : null
  if (!c || !r) return false
  editor.view.dispatch(closeHistory(editor.state.tr))
  editor.chain().focus().insertContentAt({ from: c.from, to: c.to }, readHtml(r)).run()
  ctx.toast(`Tableau prêt : ${r.rows.length - 1} lignes.`, 8000, whileSame(editor, { label: 'Annuler', anywhere: true, keys: true, run: () => { editor.commands.undo() } }))
  return true
}
