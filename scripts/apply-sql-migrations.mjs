import fs from 'node:fs';
import path from 'node:path';
import postgres from 'postgres';
import dotenv from 'dotenv';

dotenv.config({ path: '.env.local', quiet: true });
dotenv.config({ quiet: true });

const url = (process.env.DATABASE_MIGRATE_URL || process.env.DATABASE_URL || '').trim();
if (!url) {
  console.error('Липсва DATABASE_URL');
  process.exit(1);
}

let dbHost = 'unknown';
try {
  dbHost = new URL(url).hostname;
} catch {
  // Invalid URL format will be caught on connect
}

const pendingName = /^00(?:1[4-9]|[2-9]\d)_.*\.sql$/;
const dir = path.join(process.cwd(), 'drizzle', 'migrations');
const files = fs.readdirSync(dir).filter((name) => pendingName.test(name)).sort();
const local = url.includes('localhost') || url.includes('127.0.0.1');

console.log(`[migrate] connecting to ${dbHost} (ssl=${local ? 'off' : 'require'})...`);

const sql = postgres(url, {
  ssl: local ? false : 'require',
  max: 1,
  connect_timeout: 15,
  idle_timeout: 10,
  connection: {
    lock_timeout: '8000',
    statement_timeout: '20000',
  },
});

// Hard safety timer so a dropped/blackholed TCP packet can never hang a CI/Vercel build.
const hardTimer = setTimeout(() => {
  console.error(`[migrate] timed out after 30s connecting/migrating ${dbHost}`);
  process.exit(1);
}, 30_000);
hardTimer.unref?.();

try {
  await sql`SELECT 1`;
  console.log('[migrate] connected');

  await sql.unsafe(`
    create table if not exists officia_sql_migrations (
      filename text primary key,
      applied_at timestamptz not null default now()
    )
  `);

  const applied = await sql`select filename from officia_sql_migrations`;
  const done = new Set(applied.map((row) => row.filename));

  for (const file of files) {
    if (done.has(file)) continue;
    console.log('[migrate] applying', file);
    const body = fs.readFileSync(path.join(dir, file), 'utf8');
    await sql.begin(async (tx) => {
      await tx.unsafe(body);
      await tx`insert into officia_sql_migrations (filename) values (${file})`;
    });
    console.log('[migrate] applied', file);
  }

  console.log('sql migrations ready');
} finally {
  clearTimeout(hardTimer);
  await sql.end({ timeout: 2 }).catch(() => {});
}
