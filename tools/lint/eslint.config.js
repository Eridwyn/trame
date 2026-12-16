// Configuration ESLint de Trame (chargée par eslint.config.js à la racine).
// Lint en cliquet : les règles partagées sont en avertissement (la dette est montrée), et la CI refuse
// tout avertissement de plus que le compte actuel (--max-warnings dans package.json, à baisser au fil des
// corrections). Les règles qui protègent le plus (no-empty, no-floating-promises, no-unused-vars) sont
// en erreur : elles ne sont plus violées nulle part et doivent le rester.
// Les paquets viennent de tools/lint/node_modules (voir package.json ici : TypeScript 6 pour typescript-eslint).
import js from '@eslint/js'
import tseslint from 'typescript-eslint'
import globals from 'globals'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('../..', import.meta.url))

/** Passe toutes les règles « error » d'une configuration partagée en « warn ». */
const warn = (v) => (v === 'error' || v === 2 ? 'warn' : Array.isArray(v) && (v[0] === 'error' || v[0] === 2) ? ['warn', ...v.slice(1)] : v)
const asWarnings = (configs) =>
  configs.map((c) => (c.rules ? { ...c, rules: Object.fromEntries(Object.entries(c.rules).map(([k, v]) => [k, warn(v)])) } : c))

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      'dist/**',
      'dist-app/**',
      'dev-dist/**',
      'kit/**',
      'site/**',
      'public/**',
      'legacy/**',
      'src-tauri/**',
      'docs/**',
      'test-results/**',
      'Coffre/**',
      'Trame-donnees/**',
    ],
  },
  ...asWarnings([js.configs.recommended, ...tseslint.configs.recommended]),
  {
    rules: {
      'max-lines-per-function': ['warn', { max: 150, skipBlankLines: true, skipComments: true }],
      'no-empty': ['error', { allowEmptyCatch: false }],
      // « const { a: _a, ...reste } = x » : les propriétés retirées par la décomposition ne comptent pas
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', caughtErrors: 'none', ignoreRestSiblings: true }],
    },
  },
  // code de l'appli et tests unitaires : analyse typée (tsconfig.json)
  {
    files: ['src/**/*.ts', 'tests/**/*.ts'],
    languageOptions: {
      globals: { ...globals.browser },
      parserOptions: { projectService: true, tsconfigRootDir: ROOT },
    },
    rules: {
      // 95 « void fn() » existants sont voulus (tâche lancée sans attendre) : ils ne comptent pas
      '@typescript-eslint/no-floating-promises': ['error', { ignoreVoid: true }],
    },
  },
  // scripts Node, essais e2e, configuration : sans analyse typée
  {
    files: ['**/*.{js,mjs,cjs}', 'e2e/**/*.ts', 'vite.config.ts'],
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
  },
)
