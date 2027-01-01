import { describe, expect, it } from 'vitest'
import { fromText } from '../src/drawing/net/saisie'
import { tidy, applyPlaces } from '../src/drawing/net/tidy'
import { blurEl } from '../src/drawing/net/blur'
import { renumbered, rewrite, slotsOf, type InkEdit } from '../src/drawing/net/rewrite'
import type { InkDoc, InkEl } from '../src/drawing/net/types'
import { editsFor } from '../src/editor/net-edit'

const kind = (k?: string) => k || '?'
const make = () => {
  const d: InkDoc = { els: [], u: 1 }
  const r = fromText(d, kind, 'vlan 10 Compta 192.168.10.0/24\nR1 192.168.10.254/24 > SW1 Gi0/1\nPC-01 192.168.10.11/24 gw 192.168.10.254 > SW1 Fa0/1 vlan 10\nPC-02 192.168.10.112/24 gw 192.168.10.254 > SW1 Fa0/2 vlan 10')
  applyPlaces(d, kind, tidy(d, kind, undefined, r.fresh))
  return d
}
const node = (d: InkDoc, n: string): InkEl => d.els.find((e) => e.t === 'stamp' && e.p?.name === n)!
const edit = (d: InkDoc, value: string, text: string): InkEdit[] => slotsOf(d).filter((s) => s.value === value).map((s) => ({ keys: s.keys, block: value, at: 0, size: value.length, text }))

describe('le fil dans les schémas', () => {
  it('chaque adresse, avec sa machine ; une même passerelle une seule fois', () => {
    const d = make(), L = slotsOf(d)
    expect(L.filter((s) => s.value === '192.168.10.11').map((s) => s.lead + s.value + s.tail)).toEqual(['PC-01 · 192.168.10.11/24'])
    const gw = L.filter((s) => s.value === '192.168.10.254')
    expect(gw.map((s) => [s.who, s.keys.length])).toEqual([['R1', 1], ['', 2]])
    expect(gw[1].lead).toBe('Passerelle de PC-01 et PC-02 : ')
    expect(L.some((s) => s.value.includes('192.168.10.0/24') && s.lead === 'Zone · ')).toBe(true)
  })
  it('change l’adresse, la passerelle des autres, et les étiquettes qui la répètent', () => {
    const d = make(), r1 = node(d, 'R1'), E = edit(d, '192.168.10.254', '192.168.10.1')
    expect(rewrite(d, E).done.sort()).toEqual([0, 1])
    expect(r1.ifs![0].ip).toBe('192.168.10.1')
    expect([node(d, 'PC-01').p!.gw, node(d, 'PC-02').p!.gw]).toEqual(['192.168.10.1', '192.168.10.1'])
    expect(JSON.stringify(d.els)).not.toContain('192.168.10.254')
    expect(node(d, 'PC-02').ifs![0].ip).toBe('192.168.10.112')
  })
  it('un ancien dessin garde la forme de son étiquette', () => {
    const d: InkDoc = { els: [{ t: 'stamp', id: 'a', k: 'pc', lb: 'PC-9 (bureau)\n10.0.0.9 /24', p: { name: 'PC-9' }, pv: ['name'], ifs: [{ id: 'f', ip: '10.0.0.9' }] }, { t: 'line', a1: 'a', i1: 'f', l1: '10.0.0.9 →' }, { t: 'text', s: 'voir 10.0.0.9\net 10.0.0.90' as never }] }
    const t = slotsOf(d).find((s) => s.value.startsWith('voir'))!
    rewrite(d, [...edit(d, '10.0.0.9', '10.0.0.7'), { keys: t.keys, block: t.value, at: 5, size: 8, text: '10.0.0.7' }])
    expect([d.els[0].lb, d.els[1].l1, d.els[2].s]).toEqual(['PC-9 (bureau)\n10.0.0.7 /24', '10.0.0.7 →', 'voir 10.0.0.7\net 10.0.0.90'])
  })
  it('changé entre-temps : pas touché', () => {
    const d = make(), E = edit(d, '192.168.10.11', '192.168.10.5')
    node(d, 'PC-01').ifs![0].ip = '10.1.1.1'
    expect(rewrite(d, E).done).toEqual([])
    expect(node(d, 'PC-01').ifs![0].ip).toBe('10.1.1.1')
  })
  it('ce qui est flouté, recouvert ou sur un calque masqué n’est jamais rendu', () => {
    const d = make(), pc = node(d, 'PC-01')
    node(d, 'PC-02').p!.note = 'copie de 192.168.10.11'
    blurEl(pc)
    expect(JSON.stringify(slotsOf(d))).not.toMatch(/192\.168\.10\.11(?!\d)/)
    const all = slotsOf(d, '', true), hid = all.filter((x) => x.hid)
    expect(hid.find((x) => x.value === '192.168.10.11')).toMatchObject({ who: 'PC-01', tail: '' })
    expect(JSON.stringify(all.map(({ lead, tail, who }) => [lead, tail, who]))).not.toContain('192.168.10.11"')
    const m = make(); m.els.push({ t: 'rect', fl: 2, x1: -9999, y1: -9999, x2: 9999, y2: 9999 })
    expect(slotsOf(m)).toEqual([])
    const h = make(); h.lh = ['5']; node(h, 'PC-01').ly = 5
    expect(JSON.stringify(slotsOf(h))).not.toMatch(/192\.168\.10\.11(?!\d)/)
  })
  it('ce qui a changé d’adresse ou de nom dans l’outil', () => {
    const a = make(), b = structuredClone(a)
    node(b, 'PC-01').ifs![0].ip = '192.168.20.11'; node(b, 'PC-02').p!.name = 'PC-03'
    expect(renumbered(a, b)).toEqual([{ old: '192.168.10.11', now: '192.168.20.11', who: 'PC-01', name: false, mask: '/24' }, { old: 'PC-02', now: 'PC-03', who: 'PC-03', name: true }])
    blurEl(node(b, 'PC-01'))
    expect(renumbered(a, b).length).toBe(1)
    expect(renumbered(a, b, '', '', true).filter((x) => x.hid).map((x) => x.now)).toEqual(['192.168.20.11'])
    const c = structuredClone(a); node(c, 'PC-02').ifs![0].mask = '/25'
    expect(renumbered(a, c)).toEqual([{ old: '192.168.10.112', now: '192.168.10.112', who: 'PC-02', name: false, mask: '/24', to: '/25' }])
  })
  it('la fiche : une adresse, avec ou sans son masque', () => {
    const f = { name: '', key: '3.ifs.0', ip: '10.0.0.9', mask: '/24' }, out = (t: string, x = f) => editsFor(x, t)?.map((e) => [e.keys[0], e.text])
    expect(out('10.0.0.7')).toEqual([['3.ifs.0.ip', '10.0.0.7']])
    expect(out(' 10.0.0.7/25 ')).toEqual([['3.ifs.0.ip', '10.0.0.7'], ['3.ifs.0.mask', '/25']])
    expect(out('10.0.0.9/24')).toEqual([])
    for (const t of ['', '10.0.0', '10.0.0.300', '10.0.0.7/33', '10.0.0.7/', 'abc']) expect(out(t), t).toBeUndefined()
    const long = { ...f, mask: '255.255.255.0' }
    expect(out('10.0.0.7/24', long)).toEqual([['3.ifs.0.ip', '10.0.0.7']]); expect(out('10.0.0.7/25', long)).toBeUndefined()
  })
})
