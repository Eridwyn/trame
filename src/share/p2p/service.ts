/**
 * Service de partage de cet appareil : démarre AVANT l'ouverture du coffre (il sert aussi coffre verrouillé),
 * un seul par navigateur ou par Trame.exe (verrou), et seulement s'il y a des partages en cours.
 */
import { ShareHost, announceRevoke, type HostState } from './host'
import { listServed, getServedInfo, getSealed, delServed, isLive, servedVersion, pendingRevokes, doneRevokes, type ServedRec } from './served'
import { isDesktop } from '../../platform/desktop'

import { RDV } from './config'

const hosts = new Map<string, ShareHost>()
const listeners = new Set<(s: SharingStatus) => void>()
let served = 0
/** moitiés de clé connues par la liste de liens (coffre ouvert) : y compris les liens que cet appareil ne sert pas */
let vaultHalves: { host: string; share: string; k: string; until: number | null }[] = []
export function setVaultHalves(l: typeof vaultHalves) { vaultHalves = l }
let lockHeld = false, lockAsked = false
let expiryTimer: ReturnType<typeof setTimeout> | undefined
/** elsewhere : un autre onglet de ce navigateur sert les liens (celui-ci attend son tour) */
export interface SharingStatus { state: HostState; served: number; active: number; elsewhere: boolean }
let active = 0

export function sharingStatus(): SharingStatus {
  const states = [...hosts.values()].map((h) => h.state)
  const state: HostState = states.includes('online') ? 'online' : states.includes('connecting') ? 'connecting' : states.includes('error') ? 'error' : 'off'
  return { state, served, active, elsewhere: !lockHeld && lockAsked }
}
export function onSharing(f: (s: SharingStatus) => void): () => void { listeners.add(f); return () => listeners.delete(f) }
const emit = () => { const s = sharingStatus(); for (const f of listeners) f(s) }

/**
 * Un seul appareil-hôte par profil de navigateur (plusieurs onglets ouverts : un seul sert). Les autres onglets
 * attendent leur tour : quand l'onglet qui sert se ferme, l'un d'eux prend le relais.
 */
function takeLock(): boolean {
  if (!('locks' in navigator)) return true
  if (!lockAsked) {
    lockAsked = true
    void navigator.locks.request('trame-partage-hote', () => {
      lockHeld = true
      void startSharing()
      return new Promise<void>(() => { /* gardé tant que la page vit */ })
    })
  }
  return lockHeld
}

async function openPort(ip: string, port: number) {
  const { invoke } = await import('@tauri-apps/api/core')
  return invoke<{ ip: string; port: number } | null>('upnp_ouvrir', { ip, port })
}
async function closePort(port: number) {
  const { invoke } = await import('@tauri-apps/api/core')
  await invoke('upnp_fermer', { port })
}

/** Révocations pas encore reçues par le point de rendez-vous (hors ligne au moment de révoquer) : renvoyées. */
let flushing: Promise<void> | null = null
export function flushRevokes(): Promise<void> {
  return (flushing ??= (async () => {
    try {
      const list = await pendingRevokes()
      const byHost = new Map<string, typeof list>()
      for (const r of list) byHost.set(r.host, [...(byHost.get(r.host) ?? []), r])
      for (const [host, rs] of byHost) {
        if (await announceRevoke(RDV, host, rs[0].secret, rs.map((r) => ({ share: r.share, until: r.until })))) await doneRevokes(rs.map((r) => r.share))
      }
    } catch (e) { console.warn('Trame : révocations à annoncer', e) } finally { flushing = null }
  })())
}

/** Révoqué ailleurs (annoncé par le point de rendez-vous) : plus servi ici. */
async function dropRevoked(shares: string[]) {
  let n = 0
  for (const s of shares) if (await getServedInfo(s).catch(() => undefined)) { await delServed(s).catch(() => undefined); n++ }
  if (n) void startSharing()
}

/** Démarre (ou complète) le service : un lien de connexion par identifiant d'hôte utilisé par un partage en cours. */
export async function startSharing(): Promise<void> {
  if (typeof RTCPeerConnection === 'undefined') return
  let all: ServedRec[]
  try { all = await listServed() } catch { return }
  void flushRevokes()
  const recs = all.filter((r) => isLive(r))
  active = recs.length
  // prochaine échéance : le service se remet à jour (et Trame.exe quitte la barre des tâches s'il n'y a plus rien)
  clearTimeout(expiryTimer)
  const next = Math.min(...recs.map((r) => r.expires ?? Infinity))
  if (Number.isFinite(next)) expiryTimer = setTimeout(() => void startSharing(), Math.min(Math.max(next - Date.now(), 0) + 1000, 864e5))
  void setBackground(recs.length > 0)
  if (!recs.length) { for (const h of hosts.values()) h.stop(); hosts.clear(); emit(); return }
  if (!takeLock()) { emit(); return }
  const groups = new Map(recs.map((r) => [r.host, r.secret]))
  for (const [id, h] of hosts) if (!groups.has(id)) { h.stop(); hosts.delete(id) }
  for (const [hostId, secret] of groups) {
    if (hosts.has(hostId)) continue
    const h = new ShareHost({
      rdv: RDV, hostId, secret,
      lookup: async (share) => {
        // audit 0.3.8 : petites données d'abord ; la version complète n'est lue qu'au moment de l'envoyer
        const r = await getServedInfo(share)
        if (!r || r.host !== hostId || !isLive(r)) return null
        return { auth: r.auth, expires: r.expires, v: servedVersion(r), sealed: () => getSealed(share) }
      },
      shares: async () => (await listServed()).filter((r) => r.host === hostId && isLive(r)).map((r) => r.share),
      halves: async () => {
        const m = new Map((await listServed()).filter((r) => r.host === hostId && isLive(r) && r.half).map((r) => [r.share, { share: r.share, k: r.half!, until: r.expires }]))
        for (const h of vaultHalves) if (h.host === hostId && !m.has(h.share) && (h.until === null || h.until > Date.now())) m.set(h.share, { share: h.share, k: h.k, until: h.until })
        return [...m.values()]
      },
      onRevoked: (shares) => void dropRevoked(shares),
      openPort: isDesktop() ? openPort : undefined,
      closePort: isDesktop() ? closePort : undefined,
      onState: emit,
      onServe: (_s, ok) => { if (ok) { served++; emit() } },
    })
    hosts.set(hostId, h)
    h.start()
  }
  emit()
}

/** Trame.exe : tant qu'un partage est en cours, fermer la fenêtre la range dans la barre des tâches. */
async function setBackground(on: boolean) {
  if (!isDesktop()) return
  const { setKeepInTray } = await import('../../platform/desktop')
  await setKeepInTray(on)
}
