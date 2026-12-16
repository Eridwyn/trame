// Configuration ESLint de Trame (chargée par eslint.config.js à la racine).
// Tout est en avertissement pour l'instant : le lint ne bloque pas, il montre la dette.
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
      'no-empty': ['warn', { allowEmptyCatch: false }],
      '@typescript-eslint/no-unused-vars': ['warn', { argsIgnorePattern: '^_', caughtErrors: 'none' }],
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
      '@typescript-eslint/no-floating-promises': ['warn', { ignoreVoid: true }],
    },
  },
  // scripts Node, essais e2e, configuration : sans analyse typée
  {
    files: ['**/*.{js,mjs,cjs}', 'e2e/**/*.ts', 'vite.config.ts'],
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
  },
)
