/** Chiffrement sans attendre (sealSync) : ce qui est écrit à la fermeture de l'onglet doit toujours se relire. */
import { describe, it, expect } from 'vitest'
import { CorruptError, isEnvelope, open, sealSync } from '../src/crypto/envelope'
import { dataKey, dataKeyRaw } from '../src/crypto/keys'

const utf8 = new TextEncoder()
const master = () => crypto.getRandomValues(new Uint8Array(32))

describe('sealSync puis open', () => {
  const cases: [string, Uint8Array][] = [
    ['un texte vide', new Uint8Array(0)],
    ['un octet', new Uint8Array([7])],
    ['des accents, des emojis et du JSON', utf8.encode(JSON.stringify({ title: 'Réseau de l’atelier 🧵', ip: '192.168.1.10/24' }))],
    ['tous les octets possibles', Uint8Array.from({ length: 256 }, (_, i) => i)],
    ['une longue note (2 Mo)', utf8.encode('Commutateur étage 2, port 14. '.repeat(70000))],
  ]
  for (const [name, plain] of cases) it(`rend à l'identique ${name}`, async () => {
    const key = master()
    const env = sealSync(await dataKeyRaw(key), plain)
    expect(isEnvelope(env)).toBe(true)
    expect(env[3], 'pas de compression annoncée').toBe(0)
    const back = await open(await dataKey(key), env)
    expect(back.length).toBe(plain.length)
    expect(Buffer.compare(back, plain)).toBe(0)
  })

  it('ne donne jamais deux fois la même enveloppe, ni le texte en clair', async () => {
    const raw = await dataKeyRaw(master()), plain = utf8.encode('mot de passe du NAS')
    const a = sealSync(raw, plain), b = sealSync(raw, plain)
    expect(Buffer.compare(a, b)).not.toBe(0)
    expect(Buffer.from(a).includes(Buffer.from(plain))).toBe(false)
  })

  it('refuse une autre clé, un contenu ou un en-tête modifié, un fichier coupé', async () => {
    const key = master(), env = sealSync(await dataKeyRaw(key), utf8.encode('Plan VLAN du siège'))
    const good = await dataKey(key)
    await expect(open(await dataKey(master()), env)).rejects.toThrow(CorruptError)
    for (const at of [3, 4, 16, env.length - 1]) { // drapeau de compression, tirage, contenu, sceau
      const bad = env.slice(); bad[at] ^= 1
      await expect(open(good, bad), `octet ${at}`).rejects.toThrow(CorruptError)
    }
    await expect(open(good, env.subarray(0, env.length - 1))).rejects.toThrow(CorruptError)
  })
})
