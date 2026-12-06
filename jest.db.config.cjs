// Tests that run against a real Postgres: the rules that live in queries, locks and indexes.
// Run with: TEST_DATABASE_URL=postgres://... npm run test:db (or set it in .env)
require('dotenv').config();

module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  testMatch: ['<rootDir>/tests/db/**/*.test.ts'],
  clearMocks: true,
  moduleNameMapper: { '^@/(.*)$': '<rootDir>/src/$1' }, // "@/x" = src/x, as in tsconfig.json
  globalSetup: '<rootDir>/tests/db/global-setup.ts',
  setupFiles: ['<rootDir>/tests/db/setup-env.ts'],
};
