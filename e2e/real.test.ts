// Conversion d'une vraie sauvegarde : REAL=chemin npx vitest run --dir e2e e2e/real.test.ts
import { it } from 'vitest'
import { readFileSync, writeFileSync } from 'node:fs'
import { convertBackup } from '../src/migration/legacy'
it.skipIf(!process.env.REAL)('vraie sauvegarde', async () => {
  const b = JSON.parse(readFileSync(process.env.REAL!, 'utf8'))
  const t = Date.now()
  const r = await convertBackup(b)
  const bad = r.reports.filter((x) => !x.ok)
  const sum = (k: string) => r.reports.reduce((a, x) => a + (x.after as never)[k], 0)
  console.log(`notes=${b.notes.length} supprimées=${b.deleted?.length ?? 0} converties=${r.notes.length} problèmes=${bad.length} durée=${Date.now() - t}ms`)
  console.log(`images=${sum('images')} dessins=${sum('drawings')} tableaux=${sum('tables')} cellules=${sum('cells')} pdf=${sum('pdfs')} liensNotes=${sum('noteLinks')} raw=${sum('raw')} fichiers=${r.assets.length} dossiers=${r.folders.length}`)
  const docBytes = JSON.stringify(r.notes.map((n) => n.doc)).length, assetBytes = r.assets.reduce((a, x) => a + x.size, 0)
  console.log(`taille texte=${(docBytes / 1e6).toFixed(1)} Mo fichiers=${(assetBytes / 1e6).toFixed(1)} Mo`)
  writeFileSync('/tmp/real-report.json', JSON.stringify(bad, null, 1))
  for (const x of bad.slice(0, 40)) console.log('-', x.title, '::', x.problems.join(' | ').slice(0, 400))
}, 600000)
