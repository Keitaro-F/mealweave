-- DESTRUCTIVE FIXTURE SETUP: run only in a new, disposable PostgreSQL database.
-- psql -v ON_ERROR_STOP=1 -f tests/direct-save-rpc.sql
-- This bootstraps Supabase auth helpers locally; it must never run in production.
create role anon;
create role authenticated;
create role supabase_auth_admin;
create schema auth;
create table auth.users (id uuid primary key);
create function auth.jwt() returns jsonb language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb;
$$;
create function auth.uid() returns uuid language sql stable as $$
  select (auth.jwt()->>'sub')::uuid;
$$;
grant usage on schema auth,public to authenticated,anon;
\ir ../supabase/migrations/001_nutrilog.sql
\ir ../supabase/migrations/002_mcp_resource_hook.sql
\ir ../supabase/migrations/003_mcp_direct_save.sql
insert into auth.users values ('00000000-0000-4000-8000-000000000001'),('00000000-0000-4000-8000-000000000002');
insert into public.nutrilog_mcp_clients values ('allowed-client','https://example.test/api/mcp');

create function pg_temp.assert_true(ok boolean, label text) returns void language plpgsql as $$
begin
  if ok is distinct from true then raise exception 'ASSERTION FAILED: %',label; end if;
end $$;
create function pg_temp.expect_error(statement text, expected_code text) returns void language plpgsql as $$
begin
  begin
    execute statement;
  exception when others then
    if sqlstate = expected_code then return; end if;
    raise exception 'Expected %, got %: %',expected_code,sqlstate,sqlerrm;
  end;
  raise exception 'Expected %, but statement succeeded: %',expected_code,statement;
end $$;
set role authenticated;
do $$
declare
  owner_id text := '00000000-0000-4000-8000-000000000001';
  other_id text := '00000000-0000-4000-8000-000000000002';
  claims jsonb;
  meal jsonb;
  changed jsonb;
  result jsonb;
  create_key text := gen_random_uuid()::text;
  update_key text := gen_random_uuid()::text;
  other_key text := gen_random_uuid()::text;
  blocked_claims jsonb;
  blocked_op text;
  statement text;
begin
  claims := jsonb_build_object('sub',owner_id,'client_id','allowed-client','resource','https://example.test/api/mcp','role','authenticated','aud','authenticated','scope','openid');
  perform set_config('request.jwt.claims',claims::text,false);
  meal := jsonb_build_object('id',gen_random_uuid()::text,'date','2026-10-26','revision',1,'items','[]'::jsonb,'createdAt','2026-10-26T00:00:00Z','updatedAt','2026-10-26T00:00:00Z','requestId',create_key);
  statement := format('select public.nutrilog_mutate(''create'',%L::jsonb,%L,''create-hash'')',jsonb_build_object('meal',meal),create_key);

  -- No user, wrong resource/client/audience/scope/role must all fail closed.
  for blocked_claims in select value from jsonb_array_elements(jsonb_build_array(
    claims - 'sub',
    jsonb_set(claims,'{client_id}','"unlisted-client"'),
    jsonb_set(claims,'{resource}','"https://wrong.test/api/mcp"'),
    claims - 'resource',
    jsonb_set(claims,'{aud}','"wrong-audience"'),
    jsonb_set(claims,'{aud}','["wrong-audience"]'),
    jsonb_set(claims,'{aud}','{"authenticated":true}'),
    claims - 'aud',
    jsonb_set(claims,'{scope}','"not-openid"'),
    claims - 'scope',
    jsonb_set(claims,'{role}','"anon"')
  )) loop
    perform set_config('request.jwt.claims',blocked_claims::text,false);
    perform pg_temp.expect_error(statement,'42501');
  end loop;
  perform set_config('request.jwt.claims',claims::text,false);
  perform pg_temp.expect_error(format('select public.nutrilog_mutate(''create'',%L::jsonb,''not-a-uuid'',''hash'')',jsonb_build_object('meal',meal)),'P0001');
  perform pg_temp.assert_true((select count(*)=0 from public.nutrilog_meals),'failed requests did not write');

  result := public.nutrilog_mutate('create',jsonb_build_object('meal',meal),create_key,'create-hash');
  perform pg_temp.assert_true(result=meal,'approved client saves directly');
  perform pg_temp.assert_true(public.nutrilog_mutate('create',jsonb_build_object('meal',meal),create_key,'create-hash')=result,'create retries return receipt');
  perform pg_temp.expect_error(format('select public.nutrilog_mutate(''create'',%L::jsonb,%L,''different-hash'')',jsonb_build_object('meal',meal),create_key),'P0001');
  perform pg_temp.assert_true((select count(*)=1 from public.nutrilog_meals),'retry creates only one meal');

  -- An OAuth session cannot use other write operations or bypass the RPC.
  foreach blocked_op in array array['delete','goals','day','anything-else'] loop
    perform pg_temp.expect_error(format('select public.nutrilog_mutate(%L,''{}'')',blocked_op),'42501');
  end loop;
  perform pg_temp.assert_true(not has_table_privilege('authenticated','public.nutrilog_meals','INSERT'),'no direct insert grant');
  perform pg_temp.assert_true(not has_table_privilege('authenticated','public.nutrilog_meals','UPDATE'),'no direct update grant');
  perform pg_temp.assert_true(not has_table_privilege('authenticated','public.nutrilog_meals','DELETE'),'no direct delete grant');
  perform pg_temp.assert_true(not has_table_privilege('authenticated','public.nutrilog_mcp_clients','SELECT'),'allowlist remains private');
  perform pg_temp.assert_true(not has_function_privilege('anon','public.nutrilog_mutate(text,jsonb,text,text)','EXECUTE'),'anonymous cannot call RPC');

  changed := meal || jsonb_build_object('revision',2,'requestId',update_key,'date','2026-10-27','createdAt','2099-01-01T00:00:00Z');
  -- Other user cannot see, update, or retrieve the owner's receipt.
  perform set_config('request.jwt.claims',jsonb_set(claims,'{sub}',to_jsonb(other_id))::text,false);
  perform pg_temp.assert_true((select count(*)=0 from public.nutrilog_meals),'RLS hides meals');
  perform pg_temp.assert_true((select count(*)=0 from public.nutrilog_receipts),'RLS hides receipts');
  perform pg_temp.expect_error(format('select public.nutrilog_mutate(''update'',%L::jsonb,%L,''update-hash'')',jsonb_build_object('id',meal->>'id','revision',1,'meal',changed),update_key),'P0001');
  -- The same request key for a different owner is an independent operation.
  perform public.nutrilog_mutate('create',jsonb_build_object('meal',meal),create_key,'create-hash');
  perform pg_temp.assert_true((select count(*)=1 from public.nutrilog_meals),'request keys are scoped to owner');

  -- Both standard JWT audience shapes work. Revision conflicts never overwrite.
  perform set_config('request.jwt.claims',jsonb_set(claims,'{aud}','["authenticated"]')::text,false);
  result := public.nutrilog_mutate('update',jsonb_build_object('id',meal->>'id','revision',1,'meal',changed),update_key,'update-hash');
  perform pg_temp.assert_true(result->>'createdAt'=meal->>'createdAt','createdAt is preserved');
  perform pg_temp.assert_true((result->>'revision')::int=2,'update increments revision');
  perform pg_temp.assert_true(public.nutrilog_mutate('update',jsonb_build_object('id',meal->>'id','revision',1,'meal',changed),update_key,'update-hash')=result,'update receipt precedes revision check');
  perform pg_temp.expect_error(format('select public.nutrilog_mutate(''update'',%L::jsonb,%L,''stale-update-hash'')',jsonb_build_object('id',meal->>'id','revision',1,'meal',changed),other_key),'P0001');
  perform pg_temp.assert_true((select data=result from public.nutrilog_meals where id=(meal->>'id')::uuid),'stale update did not modify meal');

  -- Legacy prepare still creates a draft without changing meal history.
  perform public.nutrilog_mutate('draft',jsonb_build_object('draft',jsonb_build_object('id',gen_random_uuid(),'meal','{}'::jsonb)));
  perform pg_temp.assert_true((select count(*)=1 from public.nutrilog_drafts),'legacy draft works');
  perform pg_temp.assert_true((select count(*)=1 from public.nutrilog_meals),'draft did not save a meal');

  -- Web session still owns deletion; replay cannot recreate a deleted record.
  perform set_config('request.jwt.claims',(claims-'client_id'-'resource')::text,false);
  perform public.nutrilog_mutate('delete',jsonb_build_object('id',meal->>'id','revision',2));
  perform set_config('request.jwt.claims',claims::text,false);
  perform pg_temp.assert_true(public.nutrilog_mutate('create',jsonb_build_object('meal',meal),create_key,'create-hash')=meal,'create receipt survives deletion');
  perform pg_temp.assert_true(public.nutrilog_mutate('update',jsonb_build_object('id',meal->>'id','revision',1,'meal',changed),update_key,'update-hash')=result,'update receipt survives deletion');
  perform pg_temp.assert_true((select count(*)=0 from public.nutrilog_meals),'retry does not recreate deleted meal');
end $$;
reset role;
select 'direct-save RPC assertions passed' as result;
