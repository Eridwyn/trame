/**
 * Le fil dans les schémas : les valeurs écrites dans les données d'un dessin (fiches, routes, zones, textes), et de
 * quoi les changer. Ce qui est flouté, caché par une zone floutée ou rangé sur un calque masqué n'est jamais rendu.
 */
import { coverer, hasBlur, isBlurred, isMask, masked, partsOf, secretsOf, type Part } from './blur'
import { endLabel, stampLabel } from './label'
import { isConn, isStamp, shownIn, type Iface, type InkDoc, type InkEl } from './types'

export interface Slot {
  /** où c'est rangé : rang de l'élément, puis ses champs (« 3.ifs.0.ip ») ; plusieurs : la même passerelle dans plusieurs fiches */
  keys: string[]
  value: string
  /** écrit devant et derrière quand on montre la valeur */
  lead: string
  tail: string
  /** l'équipement à qui est cette valeur ; '' : elle ne fait que le citer (passerelle, DNS, route), ou ce n'est pas une fiche */
  who: string
}
/** un changement : `block` est la valeur entière d'avant, `text` remplace ses caractères de `at` à `at + size` */
export interface InkEdit { keys: string[]; block: string; at: number; size: number; text: string }
export interface Rewritten { src: string; /** rang, dans la liste demandée, de ce qui a été changé */ done: number[] }

type Bag = Record<string, unknown>
const reach = (doc: InkDoc, key: string): [Bag, string] | null => {
  const path = key.split('.'), last = path.pop()!
  let o: unknown = doc.els
  for (const k of path) { o = (o as Bag | undefined)?.[k]; if (!o || typeof o !== 'object') return null }
  return [o as Bag, last]
}
const nameOf = (e: InkEl) => String(e.p?.name || '').trim()
const list = (L: string[]) => (L.length < 3 ? L.join(' et ') : `${L.slice(0, 2).join(', ')} et ${L.length - 2} autre${L.length > 3 ? 's' : ''}`)

/** `seen` : ce que l'image du dessin montre vraiment, pour ne rien dire de ce qu'une zone floutée recouvre */
export function slotsOf(doc: InkDoc, seen = ''): Slot[] {
  const out: Slot[] = [], shared = new Map<string, { s: Slot; of: string[]; what: string }>(), shown = shownIn(doc), covered = doc.els.some(isMask)
  if (hasBlur(doc)) masked(doc) // pose `_und` sur les équipements recouverts
  const cover = coverer(secretsOf(doc)), secret = (v: string) => cover(v) !== v || (covered && !v.split('\n').some((l) => l.trim() && seen.includes(l.trim())))
  const add = (keys: string[], value: unknown, lead: string, who = '', tail = '') => { if (typeof value === 'string' && value.trim() && !secret(value)) out.push({ keys, value, lead, tail, who }) }
  doc.els.forEach((e, i) => {
    if (!shown(e) || e._und || (isBlurred(e) && !isStamp(e))) return
    if (isStamp(e)) {
      const hid = partsOf(e), open = (k: Part) => !hid.includes(k), me = open('name') ? nameOf(e) : '', p = e.p, F = e.ifs || [], lead = me ? me + ' · ' : ''
      /** la même passerelle dans douze fiches : une seule ligne à cocher */
      const cite = (key: string, value: string | undefined, what: string) => {
        if (!value?.trim() || secret(value)) return
        const k = what + '\n' + value, had = shared.get(k)
        if (had) { had.s.keys.push(key); if (me) had.of.push(me); return }
        const s: Slot = { keys: [key], value, lead: '', tail: '', who: '' }
        shared.set(k, { s, of: me ? [me] : [], what }); out.push(s)
      }
      if (open('name')) add([`${i}.p.name`], p?.name, '', me)
      if (open('data')) {
        F.forEach((f, j) => {
          const at = F.filter((x) => x.ip).length > 1 && f.name ? f.name + ' ' : ''
          add([`${i}.ifs.${j}.ip`], f.ip, lead + at, me, f.mask ? (f.mask.startsWith('/') ? f.mask : ' ' + f.mask) : '')
          add([`${i}.ifs.${j}.vip`], f.vip, lead + 'adresse de secours ')
          add([`${i}.ifs.${j}.mac`], f.mac, lead + 'MAC ', me)
          add([`${i}.ifs.${j}.desc`], f.desc, lead)
          cite(`${i}.ifs.${j}.dns`, f.dns, 'DNS')
        })
        cite(`${i}.p.gw`, p?.gw, 'Passerelle')
        e.routes?.forEach((r, j) => { add([`${i}.routes.${j}.net`], r.net, lead + 'route vers '); add([`${i}.routes.${j}.via`], r.via, `${lead}route vers ${secret(r.net) ? '…' : r.net} par `) })
        add([`${i}.p.os`], p?.os, lead); add([`${i}.p.role`], p?.role, lead)
      }
      if (open('note')) add([`${i}.p.note`], p?.note, lead)
      if (!p && !F.length) add([`${i}.lb`], e.lb, '')
    } else if (isConn(e)) {
      add([`${i}.lm`], e.lm, 'Câble · ')
      // le bout d'un câble rattaché à un port répète ce port : il suivra
      for (const n of [1, 2] as const) if (!e[`i${n}`]) add([`${i}.l${n}`], e[`l${n}`], 'Câble · ')
    } else { add([`${i}.lb`], e.lb, e.zn !== undefined || e.ns ? 'Zone · ' : ''); add([`${i}.s`], e.s, '') }
  })
  for (const { s, of, what } of shared.values()) s.lead = (of.length ? `${what} de ${list(of)} : ` : `${what} : `)
  return out
}

const swapIn = (s: string, pairs: [string, string][]) => pairs.reduce((t, [a, b]) => t.replace(new RegExp(`(?<![\\p{L}\\p{N}.])${a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}]|\\.\\d)`, 'gu'), () => b), s)
/** Change les valeurs sur place, avec les étiquettes qui les répètent. Ce qui n'est plus tel qu'on l'a montré n'est pas touché. */
export function rewrite(doc: InkDoc, edits: InkEdit[]): { done: number[] } {
  const done: number[] = [], pairs = new Map<InkEl, [string, string][]>()
  const label = (e: InkEl) => stampLabel(e.p || {}, e.ifs || [], e.pv || ['name', 'ip'])
  const own = new Map(doc.els.filter(isStamp).map((e) => [e, { same: (e.lb || '') === label(e), ends: new Map((e.ifs || []).map((f) => [f.id, endLabel(f)])) }]))
  // plusieurs valeurs d'un même champ : de la dernière à la première
  const fields = new Map<string, number[]>()
  edits.forEach((x, i) => { const k = x.keys.join(); fields.set(k, [...(fields.get(k) ?? []), i]) })
  for (const L of fields.values()) {
    L.sort((a, b) => edits[b].at - edits[a].at)
    const { keys, block } = edits[L[0]], now = L.reduce((t, i) => t.slice(0, edits[i].at) + edits[i].text + t.slice(edits[i].at + edits[i].size), block)
    const spots = keys.map((k) => reach(doc, k))
    if (!keys.length || spots.some((s) => !s || s[0][s[1]] !== block)) continue
    spots.forEach((s, n) => {
      s![0][s![1]] = now
      const e = doc.els[Number(keys[n].split('.')[0])]
      pairs.set(e, [...(pairs.get(e) ?? []), ...L.map((i): [string, string] => [block.slice(edits[i].at, edits[i].at + edits[i].size), edits[i].text])])
    })
    done.push(...L)
  }
  for (const [e, L] of pairs) {
    const was = own.get(e)
    if (!was) continue
    // une étiquette d'un ancien dessin, écrite à la main, garde sa forme : seule la valeur y change
    const lb = was.same ? label(e) : swapIn(e.lb || '', L)
    if (e.p || e.ifs) { if (lb) e.lb = lb; else delete e.lb }
    for (const c of doc.els) if (isConn(c)) for (const n of [1, 2] as const) {
      const f: Iface | undefined = c[`a${n}`] === e.id ? e.ifs?.find((q) => q.id === c[`i${n}`]) : undefined, l = c[`l${n}`]
      if (f && l) c[`l${n}`] = l === was.ends.get(f.id) ? endLabel(f) : swapIn(l, L)
    }
  }
  return { done }
}

export interface Renumbered { old: string; now: string; who: string; name: boolean; mask?: string }
/** Ce qui a changé d'adresse ou de nom entre deux états d'un schéma (le même équipement, la même carte). */
export function renumbered(a: InkDoc, b: InkDoc, seenA = '', seenB = ''): Renumbered[] {
  const out: Renumbered[] = [], before = new Map(a.els.filter((e) => isStamp(e) && e.id).map((e) => [e.id, e]))
  const open = (d: InkDoc, seen: string) => new Set(slotsOf(d, seen).map((s) => s.value)), A = open(a, seenA), B = open(b, seenB)
  for (const e of b.els) {
    const o = isStamp(e) && before.get(e.id)
    if (!o) continue
    const who = nameOf(e), push = (x: string | undefined, y: string | undefined, name: boolean, mask?: string) => { const s = x?.trim(), t = y?.trim(); if (s && t && s !== t && A.has(x!) && B.has(y!)) out.push({ old: s, now: t, who, name, ...(mask ? { mask } : {}) }) }
    push(o.p?.name, e.p?.name, true)
    for (const f of e.ifs || []) { const g = o.ifs?.find((q) => q.id === f.id); push(g?.ip, f.ip, false, g?.mask); push(g?.vip, f.vip, false, g?.mask) }
    // refait au clavier : les cartes ont d'autres identifiants, mais s'il n'y en a qu'une, c'est elle
    if (e.ifs?.length === 1 && o.ifs?.length === 1 && e.ifs[0].id !== o.ifs[0].id) push(o.ifs[0].ip, e.ifs[0].ip, false, o.ifs[0].mask)
  }
  return out
}
