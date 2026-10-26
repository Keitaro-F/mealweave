-- Disposable database only. First run tests/direct-save-rpc.sql, then the new
-- my_foods_retention_and_date_range migration, then this file. Never run in production.
-- For PGlite omit the migration's CRON_SETUP section (pg_cron is a server extension).
insert into auth.users values ('10000000-0000-4000-8000-000000000001'),('10000000-0000-4000-8000-000000000002');

create function pg_temp.test_food() returns jsonb language sql as $$
  select '{"id":"10000000-0000-4000-8000-000000000011","name":"プロテイン","aliases":["いつもの"],"per100g":{"energyKcal":390,"proteinG":75,"fatG":null,"carbsG":null,"fiberG":null,"saltG":null},"portionGrams":30,"portionLabel":"1杯","notes":"粉末のみ","sourceUrl":"https://example.com/label","revision":1,"createdAt":"2000-01-01T00:00:00Z","updatedAt":"2000-01-01T00:00:00Z"}'::jsonb;
$$;
create function pg_temp.expect_message(statement text, prefix text) returns void language plpgsql as $$
begin
  begin execute statement;
  exception when others then
    if sqlerrm like prefix || '%' then return; end if;
    raise exception 'Expected prefix %, got %',prefix,sqlerrm;
  end;
  raise exception 'Expected error %, statement succeeded',prefix;
end $$;

set role authenticated;
do $$
declare
  food jsonb := pg_temp.test_food(); saved jsonb; changed jsonb; snapshot jsonb; result jsonb;
  meal jsonb := '{"id":"10000000-0000-4000-8000-000000000021","date":"2026-10-26","slot":"breakfast","title":"プロテイン","items":[{"foodId":"custom","grams":30,"quantityBasis":"estimated","customFood":{"name":"プロテイン","per100g":{"energyKcal":390,"proteinG":75,"fatG":null,"carbsG":null,"fiberG":null,"saltG":null}},"foodName":"プロテイン","nutrients":{"energyKcal":117,"proteinG":22.5,"fatG":null,"carbsG":null,"fiberG":null,"saltG":null},"source":{"name":"食品表示","url":"https://example.com/label"}}],"notes":"","revision":1,"requestId":"food-meal-create","createdAt":"2026-10-26T00:00:00Z","updatedAt":"2026-10-26T00:00:00Z"}'::jsonb;
begin
  perform set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000001","role":"authenticated","aud":"authenticated"}',false);
  saved := public.nutrilog_mutate('myfood_save',jsonb_build_object('food',food),'food-create-request','food-hash');
  perform pg_temp.assert_true(saved->>'createdAt'<>food->>'createdAt','my food timestamps are server controlled');
  perform pg_temp.assert_true(public.nutrilog_mutate('myfood_save',jsonb_build_object('food',food),'food-create-request','food-hash')=saved,'favorite retry immutable');
  perform pg_temp.expect_message(format('select public.nutrilog_mutate(''myfood_save'',%L::jsonb,''food-create-request'',''other-hash'')',jsonb_build_object('food',food)),'CONFLICT:');
  perform pg_temp.assert_true((select count(*)=1 from public.nutrilog_my_foods),'own favorite readable');
  perform pg_temp.assert_true(jsonb_array_length(public.nutrilog_export()->'myFoods')=1,'export includes favorites');
  perform pg_temp.assert_true(not has_table_privilege('authenticated','public.nutrilog_my_foods','INSERT'),'no direct insert');
  perform pg_temp.assert_true(not has_table_privilege('authenticated','public.nutrilog_my_foods','UPDATE'),'no direct update');
  perform pg_temp.assert_true(not has_table_privilege('authenticated','public.nutrilog_my_foods','DELETE'),'no direct delete');
  perform pg_temp.expect_error('select nutrilog_private.cleanup_auxiliary()','42501');
  perform pg_temp.expect_error('select nutrilog_private.validate_my_food(''{}''::jsonb)','42501');

  perform public.nutrilog_mutate('create',jsonb_build_object('meal',meal),'food-meal-create','meal-hash');
  snapshot := public.nutrilog_get_range('2026-10-26','2026-10-26')->'meals';
  changed := saved || '{"portionGrams":35,"revision":2,"per100g":{"energyKcal":400,"proteinG":80,"fatG":null,"carbsG":null,"fiberG":null,"saltG":null}}'::jsonb;
  result := public.nutrilog_mutate('myfood_save',jsonb_build_object('food',changed,'id',food->>'id','revision',1),'food-update-request','food-update-hash');
  perform pg_temp.assert_true(result->>'createdAt'=saved->>'createdAt','food update preserves createdAt');
  perform pg_temp.assert_true(public.nutrilog_get_range('2026-10-26','2026-10-26')->'meals'=snapshot,'food changes leave past meal unchanged');
  perform pg_temp.expect_message(format('select public.nutrilog_mutate(''myfood_save'',%L::jsonb,''food-stale-request'',''food-stale-hash'')',jsonb_build_object('food',changed,'id',food->>'id','revision',1)),'CONFLICT:');

  perform public.nutrilog_mutate('day','{"date":"2026-10-25","status":"skipped"}'::jsonb);
  perform public.nutrilog_mutate('day','{"date":"2026-10-26","status":"complete"}'::jsonb);
  perform public.nutrilog_mutate('goals','{"goals":{"energyKcal":2000}}'::jsonb);
  result := public.nutrilog_get_range('2026-10-26','2026-10-26');
  perform pg_temp.assert_true(result->'days'='{"2026-10-26":"complete"}'::jsonb,'range excludes marks outside requested date');
  perform pg_temp.assert_true((result->'goals'->>'energyKcal')::int=2000,'range includes current goals');
  perform pg_temp.assert_true(jsonb_array_length(public.nutrilog_get_range('2026-10-25','2026-10-25')->'meals')=0,'range excludes meals outside requested date');
  perform pg_temp.expect_error('select public.nutrilog_get_range(''2026-10-27'',''2026-10-26'')','P0001');
  perform pg_temp.expect_error('select public.nutrilog_get_range(''2026-01-01'',''2027-01-02'')','P0001');
  perform public.nutrilog_get_range('2026-01-01','2027-01-01');

  -- Invalid payloads cannot bypass the app's validators through the RPC.
  foreach changed in array array[
    food || '{"name":""}'::jsonb,
    food || '{"aliases":[1]}'::jsonb,
    food || '{"portionGrams":0}'::jsonb,
    food || '{"portionGrams":5001}'::jsonb,
    jsonb_set(food,'{per100g,energyKcal}','1001'::jsonb),
    jsonb_set(food,'{per100g,proteinG}','"75"'::jsonb),
    food || '{"sourceUrl":"javascript:alert(1)"}'::jsonb,
    food || '{"sourceUrl":"https://["}'::jsonb,
    food || '{"sourceUrl":"https://999.999.999.999/label"}'::jsonb,
    food || '{"sourceUrl":"https://example.com:99999/label"}'::jsonb,
    food || '{"sourceUrl":"https://user:pass@example.com/label"}'::jsonb,
    food || jsonb_build_object('notes',repeat('a',1001))
  ] loop
    perform pg_temp.expect_error(format('select public.nutrilog_mutate(''myfood_save'',%L::jsonb,''invalid-request-key'',''invalid-hash'')',jsonb_build_object('food',changed)),'P0001');
  end loop;

  perform set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000002","role":"authenticated","aud":"authenticated"}',false);
  perform pg_temp.assert_true((select count(*)=0 from public.nutrilog_my_foods),'other owner cannot read favorites');
  perform pg_temp.assert_true(jsonb_array_length(public.nutrilog_get_range('2026-10-26','2026-10-26')->'meals')=0,'other owner cannot read meal range');
  perform pg_temp.expect_message(format('select public.nutrilog_mutate(''myfood_delete'',%L::jsonb)',jsonb_build_object('id',food->>'id','revision',2)),'NOT_FOUND:');
  perform pg_temp.expect_message(format('select public.nutrilog_mutate(''myfood_save'',%L::jsonb,''foreign-request-key'',''foreign-hash'')',jsonb_build_object('food',food || '{"revision":3}'::jsonb,'id',food->>'id','revision',2)),'NOT_FOUND:');
  perform public.nutrilog_mutate('myfood_save',jsonb_build_object('food',food),'food-create-request','food-hash');
  perform pg_temp.assert_true((select count(*)=1 from public.nutrilog_my_foods),'request IDs and food IDs scoped to owner');

  perform set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000001","role":"authenticated","aud":"authenticated","client_id":"allowed-client","resource":"https://example.test/api/mcp","scope":"openid"}',false);
  food := food || '{"id":"10000000-0000-4000-8000-000000000012"}'::jsonb;
  perform public.nutrilog_mutate('myfood_save',jsonb_build_object('food',food),'10000000-0000-4000-8000-000000000031','oauth-food-hash');
  perform pg_temp.expect_error(format('select public.nutrilog_mutate(''myfood_delete'',%L::jsonb)',jsonb_build_object('id',food->>'id','revision',1)),'42501');
  perform set_config('request.jwt.claims',jsonb_set(auth.jwt(),'{scope}','""'::jsonb)::text,false);
  perform pg_temp.expect_error(format('select public.nutrilog_mutate(''myfood_save'',%L::jsonb,''10000000-0000-4000-8000-000000000032'',''bad-oauth'')',jsonb_build_object('food',food)),'42501');
end $$;
reset role;

-- Canonical IPv6 and ordinary HTTPS sources remain accepted by the SQL validator.
select nutrilog_private.validate_my_food(pg_temp.test_food() || '{"sourceUrl":"https://[::1]:8443/label"}'::jsonb);
select nutrilog_private.validate_my_food(pg_temp.test_food());

-- Move success times to the boundary without relying on a meal's createdAt.
update public.nutrilog_receipts set created_at=statement_timestamp()-interval '7 days' where user_id='10000000-0000-4000-8000-000000000001' and request_id='food-create-request';
set role authenticated;
do $$
begin
  perform set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000001","role":"authenticated","aud":"authenticated"}',false);
  perform public.nutrilog_mutate('myfood_delete','{"id":"10000000-0000-4000-8000-000000000011","revision":2}'::jsonb);
  perform pg_temp.expect_message(format('select public.nutrilog_mutate(''myfood_save'',%L::jsonb,''food-create-request'',''food-hash'')',jsonb_build_object('food',pg_temp.test_food())),'RESULT_EXPIRED:');
  perform pg_temp.expect_message(format('select public.nutrilog_mutate(''myfood_save'',%L::jsonb,''food-create-request'',''different-hash'')',jsonb_build_object('food',pg_temp.test_food())),'CONFLICT:');
  perform pg_temp.assert_true((select count(*)=0 from public.nutrilog_my_foods where id='10000000-0000-4000-8000-000000000011'),'expired retry never revives deleted favorite');
end $$;
reset role;

insert into public.nutrilog_drafts(user_id,id,data) values
 ('10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000041',jsonb_build_object('expiresAt',statement_timestamp()-interval '7 days')),
 ('10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000042',jsonb_build_object('expiresAt',statement_timestamp()-interval '6 days'));
select nutrilog_private.cleanup_auxiliary();
do $$
begin
  perform pg_temp.assert_true((select result is null from public.nutrilog_receipts where user_id='10000000-0000-4000-8000-000000000001' and request_id='food-create-request'),'cleanup removes only receipt result');
  perform pg_temp.assert_true((select payload_hash='food-hash' and created_at is not null from public.nutrilog_receipts where user_id='10000000-0000-4000-8000-000000000001' and request_id='food-create-request'),'cleanup retains key hash and success time');
  perform pg_temp.assert_true((select result is not null from public.nutrilog_receipts where user_id='10000000-0000-4000-8000-000000000001' and request_id='food-update-request'),'recent success result remains');
  perform pg_temp.assert_true(not exists(select 1 from public.nutrilog_drafts where id='10000000-0000-4000-8000-000000000041'),'draft removed seven days after expiry');
  perform pg_temp.assert_true(exists(select 1 from public.nutrilog_drafts where id='10000000-0000-4000-8000-000000000042'),'younger expired draft retained');
  perform pg_temp.assert_true(exists(select 1 from public.nutrilog_meals where id='10000000-0000-4000-8000-000000000021'),'cleanup preserves meal history');
end $$;
set role anon;
select pg_temp.expect_error('select public.nutrilog_get_range(''2026-10-26'',''2026-10-26'')','42501');
select pg_temp.expect_error('select nutrilog_private.cleanup_auxiliary()','42501');
reset role;
select 'my food, range, retention, RLS and OAuth SQL assertions passed' as result;
