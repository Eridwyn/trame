/**
 * Ouvrir un paquet .trame venu de l'extérieur :
 * - Trame.exe : double-clic sur le fichier, « Ouvrir avec », ou glissé sur l'icône (le chemin arrive par l'exe) ;
 * - partout : fichier glissé sur la fenêtre de Trame.
 * Les fichiers arrivés avant l'ouverture du coffre attendent qu'il soit ouvert.
 */
import type { App } from '../ui/app'
import { isDesktop } from '../platform/desktop'
import { isPackage } from './package'
import { importPackage } from './ui'
import { toast } from '../ui/dom'

const isTrameName = (name: string) => /\.trame$/i.test(name)

/** Une file : un seul import à la fois (chacun demande son mot de passe). */
function queue(app: App, ready: Promise<unknown>) {
  const ok = ready.then(() => true, () => false)
  let chain: Promise<void> = Promise.resolve()
  return (file: File) => {
    chain = chain.then(async () => {
      if (!(await ok)) return // Trame n'a pas démarré : l'erreur est déjà affichée
      if (app.readOnly) { toast('Trame est déjà ouverte dans un autre onglet : ouvre le partage là-bas'); return }
      await importPackage(app, file)
    }).catch((e) => { console.error('Trame : ouverture du partage', e); toast('Ce partage n’a pas pu être ouvert') })
  }
}

/** À brancher dès le chargement de la page (avant le coffre), pour qu'un fichier glissé ne remplace pas Trame. */
export function wireFileOpening(app: App, ready: Promise<unknown>) {
  const open = queue(app, ready)
  const hasFiles = (e: DragEvent) => !!e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files')

  // Un .trame glissé n'importe où (même sur une note) : c'est un partage à ouvrir, pas un fichier à joindre.
  addEventListener('drop', (e) => {
    const files = Array.from(e.dataTransfer?.files ?? []).filter((f) => isTrameName(f.name))
    if (!files.length) return
    e.preventDefault(); e.stopPropagation()
    files.forEach(open)
  }, true)
  // Ailleurs, un fichier lâché hors d'une zone prévue ne doit pas faire quitter Trame (le navigateur l'afficherait).
  addEventListener('dragover', (e) => {
    if (e.defaultPrevented || !hasFiles(e)) return
    e.preventDefault(); e.dataTransfer!.dropEffect = 'copy'
  })
  addEventListener('drop', (e) => {
    if (e.defaultPrevented || !hasFiles(e)) return
    e.preventDefault()
    const f = e.dataTransfer!.files[0]
    if (!f) return
    // un paquet renommé : on le reconnaît à son contenu
    void f.arrayBuffer().then((b) => {
      if (isPackage(b)) open(f)
      else toast('Pour importer ce fichier : ⇪ Importer, ou dépose-le dans une note')
    })
  })

  if (isDesktop()) void wireDesktop(open)
}

async function wireDesktop(open: (f: File) => void) {
  const { invoke } = await import('@tauri-apps/api/core')
  const { listen } = await import('@tauri-apps/api/event')
  const take = async () => {
    const paths = await invoke<string[]>('fichiers_a_ouvrir')
    for (const p of paths) {
      try {
        const bytes = await invoke<ArrayBuffer>('fichier_ouvert_lire', { chemin: p })
        open(new File([bytes], p.split(/[\\/]/).pop() || 'partage.trame'))
      } catch (e) { toast(String(e)) }
    }
  }
  // déjà ouverte : Windows passe le fichier à l'exe, qui prévient la page
  await listen('trame-fichiers', () => void take())
  await take()
}
