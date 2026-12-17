/**
 * Commandes à variables : un modèle est un texte avec des {variables}.
 *   {ip}                   → champ libre
 *   {masque=255.255.255.0} → champ avec valeur par défaut
 *   {proto=tcp|udp}        → liste de choix (la première est la valeur par défaut)
 * Une même variable peut apparaître plusieurs fois : on la remplit une seule fois.
 * Pour écrire une accolade telle quelle : {{ et }}.
 */
import * as db from '../store/db'
import { uid } from '../model'

export interface Template {
  id: string; name: string; body: string; updated: number; deleted?: boolean
  /** note d'où la commande a été tirée (bloc de code) */
  noteId?: string
}
export interface TemplateStore { list: Template[] }
export interface Variable { name: string; def: string; choices: string[] | null }

export const KEY = 'templates'
const VAR_RE = /\{\{|\}\}|\{([A-Za-zÀ-ÿ_][\wÀ-ÿ .-]*?)(?:=([^{}]*))?\}/g

export function parseVars(body: string): Variable[] {
  const out = new Map<string, Variable>()
  for (const m of body.matchAll(VAR_RE)) {
    if (!m[1]) continue
    const name = m[1].trim()
    const raw = m[2]
    const choices = raw?.includes('|') ? raw.split('|').map((s) => s.trim()) : null
    const v = out.get(name)
    if (!v) out.set(name, { name, def: choices ? choices[0] : (raw ?? '').trim(), choices })
    else if (!v.choices && choices) { v.choices = choices; v.def ||= choices[0] }
    else if (!v.def && raw && !choices) v.def = raw.trim()
  }
  return [...out.values()]
}

/** Remplace les variables ; une variable laissée vide reste visible sous la forme <nom>. */
export function fill(body: string, values: Record<string, string>): string {
  return body.replace(VAR_RE, (all, name?: string) => {
    if (all === '{{') return '{'
    if (all === '}}') return '}'
    const v = values[name!.trim()]
    return v === undefined || v === '' ? `<${name!.trim()}>` : v
  })
}

/** Synchro : fusion modèle par modèle, la modification la plus récente l'emporte (suppressions comprises). */
export function mergeTemplates(mine: TemplateStore | undefined, theirs: TemplateStore): TemplateStore {
  const m = new Map<string, Template>()
  for (const t of [...(mine?.list ?? []), ...(theirs?.list ?? [])]) {
    const o = m.get(t.id)
    if (!o || t.updated > o.updated) m.set(t.id, t)
  }
  return { list: [...m.values()] }
}

export const EXAMPLES: Omit<Template, 'id' | 'updated'>[] = [
  { name: 'Cisco : VLAN + port en accès', body: 'vlan {vlan}\n name {nom}\n!\ninterface {interface=GigabitEthernet0/1}\n description {nom}\n switchport mode access\n switchport access vlan {vlan}\n no shutdown' },
  { name: 'Cisco : passerelle de VLAN (SVI)', body: 'interface vlan {vlan}\n ip address {ip} {masque=255.255.255.0}\n no shutdown' },
  { name: 'Windows : IP fixe', body: 'netsh interface ipv4 set address name="{carte=Ethernet}" static {ip} {masque=255.255.255.0} {passerelle}\nnetsh interface ipv4 set dnsservers name="{carte}" static {dns} primary' },
  { name: 'Linux : tester un port', body: 'nc -zv {hôte} {port=22}' },
]

let cache: TemplateStore | null = null

export async function loadTemplates(): Promise<TemplateStore> {
  if (cache) return cache
  let s = await db.get<TemplateStore>('meta', KEY)
  if (!s) {
    // premier usage : quelques exemples, modifiables et supprimables
    const t = Date.now()
    s = { list: EXAMPLES.map((e, i) => ({ ...e, id: uid() + i, updated: t })) }
    await db.put('meta', s, KEY)
  }
  cache = s
  return s
}
/** À appeler quand la synchro a apporté une nouvelle liste. */
export function forgetTemplates() { cache = null }

export async function saveTemplate(t: Template) {
  // relu dans la base : la synchro a pu y ranger une liste plus récente (modèle venu d'un autre appareil)
  // avant que l'écran ne soit rafraîchi ; repartir de la liste en mémoire l'effacerait
  const stored = await db.get<TemplateStore>('meta', KEY)
  const s = stored ? (cache ? mergeTemplates(stored, cache) : stored) : await loadTemplates()
  cache = { list: [...s.list.filter((x) => x.id !== t.id), { ...t, updated: Math.max(Date.now(), t.updated + 1) }] }
  await db.put('meta', cache, KEY)
}

/** Suppression = marque datée (pour que la synchro la propage au lieu de faire revenir le modèle). */
export async function deleteTemplate(id: string) {
  const s = await loadTemplates()
  const t = s.list.find((x) => x.id === id)
  if (t) await saveTemplate({ id: t.id, name: t.name, body: '', updated: t.updated, deleted: true })
}

export const visible = (s: TemplateStore) => s.list.filter((t) => !t.deleted).sort((a, b) => a.name.localeCompare(b.name, 'fr'))
export const newTemplate = (name = '', body = ''): Template => ({ id: uid(), name, body, updated: 0 })

/** Commandes favorites (identifiants seulement, propres à cet appareil). */
export function loadFavs(): Set<string> {
  try { const v = JSON.parse(localStorage.getItem('trame-cmd-fav') || '[]'); return new Set(Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []) } catch { return new Set() }
}
export function saveFavs(f: Set<string>) { try { localStorage.setItem('trame-cmd-fav', JSON.stringify([...f])) } catch { /* plein */ } }
