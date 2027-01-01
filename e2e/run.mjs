// Lance une liste d'essais e2e l'un après l'autre et résume lesquels échouent (code de sortie 1 si au moins un).
//   node e2e/run.mjs                    : fabrication e2e puis tous les essais (npm run e2e)
//   node e2e/run.mjs coffre synchro     : fabrication e2e puis ces essais seulement
//   node e2e/run.mjs --sans-fabrication coffre : sans refaire la fabrication (dist/ déjà fabriqué avec VITE_E2E=1)
// La fabrication e2e (VITE_E2E=1) expose l'appli sur window.trame, dont les essais ont besoin ; jamais en
// version publiée.
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { ROOT } from './env.mjs'

/** Tous les essais, dans l'ordre de « npm run e2e ». */
export const TOUS = [
  'coffre', 'synchro', 'nas', 'drive', 'smoke', 'fermeture', 'dessin', 'dessin-appli', 'ecrire-sous-image', 'dessin-fermeture', 'schema', 'schema-saisie', 'interfaces', 'pdf', 'modules', 'ports', 'partage',
  'lien', 'clipper', 'mobile', 'lisible', 'aide', 'aide-simulation', 'telephone-nas', 'explorateur', 'projets', 'recherche', 'recherche-vitesse', 'ia', 'youtube',
  'dossier', 'sous-dossiers', 'barre-etroite', 'barre', 'sommaire', 'sommaire-note', 'polices', 'pliage', 'bulles', 'exports', 'raccourcis', 'stockage', 'plein', 'interface', 'securite', 'accueil', 'ouverture', 'deux-onglets', 'modeles', 'agenda', 'empreinte', 'partage-direct', 'nouveautes', 'tableaux', 'tableaux-nouveaux', 'tableaux-reseau', 'tableaux-formes', 'tableaux-schema', 'fil', 'fil-etendu', 'flou', 'flou-schema', 'v0310', 'clics', 'fenetres', 'sauvegarde', 'vrai-usage',
]

const args = process.argv.slice(2)
const sansFabrication = args.includes('--sans-fabrication')
const noms = args.filter((a) => !a.startsWith('--'))
const liste = noms.length ? noms.map((n) => n.replace(/^e2e\//, '').replace(/\.mjs$/, '')) : TOUS

const inconnus = liste.filter((n) => !existsSync(join(ROOT, 'e2e', `${n}.mjs`)))
if (inconnus.length) {
  console.error(`Essai(s) introuvable(s) dans e2e/ : ${inconnus.join(', ')}`)
  process.exit(2)
}

if (!sansFabrication) {
  console.log('── fabrication e2e (VITE_E2E=1 vite build)')
  const b = spawnSync(process.execPath, [join(ROOT, 'node_modules/vite/bin/vite.js'), 'build', '--logLevel', 'warn'], {
    cwd: ROOT,
    stdio: 'inherit',
    env: { ...process.env, VITE_E2E: '1' },
  })
  if (b.status !== 0) {
    console.error('La fabrication a échoué : aucun essai lancé.')
    process.exit(1)
  }
}

const resultats = []
for (const nom of liste) {
  console.log(`\n── e2e/${nom}.mjs`)
  const t0 = Date.now()
  const r = spawnSync(process.execPath, [join('e2e', `${nom}.mjs`)], { cwd: ROOT, stdio: 'inherit' })
  resultats.push({ nom, ok: r.status === 0, code: r.status ?? r.signal, s: ((Date.now() - t0) / 1000).toFixed(0) })
}

const echecs = resultats.filter((r) => !r.ok)
console.log('\n── Résumé des essais e2e')
for (const r of resultats) console.log(`${r.ok ? '✓' : '✗'} ${r.nom.padEnd(18)} ${r.s} s${r.ok ? '' : `  (code ${r.code})`}`)
console.log(echecs.length ? `${echecs.length} essai(s) en échec sur ${resultats.length} : ${echecs.map((r) => r.nom).join(', ')}` : `Tous les essais passent (${resultats.length}).`)
process.exitCode = echecs.length ? 1 : 0
