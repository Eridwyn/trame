/** Ouvrir, montrer et fermer les fenêtres de note : par Trame.exe, ou par le navigateur dans les essais e2e. */
import { isDesktop } from './desktop'

export interface WindowHost {
  open(note: string, w: number, h: number): Promise<unknown>
  /** met la fenêtre devant ; faux si elle n'existe pas */
  front(note: string): Promise<boolean>
  close(note: string): Promise<void>
  list(): Promise<string[]>
  onClosed(f: (note: string) => void): void
  /** met la fenêtre principale devant ; vrai si elle était cachée */
  main(): Promise<boolean>
}

const invoke = async <T>(cmd: string, args?: Record<string, unknown>) => (await import('@tauri-apps/api/core')).invoke<T>(cmd, args)

const native: WindowHost = {
  open: (note, largeur, hauteur) => invoke('fenetre_ouvrir', { note, largeur, hauteur }),
  front: (note) => invoke<boolean>('fenetre_devant', { note }),
  close: (note) => invoke<void>('fenetre_fermer', { note }),
  list: () => invoke<string[]>('fenetres_ouvertes'),
  onClosed: (f) => void import('@tauri-apps/api/event').then(({ listen }) => listen<string>('trame-fenetre-fermee', (e) => f(e.payload))),
  main: () => invoke<boolean>('fenetre_principale'),
}

/** Essais e2e : de vraies fenêtres du navigateur, retrouvées par leur nom après un rechargement (verrouillage). */
function browser(): WindowHost {
  const KEY = 'e2e-fenetres'
  const wins = new Map<string, Window>()
  const cbs: ((n: string) => void)[] = []
  const save = () => sessionStorage.setItem(KEY, JSON.stringify([...wins.keys()]))
  for (const n of JSON.parse(sessionStorage.getItem(KEY) || '[]') as string[]) {
    const w = window.open('', 'note-' + n)
    if (w && w.location.href !== 'about:blank') wins.set(n, w); else w?.close()
  }
  const gone = (n: string) => { wins.delete(n); save(); cbs.forEach((f) => f(n)) }
  setInterval(() => { for (const [n, w] of wins) if (w.closed) gone(n) }, 100)
  return {
    async open(n, w, h) {
      const x = window.open(`${location.pathname}?note=${n}`, 'note-' + n, `popup,width=${w},height=${h}`)
      if (!x) throw new Error('refusée par le navigateur')
      wins.set(n, x); save()
    },
    async front(n) { const w = wins.get(n); w?.focus(); return !!w && !w.closed },
    async close(n) { wins.get(n)?.close(); gone(n) },
    async list() { return [...wins].filter(([, w]) => !w.closed).map(([n]) => n) },
    onClosed(f) { cbs.push(f) },
    async main() { (window.opener as Window | null)?.focus(); return false },
  }
}

let host: WindowHost | null = null
export const windowHost = (): WindowHost => (host ??= import.meta.env.VITE_E2E === '1' && !isDesktop() ? browser() : native)

/** Cache la fenêtre principale (elle continue d'enregistrer pour les notes ouvertes à part). */
export async function hideMain() {
  if (isDesktop()) await (await import('@tauri-apps/api/window')).getCurrentWindow().hide()
}

/** Ferme la fenêtre où l'on est (une fenêtre de note), sans repasser par la demande de fermeture. */
export async function closeSelf() {
  if (isDesktop()) await (await import('@tauri-apps/api/window')).getCurrentWindow().destroy()
  else window.close()
}

/** Croix d'une fenêtre de note : elle ne se ferme que si `ok` rend vrai (tout est enregistré). */
export async function onSoloClose(ok: () => Promise<boolean>) {
  if (!isDesktop()) return
  await (await import('@tauri-apps/api/window')).getCurrentWindow().onCloseRequested(async (e) => { if (!(await ok())) e.preventDefault() })
}
