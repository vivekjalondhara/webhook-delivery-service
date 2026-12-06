module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  testMatch: ['**/*.test.ts'],
  testPathIgnorePatterns: ['/node_modules/', '/tests/db/'], // need a real database: npm run test:db
  clearMocks: true,
  moduleNameMapper: { '^@/(.*)$': '<rootDir>/src/$1' }, // "@/x" = src/x, as in tsconfig.json
  setupFiles: ['<rootDir>/tests/setup-env.ts'],
  // npm run test:coverage. Repositories are mostly covered by test:db, which this run leaves out.
  collectCoverageFrom: ['src/**/*.ts', '!src/generated/**', '!src/**/*.d.ts'],
  // Just under today's numbers (2026-12-06): coverage may only go up. Raise them as tests are added.
  coverageThreshold: { global: { statements: 75, branches: 60, functions: 58, lines: 75 } },
};
