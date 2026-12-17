/**
 * Phrase de passe façon Diceware : des mots tirés au hasard (vrai hasard du navigateur) dans une liste
 * de 2048 mots français courants (liste BIP-39 française : mots distincts dès les 4 premières lettres).
 * 2048 = 2¹¹ : chaque mot apporte 11 bits ; 6 mots = 66 bits, puis Argon2id étire encore le tout.
 */
export const WORDS = 6

/** Tirage uniforme d'indices < 2048 (11 bits pris sur 16 : aucun biais). */
export function indices(n: number, rnd: (a: Uint16Array<ArrayBuffer>) => Uint16Array = (a) => crypto.getRandomValues(a)): number[] {
  return [...rnd(new Uint16Array(n))].map((x) => x & 0x7ff)
}

/** Enlève les accents (plus simple à taper sur tous les claviers), garde les mots en minuscules. */
export const plain = (w: string) => w.normalize('NFD').replace(/[\u0300-\u036f]/g, '')

export async function passphrase(n = WORDS): Promise<string> {
  const { wordlist } = await import('@scure/bip39/wordlists/french.js')
  if (wordlist.length !== 2048) throw new Error('liste de mots inattendue')
  return indices(n).map((i) => plain(wordlist[i])).join('-')
}

/** Force en bits d'une phrase de `n` mots. */
export const bits = (n = WORDS) => n * 11
