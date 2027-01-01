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
export function tieOf(app: App, note: string, home: string | null): HTMLElement[] {
  const p = projectOf(app.store.get(note)?.folder ?? '')
  return p && p !== home ? [h('span', { class: 'fil-tie', textContent: ` · ${nameOf(p)}, projet lié` })] : []
}
