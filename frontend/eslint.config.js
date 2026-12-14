import js from '@eslint/js'
import prettierConfig from 'eslint-config-prettier/flat'
import reactHooks from 'eslint-plugin-react-hooks'
import globals from 'globals'

/**
 * ESLint 10 flat config.
 *
 * This project runs JavaScript in three environments, and a single set of
 * globals produces false positives in all of them: `document` is undefined in
 * the build plugin, `process` is undefined in components, and the Vitest
 * globals exist only in test files because vitest.config.js sets globals: true.
 */
export default [
  {
    ignores: [
      'dist/**',
      'node_modules/**',
      'test-results/**',
      'playwright-report/**',
      'playwright-report-visual/**',
      'test-results-visual/**',
      'e2e-shots/**',
    ],
  },

  js.configs.recommended,

  // Application code: runs in the browser.
  {
    files: ['src/**/*.{js,jsx}'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: globals.browser,
      parserOptions: {
        ecmaFeatures: { jsx: true },
      },
    },
    plugins: {
      'react-hooks': reactHooks,
    },
    rules: {
      ...reactHooks.configs.flat.recommended.rules,
      // Browser dialogs are refused in the Artifact and e2e environments and
      // are not accessible; confirm in place with ConfirmDelete (#233).
      'no-restricted-globals': [
        'error',
        {
          name: 'confirm',
          message: 'Use ConfirmDelete or ShelfConfirm, not a browser dialog.',
        },
      ],
      'no-restricted-properties': [
        'error',
        {
          object: 'window',
          property: 'confirm',
          message: 'Use ConfirmDelete or ShelfConfirm, not a browser dialog.',
        },
      ],
    },
  },

  // Layer rules (#1015): src/lib is logic and knows nothing about the UI, and
  // components are built from lib and other components, never from a page. Pages
  // and layouts may import from every layer. Tests are exempt: a lib test may
  // render a component.
  {
    files: ['src/lib/**/*.{js,jsx}'],
    ignores: ['**/*.test.{js,jsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [
                '**/components/**',
                '**/pages/**',
                '**/layouts/**',
                '@/components/**',
                '@/pages/**',
                '@/layouts/**',
              ],
              message:
                'src/lib must not import UI. Move the shared value into lib, or pass it in.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['src/components/**/*.{js,jsx}'],
    ignores: ['**/*.test.{js,jsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [
                '**/pages/**',
                '**/layouts/**',
                '@/pages/**',
                '@/layouts/**',
              ],
              message:
                'A component must not import a page or layout. Take it as a prop (children, fallback).',
            },
          ],
        },
      ],
    },
  },

  // shadcn-generated components import an unused `React` (finding 4, #520).
  // Narrower than ignoring the folder: everything else is still linted.
  {
    files: ['src/components/ui/**/*.{js,jsx}'],
    rules: {
      'no-unused-vars': ['error', { varsIgnorePattern: '^React$' }],
    },
  },

  // Build tooling and scripts: run in Node.
  {
    files: ['*.config.js', 'scripts/**/*.mjs'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: globals.node,
    },
  },

  // Browser tests: Node, plus the browser globals of the callbacks they pass to
  // page.evaluate and page.addInitScript.
  {
    files: ['e2e/**/*.js', 'e2e/tools/**/*.mjs'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: { ...globals.node, ...globals.browser },
    },
  },

  // Tests: Vitest injects describe/it/expect because globals: true is set.
  {
    files: ['src/**/*.test.{js,jsx}'],
    languageOptions: {
      globals: { ...globals.browser, ...globals.vitest },
    },
  },

  // Must come last: turns off every stylistic rule Prettier owns, so the two
  // tools cannot disagree about the same line.
  prettierConfig,
]
