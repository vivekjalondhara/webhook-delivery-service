// ** Core **
import { execSync } from 'node:child_process';

// Creates the test database if needed and brings its tables up to date, once before all tests.
export default function globalSetup(): void {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) return; // setup-env.ts explains what to set

  const run = (command: string) => execSync(command, { env: { ...process.env, DATABASE_URL: url }, stdio: 'pipe' });
  try {
    run('npx sequelize-cli db:create');
  } catch {
    // Already exists.
  }
  run('npx sequelize-cli db:migrate');
}
