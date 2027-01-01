/** Le fil et les projets : ce qui vit chez les autres est signalé, jamais changé. */
import type { App } from '../ui/app'
import { h } from '../ui/dom'
import { hits, type Motif, type Place } from '../thread/find'
import { linesOf } from './clues'
import { inSlices, nameOf, notesIn, projectOf } from './projets'

/** les endroits trouvés, et ce qui vit hors de portée : `aside` projet → endroits, `other` projet → adresse de l'homonyme */
export type Places = Place[] & { aside?: Map<string, number>; other?: Map<string, string>; /** des données floutées n'ont pas été regardées : il faut d'abord vérifier que c'est bien la personne */ veiled?: boolean }

/** les adresses écrites juste après ce nom dans un projet */
async function addressesOf(app: App, p: string, motif: Motif, alive: () => boolean): Promise<Set<string> | null> {
  const out = new Set<string>()
  const ok = await inSlices(notesIn(app, p), (n) => {
    for (const l of linesOf(n.doc)) for (const x of hits(motif, l.s)) for (const ip of l.s.slice(x.at + x.size, x.at + x.size + 24).match(/\d{1,3}(?:\.\d{1,3}){3}/) ?? []) out.add(ip)
  }, alive)
  return ok ? out : null
}
/** Compte ce qui est hors de portée, et décoche une autre machine du même nom (autre adresse) chez un projet lié. */
export async function strangers(app: App, home: string, motif: Motif, places: Place[], out: { p: string; k: () => number }[], alive: () => boolean): Promise<Pick<Places, 'aside' | 'other'> | null> {
  const aside = new Map<string, number>(), other = new Map<string, string>(), at = (x: Place) => projectOf(app.store.get(x.note)?.folder ?? '') ?? ''
  if (!(await inSlices(out, (o) => { const k = o.k(); if (k) aside.set(o.p, (aside.get(o.p) ?? 0) + k) }, alive))) return null
  const them = new Set([...aside.keys(), ...places.map(at)].filter((p) => p && p !== home))
  if (motif.kind === 'name' && them.size) {
    const mine = await addressesOf(app, home, motif, alive)
    if (!mine) return null
    for (const p of mine.size ? them : []) {
      const theirs = await addressesOf(app, p, motif, alive)
      if (!theirs) return null
      if (theirs.size && ![...theirs].some((ip) => mine.has(ip))) other.set(p, [...theirs][0])
    }
    for (const x of places) { const ip = other.get(at(x)); if (ip && !x.fixed) x.why = `Une autre machine : chez ${nameOf(at(x))}, c’est ${ip}.` }
  }
  return { aside, other }
}
const spots = (k: number) => `${k} endroit${k > 1 ? 's' : ''}`
/** en bas du fil : « existe aussi chez… », avec de quoi lier les deux projets */
export function asideRows({ aside, other }: Places, value: string, tie: (p: string) => void, readOnly: boolean): HTMLElement[] {
  return [...aside ?? []].map(([p, k]) => {
    if (!p) return h('div', { class: 'fil-aside' }, `Et ${spots(k)} dans des notes pas encore rangées dans un projet : le fil les laisse.`)
    const ip = other?.get(p)
    return h('div', { class: 'fil-aside' }, `${value} existe aussi chez ${nameOf(p)} (${spots(k)}${ip ? `, en ${ip}` : ''}). Ce projet n’est pas lié : le fil n’y touche pas.`,
      ...(readOnly ? [] : [h('br'), h('button', { type: 'button', class: 'btn small', textContent: `Lier ${nameOf(p)}`, onclick: () => tie(p) })]))
  })
}
/** hors projet, rien ne dit que deux dossiers parlent du même client */
const apart = (app: App, note: string, from: string) => { const a = app.store.get(from), b = app.store.get(note); return !!a && !!b && a.folder !== b.folder }
/** Sans projet, le fil cherche dans tout le carnet : une adresse, un nom de machine ou un prix vu dans un autre dossier est montré, mais décoché. */
export function doubtFolders(app: App, from: string, motif: Motif, places: Place[]) {
  if (motif.kind === 'code' || motif.kind === 'phone') return // ne désigne qu'une chose, où qu'elle soit
  for (const p of places) if (!p.fixed && apart(app, p.note, from)) p.why ||= OTHER_FOLDER
}
const OTHER_FOLDER = 'Dans un autre dossier : peut-être un autre client.'
/** en bas du fil : pourquoi c'est décoché, et comment ne plus avoir à le faire */
export function folderRow(places: Place[]): HTMLElement[] {
  const k = places.filter((p) => p.why.includes(OTHER_FOLDER)).length
  return k ? [h('div', { class: 'fil-aside' }, `${k > 1 ? `${k} endroits sont` : 'Un endroit est'} dans un autre dossier : coche ce qui doit changer. Le même client ? Fais un projet du dossier qui réunit ses notes, et le fil saura.`)] : []
}
/** à côté du titre d'une note : son projet lié, ou son dossier quand rien d'autre ne dit chez qui on est */
export function tieOf(app: App, note: string, home: string | null, from: string): HTMLElement[] {
  if (!home) return apart(app, note, from) ? [h('span', { class: 'fil-tie', textContent: ` · ${app.store.get(note)!.folder}` })] : []
  const p = projectOf(app.store.get(note)?.folder ?? '')
  return p && p !== home ? [h('span', { class: 'fil-tie', textContent: ` · ${nameOf(p)}, projet lié` })] : []
}
