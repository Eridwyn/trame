/**
 * Service de partage de cet appareil : démarre AVANT l'ouverture du coffre (il sert aussi coffre verrouillé),
 * un seul par navigateur ou par Trame.exe (verrou), et seulement s'il y a des partages en cours.
 */
import { ShareHost, type HostState } from './host'
import { listServed, getServed, isLive, type ServedRec } from './served'
import { isDesktop } from '../../platform/desktop'

import { RDV } from './config'

const hosts = new Map<string, ShareHost>()
const listeners = new Set<(s: SharingStatus) => void>()
let served = 0
let lockTaken: Promise<boolean> | null = null
export interface SharingStatus { state: HostState; served: number; active: number }
let active = 0

export function sharingStatus(): SharingStatus {
  const states = [...hosts.values()].map((h) => h.state)
  const state: HostState = states.includes('online') ? 'online' : states.includes('connecting') ? 'connecting' : states.includes('error') ? 'error' : 'off'
  return { state, served, active }
}
export function onSharing(f: (s: SharingStatus) => void): () => void { listeners.add(f); return () => listeners.delete(f) }
const emit = () => { const s = sharingStatus(); for (const f of listeners) f(s) }

/** Un seul appareil-hôte par profil de navigateur (plusieurs onglets ouverts : un seul sert). */
function takeLock(): Promise<boolean> {
  if (!('locks' in navigator)) return Promise.resolve(true)
  return (lockTaken ??= new Promise((res) => {
    void navigator.locks.request('trame-partage-hote', { ifAvailable: true }, (l) => {
      if (!l) { res(false); return undefined }
      res(true)
      return new Promise<void>(() => { /* gardé tant que la page vit */ })
    })
  }))
}

async function openPort(ip: string, port: number) {
  const { invoke } = await import('@tauri-apps/api/core')
  return invoke<{ ip: string; port: number } | null>('upnp_ouvrir', { ip, port })
}

/** Démarre (ou complète) le service : un lien de connexion par identifiant d'hôte utilisé par un partage en cours. */
export async function startSharing(): Promise<void> {
  if (typeof RTCPeerConnection === 'undefined') return
  let recs: ServedRec[]
  try { recs = (await listServed()).filter((r) => isLive(r)) } catch { return }
  active = recs.length
  void setBackground(recs.length > 0)
  if (!recs.length) { for (const h of hosts.values()) h.stop(); hosts.clear(); emit(); return }
  if (!(await takeLock())) return
  const groups = new Map(recs.map((r) => [r.host, r.secret]))
  for (const [id, h] of hosts) if (!groups.has(id)) { h.stop(); hosts.delete(id) }
  for (const [hostId, secret] of groups) {
    if (hosts.has(hostId)) continue
    const h = new ShareHost({
      rdv: RDV, hostId, secret,
      lookup: async (share) => {
        const r = await getServed(share)
        if (!r || r.host !== hostId || !isLive(r)) return null
        return { auth: r.auth, expires: r.expires, sealed: async () => r.sealed }
      },
      openPort: isDesktop() ? openPort : undefined,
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
