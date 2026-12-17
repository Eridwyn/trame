import { describe, it, expect } from 'vitest'
import { parseVars, fill, mergeTemplates, type Template } from '../src/modules/commandes'
import { profileOf, mergeModules, PROFILES } from '../src/modules/modules'

describe('commandes à variables', () => {
  it('trouve les variables une seule fois, avec valeur par défaut et choix', () => {
    const v = parseVars('ip {ip} {masque=255.255.255.0}\nping {ip}\nproto {proto=tcp|udp} {{pas une variable}}')
    expect(v).toEqual([
      { name: 'ip', def: '', choices: null },
      { name: 'masque', def: '255.255.255.0', choices: null },
      { name: 'proto', def: 'tcp', choices: ['tcp', 'udp'] },
    ])
  })
  it('remplit partout, garde les accolades doublées, montre les variables vides', () => {
    const out = fill('interface {if=Gi0/1}\n ip {ip} {masque}\n! {{x}} {if}', { if: 'Gi0/2', ip: '10.0.0.1' })
    expect(out).toBe('interface Gi0/2\n ip 10.0.0.1 <masque>\n! {x} Gi0/2')
  })
  it('accents et espaces dans les noms de variables', () => {
    expect(parseVars('{hôte} {nom du site}').map((v) => v.name)).toEqual(['hôte', 'nom du site'])
    expect(fill('ssh {hôte}', { hôte: 'sw1' })).toBe('ssh sw1')
  })
  it('synchro : fusion modèle par modèle, le plus récent gagne, suppressions comprises', () => {
    const t = (id: string, updated: number, extra: Partial<Template> = {}): Template => ({ id, name: id, body: '', updated, ...extra })
    const mine = { list: [t('a', 5, { body: 'ici' }), t('b', 1), t('c', 9)] }
    const theirs = { list: [t('a', 3, { body: 'là-bas' }), t('b', 4, { deleted: true }), t('d', 2)] }
    const m = mergeTemplates(mine, theirs)
    const byId = Object.fromEntries(m.list.map((x) => [x.id, x]))
    expect(byId.a.body).toBe('ici')
    expect(byId.b.deleted).toBe(true)
    expect(Object.keys(byId).sort()).toEqual(['a', 'b', 'c', 'd'])
  })
})

describe('modules et profils', () => {
  it('reconnaît un profil quel que soit l’ordre, sinon « perso »', () => {
    expect(profileOf([...PROFILES[0].on].reverse())).toBe('tssr')
    expect(profileOf(['agenda', 'modeles', 'tableau'])).toBe('simple')
    expect(profileOf(['tableau'])).toBe('perso')
    expect(profileOf([])).toBe('perso')
    expect(profileOf(['reseau'])).toBe('perso')
  })
  it('synchro : le choix le plus récent gagne', () => {
    const a = { profile: 'tssr', on: PROFILES[0].on, t: 10 }
    const b = { profile: 'simple', on: [], t: 20 }
    expect(mergeModules(a, b)).toBe(b)
    expect(mergeModules(b, a)).toBe(b)
    expect(mergeModules(undefined, a)).toBe(a)
  })
})

import { resolve } from '../src/modules/modules'
describe('nouveau module après un choix déjà enregistré', () => {
  it('profil tout prêt : suit la liste actuelle du profil (le nouveau module apparaît)', () => {
    expect(resolve({ profile: 'tssr', on: ['reseau', 'commandes', 'dessin', 'pdf', 'video'], t: 1 })).toContain('web')
    expect(resolve({ profile: 'simple', on: [], t: 1 })).toEqual(['tableau', 'modeles', 'agenda'])
  })
  it('choix personnalisé : ce qui était coché + les modules apparus depuis', () => {
    expect(resolve({ profile: 'perso', on: ['reseau'], t: 1 }).sort()).toEqual(['agenda', 'graphe', 'ia', 'modeles', 'reseau', 'tableau', 'web'])
    expect(resolve({ profile: 'perso', on: ['reseau'], t: 1, known: ['reseau', 'commandes', 'dessin', 'pdf', 'video', 'web'] })).toEqual(['reseau', 'ia', 'tableau', 'modeles', 'agenda', 'graphe'])
    expect(resolve({ profile: 'perso', on: ['reseau'], t: 1, known: ['reseau', 'commandes', 'dessin', 'pdf', 'video', 'web', 'ia'] })).toEqual(['reseau', 'tableau', 'modeles', 'agenda', 'graphe'])
    expect(resolve({ profile: 'perso', on: ['reseau'], t: 1, known: ['reseau', 'commandes', 'dessin', 'pdf', 'video', 'web', 'ia', 'tableau', 'graphe', 'modeles', 'agenda'] })).toEqual(['reseau'])
    // un choix fait avant l'arrivée des modèles de note : ils apparaissent
    expect(resolve({ profile: 'perso', on: ['reseau'], t: 1, known: ['reseau', 'commandes', 'dessin', 'pdf', 'video', 'web', 'ia', 'tableau', 'graphe'] })).toEqual(['reseau', 'modeles', 'agenda'])
  })
})

describe('modules inconnus ici (B8)', () => {
  it('un appareil pas à jour garde les modules qu’il ne connaît pas : ils ne se réactivent pas ailleurs', async () => {
    const { withUnknown, resolve } = await import('../src/modules/modules')
    // choix fait sur un appareil plus récent : « futur » connu et coupé, « autre » connu et allumé
    const before = { profile: 'perso', on: ['reseau', 'autre'], t: 1, known: ['reseau', 'dessin', 'futur', 'autre'] } as never
    const mine = { profile: 'perso', on: ['reseau'], t: 2, known: ['reseau', 'dessin'] } as never
    const saved = withUnknown(mine, before)
    expect(saved.known).toContain('futur')
    expect(saved.on).toContain('autre')
    expect(saved.on).not.toContain('futur')
    // l'appareil récent relit : « futur » reste coupé (il était connu), « autre » reste allumé
    const ids = resolve(saved)
    expect(ids).not.toContain('futur' as never)
    expect(withUnknown(mine, undefined)).toBe(mine)
  })
})
