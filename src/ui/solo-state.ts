/** Fenêtres séparées (0.3.12) : cette fenêtre-ci est-elle une note ouverte à part, et laquelle ? */
import { isDesktop } from '../platform/desktop'

/** Trame.exe seulement (dans un navigateur, l'essai e2e les ouvre en vraies fenêtres du navigateur). */
export const windowsOk = (): boolean => isDesktop() || import.meta.env.VITE_E2E === '1'

const asked = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('note')
/** Note de cette fenêtre séparée ; null dans la fenêtre principale. */
export const soloNote: string | null = asked && /^[\w-]{1,80}$/.test(asked) && windowsOk() ? asked : null

/** Canal entre la fenêtre principale et les notes ouvertes à part (même ordinateur, même origine). */
export const WINDOWS_CHANNEL = 'trame-fenetres'
/** Taille de la dernière fenêtre séparée, reprise pour la suivante. */
export const SIZE_KEY = 'trame-fenetre-taille'

/** Vers la fenêtre principale. `call` : numéro repris dans la réponse. */
export type ToMain =
  | { t: 'hello'; note: string }
  | { t: 'call'; note: string; n: string; op: string; args: unknown[] }
  | { t: 'done'; note: string; n: string; ok: boolean }
/** Vers une fenêtre de note (`note` absent : vers toutes). */
export type ToSolo =
  | { t: 'key'; note: string; key: CryptoKey; header: unknown }
  | { t: 'ready' }
  | { t: 'ack'; note: string; n: string; value?: unknown; error?: string }
  | { t: 'commit'; note: string; n: string }

/** Deux carrés superposés : « dans une fenêtre à part » (bouton, menu, liste). */
export const WINDOW_ICON = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="8" width="13" height="13" rx="2"/><path d="M8 8V5a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-3"/></svg>'
/** Posé par « Déverrouiller » dans une fenêtre séparée quand la principale était cachée : elle se cache à nouveau ensuite. */
export const HIDE_AGAIN = 'trame-recacher'
