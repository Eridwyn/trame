/**
 * Synchronisation du coffre avec un stockage (dossier, NAS, Drive).
 *
 * Principe « à trois points » : pour chaque fichier on garde ce qu'il était des deux côtés à la
 * dernière synchro réussie (la « base »). En comparant base / ici / là-bas on sait qui a changé :
 *   - changé d'un seul côté   → on recopie vers l'autre (y compris une suppression) ;
 *   - changé des deux côtés   → note : fusion partie par partie (texte, dossier, corbeille, épingle : voir
 *                               merge.ts) ; un TEXTE changé des deux côtés : le plus récent gagne, l'autre
 *                               va dans l'HISTORIQUE (jamais perdu) ;
 *                               réglages : fusionnés élément par élément (settings.ts), dossiers selon leur journal ;
 *   - supprimé d'un côté, modifié de l'autre → la modification gagne (rien n'est perdu).
 *
 * Garanties (tests/sync.test.ts) :
 *  - Un fichier reçu est déchiffré et vérifié (nom, magasin, clé) AVANT d'être rangé ; sinon refusé.
 *  - Une note en cours de modification ici n'est jamais écrasée : elle est reprise au tour suivant.
 *  - Un fichier joint supprimé ailleurs mais encore utilisé ici est gardé (et renvoyé).
 *  - Une synchro coupée en route se reprend sans dégât (chaque étape peut être rejouée).
 *  - Les copies « en conflit » créées par un outil de synchro (SynologyDrive, OneDrive…) sont lues :
 *    leur contenu va dans l'historique de la note, puis elles sont effacées.
 *  - Un enregistrement d'ici n'est remplacé ou effacé que s'il est encore celui examiné en début de
 *    passage (relu juste avant) : modifié entre-temps, il attend le tour suivant.
 *  - Un enregistrement ILLISIBLE ici (abîmé) n'est jamais envoyé : la bonne copie du stockage le remplace.
 *  - Un stockage incomplet (sous-dossier absent, famille de fichiers vidée) arrête la synchro.
 *  - Deux appareils envoient la même note en même temps : le fichier est relu juste avant d'être remplacé ou
 *    effacé (changedThere), et un texte envoyé d'ici que l'autre appareil a recouvert sans l'avoir vu rejoint
 *    l'historique (keepUnseen).
 *  - Une version « retirée ici seulement » (Alléger l'historique, store/trimmed.ts) n'est ni effacée du
 *    stockage ni retéléchargée, pas plus que les fichiers joints qu'elle utilise.
 */
import * as db from '../store/db'
import * as K from '../crypto/keys'
import * as envelope from '../crypto/envelope'
import { decode } from '../crypto/codec'
import { buf, fromUtf8, toB64, utf8 } from '../crypto/bytes'
import { md5 } from 'hash-wasm'
import { fileName, HEADER_FILE, isLocalOnly, keyString, STORE } from '../store/vault-files'
import type { Vault } from '../store/vault'
import type { Storage } from './storage'
import type { Note, Version } from '../model'
import { KEY as MOD_KEY, mergeModules, type ModuleState } from '../modules/modules'
import { KEY as PROJ_KEY, mergeProjects } from '../projets/store'
import { KEY as GRAPH_KEY, mergeGraphPrefs, type GraphPrefs } from '../graph/prefs'
import { INK_LISTS, mergeInkList } from '../drawing/ink-prefs'
import { KEY as MEMOS_KEY, mergeMemos, type MemoStore } from '../tools/memos'
import { KEY as PORTS_KEY, mergePorts, type PortStore } from '../tools/ports'
import { KEY as BLUR_KEY, mergeBlur, type BlurPrefs } from '../secret/gate'
import { KEY as TPL_KEY, mergeTemplates, type TemplateStore } from '../modules/commandes'
import { KEY as LINKS_KEY, mergeLinks, withRemoved, type LinkStore } from '../share/links'
import { LOG_KEY, mergeFolders, mergeLogs, type FolderLog } from '../store/folder-log'
import { fingerprint, isCurrentPrint, mergeNotes, stable, textPart, textPrint } from './merge'
import { mergeSetting, printOf, TREE_KEYS, type Print } from './settings'
import { readTrimmed } from '../store/trimmed'
import { readPurges } from '../store/purges'
import { expectedDeletions } from './expected'

/** état de la synchro avec l'endroit principal ; un autre endroit a le sien (`sync:state:<nom>`) */
export const STATE_KEY = 'sync:state'
// images d'abord (une note les affiche), puis réglages et notes ; l'historique (le plus gros) en dernier
const ORDER: db.StoreName[] = ['assets', 'meta', 'notes', 'versions']
/** transferts menés en même temps (Drive et NAS répondent bien plus vite à plusieurs) */
const PARALLEL = 6
const NAME_RE = /^[nvam]\/[0-9a-f]{32}$/
const CONFLICT_RE = /^n\/([0-9a-f]{32}).+$/

/**
 * `p` (notes) : empreintes des contenus déjà vus ici, pour reconnaître une version ANCIENNE remise en place ;
 * `c` (notes) : empreinte de chaque partie de la note (texte, dossier…) à cette synchro, pour la fusion.
 */
interface Base {
  l: string; r: string; p?: string[]; c?: string
  /** (réglages) empreinte de chaque élément à cette synchro, pour la fusion (settings.ts) */
  m?: Print
  /**
   * (notes) derniers textes écrits ICI et envoyés (textPrint) : si l'un d'eux revient comme version perdante d'un
   * conflit tranché sur un autre appareil, c'est celui-ci qu'il faut prévenir (announceLost)
   */
  s?: string[]
  /** (notes) heure d'envoi, quand cette base vient d'un envoi d'ici : l'autre appareil ne l'a peut-être pas vu (keepUnseen) */
  o?: number
  /** (notes) avec `o` : ce que nos envois ont changé depuis la dernière note reçue (t : titre, d : texte) ; absent : on ne sait pas */
  w?: string
  /** (en-tête du coffre) repère de la clé de secours et du mot de passe à cette synchro : `rec.pw` */
  k?: string
}
interface State {
  vault: string
  files: Record<string, Base>
  /** marque de modification de la base d'ici (db.changeMark) à la fin du dernier passage complet réussi */
  mark?: string
  /** l'endroit synchronisé (Storage.placeId) : y revenir garde cette base */
  place?: string
  /** heure du dernier passage complet réussi, et point « rien d'autre n'a bougé » du stockage */
  full?: number
  clean?: string
}
/** Même si tout semble calme, un passage complet au moins toutes les 10 minutes (filet de sécurité). */
const FULL_EVERY = 10 * 60_000
/** heure du dernier passage complet réussi, par endroit (en mémoire ; au lancement, reprise de l'état) */
const lastFull = new WeakMap<Storage, Map<string, number>>()
/** empreintes déjà calculées : une enveloppe ne change jamais sans changer d'IV et d'étiquette GCM */
const shaMemo = new Map<string, string>()
const nameMemo = new Map<string, string>()
/**
 * Empreinte des parties (merge.ts) déjà calculée pour une enveloppe de note (repérée par son sha) : une note
 * inchangée n'est ni redéchiffrée ni ré-empreintée (passage suivant, autre endroit de Trame.exe, base perdue).
 */
const partsMemo = new Map<string, string>()
const rememberParts = (h: string, c: string) => { if (partsMemo.size > 50_000) partsMemo.clear(); partsMemo.set(h, c) }
/** Pour les tests : combien de notes la synchro a dû déchiffrer pour en calculer l'empreinte des parties. */
export const syncStats = { noteOpens: 0 }
/** Bases déjà complétées depuis le lancement (voir fillPartPrints). */
const filledBases = new Set<string>()
/** Repère court d'une partie de l'en-tête (clé enveloppée : publique, aléatoire) */
const headerMark = (x: K.VaultHeader) => `${x.rec?.ct?.slice(0, 24) ?? ''}.${x.pw?.ct?.slice(0, 24) ?? ''}`

export interface SyncReport {
  up: number
  down: number
  deleted: number
  /** titres des notes modifiées des deux côtés (la version perdante est dans l'historique) */
  conflicts: string[]
  /**
   * textes perdants, par note : `t` est l'heure de la version gardée ; `here` : il avait été écrit sur CET appareil
   * (conflit tranché ici, ou sur un autre appareil qui nous renvoie la version)
   */
  lost: { id: string; t: number; title: string; here: boolean }[]
  /** notes changées ici par la synchro (pour rafraîchir l'affichage) */
  changedNotes: string[]
  /** fichiers refusés (abîmés, modifiés à la main, d'un autre coffre) */
  rejected: string[]
  /** notes laissées pour le tour suivant parce qu'on était en train de les modifier */
  postponed: number
  /** l'en-tête (mot de passe changé ailleurs, nouvelle clé de secours) a été repris */
  headerAdopted: boolean
  /**
   * L'en-tête repris a annulé un changement fait ICI depuis la dernière synchro (deux changements de
   * sécurité sur deux appareils entre deux synchros) : `recovery` : la clé de secours créée ici ne marche
   * plus ; `password` : le mot de passe choisi ici non plus (c'est celui de l'autre appareil qui compte).
   */
  headerLost: ('recovery' | 'password')[]
  /** l'ancien coffre (avant « Changer toutes les clés ») a été effacé de cet endroit et remplacé */
  replaced?: boolean
  /** rien n'avait changé, ni ici ni là-bas : rien n'a été relu */
  quick: boolean
}

/**
 * Le stockage ne contient plus l'en-tête du coffre alors qu'il l'avait : dossier vidé, NAS ou lecteur
 * non monté, dossier Drive déplacé… Continuer effacerait tout ici : on s'arrête.
 */
export class StorageEmptied extends Error {
  /** `dir` : seul ce sous-dossier manque (n, v, a ou m) : stockage incomplet */
  constructor(readonly dir?: string) {
    super(dir ? `le sous-dossier « ${dir} » du coffre a disparu de ce stockage (dossier déplacé, copie incomplète ?)` : 'le coffre a disparu de ce stockage (dossier vidé, déplacé ou non monté ?)')
    this.name = 'StorageEmptied'
  }
}
/** Trop de suppressions d'un coup : on demande avant (un stockage à moitié vide ressemble à des suppressions). */
export class MassDeletion extends Error {
  /** `by` : combien par famille (n : notes, v : anciennes versions, a : fichiers joints, m : réglages) */
  constructor(readonly count: number, readonly where: 'ici' | 'là-bas', readonly by: Record<string, number> = {}) {
    super(`la synchro voudrait supprimer ${count} fichiers ${where === 'ici' ? 'sur cet appareil' : 'dans le stockage'}`)
    this.name = 'MassDeletion'
  }
}
/**
 * Au-delà, des suppressions demandent confirmation. Compté PAR FAMILLE (notes, historique, fichiers
 * joints, réglages) : un historique fourni ne doit pas noyer la disparition de toutes les notes.
 * Notes : plus de 10 ET plus de 20 % des notes du côté concerné ; autres familles : 20 et 20 %.
 * Les suppressions normales (historique éclairci, note supprimée exprès : voir expected.ts) ne comptent pas.
 */
const MASS_NOTES = 10, MASS_MIN = 20, MASS_SHARE = 0.2
/** Empreintes anciennes gardées par note (reconnaître un retour en arrière fait par un outil de synchro). */
const PREV_KEEP = 8

export class VaultMismatch extends Error {
  constructor(readonly remote: K.VaultHeader) { super('Ce stockage contient un autre coffre'); this.name = 'VaultMismatch' }
}

export interface SyncHooks {
  /** la note est-elle modifiée et pas encore écrite ? (on ne l'écrase pas) */
  isDirty(id: string): boolean
  /** fichiers joints encore utilisés ici (on ne les supprime pas) ; `without` : versions à ne pas compter (`noteId\u0000t`) */
  usedAssets(without?: Set<string>): Promise<Set<string>>
  /** avancement : fichiers examinés / total */
  progress?(done: number, total: number): void
  /** une famille de fichiers est à jour (les notes : on peut déjà les montrer) */
  storeDone?(store: db.StoreName, rep: SyncReport): Promise<void> | void
  /** un premier fichier part ou arrive vraiment (pour n'afficher ⟳ que dans ce cas) */
  busy?(): void
  /** l'endroit a été listé : nombre de fichiers du coffre, et leur taille totale si connue */
  listed?(files: number, bytes: number | undefined): void
  /** « Changer toutes les clés » : effacement de l'ancien coffre, fichiers effacés / total */
  erasing?(done: number, total: number): void
  /** beaucoup de suppressions d'un coup : la personne les a-t-elle confirmées ? (sinon : MassDeletion) */
  allowMassDeletion?(count: number, where: 'ici' | 'là-bas'): boolean
}

const sha = async (b: Uint8Array) => toB64(new Uint8Array(await crypto.subtle.digest('SHA-256', buf(b)))).slice(0, 22)
/** sha() d'une enveloppe chiffrée, mémorisée (IV + étiquette + taille l'identifient) */
async function envSha(env: Uint8Array): Promise<string> {
  const k = env.length < 48 ? '' : `${env.length}:${toB64(env.subarray(0, 16))}:${toB64(env.subarray(env.length - 16))}`
  const known = k && shaMemo.get(k)
  if (known) return known
  const h = await sha(env)
  if (k) { if (shaMemo.size > 200_000) shaMemo.clear(); shaMemo.set(k, h) }
  return h
}
async function memoName(vaultId: string, names: CryptoKey, store: db.StoreName, k: string): Promise<string> {
  const mk = `${vaultId}\u0000${store}\u0000${k}`
  let n = nameMemo.get(mk)
  if (!n) { n = await fileName(names, store, k); if (nameMemo.size > 200_000) nameMemo.clear(); nameMemo.set(mk, n) }
  return n
}
const VAULT_FILE = (n: string) => n === HEADER_FILE || NAME_RE.test(n) || CONFLICT_RE.test(n)

/** Rien n'a changé là-bas depuis le dernier passage ? (sans rien télécharger) */
async function remoteUnchanged(st: Storage, state: State): Promise<boolean> {
  if (st.unchanged) return st.unchanged()
  const list = (await st.list()).filter((f) => VAULT_FILE(f.name))
  if (list.length !== Object.keys(state.files).length) return false
  return list.every((f) => state.files[f.name]?.r === f.fp)
}

async function readState(vaultId: string, key: string): Promise<State> {
  const s = await db.get<State>('meta', key)
  return s && s.vault === vaultId ? s : { vault: vaultId, files: {} }
}
export async function forgetState(key = STATE_KEY) { await db.del('meta', [key]) }

/**
 * La base rangée sous `key` est-elle celle de cet endroit ? (même dossier Drive, même NAS et même
 * identifiant, même dossier). Une base sans endroit connu (version d'avant) n'est pas reprise.
 */
export async function samePlace(st: Storage, key = STATE_KEY): Promise<boolean> {
  if (!st.placeId) return false
  const s = await db.get<State>('meta', key).catch(() => undefined)
  if (!s?.place) return false
  try { return s.place === (await st.placeId()) } catch { return false }
}

/** Rapport partiel d'une synchro interrompue par une erreur (ce qui a déjà été reçu doit être montré). */
const partial = new WeakMap<object, SyncReport>()
export const reportOf = (e: unknown): SyncReport | undefined => (e && typeof e === 'object' ? partial.get(e) : undefined)

/** `env` : l'enveloppe, quand elle vient d'être lue (sinon relue au besoin, voir envOf) */
interface Local { store: db.StoreName; key: IDBValidKey; env?: Uint8Array; hash: string }
/**
 * Ce que contenait chaque magasin au dernier examen (nom de fichier, empreinte), avec sa marque de
 * modification : un magasin où rien n'a été écrit depuis n'est pas relu (les images, surtout).
 */
const scanCache = new Map<string, Map<db.StoreName, { mark: string; entries: [string, Local][] }>>()
/** Oublie ce que la synchro garde en mémoire (examen de la base) : comme au lancement de l'appli. */
export function forgetMemory() { scanCache.clear(); shaMemo.clear(); nameMemo.clear(); partsMemo.clear(); filledBases.clear() }
const DBID_KEY = 'sync:dbid'
async function dbId(): Promise<string> {
  let id = await db.get<string>('meta', DBID_KEY)
  if (!id) { id = crypto.randomUUID(); await db.put('meta', id, DBID_KEY) }
  return id
}
async function sealedEnv(store: db.StoreName, key: IDBValidKey, rec: unknown): Promise<Uint8Array> {
  let sealed = rec
  if (!db.isSealed(sealed)) sealed = await db.sealRecord(store, rec, store === 'meta' ? key : undefined)
  if (!db.isSealed(sealed)) throw new db.LockedError()
  return sealed[db.ENC]
}

/**
 * Une synchro complète avec un endroit. `stateKey` : où garder la « base » de CET endroit. Trame.exe
 * synchronise plusieurs endroits l'un après l'autre (coffre local + Drive ou NAS), chacun avec la sienne.
 */
/** dernier relevé des fichiers joints utilisés, par endroit (voir keptUsed) */
const keptCache = new Map<string, { sig: string; ids: Set<string> }>()

export async function syncOnce(vault: Vault, st: Storage, hooks: SyncHooks, stateKey = STATE_KEY): Promise<SyncReport> {
  const rep: SyncReport = { up: 0, down: 0, deleted: 0, conflicts: [], lost: [], changedNotes: [], rejected: [], postponed: 0, headerAdopted: false, headerLost: [], quick: false }
  if (!vault.header || !vault.unlocked) throw new db.LockedError()
  // audit 0.3.8 : l'onglet en lecture seule ne synchronise jamais (la synchro écrit dans la base sans passer par NoteStore)
  if (vault.isReadOnly()) throw new db.ReadOnlyError()
  // notes synchronisées avant la 0.3.2 : leur base n'a pas d'empreinte des parties (fusion impossible) → complétée
  // (un échec ici n'empêche pas la synchro : la fusion se rabat sur « la plus récente gagne », comme avant)
  await fillPartPrints(vault, stateKey).catch((e) => console.warn('Trame : empreintes des notes non complétées', e))
  const fulls = lastFull.get(st) ?? new Map<string, number>()
  lastFull.set(st, fulls)
  // ---------- passage éclair : rien n'a bougé ici (marque de la base) ni là-bas (une requête au plus)
  const before = await readState(vault.header.id, stateKey)
  let at = fulls.get(stateKey)
  const quiet = !!before.mark && before.mark === db.changeMark()
  // audit 0.3.8 : endroit lu seulement s'il peut servir (passage éclair possible), pour ne rien coûter sinon
  const place = quiet && st.placeId ? await st.placeId().catch(() => '') : ''
  // audit 0.3.8 : une base rangée pour un AUTRE endroit ne permet jamais le passage éclair (voir oneRound)
  const otherPlace = !!before.place && !!place && before.place !== place
  if (at === undefined && before.full && quiet) {
    // premier passage depuis le lancement : on reprend le dernier passage complet rangé dans l'état,
    // s'il concerne bien cet endroit (sinon passage complet, comme avant)
    if (before.place && place === before.place) {
      at = before.full
      if (before.clean) st.resumeFrom?.(before.clean)
    }
  }
  if (quiet && !otherPlace && at && Date.now() - at < FULL_EVERY && Date.now() >= at && (await remoteUnchanged(st, before))) {
    fulls.set(stateKey, at)
    rep.quick = true
    await db.put('meta', Date.now(), 'sync:last')
    return rep
  }
  fulls.delete(stateKey)
  await st.watchStart?.()
  let ok = false
  try {
    const busy = hooks.busy
    let told = false
    const h: SyncHooks = { ...hooks, busy: () => { if (!told) { told = true; busy?.() } } }
    for (let round = 0; round < 3; round++) {
      const again = await oneRound(vault, st, h, rep, stateKey)
      if (!again) break
    }
    ok = true
  } catch (e) {
    if (e && typeof e === 'object') partial.set(e, rep)
    throw e
  } finally {
    await st.watchEnd?.(ok)
  }
  const now = Date.now()
  fulls.set(stateKey, now)
  // rangé pour le prochain lancement : heure du passage complet et point « rien d'autre n'a bougé »
  const after = await readState(vault.header.id, stateKey)
  after.full = now
  const clean = st.cleanPoint?.() ?? null
  if (clean) after.clean = clean; else delete after.clean
  await db.put('meta', after, stateKey)
  return rep
}

/**
 * Ce que l'en-tête venu d'ailleurs `there` annule d'un changement fait ICI depuis la dernière synchro
 * (`hb` : sa base, `lh` : empreinte de l'en-tête d'ici). Sans repère dans la base (synchro d'avant la 0.3.5,
 * ou premier passage avec cet endroit) : tout changement d'ici depuis la base compte.
 */
function lostHere(here: K.VaultHeader, there: K.VaultHeader, hb: Base | undefined, lh: string): ('recovery' | 'password')[] {
  const [recAt, pwAt] = hb?.k ? hb.k.split('.') : [undefined, undefined]
  const [recHere, pwHere] = headerMark(here).split('.')
  const changedHere = (at: string | undefined, mine: string) => (at !== undefined ? at !== mine : !hb || hb.l !== lh)
  const out: ('recovery' | 'password')[] = []
  if (here.rec?.ct !== there.rec?.ct && changedHere(recAt, recHere)) out.push('recovery')
  if (here.pw?.ct !== there.pw?.ct && changedHere(pwAt, pwHere)) out.push('password')
  return out
}

/**
 * Notes synchronisées avant la 0.3.2 : leur base n'a pas l'empreinte des parties (`c`), et la fusion partie par
 * partie (dossier changé d'un côté, texte de l'autre) ne peut pas se faire. Avant la 0.3.22, le titre et le texte
 * y comptent ensemble. Pour chaque note de la base sans `c` à jour et INCHANGÉE ici depuis cette synchro (même enveloppe), la note d'ici est exactement celle de la base :
 * son empreinte est calculée et rangée. Rien n'est écrit dans les notes (ni texte, ni heure). Une fois par
 * lancement et par endroit ; quelques notes à la fois, pour laisser la main à l'écran.
 */
async function fillPartPrints(vault: Vault, stateKey: string): Promise<void> {
  if (!vault.header || !vault.unlocked) return
  const done = `${await dbId()}\u0000${vault.header.id}\u0000${stateKey}`
  if (filledBases.has(done)) return
  const state = await readState(vault.header.id, stateKey)
  const missing = Object.entries(state.files).filter(([n, b]) => n.startsWith('n/') && !isCurrentPrint(b.c))
  if (!missing.length) { filledBases.add(done); return }
  const master = vault.masterCopy()
  const found = new Map<string, string>()
  try {
    const dataKey = await K.dataKey(master), names = await K.nameKey(master)
    const want = new Map(missing)
    let i = 0
    for (const key of await db.rawKeys('notes')) {
      const name = await memoName(vault.header.id, names, 'notes', keyString(key))
      const b = want.get(name)
      if (!b) continue
      const rec = await db.rawGet('notes', key)
      if (rec === undefined) continue
      const env = await sealedEnv('notes', key, rec)
      const h = await envSha(env)
      if (h !== b.l) continue // modifiée ici depuis : son empreinte viendra avec son prochain envoi
      let c = partsMemo.get(h)
      if (!c) {
        syncStats.noteOpens++
        try { c = fingerprint(decode(await envelope.open(dataKey, env)).v as Note) } catch (e) {
          console.warn('Trame : note illisible, empreinte des parties non calculée', e)
          continue
        }
        rememberParts(h, c)
      }
      found.set(name, c)
      if (++i % 50 === 0) await new Promise((r) => setTimeout(r, 0))
    }
  } finally { master.fill(0) }
  if (found.size) {
    // relue juste avant d'écrire : seule l'empreinte s'ajoute, et seulement si la base n'a pas bougé pour cette note
    const now = await readState(vault.header.id, stateKey)
    for (const [name, c] of found) { const b = now.files[name]; if (b && !isCurrentPrint(b.c) && b.l === state.files[name].l) b.c = c }
    await db.put('meta', now, stateKey)
  }
  filledBases.add(done)
}

/**
 * Pour « Alléger l'historique » : les versions d'ici DÉJÀ ENVOYÉES dans au moins un des stockages
 * synchronisés (`stateKeys` : leurs bases), c'est-à-dire présentes dans la base avec l'enveloppe d'ici.
 * Rend un test sur la clé et l'enregistrement brut d'une version.
 */
export async function sentTest(vault: Vault, stateKeys: string[]): Promise<(key: [string, number], rec: unknown) => Promise<boolean>> {
  if (!vault.header || !vault.unlocked) throw new db.LockedError()
  const vaultId = vault.header.id
  const states = await Promise.all(stateKeys.map((k) => readState(vaultId, k)))
  const master = vault.masterCopy()
  let names: CryptoKey
  try { names = await K.nameKey(master) } finally { master.fill(0) }
  return async (key, rec) => {
    if (!db.isSealed(rec)) return false // pas encore chiffrée telle qu'envoyée : on ne la compte pas comme envoyée
    const name = await memoName(vaultId, names, 'versions', keyString(key))
    const h = await envSha(rec[db.ENC])
    return states.some((s) => s.files[name]?.l === h)
  }
}

/** Un coffre ouvert : son en-tête est là. */
type OpenVault = Vault & { header: K.VaultHeader }

/** Un passage de synchro : ce que ses étapes partagent. */
interface Round {
  readonly vault: OpenVault
  readonly st: Storage
  readonly hooks: SyncHooks
  readonly rep: SyncReport
  readonly stateKey: string
  /** la base de cet endroit, mise à jour au fil du passage */
  readonly state: State
  readonly dataKey: CryptoKey
  readonly names: CryptoKey
  /** ce que contient l'endroit : la liste brute, les fichiers du coffre, leur empreinte */
  readonly remoteList: Awaited<ReturnType<Storage['list']>>
  readonly rinfo: Map<string, Awaited<ReturnType<Storage['list']>>[number]>
  readonly remote: Map<string, string>
  /** ce qu'il y a ici, relevé en début de passage */
  readonly local: Map<string, Local>
  /** versions retirées d'ici seulement, et leurs fichiers joints (voir trimmedNames) */
  kept: Set<string>
  /** nom dans le stockage → identifiant en clair, pour les fichiers joints de ces versions */
  readonly keptAssets: Map<string, string>
  /** relue une fois par passage, juste avant d'effacer du stockage une version ou un fichier joint */
  keptNow: Promise<Set<string>> | null
  /** fichiers joints retirés d'ici, inutilisés au moment de les examiner (revus si des notes arrivent ensuite) */
  readonly keptUnused: string[]
  /** fichiers joints utilisés ici : relevé des branches qui suppriment */
  used: Set<string> | null
  /** fichiers joints utilisés ici : relevé gardé d'un passage à l'autre, qui ne sert qu'à retélécharger (voir keptUsed) */
  keptIds: Set<string> | null
  /** enregistrements illisibles ici que le stockage n'a pas pu remplacer : ni envoyés, ni effacés (voir healDamaged) */
  readonly damaged: Set<string>
  /** notes d'ici, déjà envoyées, remplacées dans ce passage par celle d'un autre appareil (voir keepUnseen) */
  readonly replaced: { mine: Note; sent: number; title: boolean; doc: boolean }[]
  /** un tour de plus est nécessaire */
  again: boolean
}

/**
 * En-tête du coffre (scellé avec la clé maître ; un ancien coffre l'est ici, une fois). Vrai : l'ancien coffre
 * vient d'être effacé de cet endroit, le tour suivant y range le nouveau.
 */
async function syncHeader(run: Round): Promise<boolean> {
  const { vault, st, hooks, rep, stateKey, state, remoteList, remote } = run
  await vault.ensureSealed()
  const localHeader = utf8.encode(JSON.stringify(vault.header, null, 1))
  const lh = await sha(localHeader)
  const hb = state.files[HEADER_FILE]
  if (!remote.has(HEADER_FILE)) {
    // il y était au dernier passage : le stockage a été vidé, remplacé ou n'est pas monté → on ne touche à rien
    if (hb) throw new StorageEmptied()
    hooks.busy?.()
    state.files[HEADER_FILE] = { l: lh, r: await st.write(HEADER_FILE, localHeader), k: headerMark(vault.header) }
  } else if (hb && hb.l === lh && hb.r === remote.get(HEADER_FILE)) {
    // en-tête inchangé des deux côtés : inutile de le relire (repère des parties ajouté aux bases d'avant)
    hb.k ??= headerMark(vault.header)
  } else {
    const raw = await st.read(HEADER_FILE)
    let rh: K.VaultHeader | null = null
    try { rh = JSON.parse(fromUtf8(raw!)) } catch { /* illisible */ }
    if (!rh || rh.format !== 'trame-vault') throw new Error('coffre.json illisible dans le stockage')
    // coffre passé à un format plus récent (par une Trame plus récente, ailleurs) : on s'arrête AVANT
    // de lire ou d'écrire quoi que ce soit d'autre
    K.assertReadable(rh)
    if (rh.id !== vault.header.id) {
      // 0.3.10 « Changer toutes les clés » : l'endroit contient encore l'ANCIEN coffre (celui que ce coffre
      // remplace). Tout ce qu'il contenait est ici (synchronisé juste avant, ou ajouté en rejoignant) : ses
      // fichiers, illisibles désormais, sont effacés, puis le tour suivant y range le nouveau coffre.
      if (vault.header.from && rh.id === vault.header.from) {
        hooks.busy?.()
        const old = remoteList.filter((f) => f.name !== HEADER_FILE && VAULT_FILE(f.name)).map((f) => f.name)
        let i = 0, gone = 0
        hooks.erasing?.(0, old.length)
        const worker = async () => { while (i < old.length) { const n = old[i++]; await st.remove(n); hooks.erasing?.(++gone, old.length) } }
        await Promise.all(Array.from({ length: Math.min(st.parallel ?? 6, old.length) }, worker))
        await st.remove(HEADER_FILE) // en dernier : coupé avant, le prochain passage reprend l'effacement
        await forgetState(stateKey)
        rep.replaced = true
        return true
      }
      throw new VaultMismatch(rh)
    }
    const rfp = remote.get(HEADER_FILE)!
    const when = (x: K.VaultHeader) => x.changed ?? x.created
    if (JSON.stringify(rh) === JSON.stringify(vault.header)) state.files[HEADER_FILE] = { l: lh, r: rfp, k: headerMark(rh) }
    else if (when(rh) > when(vault.header) && !(await vault.isAuthentic(rh))) {
      // plus récent mais pas scellé par ce coffre (posé par quelqu'un d'autre, ou appareil pas à jour) : ignoré
      rep.rejected.push(HEADER_FILE)
    } else if (when(rh) > when(vault.header)) {
      // mot de passe changé (ou nouvelle clé de secours) sur un autre appareil : la clé maître est la même.
      // L'en-tête est repris EN ENTIER (pas de fusion partie par partie avant la 1.0) : un changement fait
      // ici depuis la dernière synchro et différent de celui d'ailleurs est annulé → on le signale.
      rep.headerLost = lostHere(vault.header, rh, hb, lh)
      await vault.adoptHeader(rh)
      rep.headerAdopted = true
      state.files[HEADER_FILE] = { l: await sha(utf8.encode(JSON.stringify(rh, null, 1))), r: rfp, k: headerMark(rh) }
    } else { hooks.busy?.(); state.files[HEADER_FILE] = { l: lh, r: await st.write(HEADER_FILE, localHeader), k: headerMark(vault.header) } }
  }
  return false
}

/** L'état d'ici : nom de fichier et empreinte de chaque enregistrement (dans `run.local`). */
async function scanLocal(run: Round): Promise<void> {
  const { vault, state, names, local } = run
  const cacheKey = `${await dbId()}\u0000${vault.header.id}`
  let cache = scanCache.get(cacheKey)
  // au plus 4 bases mémorisées : la plus ancienne est oubliée (pas toutes : un autre appareil de test ou un
  // second endroit de synchro ne doit pas faire relire toutes les images de celle-ci)
  if (!cache) { if (scanCache.size >= 4) scanCache.delete(scanCache.keys().next().value!); cache = new Map(); scanCache.set(cacheKey, cache) }
  for (const store of ORDER) {
    const smark = db.changeMark(store) // relevée AVANT de lire le magasin
    const known = cache.get(store)
    if (known && known.mark === smark) { for (const [n, L] of known.entries) local.set(n, L); continue }
    const entries: [string, Local][] = []
    if (store === 'assets') {
      // Fichiers joints : adressés par leur contenu (l'identifiant EST son empreinte), donc jamais modifiés.
      // On ne liste que les clés ; seuls les nouveaux (ou ceux dont l'empreinte connue ne correspond pas
      // à la base de la synchro : réécrits par une synchro, un autre onglet, un changement de coffre)
      // sont relus — un par un, sans garder l'enveloppe (envOf la relira à l'envoi).
      // Au lancement (rien en mémoire), l'empreinte rangée dans la base de la synchro est reprise telle
      // quelle : même clé = même contenu, inutile de relire et hacher toutes les images.
      const prev = new Map((known?.entries ?? []).map(([n, L]) => [n, L]))
      for (const key of await db.rawKeys(store)) {
        const n = await memoName(vault.header.id, names, store, keyString(key))
        let L = prev.get(n)
        const b = state.files[n]
        if (L && b?.l === L.hash) { /* déjà vu, inchangé */ } else if (!L && b) L = { store, key, hash: b.l }
        else {
          const rec = await db.rawGet(store, key)
          if (rec === undefined) continue // effacé entre-temps
          L = { store, key, hash: await envSha(await sealedEnv(store, key, rec)) }
        }
        local.set(n, L)
        entries.push([n, L])
      }
      cache.set(store, { mark: smark, entries })
      continue
    }
    const headerId = vault.header.id
    await db.scanRaw(store, async (key, rec) => {
      if (store === 'meta' && isLocalOnly(String(key))) return
      const env = await sealedEnv(store, key, rec), hash = await envSha(env)
      const n = await memoName(headerId, names, store, keyString(key))
      const L: Local = { store, key, hash } // gardé sans l'enveloppe (la mémoire)
      // l'historique peut être énorme : ses enveloppes sont relues une par une à l'envoi (0.3.13)
      local.set(n, store === 'versions' ? L : { ...L, env })
      entries.push([n, L])
    })
    cache.set(store, { mark: smark, entries })
  }
}

/**
 * versions retirées d'ici seulement (et leurs fichiers joints) : laissées telles quelles dans le stockage.
 * audit 0.3.8 : liste lue APRÈS le relevé de l'état d'ici. « Alléger » note ses versions (addTrimmed) AVANT
 * de les effacer : une version absente du relevé est donc soit dans cette liste, soit vraiment supprimée.
 * Lue avant (comme jusqu'en 0.3.8), un allègement fait pendant l'en-tête effaçait ces versions partout.
 */
async function trimmedNames(run: Round): Promise<Set<string>> {
  const { vault, names, keptAssets } = run
  const out = new Set<string>()
  for (const [noteId, list] of Object.entries(await readTrimmed())) {
    for (const v of list) {
      out.add(await memoName(vault.header.id, names, 'versions', `${noteId}\u0000${v.t}`))
      for (const a of v.a ?? []) {
        const n = await memoName(vault.header.id, names, 'assets', a)
        out.add(n); keptAssets.set(n, a)
      }
    }
  }
  return out
}

const keptLater = async (run: Round, name: string) => run.kept.has(name) || (await (run.keptNow ??= trimmedNames(run))).has(name)

/** L'enveloppe à envoyer : celle lue tout à l'heure, sinon relue dans la base (null : effacée entre-temps). */
async function envOf(L: Local): Promise<{ env: Uint8Array; hash: string } | null> {
  if (L.env) return { env: L.env, hash: L.hash }
  const rec = await db.rawGet(L.store, L.key)
  if (rec === undefined) return null
  const env = await sealedEnv(L.store, L.key, rec)
  return { env, hash: await envSha(env) }
}

/**
 * L'enregistrement d'ici est-il encore celui examiné en début de passage ? Relu juste avant de le
 * remplacer ou de l'effacer : modifié entre-temps (enregistré pendant la synchro), il attend le tour
 * suivant. null : effacé entre-temps.
 */
async function stillHere(L: Local): Promise<boolean | null> {
  const rec = await db.rawGet(L.store, L.key)
  if (rec === undefined) return null
  return (await envSha(await sealedEnv(L.store, L.key, rec))) === L.hash
}

/** Lit et VÉRIFIE un fichier distant. */
async function fetchRemote(run: Round, name: string) {
  const { st, rep, dataKey, names } = run
  const data = await st.read(name)
  if (!data) return null
  try {
    const r = decode(await envelope.open(dataKey, data))
    const store = STORE[name.split('/')[0]]
    if (r.s !== store || (await fileName(names, store, r.k)) !== name) throw new Error()
    // propre à chaque appareil (PIN, empreinte, jetons…) : jamais repris d'ailleurs, même si un autre l'a envoyé
    if (store === 'meta' && isLocalOnly(String(r.k))) throw new Error()
    return { data, rec: r, store }
  } catch { rep.rejected.push(name); return null }
}

const keyOf = (store: db.StoreName, k: string): IDBValidKey => {
  if (store !== 'versions') return k
  const [id, t] = k.split('\u0000'); return [id, Number(t)]
}
const storeRaw = (store: db.StoreName, k: string, env: Uint8Array, rec: unknown) => {
  const key = keyOf(store, k)
  const raw = store === 'meta' ? { [db.ENC]: env }
    : store === 'versions' ? { noteId: (rec as Version).noteId, t: (rec as Version).t, [db.ENC]: env }
    : { id: key, [db.ENC]: env }
  return db.putRaw(store, [{ key, rec: raw }])
}

/** L'enregistrement d'ici se déchiffre-t-il ? (effacé entre-temps : vrai, vu au prochain passage) */
async function readable(run: Round, L: Local): Promise<boolean> {
  const got = await envOf(L)
  if (!got || partsMemo.has(got.hash)) return true
  try { await envelope.open(run.dataKey, got.env); return true } catch (e) {
    if (e instanceof envelope.CorruptError) return false
    throw e
  }
}

/** Illisible ici : repris du stockage si sa copie est bonne (vérifiée avant d'être rangée), sinon laissé tel quel. */
async function heal(run: Round, name: string, L: Local): Promise<void> {
  console.warn('Trame : enregistrement illisible ici, jamais envoyé', name)
  if (run.remote.has(name) && (await download(run, name, L))) {
    L.hash = run.state.files[name].l // le relevé de début de passage suit : sinon l'ancien repartirait
    delete L.env
    return
  }
  run.damaged.add(name)
}

/**
 * Enregistrements illisibles ici (disque abîmé, ancienne clé). Leur empreinte a changé : sans ce contrôle ils
 * passaient pour une modification et ÉCRASAIENT la bonne copie du stockage, perdue pour tous les appareils.
 * Seuls ceux qui vont être envoyés ou comparés sont relus. Fait avant tout le reste : la suite lit les notes
 * d'ici (fichiers joints utilisés, conflits) et s'arrêterait sur eux.
 * Pas ici : les fichiers joints (jamais renvoyés) et les versions sans base, présentes des deux côtés (versionClash).
 */
async function healDamaged(run: Round): Promise<void> {
  const { state, remote, local } = run
  const check = [...local].filter(([name, L]) => {
    const R = remote.get(name), B = state.files[name]
    if (L.store === 'assets') return false
    return B ? L.hash !== B.l || (R !== undefined && R !== B.r) : R === undefined || L.store !== 'versions'
  })
  const worker = async () => { for (let c = check.shift(); c; c = check.shift()) if (!(await readable(run, c[1]))) await heal(run, c[0], c[1]) }
  await Promise.all(Array.from({ length: PARALLEL }, worker))
}

/**
 * Nouvelle base d'un fichier ; pour une note, l'ancienne empreinte rejoint celles déjà vues, et `note`
 * (son contenu à cette synchro) donne l'empreinte de ses parties.
 */
function setBase(run: Round, name: string, l: string, r: string, note?: Note | string) {
  const { state } = run
  const old = state.files[name]
  const b: Base = { l, r }
  if (name.startsWith('n/')) {
    const p = old ? [...(old.l !== l ? [old.l] : []), ...(old.p ?? [])].filter((x) => x !== l).slice(0, PREV_KEEP) : []
    if (p.length) b.p = p
    const c = typeof note === 'string' ? note : note ? fingerprint(note) : undefined
    if (c) { b.c = c; rememberParts(l, c) }
    if (old?.s) b.s = old.s
  }
  state.files[name] = b
}

/**
 * L'empreinte des parties d'une note d'après son enveloppe (sha `h`) : celle déjà connue (base de cette
 * synchro, ou calculée plus tôt pour la même enveloppe), sinon la note est déchiffrée une fois.
 * undefined : illisible.
 */
async function partsOf(run: Round, name: string, h: string, env: Uint8Array): Promise<string | undefined> {
  const { state, dataKey } = run
  const b = state.files[name]
  if (b && isCurrentPrint(b.c) && b.l === h) return b.c
  const known = partsMemo.get(h)
  if (known) return known
  syncStats.noteOpens++
  try { return fingerprint(decode(await envelope.open(dataKey, env)).v as Note) } catch { return undefined }
}

async function upload(run: Round, name: string, L: Local, note?: Note) {
  const { st, hooks, rep } = run
  const got = await envOf(L)
  if (!got) return // effacé ici entre-temps : vu au prochain passage
  hooks.busy?.()
  const parts = note ?? (name.startsWith('n/') ? await partsOf(run, name, got.hash, got.env) : undefined)
  const old = run.state.files[name]
  setBase(run, name, got.hash, await st.write(name, got.env), parts)
  if (name.startsWith('n/')) markSent(run.state.files[name], old)
  rep.up++
}

/** Une note vient de partir : quand, ce qui y a été écrit ici, et son texte (voir keepUnseen et announceLost). */
function markSent(b: Base, old: Base | undefined) {
  const was = textPart(old?.c)?.split('.'), now = textPart(b.c)?.split('.')
  const before = old?.o === undefined ? '' : (old.w ?? 'td')
  b.w = ['t', 'd'].filter((x, i) => before.includes(x) || !was || !now || was[i] !== now[i]).join('')
  b.o = Date.now()
  rememberSent(b, old?.c)
}

/** textes envoyés d'ici gardés par note : le dernier, et ceux qu'un autre appareil a remplacés entre-temps */
const SENT_KEEP = 3
/** Le texte qui part a-t-il été écrit ici (`was` : la note telle qu'elle était à la dernière synchro) ? On le retient. */
function rememberSent(b: Base, was: string | undefined) {
  const now = textPart(b.c), before = textPart(was)
  if (!now || now === before) return // rangée, épinglée… : le texte n'est pas d'ici
  // écrit à la suite de notre propre texte : il le remplace, sinon il s'ajoute (l'autre a pu être écrasé)
  b.s = [...(b.s ?? []).filter((x) => x !== before && x !== now), now].slice(-SENT_KEEP)
}

/** écrit sans « ici » ni « l'autre » : la même version se lit sur tous les appareils */
const CONFLICT_WHY = 'Conflit de synchro : texte remplacé par un plus récent'
/** versions d'un texte écarté : par la synchro (libellés d'avant compris), ou par ce qu'on tapait à ce moment-là (store/notes.ts) */
const REPLACED = /^(Conflit de synchro|Modifiée sur un autre appareil|Modifiée ailleurs)/
/** Une version arrive d'un autre appareil : est-ce un texte écrit ici, qui a perdu un conflit tranché là-bas ? */
async function announceLost(run: Round, v: Version): Promise<void> {
  if (!REPLACED.test(v.why ?? '')) return
  const b = run.state.files[await memoName(run.vault.header.id, run.names, 'notes', v.noteId)]
  const print = b?.s?.length ? textPrint(v) : ''
  if (!b?.s?.includes(print)) return
  b.s = b.s.filter((x) => x !== print)
  run.rep.lost.push({ id: v.noteId, t: v.t, title: v.title || 'Sans titre', here: true })
}

/**
 * Un autre appareil a-t-il écrit ce fichier depuis le listage de ce passage ? (de grosses images parties avant la
 * note laissent le temps) Relu juste avant de le remplacer ou de l'effacer : différent de la base, il n'est pas
 * touché, et le tour suivant voit le vrai conflit.
 */
async function changedThere(run: Round, name: string): Promise<boolean> {
  const b = run.state.files[name], data = await run.st.read(name)
  if (!data || !b || (await envSha(data)) === b.l) return false
  b.r = '' // l'endroit n'est plus celui de la base, même si son empreinte (taille, date) n'a pas bougé
  run.rep.postponed++
  run.again = true
  return true
}

const DAY = 864e5
/**
 * Une note envoyée d'ici vient d'être remplacée par celle d'un autre appareil. Cet appareil avait-il vu la nôtre ?
 * Oui s'il en a gardé une photo (« Avant modification », ou un conflit réglé là-bas) : elle est dans les versions,
 * arrivées elles aussi. Sinon les deux envois se sont croisés, et notre texte n'est plus nulle part : il rejoint
 * l'historique. Au-delà d'un jour, la photo a pu être éclaircie : le texte est gardé aussi, sans parler de conflit.
 */
async function keepUnseen(run: Round): Promise<void> {
  const { rep } = run
  for (const { mine, sent, title: titled, doc } of run.replaced) {
    const was = stable(mine.doc)
    const all = await db.getAllByIndex<Version>('versions', 'byNote', mine.id)
    // titre et texte à part : la photo prise là-bas peut porter un autre titre que le nôtre
    if ((!titled || all.some((v) => v.title === mine.title)) && (!doc || all.some((v) => stable(v.doc) === was))) continue
    const sure = Date.now() - sent < DAY
    const t = await freeVersionT(run, mine.id, mine.updated)
    await db.put('versions', {
      noteId: mine.id, t, saved: Date.now(), title: mine.title, doc: mine.doc,
      why: sure ? CONFLICT_WHY : 'Avant la synchro : texte remplacé par un plus récent',
    } satisfies Version)
    if (sure) {
      const title = mine.title || 'Sans titre'
      rep.conflicts.push(title)
      const b = run.state.files[await memoName(run.vault.header.id, run.names, 'notes', mine.id)], print = textPrint(mine)
      if (b?.s?.includes(print)) { b.s = b.s.filter((x) => x !== print); rep.lost.push({ id: mine.id, t, title, here: true }) }
    }
    run.again = true // envoyée au tour suivant
  }
}

/** `L` : ce qu'il y avait ici en début de passage (absent : rien) ; changé depuis → tour suivant. */
async function download(run: Round, name: string, L?: Local): Promise<boolean> {
  const { hooks, rep, remote } = run
  const got = await fetchRemote(run, name)
  if (!got) return false
  const { data, rec, store } = got
  if (store === 'notes' && hooks.isDirty(rec.k)) { rep.postponed++; return false }
  // (fichiers joints : même clé = même contenu, inutile de relire une image entière)
  if (store !== 'assets' && (L ? (await stillHere(L)) !== true : (await db.rawGet(store, keyOf(store, rec.k))) !== undefined)) { rep.postponed++; return false }
  hooks.busy?.()
  await storeRaw(store, rec.k, data, rec.v)
  setBase(run, name, await sha(data), remote.get(name)!, store === 'notes' ? (rec.v as Note) : undefined)
  if (store === 'notes') rep.changedNotes.push(rec.k)
  else if (store === 'versions') await announceLost(run, rec.v as Version)
  else if (store === 'meta') rep.changedNotes.push('') // dossiers, modules, modèles : l'écran doit les relire
  rep.down++
  return true
}

/**
 * Fichiers joints utilisés ici, relevés une fois par passage. null : une note ou une version est illisible, on
 * ne sait pas quels fichiers elle utilise → aucun n'est supprimé, et la synchro du reste continue.
 */
async function usedHere(run: Round): Promise<Set<string> | null> {
  try { return (run.used ??= await run.hooks.usedAssets()) } catch (e) {
    if (e instanceof envelope.CorruptError) return null
    throw e
  }
}

/**
 * audit 0.3.8 quater (I1) : fichiers joints retirés d'ici gardés dans le stockage. Les revoir à chaque
 * passage déchiffrerait tout le coffre (usedAssets) : le résultat est gardé tant que rien d'autre que
 * les fichiers joints n'a changé ici (empreintes des notes, versions, réglages).
 */
async function keptUsed(run: Round): Promise<Set<string>> {
  const { stateKey, local } = run
  // le relevé gardé ne sert qu'à retélécharger, jamais à supprimer (il ignore les notes en mémoire
  // pas encore écrites) : il reste à part de `used`, celui des branches qui suppriment
  if (run.used) return run.used
  if (run.keptIds) return run.keptIds
  let sig = ''
  for (const [n, l] of local) if (l.store !== 'assets') sig += n + ':' + l.hash + ';'
  const c = keptCache.get(stateKey)
  if (c && c.sig === sig) return (run.keptIds = c.ids)
  const used = await usedHere(run)
  if (!used) return new Set()
  keptCache.set(stateKey, { sig, ids: used })
  return used
}

/** Heures déjà prises par les versions de cette note : lues dans les clés, une version illisible compte aussi. */
const takenTimes = async (noteId: string) =>
  new Set((await db.rawKeys('versions') as [string, number][]).filter((k) => k[0] === noteId).map((k) => k[1]))

/** Une heure de version libre ici ET dans le stockage (une version d'un autre appareil n'est jamais écrasée). */
async function freeVersionT(run: Round, noteId: string, t: number): Promise<number> {
  const { vault, names, remote } = run
  const taken = await takenTimes(noteId)
  while (taken.has(t) || remote.has(await memoName(vault.header.id, names, 'versions', `${noteId}\u0000${t}`))) t++
  return t
}

/**
 * Deux versions DIFFÉRENTES sous la même clé (même note, même milliseconde sur deux appareils) : la
 * nôtre est rangée à une heure libre (envoyée au tour suivant), celle de là-bas prend sa place.
 */
async function versionClash(run: Round, name: string, L: Local): Promise<void> {
  const { hooks, rep, state, remote } = run
  if (!(await readable(run, L))) { await heal(run, name, L); return }
  const got = await fetchRemote(run, name)
  if (!got) return
  const mineV = await db.get<Version>('versions', L.key)
  if (!mineV || JSON.stringify(mineV) === JSON.stringify(got.rec.v)) { if (mineV) state.files[name] = { l: L.hash, r: remote.get(name)! }; return }
  if ((await stillHere(L)) !== true) { rep.postponed++; return }
  hooks.busy?.()
  await db.put('versions', { ...mineV, t: await freeVersionT(run, mineV.noteId, mineV.t + 1) } satisfies Version)
  await storeRaw('versions', got.rec.k, got.data, got.rec.v)
  setBase(run, name, await sha(got.data), remote.get(name)!)
  rep.down++
  run.again = true
}

/** Nombre de fichiers par famille (n, v, a, m), en-tête du coffre à part. */
const count = (names: Iterable<string>) => { const c: Record<string, number> = {}; for (const n of names) if (n !== HEADER_FILE) c[n[0]] = (c[n[0]] ?? 0) + 1; return c }
const tooMany = (dels: string[], of: Record<string, number>) =>
  Object.entries(count(dels)).some(([f, n]) => n > (f === 'n' ? MASS_NOTES : MASS_MIN) && n > (of[f] ?? 0) * MASS_SHARE)
/** ce qu'est un fichier qui serait supprimé, lu du côté où il est encore (null : illisible) */
async function peek<T>(run: Round, name: string, where: 'ici' | 'là-bas'): Promise<T | null> {
  const { st, dataKey, names, local } = run
  // réseau coupé : l'erreur remonte telle quelle, ce n'est pas une suppression à confirmer
  const data = where === 'ici' ? null : await st.read(name)
  try {
    if (where === 'ici') { const L = local.get(name)!; return (await db.get<T>(L.store, L.key)) ?? null }
    if (!data) return null
    const r = decode(await envelope.open(dataKey, data))
    return r.s === STORE[name[0]] && (await fileName(names, STORE[name[0]], r.k)) === name ? (r.v as T) : null
  } catch (e) { console.warn('Trame : fichier illisible, suppression à confirmer', e); return null }
}

/** Trop de suppressions de ce côté, une fois retirées celles qui sont normales : on demande avant. */
async function confirmDeletions(run: Round, dels: string[], of: Record<string, number>, where: 'ici' | 'là-bas') {
  const { vault, st, hooks, names } = run
  if (!tooMany(dels, of)) return
  const normal = await expectedDeletions({
    dels, parallel: st.parallel ?? PARALLEL, purged: new Set(await readPurges()),
    readNote: (n) => peek<Note>(run, n, where), readVersion: (n) => peek<Version>(run, n, where),
    noteName: (id) => memoName(vault.header.id, names, 'notes', id), assetName: (id) => memoName(vault.header.id, names, 'assets', id),
    usedAssets: (without) => hooks.usedAssets(without),
  })
  if (!tooMany(dels.filter((n) => !normal.has(n)), of)) return
  if (!hooks.allowMassDeletion?.(dels.length, where)) throw new MassDeletion(dels.length, where, count(dels))
}

/**
 * Garde-fou : beaucoup de suppressions d'un coup = stockage à moitié vide, pas une vraie intention ;
 * compté par famille (n, v, a, m) : 185 fichiers d'historique ne doivent pas cacher 30 notes effacées.
 */
async function guardDeletions(run: Round, sorted: string[]): Promise<void> {
  const { state, remote, local, kept } = run
  const nHere = count(local.keys()), nThere = count(remote.keys())
  const delHere: string[] = [], delThere: string[] = []
  for (const name of sorted) {
    const L = local.get(name), R = remote.get(name), B = state.files[name]
    if (L && !R && B && L.hash === B.l) delHere.push(name)
    else if (!L && R && B && R === B.r && !kept.has(name)) delThere.push(name)
  }
  await confirmDeletions(run, delHere, nHere, 'ici')
  await confirmDeletions(run, delThere, nThere, 'là-bas')
}

/** Un fichier : compare base, ici et là-bas, et recopie, supprime ou fusionne (voir l'en-tête de ce module). */
async function step(run: Round, name: string): Promise<void> {
  const { st, hooks, rep, state, rinfo, remote, local, kept, keptAssets, keptUnused } = run
  if (run.damaged.has(name)) return
  const L = local.get(name), R = remote.get(name), B = state.files[name]
  if (!L && !R) { delete state.files[name]; return }
  if (L && !R) {
    if (B && L.hash === B.l) {
      // supprimé là-bas, inchangé ici → on supprime ici… sauf un fichier joint encore utilisé
      if (L.store === 'assets') {
        const used = await usedHere(run)
        if (!used) { rep.postponed++; return }
        if (used.has(String(L.key))) { await upload(run, name, L); return }
      }
      if (L.store === 'notes' && hooks.isDirty(String(L.key))) { rep.postponed++; return }
      // modifié ici pendant la synchro : la modification gagnera au tour suivant (renvoyée)
      if (L.store !== 'assets' && (await stillHere(L)) === false) { rep.postponed++; return }
      hooks.busy?.()
      await db.del(L.store, [L.key])
      delete state.files[name]
      if (L.store === 'notes') rep.changedNotes.push(String(L.key))
      rep.deleted++
    } else await upload(run, name, L)
  } else if (!L && R) {
    if (kept.has(name)) {
      // audit 0.3.8 bis (M2) : un fichier joint retiré d'ici qu'une note d'ici utilise de nouveau (version
      // restaurée, même image recollée ailleurs) revient. Seulement ceux-là : l'identifiant est connu par la
      // liste des versions retirées, rien n'est lu pour les autres. Une fois ici, il n'est plus « absent ».
      const id = keptAssets.get(name)
      if (id && name.startsWith('a/')) {
        if ((await keptUsed(run)).has(id)) { hooks.busy?.(); await download(run, name); return }
        keptUnused.push(name)
      }
      // retiré d'ici seulement : le stockage le garde, on ne le retélécharge pas (base gardée à jour)
      if (!B || B.r !== R) state.files[name] = { l: B?.l ?? '', r: R }
      return
    }
    if (B && R === B.r) {
      // audit 0.3.8 : retirée d'ici seulement pendant ce passage (« Alléger ») : le stockage la garde
      if ((name.startsWith('v/') || name.startsWith('a/')) && (await keptLater(run, name))) { state.files[name] = { l: B.l, r: R }; return }
      // supprimé ici, inchangé là-bas → supprimé là-bas… sauf un fichier joint qu'une note d'ici utilise encore
      if (name.startsWith('a/')) {
        const used = await usedHere(run)
        if (!used) { rep.postponed++; return }
        const got = await fetchRemote(run, name)
        if (got && used.has(got.rec.k)) { await download(run, name); return }
      }
      // notes et réglages : changé là-bas depuis le listage, la modification gagne au tour suivant
      if (/^[nm]\//.test(name) && (await changedThere(run, name))) return
      hooks.busy?.(); await st.remove(name); delete state.files[name]; rep.deleted++
    }
    else { hooks.busy?.(); await download(run, name) }
  } else if (L && R) {
    const lc = !B || L.hash !== B.l, rc = !B || R !== B.r
    if (!lc && !rc) return
    if (!B) {
      // présent des deux côtés sans base (reconnexion, base oubliée) : prouver l'égalité sans télécharger
      // fichiers joints : jamais modifiés (l'empreinte EST le nom) → celui d'ici fait foi
      if (L.store === 'assets') { state.files[name] = { l: L.hash, r: R }; return }
      // Drive donne le md5 du fichier, le NAS sa taille : identique à notre enveloppe → rien à lire
      const info = rinfo.get(name)
      const got = info?.md5 || info?.size !== undefined ? await envOf(L) : null
      const same = !got ? null : info!.md5 ? (await md5(got.env)) === info!.md5 : info!.size === got.env.length ? null : false
      if (same) { setBase(run, name, got!.hash, R, L.store === 'notes' ? await partsOf(run, name, got!.hash, got!.env) : undefined); return }
      // versions (photos datées) : identiques, sauf deux appareils à la même milliseconde ; une taille ou
      // un md5 différent le prouve, sinon on garde celle d'ici sans la lire
      if (L.store === 'versions') { if (same === false) await versionClash(run, name, L); else state.files[name] = { l: L.hash, r: R }; return }
    }
    hooks.busy?.()
    if (lc && !rc) { if (!(await changedThere(run, name))) await upload(run, name, L) }
    else if (!lc && rc) {
      // un outil de synchro peut remplacer un fichier par une version PLUS ANCIENNE (dernier envoyé
      // au NAS ≠ dernier modifié) : une note n'est jamais remplacée par une plus ancienne
      if (L.store === 'notes') { if (await resolveConflict(run, name, L)) run.again = true }
      else if (L.store === 'versions') await versionClash(run, name, L) // une version n'est jamais écrasée
      else await download(run, name, L)
    } else if (L.store === 'versions') await versionClash(run, name, L)
    else if (await resolveConflict(run, name, L)) run.again = true
  }
}

/** empreintes provisoires (WebDAV : relevées d'un coup après chaque famille) → vraies */
async function settle(run: Round) {
  const { st, state } = run
  const m = await st.settle?.()
  if (m?.size) for (const b of Object.values(state.files)) { const f = m.get(b.r); if (f) b.r = f }
}

/** Famille par famille (images avant notes), plusieurs transferts à la fois dans chaque famille. */
async function transfer(run: Round, sorted: string[]): Promise<void> {
  const { st, hooks, rep, stateKey, state, keptAssets, keptUnused } = run
  const changedBefore = rep.changedNotes.length
  let done = 0, ops = 0
  hooks.progress?.(0, sorted.length)
  for (const store of ORDER) {
    const queue = sorted.filter((n) => STORE[n[0]] === store)
    const worker = async () => {
      for (let name = queue.shift(); name !== undefined; name = queue.shift()) {
        const moved = rep.up + rep.down + rep.deleted
        try { await step(run, name) } catch (e) { queue.length = 0; throw e } // une erreur arrête les autres
        hooks.progress?.(++done, sorted.length)
        // reprise possible si coupé : l'état est rangé tous les 100 transferts (pas à chaque fichier examiné)
        if (rep.up + rep.down + rep.deleted !== moved && ++ops % 100 === 0) await db.put('meta', state, stateKey)
      }
    }
    try { await Promise.all(Array.from({ length: st.parallel ?? PARALLEL }, worker)) } finally { await settle(run).catch(() => {}) }
    await hooks.storeDone?.(store, rep)
  }
  // audit 0.3.8 bis (M2) : les images passent avant les notes. Une note arrivée dans ce passage (version
  // restaurée ailleurs, image recollée) peut utiliser de nouveau un fichier joint retiré d'ici : il revient
  // maintenant, sans attendre le passage suivant (seulement ceux-là, revus une fois)
  if (keptUnused.length && rep.changedNotes.length > changedBefore) {
    run.used = null
    const now = (await usedHere(run)) ?? new Set<string>()
    for (const name of keptUnused) if (now.has(keptAssets.get(name)!)) await download(run, name)
  }
}

/** Copies « en conflit » laissées par un outil de synchro : dans l'historique de la note, puis effacées. */
async function conflictCopies(run: Round): Promise<void> {
  const { st, hooks, rep, dataKey, names, remoteList } = run
  for (const f of remoteList) {
    const m = CONFLICT_RE.exec(f.name)
    if (!m || NAME_RE.test(f.name)) continue
    hooks.busy?.()
    const data = await st.read(f.name)
    if (!data) continue
    try {
      const r = decode(await envelope.open(dataKey, data))
      if (r.s !== 'notes' || (await fileName(names, 'notes', r.k)) !== 'n/' + m[1]) throw new Error()
      const n = r.v as Note
      await db.put('versions', { noteId: n.id, t: await freeVersionT(run, n.id, n.updated), saved: Date.now(), title: n.title, doc: n.doc, why: 'Copie en conflit trouvée dans le stockage' } satisfies Version)
      rep.conflicts.push(n.title || 'Sans titre')
      await st.remove(f.name)
      run.again = true
    } catch { rep.rejected.push(f.name) }
  }
}

/** Fichier modifié des deux côtés : la plus récente gagne, l'autre va dans l'historique. */
async function resolveConflict(run: Round, name: string, L: Local): Promise<boolean> {
  const { state, remote } = run
  const got = await fetchRemote(run, name)
  if (!got) return false
  const { store } = got
  if (store === 'assets') {
    // contenu identique par construction (l'empreinte est le nom) : on garde celui d'ici
    state.files[name] = { l: L.hash, r: remote.get(name)! }
    return false
  }
  return store === 'meta' ? resolveMeta(run, name, L, got) : resolveNote(run, name, L, got)
}

/** Un fichier distant déchiffré et vérifié. */
type Remote = NonNullable<Awaited<ReturnType<typeof fetchRemote>>>

/**
 * Empreinte des réglages tels qu'ils étaient à la dernière synchro (Base.m), pour ceux qui n'en ont pas encore : la
 * valeur d'ici est celle de la base (même enveloppe). Changée depuis : rien, la fusion se rabat sur la règle d'avant.
 */
async function fillSettings(run: Round): Promise<void> {
  const { vault, names, state, dataKey } = run
  for (const key of TREE_KEYS) {
    const b = state.files[await memoName(vault.header.id, names, 'meta', key)]
    if (!b || b.m !== undefined) continue
    const rec = await db.rawGet('meta', key)
    if (rec === undefined) continue
    const env = await sealedEnv('meta', key, rec)
    if ((await envSha(env)) !== b.l) continue
    try { b.m = printOf(decode(await envelope.open(dataKey, env)).v) } catch (e) { console.warn('Trame : réglage illisible, empreinte non calculée', key, e) }
  }
}

/** Réglage modifié des deux côtés : fusion quand elle est connue, sinon celui d'ici gagne. */
async function resolveMeta(run: Round, name: string, L: Local, { rec, data }: Remote): Promise<boolean> {
  const { vault, rep, state, names, remote } = run
  if (rec.k === 'folders' || rec.k === LOG_KEY) {
    // dossiers changés des deux côtés : réunis, sauf ceux que le journal (des deux côtés) dit supprimés
    const logName = await memoName(vault.header.id, names, 'meta', LOG_KEY)
    const theirLog = rec.k === LOG_KEY ? (rec.v as FolderLog) : remote.has(logName) ? ((await fetchRemote(run, logName))?.rec.v as FolderLog | undefined) : undefined
    const myLog = await db.get<FolderLog>('meta', LOG_KEY)
    const log = mergeLogs(myLog, theirLog)
    const mine = (await db.get<string[]>('meta', 'folders')) ?? []
    let theirs: string[] = rec.k === 'folders' ? (rec.v as string[]) : []
    if (rec.k === LOG_KEY) {
      const fName = await memoName(vault.header.id, names, 'meta', 'folders')
      if (remote.has(fName)) theirs = ((await fetchRemote(run, fName))?.rec.v as string[] | undefined) ?? []
    }
    const merged = mergeFolders(mine, theirs, log)
    const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
    const ownChanged = !same(merged, mine) || !same(log, myLog ?? {})
    if (rec.k === 'folders' && same(merged, theirs) && !ownChanged) { await upload(run, name, L); return false }
    if (ownChanged) {
      await db.putMany([{ store: 'meta', value: merged, key: 'folders' }, { store: 'meta', value: log, key: LOG_KEY }])
      rep.changedNotes.push('') // force un rafraîchissement des dossiers
      return true // envoyé au tour suivant
    }
    await upload(run, name, L)
    return false
  }
  const was = state.files[name]?.m
  if (was !== undefined || rec.k === MOD_KEY || rec.k === TPL_KEY || rec.k === PORTS_KEY || rec.k === MEMOS_KEY || rec.k === LINKS_KEY || rec.k === GRAPH_KEY || rec.k === BLUR_KEY || rec.k === PROJ_KEY || INK_LISTS.has(rec.k)) {
    // réglages modifiés des deux côtés : fusion (le plus récent gagne, modèle par modèle ; icônes et
    // schémas du dessin réunis par id, audit 0.3.8 v4 données I1)
    const mine = await db.get<never>('meta', rec.k)
    const both = was !== undefined && mine !== undefined ? mergeSetting(rec.k, mine, rec.v, was) : undefined
    const merged = both !== undefined ? (rec.k === LINKS_KEY ? withRemoved(both as LinkStore, mine, rec.v as LinkStore) : both)
      : rec.k === MOD_KEY ? mergeModules(mine, rec.v as ModuleState) : rec.k === TPL_KEY ? mergeTemplates(mine, rec.v as TemplateStore)
      : rec.k === PORTS_KEY ? mergePorts(mine, rec.v as PortStore)
      : rec.k === MEMOS_KEY ? mergeMemos(mine, rec.v as MemoStore)
      : rec.k === GRAPH_KEY ? mergeGraphPrefs(mine, rec.v as GraphPrefs) : rec.k === BLUR_KEY ? mergeBlur(mine, rec.v as BlurPrefs) : rec.k === PROJ_KEY ? mergeProjects(mine, rec.v) : INK_LISTS.has(rec.k) ? mergeInkList(mine, rec.v) : mergeLinks(mine, rec.v as LinkStore)
    if (stable(merged) === stable(rec.v)) {
      if ((await stillHere(L)) !== true) { rep.postponed++; return false }
      await storeRaw('meta', rec.k, data, rec.v); state.files[name] = { l: await sha(data), r: remote.get(name)! }; rep.changedNotes.push(''); return false
    }
    if (stable(merged) === stable(mine)) { await upload(run, name, L); return false }
    await db.put('meta', merged, rec.k) // mélange des deux : écrit ici, envoyé au tour suivant
    rep.changedNotes.push('')
    return true
  }
  await upload(run, name, L)
  return false
}

/** Note modifiée des deux côtés : la plus récente gagne, l'autre va dans l'historique. */
async function resolveNote(run: Round, name: string, L: Local, { rec, data }: Remote): Promise<boolean> {
  const { hooks, rep, state, remote } = run
  const id = rec.k
  if (hooks.isDirty(id)) { rep.postponed++; return false }
  // enregistrée ici depuis l'examen (ou effacée) : on décidera au tour suivant, sur la bonne version
  if ((await stillHere(L)) !== true) { rep.postponed++; return false }
  const theirs = rec.v as Note
  const mine = await db.get<Note>('notes', id)
  if (!mine) { rep.postponed++; return false }
  if (JSON.stringify(mine) === JSON.stringify(theirs)) {
    const c = fingerprint(mine)
    rememberParts(L.hash, c)
    state.files[name] = { ...state.files[name], l: L.hash, r: remote.get(name)!, c }
    return false
  }
  const base = state.files[name]
  const dh = await sha(data)
  /**
   * La nôtre doit repartir : réécrite ici plus récente que les deux (nouvelle enveloppe). Renvoyer la
   * même enveloppe ferait croire à l'autre appareil, qui l'a déjà vue, à un retour en arrière : il
   * renverrait la sienne, et ainsi de suite (horloge décalée : ping-pong sans fin).
   */
  const reissue = async (): Promise<boolean> => {
    if ((await stillHere(L)) !== true) { rep.postponed++; return false }
    return writeUp({ ...mine, updated: Math.max(mine.updated, theirs.updated) + 1 })
  }
  /** Écrit cette note ici puis l'envoie (nouvelle enveloppe). */
  const writeUp = async (note: Note): Promise<boolean> => {
    await db.put('notes', note)
    const raw = await db.rawGet('notes', id)
    if (raw === undefined) return false
    const env = await sealedEnv('notes', id, raw)
    await upload(run, name, { store: 'notes', key: id, env, hash: await envSha(env) }, note)
    rep.changedNotes.push(id)
    return true
  }
  // un ANCIEN contenu déjà vu ici remis en place (outil de synchro, vieille sauvegarde) → on renvoie la nôtre
  if (base && L.hash === base.l && base.p?.includes(dh)) { await reissue(); return false }
  if (base && L.hash === base.l && theirs.updated >= mine.updated) {
    // rien n'a changé ici : simple mise à jour venue d'ailleurs. (Les heures ne reculent jamais pour une
    // note : NoteStore.update prend au moins l'heure précédente + 1, même si l'horloge de l'appareil retarde.)
    // Sinon (copie plus ancienne apparue là-bas) : traitée comme un conflit, la perdante va dans l'historique.
    if ((await stillHere(L)) !== true) { rep.postponed++; return false }
    if (base.o !== undefined) {
      // seulement ce qui a été écrit ici : un titre envoyé d'ici et repris là-bas avec un nouveau texte n'a rien perdu
      const w = base.w ?? 'td', title = w.includes('t') && mine.title !== theirs.title, doc = w.includes('d') && stable(mine.doc) !== stable(theirs.doc)
      if (title || doc) run.replaced.push({ mine, sent: base.o, title, doc })
    }
    await storeRaw('notes', id, data, theirs)
    setBase(run, name, dh, remote.get(name)!, theirs)
    rep.changedNotes.push(id)
    rep.down++
    return false
  }
  // modifiée des deux côtés : la plus récente gagne ; à égalité, la même règle sur chaque appareil (empreinte)
  const theirsWins = theirs.updated !== mine.updated ? theirs.updated > mine.updated : dh > L.hash
  /** dernier changement, rangement discret compris (arbitre dossier, corbeille, épingle) */
  const when = (n: Note) => Math.max(n.updated, n.moved ?? 0)
  // partie par partie quand la base les connaît (et que la nôtre a vraiment changé : sinon c'est une copie
  // plus ancienne apparue là-bas, traitée comme un conflit) : dossier déplacé d'un côté et texte tapé de
  // l'autre → la note garde les deux, sans conflit
  const { note: result, lost } = base?.c && L.hash !== base.l
    ? mergeNotes(mine, theirs, base.c, theirsWins, when(theirs) !== when(mine) ? when(theirs) > when(mine) : theirsWins)
    : { note: theirsWins ? theirs : mine, lost: theirsWins ? mine : theirs }
  if (lost) {
    // le texte perdant va TOUJOURS dans l'historique (une version par conflit, jamais à la place d'une autre)
    const t = await freeVersionT(run, id, lost.updated)
    await db.put('versions', {
      noteId: id, t, saved: Date.now(), title: lost.title, doc: lost.doc,
      why: CONFLICT_WHY,
    } satisfies Version)
    rep.conflicts.push(mine.title || theirs.title || 'Sans titre')
    rep.lost.push({ id, t, title: mine.title || theirs.title || 'Sans titre', here: lost === mine })
    if (lost === mine && base) delete base.s // dit ici même : pas une seconde fois quand l'historique d'ailleurs arrivera
  }
  if (result === theirs) {
    if ((await stillHere(L)) !== true) { rep.postponed++; return true }
    await storeRaw('notes', id, data, theirs)
    setBase(run, name, dh, remote.get(name)!, theirs)
    rep.changedNotes.push(id)
    rep.down++
  } else if (result === mine) await reissue()
  else {
    // un mélange des deux : écrit ici et envoyé (l'autre appareil, inchangé depuis, le reprend tel quel)
    if ((await stillHere(L)) !== true) { rep.postponed++; return true }
    await writeUp(result)
  }
  return true // la version perdante part au tour suivant
}

async function oneRound(vault: Vault, st: Storage, hooks: SyncHooks, rep: SyncReport, stateKey: string): Promise<boolean> {
  if (!vault.header || !vault.unlocked) throw new db.LockedError()
  const master = vault.masterCopy()
  try {
    const dataKey = await K.dataKey(master), names = await K.nameKey(master)
    let state = await readState(vault.header.id, stateKey)
    // relevée AVANT de lire la base : une écriture faite pendant la synchro la change, et sera vue au tour suivant
    const mark = db.changeMark()
    const remoteList = await st.list()
    const rinfo = new Map(remoteList.filter((f) => f.name === HEADER_FILE || NAME_RE.test(f.name)).map((f) => [f.name, f]))
    const remote = new Map([...rinfo].map(([n, f]) => [n, f.fp]))
    // panneau Synchronisation : ce que contient l'endroit (taille seulement si le stockage la donne pour tout)
    const sized = [...rinfo.values()]
    hooks.listed?.(sized.length, sized.every((f) => f.size !== undefined) ? sized.reduce((n, f) => n + (f.size ?? 0), 0) : undefined)
    // audit 0.3.8 : une base rangée pour un AUTRE endroit (autre onglet, ou endroit changé ailleurs) n'est pas
    // utilisée : un fichier présent ici et absent de cet endroit y passerait pour « supprimé là-bas », et serait
    // effacé d'ici. On repart d'une base vide, qui ne supprime jamais rien (tout est rapproché ou copié).
    // Une base sans marque d'endroit (Trame d'avant) reste celle de l'endroit réglé.
    const place = st.placeId ? await st.placeId().catch(() => undefined) : undefined
    if (state.place && place && state.place !== place) {
      console.warn('Trame : base de synchro d’un autre endroit, ignorée', { base: state.place, ici: place })
      state = { vault: state.vault, files: {} }
    }
    if (place) state.place = place
    // un sous-dossier ABSENT (pas vide) alors que la base en attendait des fichiers : stockage incomplet
    // (NAS à moitié monté, dossier déplacé) → on ne touche à rien, jamais une « liste vide »
    for (const d of st.missing ?? []) if (Object.keys(state.files).some((n) => n.startsWith(d + '/'))) throw new StorageEmptied(d)
    const run: Round = {
      vault: vault as OpenVault, st, hooks, rep, stateKey, state, dataKey, names, remoteList, rinfo, remote, local: new Map(),
      kept: new Set(), keptAssets: new Map(), keptNow: null, keptUnused: [], used: null, keptIds: null, damaged: new Set(), replaced: [], again: false,
    }
    if (await syncHeader(run)) return true
    await scanLocal(run)
    run.kept = await trimmedNames(run) // après le relevé de l'état d'ici, jamais avant
    await healDamaged(run)
    await fillSettings(run) // réglages synchronisés par une version d'avant

    const all = new Set([...run.local.keys(), ...[...remote.keys()].filter((n) => n !== HEADER_FILE), ...Object.keys(state.files).filter((n) => n !== HEADER_FILE)])
    const sorted = [...all].sort((a, b) => ORDER.indexOf(STORE[a[0]]) - ORDER.indexOf(STORE[b[0]]))
    await guardDeletions(run, sorted)
    await transfer(run, sorted)
    await conflictCopies(run)
    await keepUnseen(run)

    await fillSettings(run)
    // la marque n'est gardée que si tout est réglé : sinon le prochain passage refait tout
    state.mark = run.again || rep.postponed ? undefined : mark
    await db.put('meta', state, stateKey)
    await db.put('meta', Date.now(), 'sync:last')
    return run.again
  } finally { master.fill(0) }
}

/** Une heure de version libre pour cette note (deux versions ne peuvent pas avoir la même). */
export async function freeT(noteId: string, t: number): Promise<number> {
  const taken = await takenTimes(noteId)
  while (taken.has(t)) t++
  return t
}

/** Un fichier du stockage, déchiffré et vérifié (bon nom, bon magasin). null : absent. */
async function openRemote(dataKey: CryptoKey, names: CryptoKey, st: Storage, store: db.StoreName, k: string): Promise<{ data: Uint8Array; v: unknown } | null> {
  const name = await fileName(names, store, k)
  const data = await st.read(name)
  if (!data) return null
  const r = decode(await envelope.open(dataKey, data))
  if (r.s !== store || r.k !== k) throw new Error('fichier du stockage abîmé ou déplacé')
  return { data, v: r.v }
}

/**
 * audit 0.3.8 bis (M2) : relit dans un stockage synchronisé un fichier joint absent d'ici (retiré par « Alléger
 * l'historique ») qu'une note affichée utilise de nouveau, et le range ici. Rend vrai s'il est ici après coup,
 * faux s'il n'est pas dans ce stockage.
 */
export async function fetchAsset(vault: Vault, st: Storage, id: string): Promise<boolean> {
  if (!vault.header || !vault.unlocked) throw new db.LockedError()
  if ((await db.rawGet('assets', id).catch(() => undefined)) !== undefined) return true
  const master = vault.masterCopy()
  try {
    const a = await openRemote(await K.dataKey(master), await K.nameKey(master), st, 'assets', id)
    if (!a) return false
    await db.putRaw('assets', [{ key: id, rec: { id, [db.ENC]: a.data } }])
    return true
  } finally { master.fill(0) }
}

/**
 * Relit dans un stockage synchronisé une version retirée de cet appareil (« Alléger l'historique »), avec
 * les fichiers joints qui manquent ici pour l'afficher (rangés ici, toujours protégés côté stockage).
 * Vérifiée comme à la synchro (déchiffrée, bon nom, bon magasin). null : absente de ce stockage.
 */
export async function fetchVersion(vault: Vault, st: Storage, noteId: string, t: number): Promise<Version | null> {
  if (!vault.header || !vault.unlocked) throw new db.LockedError()
  const master = vault.masterCopy()
  try {
    const dataKey = await K.dataKey(master), names = await K.nameKey(master)
    const open = (store: db.StoreName, k: string) => openRemote(dataKey, names, st, store, k)
    const got = await open('versions', `${noteId}\u0000${t}`)
    if (!got) return null
    const v = got.v as Version
    if (v.noteId !== noteId || v.t !== t) throw new Error('fichier du stockage abîmé ou déplacé')
    // images de la version absentes ici : relues aussi (sinon l'aperçu et la restauration seraient vides)
    for (const m of JSON.stringify(v.doc ?? null).matchAll(/asset:([0-9a-f]{40})/g)) {
      const id = m[1]
      if ((await db.rawGet('assets', id).catch(() => undefined)) !== undefined) continue
      const a = await open('assets', id).catch(() => null)
      if (a) await db.putRaw('assets', [{ key: id, rec: { id, [db.ENC]: a.data } }]).catch((e) => console.warn('Trame : fichier joint d’une ancienne version', e))
    }
    return v
  } finally { master.fill(0) }
}
