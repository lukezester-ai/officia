import { execFileSync, execSync } from 'node:child_process';

const isVercelProd = process.env.VERCEL_ENV === 'production';
const hasDbUrl = Boolean(
  process.env.DATABASE_MIGRATE_URL?.trim() || process.env.DATABASE_URL?.trim(),
);

if (isVercelProd && hasDbUrl) {
  console.log('[vercel-build] Running SQL migrations before production build...');
  execFileSync(process.execPath, ['scripts/apply-sql-migrations.mjs'], {
    stdio: 'inherit',
  });
} else {
  console.log(
    `[vercel-build] Skipping SQL migrations (VERCEL_ENV=${process.env.VERCEL_ENV ?? 'unset'}, hasDbUrl=${hasDbUrl}).`,
  );
}

execSync('npm run build', { stdio: 'inherit' });
