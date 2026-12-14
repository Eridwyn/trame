// Migration des schémas d'une vraie sauvegarde vers les interfaces : E2E=1 REAL=chemin npx vitest run e2e/net-real.test.ts
import { it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { migrateDoc, lossCheck } from '../src/drawing/net/migrate'
import { checkDoc } from '../src/drawing/net/check'
import type { InkDoc } from '../src/drawing/net/types'

const xmlUn = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#39;/g, "'").replace(/&amp;/g, '&')
it.skipIf(!process.env.REAL)('vraie sauvegarde : schémas migrés sans perte', () => {
  const b = JSON.parse(readFileSync(process.env.REAL!, 'utf8')) as { notes: { title?: string; html?: string }[] }
  let n = 0, eq = 0, ifs = 0, fromLinks = 0, attached = 0, issues = 0
  const loss: string[] = []
  for (const note of b.notes) for (const m of (note.html || '').matchAll(/src="(data:image\/svg\+xml[^"]+)"/g)) {
    const u = m[1].replace(/&amp;/g, '&'), i = u.indexOf(','), head = u.slice(0, i), body0 = u.slice(i + 1)
    const body = /;base64/.test(head) ? Buffer.from(body0, 'base64').toString('utf8') : decodeURIComponent(body0)
    const md = /<metadata id=['"]inkdata['"]>([\s\S]*?)<\/metadata>/.exec(body)
    if (!md) continue
    const before = JSON.parse(xmlUn(md[1])) as InkDoc, d = JSON.parse(xmlUn(md[1])) as InkDoc
    n++
    const r = migrateDoc(d)
    eq += r.equipments; ifs += r.ifaces; fromLinks += r.fromLinks; attached += r.attached
    for (const x of lossCheck(before, d)) loss.push(`${note.title} :: ${x}`)
    const c = checkDoc(d)
    for (const [e, L] of c.byEl) { issues += L.length; for (const t of L) console.log(`  ! ${note.title} / ${e.p?.name || e.k} : ${t}`) }
  }
  console.log(`dessins=${n} équipements=${eq} interfaces=${ifs} depuis étiquettes=${fromLinks} bouts rattachés=${attached} remarques=${issues}`)
  for (const x of loss) console.log('PERTE', x)
  expect(loss).toEqual([])
}, 120000)
