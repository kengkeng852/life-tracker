const { readFileSync, readdirSync } = require('node:fs');
const { resolve } = require('node:path');

async function main() {
  const modulePath = process.argv[2];
  if (!modulePath) throw new Error('Pass the directory of a local @electric-sql/pglite installation.');
  const { PGlite } = require(resolve(modulePath));
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create schema auth;
      create table auth.users (id uuid primary key);
      create function auth.uid() returns uuid language sql stable set search_path = ''
      as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      grant usage on schema auth to authenticated;
      grant execute on function auth.uid() to authenticated;
    `);
    const migrations = resolve(__dirname, '../supabase/migrations');
    for (const name of readdirSync(migrations).filter((name) => name.endsWith('.sql')).sort()) {
      await db.exec(readFileSync(resolve(migrations, name), 'utf8'));
      console.log(`PASS ${name}`);
    }
    await db.exec(readFileSync(resolve(__dirname, '../supabase/tests/kengy_private_sync.sql'), 'utf8'));
    console.log('PASS kengy_private_sync.sql');
  } finally {
    await db.close();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
