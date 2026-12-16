// Lance ESLint ou Prettier depuis tools/lint/ (installe ses paquets la première fois) :
//   node tools/lint/run.mjs eslint [options]   |   node tools/lint/run.mjs prettier [options]
// Paquets à part : typescript-eslint exige TypeScript < 6.1, l'appli compile avec TypeScript 7.
import { existsSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

const HERE = fileURLToPath(new URL('.', import.meta.url))
const ROOT = join(HERE, '..', '..')
const BINS = { eslint: 'node_modules/eslint/bin/eslint.js', prettier: 'node_modules/prettier/bin/prettier.cjs' }
const [tool, ...args] = process.argv.slice(2)
if (!BINS[tool]) {
  console.error('usage : node tools/lint/run.mjs eslint|prettier [options]')
  process.exit(2)
}
if (!existsSync(join(HERE, BINS[tool]))) {
  console.log('Installation des outils de lint (tools/lint)…')
  const r = spawnSync('npm', ['ci', '--no-audit', '--no-fund'], { cwd: HERE, stdio: 'inherit', shell: process.platform === 'win32' })
  if (r.status) process.exit(r.status)
}
const r = spawnSync(process.execPath, [join(HERE, BINS[tool]), ...args], { cwd: ROOT, stdio: 'inherit' })
process.exit(r.status ?? 1)
