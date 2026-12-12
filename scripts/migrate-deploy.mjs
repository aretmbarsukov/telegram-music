// Applies pending Prisma migrations before the server starts (`npm start`).
// `prisma migrate deploy` only runs migrations that are not yet recorded in
// `_prisma_migrations`; it never resets, drops, or pushes the schema.
// If it fails, this script exits non-zero, so the new release does not start
// and Render keeps the previous deploy live.
import { spawn } from 'node:child_process';

if (process.env.SKIP_DB_MIGRATIONS === 'true') {
  console.info('[migrate] SKIP_DB_MIGRATIONS=true, skipping prisma migrate deploy');
  process.exit(0);
}
if (!process.env.DATABASE_URL) {
  console.info('[migrate] DATABASE_URL is not set, skipping prisma migrate deploy');
  process.exit(0);
}

// Neon's pooled host (`…-pooler.…`) runs PgBouncer, which Prisma Migrate does
// not support; migrations use the direct host of the same database.
let migrateUrl = process.env.DIRECT_DATABASE_URL || process.env.DATABASE_URL;
try {
  const url = new URL(migrateUrl);
  if (!process.env.DIRECT_DATABASE_URL && url.hostname.includes('-pooler.')) {
    url.hostname = url.hostname.replace('-pooler.', '.');
    migrateUrl = url.toString();
  }
} catch {
  // Leave an unparsable URL as it is; Prisma reports the error.
}

const child = spawn('npx', ['prisma', 'migrate', 'deploy'], {
  stdio: 'inherit',
  shell: process.platform === 'win32',
  env: {
    ...process.env,
    DATABASE_URL: migrateUrl,
    // Render runs a single instance, so the advisory lock is not needed (and
    // is unreliable through connection poolers).
    PRISMA_SCHEMA_DISABLE_ADVISORY_LOCK: process.env.PRISMA_SCHEMA_DISABLE_ADVISORY_LOCK ?? '1',
  },
});
child.on('exit', code => {
  if (code === 0) console.info('[migrate] database schema is up to date');
  else console.error(`[migrate] prisma migrate deploy failed with exit code ${code}; not starting the server`);
  process.exit(code ?? 1);
});
