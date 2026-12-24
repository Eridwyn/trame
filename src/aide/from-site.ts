/**
 * « Me guider dans Trame », depuis une fiche du site : l'adresse /app/#guide=<fiche> lance le guide. Si Trame est déjà
 * ouverte dans un autre onglet (le seul qui écrit), c'est lui qui guide. Même principe que le favori de capture.
 */
import type { App } from '../ui/app'
import { startGuide } from '../ui/lazy'

const CHANNEL = 'trame-aide'
const valid = (id: unknown): id is string => typeof id === 'string' && /^[a-z0-9-]{1,40}$/.test(id)

export function takeEarlyGuide(): string | null {
  const m = /^#guide=(.+)$/.exec(location.hash)
  if (!m) return null
  history.replaceState(null, '', location.pathname + location.search)
  return valid(m[1]) ? m[1] : null
}

/** Demande à l'onglet Trame déjà ouvert de guider. true = il s'en charge. */
export function guideInOpenTab(guide: string): Promise<boolean> {
  if (typeof BroadcastChannel === 'undefined') return Promise.resolve(false)
  const ch = new BroadcastChannel(CHANNEL), id = Math.random().toString(36).slice(2)
  return new Promise((res) => {
    const t = setTimeout(() => { ch.close(); res(false) }, 600)
    ch.onmessage = (e) => { if (e.data?.type === 'ack' && e.data.id === id) { clearTimeout(t); ch.close(); res(true) } }
    ch.postMessage({ type: 'guide', id, guide })
  })
}

export function showGuideElsewhere() {
  document.body.innerHTML = '<div class="fatal"><h2>Le guide t’attend dans ton autre onglet</h2><p>Trame y est déjà ouverte : va dans cet onglet, le bon bouton est éclairé. Tu peux fermer celui-ci.</p></div>'
}

let watching = false
/** `answer` : cet onglet est celui qui écrit, il prend aussi les demandes des autres. */
export function watchGuides(app: App, early: string | null, answer: boolean) {
  const go = async (id: string) => {
    while (document.getElementById('lockScreen')) await new Promise((r) => setTimeout(r, 500))
    void startGuide(app, id)
  }
  if (early) void go(early)
  if (answer && typeof BroadcastChannel !== 'undefined') {
    const ch = new BroadcastChannel(CHANNEL)
    ch.onmessage = (e) => {
      if (e.data?.type !== 'guide' || !valid(e.data.guide)) return
      ch.postMessage({ type: 'ack', id: e.data.id })
      window.focus()
      void go(e.data.guide)
    }
  }
  if (watching) return
  watching = true
  addEventListener('hashchange', () => { const id = takeEarlyGuide(); if (id) void go(id) })
}
