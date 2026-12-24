/**
 * Fonctions chargées au premier usage (audit 0.3.0, M9) : modèles et rangement par l'IA ne pèsent plus sur le
 * démarrage. Mêmes noms et mêmes paramètres que les originaux : les appelants n'ont changé que leur import.
 */
import type { App } from './app'
import { toast } from './dom'
import { isTemplateFolder } from '../templates/templates'
import { undoAvailable } from '../ai/organize-undo'

type Organize = typeof import('../ai/organize')
let organize: Organize | null = null
const loadOrganize = async () => (organize ??= await import('../ai/organize'))

export async function openOrganize(...a: Parameters<Organize['openOrganize']>) { return (await loadOrganize()).openOrganize(...a) }
export async function undoOrganize(...a: Parameters<Organize['undoOrganize']>) { return (await loadOrganize()).undoOrganize(...a) }
/** audit 0.3.8 bis : rangement gardé ici (lu au démarrage, organize-undo.ts) ou fait depuis que le module est chargé. */
export const canUndoOrganize = () => undoAvailable() || !!organize?.canUndoOrganize()

type TemplatesUi = typeof import('../templates/ui')
const templatesUi = () => import('../templates/ui')
export async function openTemplatePicker(...a: Parameters<TemplatesUi['openTemplatePicker']>) { return (await templatesUi()).openTemplatePicker(...a) }
export async function saveAsTemplate(...a: Parameters<TemplatesUi['saveAsTemplate']>) { return (await templatesUi()).saveAsTemplate(...a) }

/** Bandeau d'un modèle ouvert : vidé tout de suite pour une note ordinaire, dessiné (module chargé) pour un modèle. */
export function renderTemplateBar(app: App, bar: HTMLElement) {
  const n = app.current
  if (!n || n.trashed || !isTemplateFolder(n.folder)) { bar.replaceChildren(); bar.hidden = true; return }
  void templatesUi().then((m) => m.renderTemplateBar(app, bar))
}

/** audit 0.3.8 : panneau IA (≈ 34 ko : panneau, repères, recherche, consignes) chargé à la première ouverture. */
type AIPanel = typeof import('../ai/panel')
let aiPanel: AIPanel | null = null
const loadAI = async () => (aiPanel ??= await import('../ai/panel'))
export function openAI(...a: Parameters<AIPanel['openAI']>) { void loadAI().then((m) => m.openAI(...a)) }
/** Jamais ouvert : rien à fermer. */
export function closeAI() { aiPanel?.closeAI() }

/** 0.3.14 : l'aide (60 fiches et le guide pas à pas), chargée à la première ouverture. */
const helpFailed = (e: unknown) => toast('Aide indisponible : ' + (e instanceof Error ? e.message : String(e)))
export async function openHelp(...a: Parameters<typeof import('../aide/panel')['openHelp']>) { try { (await import('../aide/panel')).openHelp(...a) } catch (e) { helpFailed(e) } }
export async function startGuide(...a: Parameters<typeof import('../aide/guide')['startGuide']>) { try { await import('../aide/panel'); (await import('../aide/guide')).startGuide(...a) } catch (e) { helpFailed(e) } }
/** Fiches trouvées par la palette (Ctrl+K) : rien tant que l'aide n'est pas chargée, puis `ready` est appelé. */
let topicsFor: ((q: string) => { id: string; title: string }[]) | null = null
export function helpTopics(q: string, ready: () => void) {
  if (topicsFor) return topicsFor(q)
  void Promise.all([import('../aide/search'), import('../aide/topics')])
    .then(([s, t]) => { topicsFor = (x) => s.findTopics(t.TOPICS, x); ready() }, () => { /* hors ligne sans l'aide en cache : la palette garde les notes */ })
  return []
}
