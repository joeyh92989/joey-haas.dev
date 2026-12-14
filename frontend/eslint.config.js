import js from '@eslint/js'
import prettierConfig from 'eslint-config-prettier/flat'
import reactHooks from 'eslint-plugin-react-hooks'
import jsxA11y from 'eslint-plugin-jsx-a11y'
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

  // Accessibility markup (#1011): jsx-a11y recommended, at error. The plugin only
  // knows DOM elements, so the shared wrappers are mapped to what they render.
  // eslint-plugin-jsx-a11y declares an ESLint ^9 peer range; package.json
  // `overrides` lets it install on ESLint 10 until the plugin widens it.
  {
    ...jsxA11y.flatConfigs.recommended,
    files: ['src/**/*.{js,jsx}'],
    rules: {
      ...jsxA11y.flatConfigs.recommended.rules,
      // Link and NavLink render anchors but take `to`, not `href`. anchor-has-content
      // is not extended to them: it flags every `render={<Link to=... />}`, whose
      // content the Button supplies.
      'jsx-a11y/anchor-is-valid': [
        'error',
        { components: ['Link', 'NavLink'], specialLink: ['to'] },
      ],
      // The explicit roles are deliberate: Safari's VoiceOver drops list
      // semantics from `list-style: none` lists, and the grid-styled job tables
      // (display: grid on thead/tbody/tr/td) lose their table semantics the
      // same way. Any other redundant role is still an error.
      'jsx-a11y/no-redundant-roles': [
        'error',
        {
          ul: ['list'],
          ol: ['list'],
          thead: ['rowgroup'],
          tbody: ['rowgroup'],
        },
      ],
      // Same reason: grid-styled tables restate their cell and row roles.
      'jsx-a11y/no-interactive-element-to-noninteractive-role': [
        'error',
        {
          tr: ['none', 'presentation', 'row'],
          td: ['cell'],
          th: ['rowheader', 'columnheader'],
        },
      ],
    },
    settings: {
      'jsx-a11y': {
        // Button is the shared button wrapper. Link and NavLink are deliberately
        // not mapped (see anchor-is-valid above): the plugin reads `href`, react-router
        // takes `to`, so a mapped Link is flagged as a non-interactive anchor when it
        // has an onClick and as an empty anchor in `render={<Link to=... />}`.
        components: {
          Button: 'button',
        },
      },
    },
  },

  // Layer rules (#1015, #1075): src/lib is logic and knows nothing about the UI,
  // and components are built from lib and other components, never from a page
  // or a feature. Pages and layouts may import from every layer. Tests are
  // exempt: a lib test may render a component.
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
                '**/features',
                '**/features/**',
                '@/components/**',
                '@/pages/**',
                '@/layouts/**',
                '@/features',
                '@/features/**',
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
            {
              group: [
                '**/features',
                '**/features/**',
                '@/features',
                '@/features/**',
              ],
              message:
                'A shared component must not import a feature. Move the shared piece into components or lib.',
            },
          ],
        },
      ],
    },
  },
  // Feature folders (#1075, frontend/CLAUDE.md "Feature folders"): a piece
  // extracted from a page imports lib, components and content, never a page
  // (route shell) or a layout.
  {
    files: ['src/features/**/*.{js,jsx}'],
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
                'A feature piece must not import a page or layout. Pages import features, not the other way round.',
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
