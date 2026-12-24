import { describe, expect, it } from 'vitest'
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { findTopics } from '../src/aide/search'
import { FEATURED, THEMES, TOPICS } from '../src/aide/topics'
import { GUIDED } from '../src/aide/guided'
import { GUIDES } from '../src/aide/guides'
import { render } from '../src/aide/pages'
import { rich } from '../src/aide/render'

const first = (q: string) => findTopics(TOPICS, q)[0]?.id

describe('aide : recherche', () => {
  it.each([
    ['couleur tableau', 'couleur-tableau'], ['Comment changer la couleur des tableaux ?', 'couleur-tableau'], ['mettre de la couleur dans un tablo', 'couleur-tableau'],
    ['commentaire', 'commenter'], ['comantaire', 'commenter'], ['comment mettre un commentaire', 'commenter'], ['drive', 'lien-drive'], ['partager par google drive', 'lien-drive'], ['raccourci clavier', 'raccourcis'],
    ['j’ai perdu ma note supprimée', 'corbeille'], ['fusioner cellules', 'fusionner'], ['sauvegarde', 'sauvegarder'],
  ])('« %s »', (q, id) => expect(first(q)).toBe(id))
  it('chaque fiche se trouve par son titre', () => expect(TOPICS.filter((t) => !findTopics(TOPICS, t.title).slice(0, 3).includes(t)).map((t) => t.id)).toEqual([]))
  it('rien pour un mot qui n’existe pas, ou une recherche vide', () => { expect(findTopics(TOPICS, 'zzzzz')).toEqual([]); expect(findTopics(TOPICS, '  ')).toEqual([]) })
})

describe('aide : fiches', () => {
  const ids = TOPICS.map((t) => t.id)
  it('identifiants uniques, utilisables dans une adresse', () => { expect(new Set(ids).size).toBe(ids.length); expect(ids.filter((x) => !/^[a-z0-9-]{1,40}$/.test(x))).toEqual([]) })
  it('renvois et mises en avant existent', () => expect([...TOPICS.flatMap((t) => t.see), ...FEATURED].filter((x) => !ids.includes(x))).toEqual([]))
  it('chaque fiche a un thème', () => expect(TOPICS.filter((t) => !THEMES.some(([id]) => id === t.theme))).toEqual([]))
  it('un guide pour chaque fiche annoncée, et pas d’autre', () => {
    expect(Object.keys(GUIDES).sort()).toEqual([...GUIDED].sort())
    expect([...GUIDED].filter((x) => !ids.includes(x))).toEqual([])
  })
  it('chaque image et chaque film sont là, aucun en trop', () => {
    const dir = join(__dirname, '../site/aide'), { media } = render(() => null)
    expect(media.filter((f) => !existsSync(join(dir, f)))).toEqual([])
    const used = new Set(media)
    expect(['img', 'm'].flatMap((d) => readdirSync(join(dir, d)).map((f) => `${d}/${f}`)).filter((f) => !used.has(f))).toEqual([])
  })
  it('aucun style en ligne (interdit par la page), boutons dessinés', () => {
    expect(render(() => null).pages.filter((p) => / style=|<script/.test(p.body)).map((p) => p.path)).toEqual([])
    expect(rich('Touche {Aa} & ⦃vlan⦄ <b>')).toBe('Touche <span class="a-k">Aa</span> &amp; {vlan} &lt;b&gt;')
  })
})
