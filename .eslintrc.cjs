module.exports = {
  root: true,
  env: { node: true, es2021: true, jest: true },
  parser: '@typescript-eslint/parser',
  parserOptions: { project: './tsconfig.json' },
  plugins: ['@typescript-eslint'],
  // recommended-type-checked: rules that read types, e.g. a promise nobody awaits (no-floating-promises).
  // prettier last: turns off style rules that Prettier owns.
  extends: ['eslint:recommended', 'plugin:@typescript-eslint/recommended-type-checked', 'prettier'],
  ignorePatterns: ['dist', 'src/generated', 'coverage'],
  rules: {
    // Express 4 and Node callbacks (server.close) take async functions without awaiting them. Allowed
    // because every controller and middleware catches and calls next(error) (see the code-style rule).
    '@typescript-eslint/no-misused-promises': ['error', { checksVoidReturn: { arguments: false, variables: false } }],
  },
  overrides: [
    {
      // supertest's res.body and jest mocks are untyped; async fakes stand in for real async code.
      files: ['tests/**/*.ts'],
      rules: {
        '@typescript-eslint/no-unsafe-assignment': 'off',
        '@typescript-eslint/no-unsafe-member-access': 'off',
        '@typescript-eslint/no-unsafe-argument': 'off',
        '@typescript-eslint/no-unsafe-return': 'off',
        '@typescript-eslint/no-unsafe-call': 'off',
        '@typescript-eslint/require-await': 'off',
        '@typescript-eslint/unbound-method': 'off',
      },
    },
  ],
};
