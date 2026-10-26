// Usage: node tests/run-push-reminders-sql.mjs /absolute/path/to/@electric-sql/pglite/dist/index.js
// Runs PostgreSQL semantics locally. External extension scheduling/network calls
// are stubs; true multi-connection locking still needs server-side verification.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
const modulePath = process.argv[2];
if (!modulePath) throw new Error('Pass an installed PGlite module path; this runner installs no dependencies.');
const { PGlite } = await import(pathToFileURL(resolve(modulePath)).href);
const db = new PGlite();
const root = new URL('../', import.meta.url);
try {
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth; create table auth.users(id uuid primary key);
    create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb $$;
    create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt()->>'sub')::uuid $$;
    grant usage on schema auth,public to anon,authenticated,service_role;
    create schema vault; create table vault.decrypted_secrets(name text primary key,decrypted_secret text);
    create schema net; create table net.test_requests(url text,headers jsonb,body jsonb);
    create function net.http_post(url text,body jsonb default '{}',params jsonb default '{}',headers jsonb default '{}',timeout_milliseconds integer default 1000) returns bigint language plpgsql as $$
      begin insert into net.test_requests values(url,headers,body); return 1; end $$;
    create schema cron;
    create table cron.job(jobid bigint,jobname text,username text,database text);
    create table cron.job_run_details(jobid bigint,start_time timestamptz,end_time timestamptz);
  `);
  await db.exec(readFileSync(new URL('supabase/migrations/001_nutrilog.sql', root), 'utf8'));
  const migration = readFileSync(new URL('supabase/migrations/20261026130549_push_reminders.sql', root), 'utf8');
  await db.exec(migration.split('-- CRON_SETUP:')[0]);
  await db.exec(readFileSync(new URL('supabase/migrations/20261026132336_push_reminders_wns.sql', root), 'utf8'));
  const assertions = readFileSync(new URL('tests/push-reminders-rpc.sql', root), 'utf8');
  await db.exec(assertions);
  console.log('PASS: push reminder SQL regression assertions (Vault/pg_net/cron stubbed).');
} finally {
  await db.close();
}
