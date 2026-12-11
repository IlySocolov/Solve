import { defineConfig } from 'eslint/config'
import security from 'eslint-plugin-security'

export default defineConfig([
  {
    files: ['**/*.{js,jsx,mjs,cjs}'],
    extends: [security.configs.recommended],
    languageOptions: {
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    rules: {
      'no-eval': 'warn',
      'no-implied-eval': 'warn',
      'no-new-func': 'warn',
      'no-script-url': 'warn',
      'no-restricted-syntax': [
        'warn',
        {
          selector: 'JSXAttribute[name.name="dangerouslySetInnerHTML"]',
          message: 'Verify that HTML passed to dangerouslySetInnerHTML is sanitized.',
        },
      ],
    },
  },
])
