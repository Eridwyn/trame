import { describe, it, expect } from 'vitest'
import type { JSONContent } from '@tiptap/core'
import { Search, tagsOf } from '../src/ui/search'
import { Passages, keywords, parseKeywords, chunks, excerpt } from '../src/ai/retrieve'
import type { Note } from '../src/model'

/**
 * Non-régression (17/12) : « comment contruire un bon cv » ne trouvait pas la fiche CV, mais deux
 * longs cours Linux en PDF (409 et 281 pages) et une fiche NAT/PAT.
 */

const p = (t: string): JSONContent => ({ type: 'paragraph', content: [{ type: 'text', text: t }] })
let k = 0
const note = (title: string, folder: string, paras: string[]): Note =>
  ({ id: 'n' + ++k, title, folder, doc: { type: 'doc', content: paras.map(p) }, created: 0, updated: Date.now() - 30 * 864e5 } as Note)

// un « cours PDF » : des centaines de pages de texte courant, où reviennent « comment », « bon », « construire », « cvs »…
const LINUX = [
  'Comment fonctionne le noyau ? Un bon administrateur doit savoir construire son système pas à pas.',
  'La commande ls liste les fichiers, cd change de répertoire et pwd affiche le chemin courant.',
  'Pour construire un paquet Debian, on utilise dpkg-buildpackage ; un bon paquet respecte la charte.',
  'Les dépôts CVS et Subversion ont précédé Git ; comment migrer un ancien dépôt cvs vers git ?',
  'Le gestionnaire de services systemd démarre les unités ; journalctl affiche les journaux.',
  'Les permissions rwx se modifient avec chmod, le propriétaire avec chown et le groupe avec chgrp.',
  'Comment écrire un bon script shell ? Commencer par #!/bin/bash puis tester avec bash -n.',
  'Le fichier /etc/fstab décrit les montages ; mount -a les applique sans redémarrer.',
]
const pages = (n: number, seed: number) => Array.from({ length: n }, (_, i) => `Page ${i + 1}. ` + Array.from({ length: 6 }, (_x, j) => LINUX[(i * 3 + j + seed) % LINUX.length]).join(' '))

const CV = note('FICHE 5-CV-Avant-Après', 'Formation TSSR/Fiches insertion pro (CV)', [
  'CV AVANT / APRES : exemple de reconversion vers le métier de technicien systèmes et réseaux.',
  'Mettre en avant les compétences techniques acquises en formation, puis les expériences passées reformulées.',
  'Le recruteur lit un CV en quelques secondes : titre clair, accroche, une page, mots-clés de l’offre.',
])
const SIBLINGS = [1, 2, 3, 4].map((i) => note(`FICHE ${i}-${['Projet pro', 'Lettre de motivation', 'Entretien', 'LinkedIn'][i - 1]}`, 'Formation TSSR/Fiches insertion pro (CV)', ['Fiche de préparation à la recherche d’emploi.']))
const NAT = note('Fiche NAT/PAT (Cisco)', 'Formation TSSR/Réseau', ['ip nat inside source list 1 interface g0/0 overload', 'Comment construire une bonne règle NAT : définir inside et outside.'])
const PDF1 = note('12 - Reprenez-le-controle-avec-Linux-TSSR-EEDN', 'Formation TSSR/Linux', pages(409, 0))
const PDF2 = note('13 - les-cahiers-du-debutant-Debian-13-Trixie', 'Formation TSSR/Linux', pages(281, 4))
const VLAN = note('Configurer un VLAN', 'Formation TSSR/Réseau', ['vlan 10 name ADMIN', 'switchport access vlan 10'])
const IP = note('Plan d’adressage IP du labo', 'Formation TSSR/Réseau', ['Serveur DHCP 192.168.50.10, passerelle 192.168.50.254.'])
const NOTES = [CV, ...SIBLINGS, NAT, PDF1, PDF2, VLAN, IP]
const title = (id: string) => NOTES.find((n) => n.id === id)!.title

const search = new Search()
search.sync(NOTES)
const idx = new Passages()
const ready = idx.sync(NOTES, (id) => search.text(id), (id) => tagsOf(search.text(id)))

describe('« Questions à mes notes » : choix des extraits', () => {
  it('le cas du 17/12 : « comment contruire un bon cv » trouve la fiche CV, sans IA', async () => {
    await ready
    const r = idx.find('comment contruire un bon cv')
    expect(title(r[0].id)).toBe('FICHE 5-CV-Avant-Après')
    expect(r[0].meta).toBe(true)
  })

  it('la recherche de la liste, elle, passait à côté (raison du module à part)', () => {
    const hits = (search.run('comment contruire un bon cv')?.hits ?? []).map((h) => title(h.id))
    expect(hits[0]).not.toBe('FICHE 5-CV-Avant-Après')
  })

  it('avec les mots-clés de l’IA, la fiche CV reste devant les gros PDF', async () => {
    await ready
    const r = idx.find('comment contruire un bon cv', { extra: ['CV', 'curriculum vitae', 'candidature', 'insertion pro', 'construire'] })
    expect(title(r[0].id)).toBe('FICHE 5-CV-Avant-Après')
    const pdf = r.findIndex((x) => x.id === PDF1.id)
    expect(pdf === -1 || pdf > 0).toBe(true)
  })

  it('mots de question ignorés, sigles courts gardés', () => {
    expect(keywords('comment contruire un bon cv ?')).toEqual(['contruire', 'cv'])
    expect(keywords('quelle ip pour le nat et le vlan')).toEqual(['ip', 'nat', 'vlan'])
  })

  it('« cv » ne trouve pas « cvs » (mot entier pour les sigles)', async () => {
    await ready
    const r = idx.find('cv')
    expect(r.map((x) => title(x.id))).not.toContain('12 - Reprenez-le-controle-avec-Linux-TSSR-EEDN')
  })

  it('sigles : nat, ip, vlan pèsent quand ils sont dans le titre', async () => {
    await ready
    expect(title(idx.find('comment faire du nat')[0].id)).toBe('Fiche NAT/PAT (Cisco)')
    expect(title(idx.find('quel vlan ?')[0].id)).toBe('Configurer un VLAN')
    expect(title(idx.find('plan ip du labo')[0].id)).toBe('Plan d’adressage IP du labo')
  })

  it('un long PDF envoie ses passages utiles, pas son début, et sans avantage de longueur', async () => {
    await ready
    const r = idx.find('migrer un dépôt cvs vers git')
    const pdf = r.find((x) => x.id === PDF1.id)!
    expect(pdf.parts.length).toBeGreaterThan(0)
    const text = search.text(PDF1.id)
    expect(text.length).toBeGreaterThan(100_000)
    const ex = excerpt(text, pdf.parts, 8000)
    expect(ex.length).toBeLessThanOrEqual(8000 + 20)
    expect(ex).toContain('cvs vers git')
  })

  it('une note modifiée est réindexée, une note supprimée oubliée', async () => {
    await ready
    const extra = note('Lettre au recruteur', 'Brouillons', ['Candidature spontanée'])
    await idx.sync([...NOTES, extra], (id) => (id === extra.id ? 'Candidature spontanée' : search.text(id)))
    expect(idx.find('candidature').some((x) => x.id === extra.id)).toBe(true)
    await idx.sync(NOTES, (id) => search.text(id))
    expect(idx.find('candidature').some((x) => x.id === extra.id)).toBe(false)
  })
})

describe('outils', () => {
  it('mots-clés de l’IA nettoyés', () => {
    expect(parseKeywords('CV, curriculum vitae, candidature\n- insertion pro; « recruteur »')).toEqual(['CV', 'curriculum vitae', 'candidature', 'insertion pro', 'recruteur'])
    expect(parseKeywords('<p>Voici une très longue phrase qui ne ressemble pas du tout à un mot-clé utile pour chercher</p>')).toEqual([])
  })
  it('passages de taille bornée, qui couvrent tout le texte', () => {
    const t = pages(30, 0).join(' ')
    const c = chunks(t)
    expect(c[0][0]).toBe(0)
    expect(c.at(-1)![1]).toBe(t.length)
    for (const [a, b] of c) expect(b - a).toBeLessThanOrEqual(1400)
  })
})
