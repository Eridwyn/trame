/**
 * Modules activables : chaque outil de Trame peut être coupé, seul ou par profil.
 * Le choix est rangé dans le coffre (meta « modules »), donc chiffré et synchronisé.
 * Couper un module masque ses boutons et ses raccourcis ; le contenu déjà présent
 * dans les notes (dessins, PDF, vidéos…) reste toujours affiché.
 */
import * as db from '../store/db'

export type ModuleId = 'reseau' | 'dessin' | 'pdf' | 'video' | 'commandes' | 'web' | 'ia' | 'tableau' | 'graphe'

export interface ModuleInfo { id: ModuleId; icon: string; name: string; desc: string }

export const MODULES: ModuleInfo[] = [
  { id: 'reseau', icon: '🧰', name: 'Outils réseau', desc: 'Calcul IP et découpage, VLSM, ports, OSI, masques CIDR (Alt+O).' },
  { id: 'commandes', icon: '🧩', name: 'Commandes à variables', desc: 'Tes modèles de commandes ou de configs avec des {variables} à remplir (Alt+M).' },
  { id: 'dessin', icon: '✏️', name: 'Dessins et schémas', desc: 'Dessin, schémas réseau avec interfaces, annotation des images (Alt+D).' },
  { id: 'pdf', icon: '📄', name: 'PDF et pièces jointes', desc: 'Insérer un PDF (pages, texte) ou joindre un fichier.' },
  { id: 'web', icon: '📥', name: 'Capture web et documents', desc: 'Page web (par adresse ou favori « Envoyer à Trame »), Word et PDF transformés en notes modifiables.' },
  { id: 'ia', icon: '✨', name: 'Assistant IA', desc: 'Rédiger, résumer, schémas, tutos depuis tes captures, questions à tes notes, avec ta propre clé (Claude, OpenAI) ou Ollama en local (Alt+I).' },
  { id: 'video', icon: '🎬', name: 'Vidéos YouTube', desc: 'Insérer une vidéo YouTube dans une note.' },
  { id: 'tableau', icon: '🏠', name: 'Tableau de bord', desc: 'Page d’accueil à widgets (reprendre, épinglées, tâches, note du jour, calcul IP…), à ton goût. Clic sur « Trame » en haut à gauche pour y revenir.' },
  { id: 'graphe', icon: '🕸', name: 'Graphe des liens', desc: 'Tes notes et leurs liens [[ ]] en carte, avec les équipements de tes schémas (Alt+G).' },
]

export interface Profile { id: string; name: string; desc: string; on: ModuleId[] }

export const PROFILES: Profile[] = [
  { id: 'tssr', name: 'Technicien réseau (TSSR)', desc: 'Tous les outils.', on: MODULES.map((m) => m.id) },
  { id: 'cours', name: 'Prise de notes de cours', desc: 'Dessins, PDF, capture web, vidéos, IA, tableau de bord et graphe, sans les outils réseau.', on: ['dessin', 'pdf', 'web', 'video', 'ia', 'tableau', 'graphe'] },
  { id: 'simple', name: 'Notes simples', desc: 'Texte, tableaux, images et liens, avec le tableau de bord.', on: ['tableau'] },
]

/** Ce qui est rangé dans le coffre. `t` = date du choix (le plus récent gagne à la synchro). */
export interface ModuleState { profile: string; on: ModuleId[]; t: number; /** modules qui existaient au moment du choix */ known?: ModuleId[] }

/** Modules ajoutés après la toute première version des modules (celle-ci n'enregistrait pas `known`). */
const FIRST_MODULES: ModuleId[] = ['reseau', 'commandes', 'dessin', 'pdf', 'video']

/**
 * Un choix enregistré avant l'arrivée d'un nouveau module ne doit pas le cacher :
 * - profil tout prêt → la liste ACTUELLE du profil ;
 * - choix personnalisé → ce qui était coché, plus les modules apparus depuis (activés par défaut).
 */
export function resolve(s: ModuleState): ModuleId[] {
  const ids = MODULES.map((m) => m.id)
  const preset = PROFILES.find((p) => p.id === s.profile)
  if (preset) return preset.on
  const known = s.known ?? FIRST_MODULES
  return ids.filter((id) => s.on.includes(id) || !known.includes(id))
}

export const KEY = 'modules'
const DEFAULT: ModuleState = { profile: 'tssr', on: PROFILES[0].on, t: 0 }

let state: ModuleState = DEFAULT
const listeners = new Set<() => void>()

export const current = () => state
export const isOn = (id: ModuleId) => state.on.includes(id)
export function onModules(f: () => void) { listeners.add(f); return () => listeners.delete(f) }

export async function loadModules() {
  const s = await db.get<ModuleState>('meta', KEY)
  state = s && Array.isArray(s.on) ? { ...s, on: resolve(s) } : DEFAULT
  listeners.forEach((f) => f())
}

export async function saveModules(on: ModuleId[]) {
  state = { profile: profileOf(on), on: [...on], t: Date.now(), known: MODULES.map((m) => m.id) }
  listeners.forEach((f) => f())
  await db.put('meta', state, KEY)
}

/** Le profil qui correspond exactement à une liste de modules, ou « perso ». */
export function profileOf(on: ModuleId[]): string {
  const k = [...on].sort().join()
  return PROFILES.find((p) => [...p.on].sort().join() === k)?.id ?? 'perso'
}

/** Synchro : le choix le plus récent l'emporte. */
export function mergeModules(mine: ModuleState | undefined, theirs: ModuleState): ModuleState {
  return !mine || (theirs.t ?? 0) > (mine.t ?? 0) ? theirs : mine
}
