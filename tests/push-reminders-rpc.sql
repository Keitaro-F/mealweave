-- DISPOSABLE DATABASE ONLY. Run with tests/run-push-reminders-sql.mjs.
-- The runner stubs Vault/pg_net/pg_cron; it never performs network requests.
create function pg_temp.assert_true(ok boolean,label text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception 'ASSERTION FAILED: %',label; end if; end $$;
create function pg_temp.expect_error(statement text,expected_code text) returns void language plpgsql as $$
begin
  begin execute statement;
  exception when others then
    if sqlstate=expected_code then return; end if;
    raise exception 'Expected %, got %: %',expected_code,sqlstate,sqlerrm;
  end;
  raise exception 'Expected %, statement succeeded',expected_code;
end $$;
create function pg_temp.actor(owner_id text,client_id text default null) returns void language plpgsql as $$
begin perform set_config('request.jwt.claims',jsonb_build_object('sub',owner_id,'role','authenticated','client_id',client_id)::text,false); end $$;
create function pg_temp.subscription(device text) returns jsonb language sql as $$
 select jsonb_build_object('endpoint','https://fcm.googleapis.com/fcm/send/'||device,'keys',jsonb_build_object('p256dh',repeat('A',87),'auth',repeat('B',22)));
$$;
insert into auth.users values ('20000000-0000-4000-8000-000000000001'),('20000000-0000-4000-8000-000000000002');

set role authenticated;
select pg_temp.actor('20000000-0000-4000-8000-000000000001');
select pg_temp.assert_true(public.fuelmetry_notification_settings()='{"configured":false,"enabled":false,"time":"21:00","timezone":"Asia/Tokyo","publicKey":null,"subscriptions":[]}'::jsonb,'default is off with no device and no config');
select pg_temp.expect_error('select public.fuelmetry_update_notifications(''enable'',null,pg_temp.subscription(''device-a''))','P0001');
select pg_temp.expect_error('select public.fuelmetry_push_config()','42501');
select pg_temp.expect_error('select public.fuelmetry_claim_push_reminders()','42501');
select pg_temp.expect_error('select public.fuelmetry_push_reminder_is_current(gen_random_uuid())','42501');
select pg_temp.expect_error('select public.fuelmetry_finish_push_reminder(gen_random_uuid(),''sent'')','42501');
select pg_temp.expect_error('select * from nutrilog_private.push_settings','42501');
select pg_temp.expect_error('select * from nutrilog_private.push_subscriptions','42501');
select pg_temp.expect_error('select * from nutrilog_private.push_deliveries','42501');
reset role;
insert into vault.decrypted_secrets(name,decrypted_secret) values('fuelmetry_push_config','{"publicKey":"public-only","privateKey":"secret-private","subject":"mailto:admin@example.test","dispatchToken":"secret-token","projectUrl":"https://example.supabase.co","appUrl":"https://app.example.test"}');
select pg_temp.assert_true((select count(*)=0 from nutrilog_private.push_settings),'failed enable creates no settings');
set role authenticated;
select pg_temp.actor('20000000-0000-4000-8000-000000000001','oauth-client');
select pg_temp.expect_error('select public.fuelmetry_notification_settings()','42501');
select pg_temp.expect_error('select public.fuelmetry_update_notifications(''enable'',null,pg_temp.subscription(''device-a''))','42501');
select pg_temp.actor('20000000-0000-4000-8000-000000000001');
select pg_temp.assert_true(public.fuelmetry_notification_settings()->>'publicKey'='public-only' and not(public.fuelmetry_notification_settings() ? 'privateKey'),'only public VAPID key exposed');
-- Edge on Windows uses WNS; reject authority/suffix tricks even via direct RPC.
do $$
declare endpoint text; subscription jsonb; settings jsonb;
begin
  subscription := jsonb_set(pg_temp.subscription('wns'),'{endpoint}',to_jsonb('https://wns2-db5p.notify.windows.com/w/?token=test'::text));
  settings := public.fuelmetry_update_notifications('enable',null,subscription);
  perform pg_temp.assert_true(settings->>'enabled'='true' and jsonb_array_length(settings->'subscriptions')=1,'canonical WNS endpoint accepted');
  perform public.fuelmetry_update_notifications('remove-device',null,null,(settings->'subscriptions'->0->>'id')::uuid);
  foreach endpoint in array array[
    'https://wns2-db5p.notify.windows.com.attacker.test/w/?token=test',
    'https://attacker-notify.windows.com/w/?token=test',
    'https://wns2-db5p.notify.windows.com@attacker.test/w/?token=test',
    'https://attacker@wns2-db5p.notify.windows.com/w/?token=test',
    'https://127.0.0.1/w/?token=test',
    'https://[::1]/w/?token=test',
    'https://wns2-db5p.notify.windows.com:8443/w/?token=test',
    'https://-invalid.notify.windows.com/w/?token=test',
    'https://invalid-.notify.windows.com/w/?token=test',
    'https://invalid_label.notify.windows.com/w/?token=test',
    'https://notify.windows.com/w/?token=test',
    'http://wns2-db5p.notify.windows.com/w/?token=test',
    'https://wns2-db5p.notify.windows.com/w/?token=test#fragment'
  ] loop
    subscription := jsonb_set(pg_temp.subscription('wns'),'{endpoint}',to_jsonb(endpoint));
    perform pg_temp.expect_error(format('select public.fuelmetry_update_notifications(''enable'',null,%L::jsonb)',subscription),'P0001');
  end loop;
end $$;
select pg_temp.expect_error('select public.fuelmetry_update_notifications(''time'',''24:00'')','P0001');
select pg_temp.expect_error('select public.fuelmetry_update_notifications(''time'',''9:30'')','P0001');
select pg_temp.expect_error('select public.fuelmetry_update_notifications(''time'')','P0001');
select pg_temp.expect_error('select public.fuelmetry_update_notifications(''enable'',null,''{"endpoint":"https://127.0.0.1/private","keys":{"p256dh":"bad","auth":"bad"}}'')','P0001');
select pg_temp.assert_true((public.fuelmetry_update_notifications('enable',to_char(clock_timestamp() at time zone 'Asia/Tokyo','HH24:MI'),pg_temp.subscription('device-a'))->>'enabled')::boolean,'enable succeeds');
reset role;
select pg_temp.assert_true((select eligible_after>clock_timestamp() from nutrilog_private.push_subscriptions where endpoint like '%device-a'),'enabling in current minute waits for tomorrow');
select pg_temp.assert_true(public.fuelmetry_claim_push_reminders()='[]'::jsonb,'just-enabled device does not send immediately');
select pg_temp.assert_true(nutrilog_private.push_next_time('21:00','2026-10-26 11:59:59Z')='2026-10-26 12:00Z'::timestamptz,'before configured time schedules today JST');
select pg_temp.assert_true(nutrilog_private.push_next_time('21:00','2026-10-26 12:00Z')='2026-10-27 12:00Z'::timestamptz,'exact configured time schedules tomorrow JST');

-- Device ownership is switched atomically; previous account sees no endpoint.
set role authenticated;
select pg_temp.actor('20000000-0000-4000-8000-000000000002');
select pg_temp.assert_true(public.fuelmetry_notification_settings()->'subscriptions'='[]','owner B cannot see owner A device');
select public.fuelmetry_update_notifications('enable','21:00',pg_temp.subscription('device-a'));
select pg_temp.actor('20000000-0000-4000-8000-000000000001');
select pg_temp.assert_true(public.fuelmetry_notification_settings()->'subscriptions'='[]' and public.fuelmetry_notification_settings()->'enabled'='false','rebind removes previous ownership and disables empty owner');
reset role;
select pg_temp.assert_true((select count(*)=1 from nutrilog_private.push_subscriptions),'endpoint is globally unique');
set role authenticated;
select pg_temp.actor('20000000-0000-4000-8000-000000000002');
do $$ begin
  for i in 2..5 loop perform public.fuelmetry_update_notifications('enable',null,pg_temp.subscription('device-'||i)); end loop;
end $$;
select pg_temp.expect_error('select public.fuelmetry_update_notifications(''enable'',null,pg_temp.subscription(''device-6''))','P0001');
select pg_temp.assert_true(jsonb_array_length(public.fuelmetry_notification_settings()->'subscriptions')=5,'five device limit enforced');
reset role;

-- Fixed-clock eligibility tests (including no replay from previous dates).
update nutrilog_private.push_settings set reminder_time='21:00';
update nutrilog_private.push_subscriptions set eligible_after='2026-10-01 12:00Z';
select pg_temp.assert_true((select count(*)=5 from nutrilog_private.due_push_subscriptions('2026-10-26 12:00Z')),'due at Japan scheduled time');
select pg_temp.assert_true((select count(*)=0 from nutrilog_private.due_push_subscriptions('2026-10-26 11:59:59Z')),'never early');
select pg_temp.assert_true((select count(*)=0 from nutrilog_private.due_push_subscriptions('2026-10-26 12:10Z')),'no missed reminder after ten-minute window');
select pg_temp.assert_true((select count(*)=0 from nutrilog_private.due_push_subscriptions('2026-10-26 15:00Z')),'Japan midnight does not replay yesterday');
insert into public.nutrilog_days values('20000000-0000-4000-8000-000000000002','2026-10-26','complete');
select pg_temp.assert_true((select count(*)=0 from nutrilog_private.due_push_subscriptions('2026-10-26 12:00Z')),'complete day excluded');
update public.nutrilog_days set status='skipped';
select pg_temp.assert_true((select count(*)=0 from nutrilog_private.due_push_subscriptions('2026-10-26 12:00Z')),'skipped day excluded');
delete from public.nutrilog_days;

-- Claim, recheck and finish tests use the real current minute.
update nutrilog_private.push_settings set reminder_time=date_trunc('minute',clock_timestamp() at time zone 'Asia/Tokyo')::time;
update nutrilog_private.push_subscriptions set eligible_after=clock_timestamp()-interval '1 day';
select nutrilog_private.dispatch_push_reminders();
select pg_temp.assert_true((select count(*)=1 from net.test_requests),'due devices invoke one Edge batch');
create temporary table claimed_jobs as select value as job from jsonb_array_elements(public.fuelmetry_claim_push_reminders(100));
select pg_temp.assert_true((select count(*)=5 from claimed_jobs),'claims all five devices');
select pg_temp.assert_true(public.fuelmetry_claim_push_reminders(100)='[]','second worker returns no claimed jobs');
select nutrilog_private.dispatch_push_reminders();
select pg_temp.assert_true((select count(*)=1 from net.test_requests),'all claimed means zero further Edge invocations');
select pg_temp.assert_true((select bool_and(public.fuelmetry_push_reminder_is_current((job->>'id')::uuid)) from claimed_jobs),'fresh jobs are current');
select pg_temp.expect_error('insert into nutrilog_private.push_deliveries(user_id,subscription_id,endpoint_hash,delivery_date) select user_id,subscription_id,endpoint_hash,delivery_date from nutrilog_private.push_deliveries limit 1','23505');
select pg_temp.assert_true((select count(*)=0 from information_schema.columns where table_schema='nutrilog_private' and table_name='push_deliveries' and column_name in ('endpoint','keys','payload','food','meal','response','error')),'history stores only IDs, hashes, day and outcome');
insert into public.nutrilog_days values('20000000-0000-4000-8000-000000000002',(clock_timestamp() at time zone 'Asia/Tokyo')::date,'complete');
select pg_temp.assert_true((select bool_and(not public.fuelmetry_push_reminder_is_current((job->>'id')::uuid)) from claimed_jobs),'completion after claim cancels dispatch');
delete from public.nutrilog_days;

-- Rebind a claimed endpoint. The old claim cannot send or delete the new device.
set role authenticated;
select pg_temp.actor('20000000-0000-4000-8000-000000000001');
select public.fuelmetry_update_notifications('enable',to_char(clock_timestamp() at time zone 'Asia/Tokyo','HH24:MI'),pg_temp.subscription('device-a'));
reset role;
select pg_temp.assert_true(not public.fuelmetry_push_reminder_is_current((select (job->>'id')::uuid from claimed_jobs where job->>'endpoint' like '%device-a')),'rebound claim is canceled');
select public.fuelmetry_finish_push_reminder((select (job->>'id')::uuid from claimed_jobs where job->>'endpoint' like '%device-a'),'expired');
select pg_temp.assert_true((select count(*)=1 from nutrilog_private.push_subscriptions where endpoint like '%device-a' and user_id='20000000-0000-4000-8000-000000000001'),'old expired response cannot delete rebound device');
select set_config('test.foreign_device',(select id::text from nutrilog_private.push_subscriptions where endpoint like '%device-a'),false);
update nutrilog_private.push_subscriptions set eligible_after=clock_timestamp()-interval '1 day';
select pg_temp.assert_true(public.fuelmetry_claim_push_reminders()='[]','rebind preserves endpoint daily uniqueness');

-- A different owner cannot remove the device. Disable and time edits cancel jobs.
set role authenticated;
select pg_temp.actor('20000000-0000-4000-8000-000000000002');
select pg_temp.expect_error('select public.fuelmetry_update_notifications(''remove-device'',null,null,''ffffffff-ffff-4fff-8fff-ffffffffffff'')','P0001');
select pg_temp.expect_error('select public.fuelmetry_update_notifications(''remove-device'',null,null,current_setting(''test.foreign_device'')::uuid)','P0001');
select public.fuelmetry_update_notifications('enable',null,pg_temp.subscription('device-4'));
reset role;
select pg_temp.assert_true(not public.fuelmetry_push_reminder_is_current((select (job->>'id')::uuid from claimed_jobs where job->>'endpoint' like '%device-4')),'refresh cancels old claim');
select public.fuelmetry_finish_push_reminder((select (job->>'id')::uuid from claimed_jobs where job->>'endpoint' like '%device-4'),'expired');
select pg_temp.assert_true(exists(select 1 from nutrilog_private.push_subscriptions where endpoint like '%device-4'),'old expired response cannot delete refreshed device');
set role authenticated;
select public.fuelmetry_update_notifications('disable');
reset role;
select pg_temp.assert_true((select bool_and(not public.fuelmetry_push_reminder_is_current((job->>'id')::uuid)) from claimed_jobs),'disable cancels claimed sends');
select public.fuelmetry_finish_push_reminder((select (job->>'id')::uuid from claimed_jobs where job->>'endpoint' like '%device-2'),'expired');
select pg_temp.assert_true(not exists(select 1 from nutrilog_private.push_subscriptions where endpoint like '%device-2'),'expired push provider response removes device');
select public.fuelmetry_finish_push_reminder((select (job->>'id')::uuid from claimed_jobs where job->>'endpoint' like '%device-3'),'sent');
select public.fuelmetry_finish_push_reminder((select (job->>'id')::uuid from claimed_jobs where job->>'endpoint' like '%device-3'),'failed');
select pg_temp.assert_true((select outcome='sent' from nutrilog_private.push_deliveries where id=(select (job->>'id')::uuid from claimed_jobs where job->>'endpoint' like '%device-3')),'final outcome is immutable');
update nutrilog_private.push_settings set enabled=false;
select nutrilog_private.dispatch_push_reminders();
select pg_temp.assert_true((select count(*)=1 from net.test_requests),'all OFF makes no network invocation');

-- Retention never removes meal records and only prunes this app's cron jobs.
insert into nutrilog_private.push_deliveries(user_id,subscription_id,endpoint_hash,delivery_date,claimed_at) values
 ('20000000-0000-4000-8000-000000000001',gen_random_uuid(),'old-hash',current_date-8,clock_timestamp()-interval '8 days');
insert into cron.job(jobid,jobname,username,database) values(1,'fuelmetry-push-dispatch',current_user,current_database()),(2,'unrelated',current_user,current_database());
insert into cron.job_run_details(jobid,start_time,end_time) values(1,now()-interval '8 days',now()-interval '8 days'),(2,now()-interval '8 days',now()-interval '8 days'),(1,now(),now());
select nutrilog_private.cleanup_push_reminders();
select pg_temp.assert_true(not exists(select 1 from nutrilog_private.push_deliveries where endpoint_hash='old-hash'),'history older than seven days deleted');
select pg_temp.assert_true((select count(*)=5 from nutrilog_private.push_deliveries),'current claims retained');
select pg_temp.assert_true((select count(*)=2 from cron.job_run_details),'only old own cron logs deleted');
set role anon;
select pg_temp.expect_error('select public.fuelmetry_notification_settings()','42501');
select pg_temp.expect_error('select public.fuelmetry_update_notifications(''disable'')','42501');
select pg_temp.expect_error('select public.fuelmetry_push_config()','42501');
reset role;
set role service_role;
select pg_temp.assert_true(public.fuelmetry_push_config()->>'privateKey'='secret-private','service role can read server config');
select pg_temp.assert_true(public.fuelmetry_claim_push_reminders()='[]','service role can claim');
select pg_temp.expect_error('select * from nutrilog_private.push_subscriptions','42501');
reset role;
