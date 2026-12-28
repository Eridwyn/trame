/**
 * Fournisseurs d'IA : chacun branche le sien (Claude, OpenAI, Ollama en local).
 * La clé est rangée dans le coffre (chiffrée, synchronisée avec le reste) et part directement
 * de Trame vers le fournisseur : aucun serveur intermédiaire.
 */
import * as db from '../store/db'
import { isDesktop } from '../platform/desktop'
import { lines, sse, openAIDelta, ollamaDelta, isWhole, wholeText, StreamError } from './stream'

export type ProviderId = 'claude' | 'claudecode' | 'openai' | 'ollama'
export interface AiConfig { provider: ProviderId; key: { claude?: string; openai?: string }; model: { claude?: string; claudecode?: string; openai?: string; ollama?: string }; ollamaUrl?: string; t: number }

export const ALL_PROVIDERS: { id: ProviderId; name: string; models: string[]; hint: string; desktop?: boolean }[] = [
  { id: 'claudecode', name: 'Claude Code (mon abonnement)', models: ['opus', 'sonnet', 'haiku'], hint: 'Utilise ton abonnement claude.ai, sans clé API : Trame.exe lance Claude Code, déjà installé et connecté sur ce PC (tape « claude » une fois dans un terminal pour te connecter). Modèle vide = celui de Claude Code.', desktop: true },
  { id: 'claude', name: 'Claude (Anthropic)', models: ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'], hint: 'Clé API à créer sur console.anthropic.com (« API Keys »). Payée à l’usage, séparée d’un abonnement claude.ai.' },
  { id: 'openai', name: 'OpenAI (ChatGPT)', models: [], hint: 'Clé API à créer sur platform.openai.com (« API keys »). Payée à l’usage, séparée d’un abonnement ChatGPT.' },
  { id: 'ollama', name: 'Ollama (sur ton PC, gratuit)', models: [], hint: 'Ollama doit tourner sur ton PC et accepter Trame : variable d’environnement OLLAMA_ORIGINS=* (puis relancer Ollama). Rien ne sort de ton PC.' },
]

/** Claude Code (abonnement) seulement dans Trame.exe : un navigateur ne peut pas lancer de programme. */
export const providers = () => ALL_PROVIDERS.filter((p) => !p.desktop || isDesktop())

export const KEY = 'ai'
let cfg: AiConfig | null = null

export async function loadConfig(): Promise<AiConfig> {
  cfg = (await db.get<AiConfig>('meta', KEY).catch(() => undefined)) ?? { provider: isDesktop() ? 'claudecode' : 'claude', key: {}, model: {}, t: 0 }
  return cfg
}
export async function saveConfig(c: AiConfig) { cfg = { ...c, t: Date.now() }; await db.put('meta', cfg, KEY) }
export const config = () => cfg

export function modelOf(c: AiConfig): string {
  if (c.provider === 'claude') return c.model.claude || 'claude-opus-5-5'
  if (c.provider === 'openai') return c.model.openai || 'gpt-5'
  if (c.provider === 'claudecode') return c.model.claudecode || ''
  return c.model.ollama || ''
}
/**
 * Nom lisible d'un modèle (audit 0.3.8 v4, interface M7) : « claude-opus-5-5 » → « Claude Opus 5.5 », « opus » (Claude
 * Code) → « Claude Opus », « claude-3-5-sonnet-20241022 » → « Claude 3.5 Sonnet ». Les autres (gpt-5, llama3…) restent tels quels.
 */
export function modelLabel(id: string): string {
  const m = id.trim()
  if (/^(opus|sonnet|haiku|fable)$/i.test(m)) return 'Claude ' + m[0].toUpperCase() + m.slice(1).toLowerCase()
  if (!/^claude-[a-z0-9-]+$/i.test(m)) return m
  const parts = m.split('-').filter((x) => !/^\d{8}$/.test(x) && x.toLowerCase() !== 'latest')
  const out: string[] = []
  for (const x of parts) {
    const prev = out[out.length - 1]
    if (/^\d+$/.test(x) && prev && /^\d+(\.\d+)*$/.test(prev)) out[out.length - 1] = prev + '.' + x
    else out.push(/^\d+$/.test(x) ? x : x[0].toUpperCase() + x.slice(1).toLowerCase())
  }
  return out.join(' ')
}
export const ollamaBase = (c: AiConfig) => (c.ollamaUrl || 'http://localhost:11434').replace(/\/+$/, '')

/** prêt à servir ? sinon la raison, à afficher */
export function missing(c: AiConfig): string | null {
  if (c.provider === 'claude' && !c.key.claude) return 'Ajoute ta clé Claude dans les réglages de l’IA (⚙).'
  if (c.provider === 'openai' && !c.key.openai) return 'Ajoute ta clé OpenAI dans les réglages de l’IA (⚙).'
  if (c.provider === 'claudecode' && !isDesktop()) return 'Claude Code (abonnement) ne marche que dans Trame.exe : choisis un autre fournisseur ici (⚙).'
  if (c.provider === 'ollama' && !c.model.ollama) return 'Choisis un modèle Ollama dans les réglages de l’IA (⚙).'
  return null
}

// ------------------------------------------------------------------ messages

export interface Img { mime: string; b64: string; name?: string }
export interface Msg { role: 'user' | 'assistant'; text: string; images?: Img[] }
export interface AskOpts { system: string; messages: Msg[]; onText?: (soFar: string) => void; signal?: AbortSignal; maxTokens?: number }

export class AiError extends Error {}
/** Arrêtée par la personne (⏹) : `partial` = ce qui était déjà arrivé. */
export class AiStopped extends AiError {
  constructor(readonly partial: string) { super('Demande arrêtée') }
}

/**
 * Envoie la conversation au fournisseur choisi ; renvoie le texte complet et le montre au fil de l'eau
 * (`onText`). Un fournisseur sans flux répond d'un bloc : `onText` est alors appelé une fois, à la fin.
 * `signal` arrête la demande : AiStopped, avec le texte déjà reçu.
 */
export async function ask(c: AiConfig, o: AskOpts): Promise<string> {
  const why = missing(c)
  if (why) throw new AiError(why)
  let soFar = ''
  const opts: AskOpts = { ...o, onText: (s) => { soFar = s; o.onText?.(s) } }
  try {
    if (o.signal?.aborted) throw new AiStopped('')
    let text: string
    if (c.provider === 'claude') text = await askClaude(c, opts)
    else if (c.provider === 'openai') text = await askOpenAI(c, opts)
    else if (c.provider === 'claudecode') text = await askClaudeCode(c, opts)
    else text = await askOllama(c, opts)
    if (o.signal?.aborted) throw new AiStopped(soFar)
    if (text && text !== soFar) o.onText?.(text) // réponse arrivée d'un bloc (repli sans flux)
    return text
  } catch (e) {
    if (o.signal?.aborted) throw e instanceof AiStopped ? e : new AiStopped(soFar)
    if (e instanceof StreamError) throw new AiError(e.message)
    throw e instanceof AiError ? e : new AiError(explain(c, e))
  }
}

function explain(c: AiConfig, e: unknown): string {
  const m = e instanceof Error ? e.message : String(e)
  const st = (e as { status?: number }).status
  if (st === 401 || /401|invalid x-api-key|incorrect api key|authentication/i.test(m)) return 'Clé refusée par le fournisseur : vérifie-la dans les réglages (⚙).'
  if (st === 429 || /429|rate limit|quota/i.test(m)) return 'Le fournisseur limite les demandes (quota ou crédit épuisé) : réessaie plus tard ou vérifie ton compte.'
  if (st === 404 || /not.found|model/i.test(m) && /404|not.found/i.test(m)) return `Modèle « ${modelOf(c)} » introuvable chez ce fournisseur : choisis-en un autre (⚙).`
  if (c.provider === 'claudecode') return m
  if (c.provider === 'ollama' && /fetch|network|load failed/i.test(m)) return `Ollama ne répond pas sur ${ollamaBase(c)} : est-il lancé, avec OLLAMA_ORIGINS=* ?`
  if (/fetch|network|load failed|connection/i.test(m)) return 'Pas de connexion au fournisseur d’IA (Internet coupé ?).'
  return 'Erreur de l’IA : ' + m
}

/**
 * Abonnement : Trame.exe lance `claude -p` sans aucun outil (audit 0.3.8 : images envoyées dans le message). La réponse arrive au fil de l'eau par un canal
 * (Trame.exe lit le flux JSON de Claude Code) ; ⏹ tue le programme. Ancienne version de Claude Code : d'un bloc.
 */
async function askClaudeCode(c: AiConfig, o: AskOpts): Promise<string> {
  const { invoke, Channel } = await import('@tauri-apps/api/core')
  const last = o.messages[o.messages.length - 1]
  const before = o.messages.slice(0, -1)
  const prompt = (before.length ? 'Échange précédent :\n' + before.map((m) => (m.role === 'user' ? 'MOI : ' : 'TOI : ') + m.text).join('\n\n') + '\n\nNOUVELLE DEMANDE :\n' : '') + last.text
  const images = (last.images ?? []).map((im, i) => ({ name: `img-${i + 1}.${im.mime.includes('png') ? 'png' : 'jpg'}`, b64: im.b64 }))
  const id = crypto.randomUUID()
  const onText = new Channel<string>()
  // chaque envoi = tout le texte reçu jusque-là ; après ⏹ on n'affiche plus rien
  onText.onmessage = (t) => { if (!o.signal?.aborted) o.onText?.(t) }
  const stop = () => { invoke('claude_code_arreter', { id }).catch((e: unknown) => console.warn('arrêt de Claude Code :', e)) }
  o.signal?.addEventListener('abort', stop, { once: true })
  try {
    const text = await invoke<string>('claude_code', { prompt, system: o.system, images, model: modelOf(c) || null, id, onText })
    if (o.signal?.aborted) throw new AiStopped('')
    return text
  } finally {
    o.signal?.removeEventListener('abort', stop)
  }
}

async function askClaude(c: AiConfig, o: AskOpts): Promise<string> {
  const { default: Anthropic } = await import('@anthropic-ai/sdk')
  const client = new Anthropic({ apiKey: c.key.claude, dangerouslyAllowBrowser: true, maxRetries: 1 })
  const messages = o.messages.map((m) => ({
    role: m.role,
    content: [
      ...(m.images ?? []).map((i) => ({ type: 'image' as const, source: { type: 'base64' as const, media_type: i.mime as 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif', data: i.b64 } })),
      { type: 'text' as const, text: m.text },
    ],
  }))
  // Opus / Sonnet 5.5 : si un filtre de sécurité refuse à tort, l'API relance d'elle-même sur un autre modèle
  const fb = /^claude-(opus-5|sonnet-5-5|fable)/.test(modelOf(c))
  const stream = client.beta.messages.stream({
    model: modelOf(c), max_tokens: o.maxTokens ?? 32000, system: o.system, messages,
    ...(fb ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const } : {}),
  }, { signal: o.signal })
  let soFar = ''
  stream.on('text', (t) => { soFar += t; o.onText?.(soFar) })
  const msg = await stream.finalMessage()
  if (msg.stop_reason === 'refusal') throw new AiError('Claude a refusé cette demande.')
  const text = msg.content.map((b) => (b.type === 'text' ? b.text : '')).join('')
  if (msg.stop_reason === 'max_tokens') return text + '\n\n(Réponse coupée : trop longue.)'
  return text
}

async function failed(r: Response): Promise<never> {
  let m: string
  try { const j = await r.json(); m = j.error?.message || j.error || JSON.stringify(j) } catch { m = r.statusText }
  throw Object.assign(new Error(`${r.status} ${m}`), { status: r.status })
}

async function askOpenAI(c: AiConfig, o: AskOpts): Promise<string> {
  const messages = [
    { role: 'system', content: o.system },
    ...o.messages.map((m) => ({
      role: m.role,
      content: m.images?.length ? [...m.images.map((i) => ({ type: 'image_url', image_url: { url: `data:${i.mime};base64,${i.b64}` } })), { type: 'text', text: m.text }] : m.text,
    })),
  ]
  const r = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST', signal: o.signal,
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + c.key.openai },
    body: JSON.stringify({ model: modelOf(c), messages, stream: true }),
  })
  if (!r.ok) await failed(r)
  if (isWhole(r) || !r.body) return wholeText(await r.json())
  let soFar = ''
  for await (const ev of sse(lines(r.body, o.signal))) {
    const t = openAIDelta(ev.data)
    if (t === null) break
    if (t) { soFar += t; o.onText?.(soFar) }
  }
  return soFar
}

async function askOllama(c: AiConfig, o: AskOpts): Promise<string> {
  const messages = [{ role: 'system', content: o.system }, ...o.messages.map((m) => ({ role: m.role, content: m.text, ...(m.images?.length ? { images: m.images.map((i) => i.b64) } : {}) }))]
  const r = await fetch(ollamaBase(c) + '/api/chat', { method: 'POST', signal: o.signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: modelOf(c), messages, stream: true }) })
  if (!r.ok) await failed(r)
  if (isWhole(r) || !r.body) return wholeText(await r.json())
  let soFar = ''
  for await (const l of lines(r.body, o.signal)) {
    const t = ollamaDelta(l)
    if (t === null) break
    if (t) { soFar += t; o.onText?.(soFar) }
  }
  return soFar
}

/** Modèles proposés par le fournisseur (pour la liste des réglages). */
export async function listModels(c: AiConfig): Promise<string[]> {
  try {
    if (c.provider === 'claudecode') {
      const { invoke } = await import('@tauri-apps/api/core')
      const v = await invoke<string>('claude_code_version')
      return [...ALL_PROVIDERS.find((p) => p.id === 'claudecode')!.models, '__version:' + v]
    }
    if (c.provider === 'ollama') {
      const r = await fetch(ollamaBase(c) + '/api/tags')
      if (!r.ok) await failed(r)
      return ((await r.json()).models ?? []).map((m: { name: string }) => m.name)
    }
    if (c.provider === 'openai' && c.key.openai) {
      const r = await fetch('https://api.openai.com/v1/models', { headers: { Authorization: 'Bearer ' + c.key.openai } })
      if (!r.ok) await failed(r)
      return ((await r.json()).data ?? []).map((m: { id: string }) => m.id).filter((id: string) => /^(gpt|o\d|chatgpt)/.test(id) && !/audio|realtime|tts|transcribe|image|search/.test(id)).sort().reverse()
    }
    if (c.provider === 'claude' && c.key.claude) {
      const { default: Anthropic } = await import('@anthropic-ai/sdk')
      const client = new Anthropic({ apiKey: c.key.claude, dangerouslyAllowBrowser: true })
      const out: string[] = []
      for await (const m of client.models.list()) out.push(m.id)
      return out
    }
  } catch (e) { throw new AiError(explain(c, e)) }
  return ALL_PROVIDERS.find((p) => p.id === c.provider)!.models
}
