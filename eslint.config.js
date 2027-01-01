import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      'dist/**',
      'docker/**',
      'shared/**/dist/**',
      'worker/dist/**',
      'node_modules/**',
      'coverage/**',
      'data/**',
      'eslint.config.js',
      'vitest.config.ts',
      'test/fixtures/**',
      'worker/test/fixtures/**',
      'relay/test/fixtures/**',
      'web/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      eqeqeq: ['error', 'smart'],
      'no-console': 'warn',
    },
  },
  {
    files: ['test/**/*.ts', '**/*.test.ts'],
    extends: [tseslint.configs.disableTypeChecked],
    rules: {
      'no-console': 'off',
    },
  },
  {
    // Standalone verification scripts run inside their own
    // container images; they are not part of the TS project.
    files: ['scripts/**/*.mjs'],
    languageOptions: {
      globals: {
        process: 'readonly',
        console: 'readonly',
        fetch: 'readonly',
        URL: 'readonly',
        setTimeout: 'readonly',
        Buffer: 'readonly',
        document: 'readonly',
      },
    },
    extends: [tseslint.configs.disableTypeChecked],
    rules: { 'no-console': 'off' },
  },
  {
    // The worker package is type-checked by its own gate
    // (verify:runner); its node_modules are not installed at the
    // repo root, so type-aware rules cannot resolve its imports.
    files: ['worker/**/*.ts', 'relay/**/*.ts', 'egress/**/*.ts', 'shared/**/*.ts'],
    extends: [tseslint.configs.disableTypeChecked],
  },
);
