/**
 * audit 0.3.8 (suite de l'audit 0.3.4, sécurité n°1) : après « Déconnecter » Google Drive ou Agenda, dire
 * à l'utilisateur quand l'accès n'a PAS pu être retiré chez Google, et comment le retirer lui-même.
 * Google retire d'un coup toute l'autorisation donnée à Trame (Drive et Agenda) : si l'autre est encore
 * branché sur cet appareil, Trame ne révoque pas (`forgetToken` rend 'kept'). Hors ligne, la révocation
 * envoyée sans attendre n'arrive pas non plus.
 */
import type { Forgot } from '../sync/google-auth'
import { dialog, toast } from './dom'

export const GOOGLE_ACCESS_URL = 'https://myaccount.google.com/connections'
const HOW = `Pour le retirer toi-même : ouvre ${GOOGLE_ACCESS_URL} (Compte Google → Sécurité → Vos connexions à des applis et services tiers), choisis « Trame », puis « Supprimer tous les accès ».`

/** Texte à montrer après la déconnexion, ou null si l'accès a bien été retiré (ou s'il n'y en avait pas). */
export function forgotNotice(f: Forgot, quoi: 'drive' | 'agenda', online = typeof navigator === 'undefined' || navigator.onLine !== false): string | null {
  const ici = quoi === 'drive' ? 'Google Drive est déconnecté de cet appareil' : 'Google Agenda est déconnecté de cet appareil'
  if (f === 'kept') {
    const autre = quoi === 'drive' ? 'Google Agenda' : 'la synchro Google Drive'
    return `${ici}, mais l’accès de Trame à ton compte Google n’a PAS été retiré chez Google : ${autre} est encore connecté ici, et Google retire les deux d’un coup. ${HOW} (cela arrêtera aussi ${autre}).`
  }
  if (f === 'revoked' && !online) return `${ici}, mais l’appareil semble hors ligne : Google n’a peut-être pas reçu le retrait de l’accès. ${HOW}`
  return null
}

/** Prévient (fenêtre) si l'accès reste ouvert chez Google ; sinon un simple message. */
export async function tellForgot(f: Forgot, quoi: 'drive' | 'agenda'): Promise<void> {
  const msg = forgotNotice(f, quoi)
  if (msg) { await dialog({ title: 'Accès Google encore ouvert', body: msg, cancel: false }); return }
  if (f === 'revoked') toast(quoi === 'drive' ? 'Accès de Trame à Google Drive retiré chez Google' : 'Google Agenda déconnecté, accès retiré chez Google')
}
