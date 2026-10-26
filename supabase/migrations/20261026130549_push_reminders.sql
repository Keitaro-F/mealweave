-- Explicit opt-in only: no rows are backfilled for existing users.
-- The private tables are deliberately unreachable through the Data API.
create schema if not exists nutrilog_private;
revoke all on schema nutrilog_private from public,anon,authenticated;

create table nutrilog_private.push_settings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  enabled boolean not null default false,
  reminder_time time(0) without time zone not null default '21:00',
  check (extract(second from reminder_time)=0 and reminder_time < time '24:00')
);
create table nutrilog_private.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  endpoint text not null unique,
  endpoint_hash text not null unique,
  keys jsonb not null,
  eligible_after timestamptz not null,
  created_at timestamptz not null default clock_timestamp()
);
create index push_subscriptions_owner on nutrilog_private.push_subscriptions(user_id);
create table nutrilog_private.push_deliveries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  -- No subscription FK: removing/rebinding a device must not erase its daily cap.
  subscription_id uuid not null,
  endpoint_hash text not null,
  delivery_date date not null,
  outcome text not null default 'attempted' check (outcome in ('attempted','sent','failed','expired')),
  claimed_at timestamptz not null default clock_timestamp(),
  unique(endpoint_hash,delivery_date)
);
create index push_deliveries_retention on nutrilog_private.push_deliveries(claimed_at);
create index push_deliveries_owner on nutrilog_private.push_deliveries(user_id);
alter table nutrilog_private.push_settings enable row level security;
alter table nutrilog_private.push_subscriptions enable row level security;
alter table nutrilog_private.push_deliveries enable row level security;
revoke all on nutrilog_private.push_settings,nutrilog_private.push_subscriptions,nutrilog_private.push_deliveries from public,anon,authenticated,service_role;

create function nutrilog_private.push_config() returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare config jsonb;
begin
  select decrypted_secret::jsonb into config from vault.decrypted_secrets where name='fuelmetry_push_config' limit 1;
  return config;
end $$;
revoke all on function nutrilog_private.push_config() from public,anon,authenticated,service_role;

-- The only privileged config reader exposed to the Edge runtime.
create function public.fuelmetry_push_config() returns jsonb
language sql stable security definer set search_path = '' as $$
  select nutrilog_private.push_config();
$$;
revoke all on function public.fuelmetry_push_config() from public,anon,authenticated;
grant execute on function public.fuelmetry_push_config() to service_role;

create function nutrilog_private.push_web_user() returns uuid
language plpgsql stable security invoker set search_path = '' as $$
declare owner_id uuid := auth.uid();
begin
  if owner_id is null or coalesce(auth.jwt()->>'client_id','')<>''
    or coalesce(auth.jwt()->>'is_anonymous','false')='true' then
    raise insufficient_privilege using message='Web authentication required';
  end if;
  return owner_id;
end $$;
revoke all on function nutrilog_private.push_web_user() from public,anon,authenticated,service_role;

create function public.fuelmetry_notification_settings() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare owner_id uuid := nutrilog_private.push_web_user(); config jsonb; settings nutrilog_private.push_settings%rowtype;
begin
  config := nutrilog_private.push_config();
  select * into settings from nutrilog_private.push_settings where user_id=owner_id;
  return jsonb_build_object(
    'configured',coalesce(config ?& array['publicKey','privateKey','subject','dispatchToken','projectUrl','appUrl'],false),
    'enabled',coalesce(settings.enabled,false),
    'time',coalesce(to_char(settings.reminder_time,'HH24:MI'),'21:00'),
    'timezone','Asia/Tokyo','publicKey',config->>'publicKey',
    'subscriptions',coalesce((select jsonb_agg(jsonb_build_object('id',s.id,'endpointHash',s.endpoint_hash) order by s.created_at,s.id)
      from nutrilog_private.push_subscriptions s where s.user_id=owner_id),'[]'::jsonb)
  );
end $$;
revoke all on function public.fuelmetry_notification_settings() from public,anon;
grant execute on function public.fuelmetry_notification_settings() to authenticated;

create function nutrilog_private.push_next_time(p_time time,p_now timestamptz) returns timestamptz
language sql immutable security invoker set search_path = '' as $$
  select case when ((p_now at time zone 'Asia/Tokyo')::date+p_time) at time zone 'Asia/Tokyo' > p_now
    then ((p_now at time zone 'Asia/Tokyo')::date+p_time) at time zone 'Asia/Tokyo'
    else (((p_now at time zone 'Asia/Tokyo')::date+1)+p_time) at time zone 'Asia/Tokyo' end;
$$;
revoke all on function nutrilog_private.push_next_time(time,timestamptz) from public,anon,authenticated,service_role;

create function public.fuelmetry_update_notifications(p_action text,p_time text default null,p_subscription jsonb default null,p_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare owner_id uuid := nutrilog_private.push_web_user(); requested_time time; target_endpoint text; target_keys jsonb;
  previous_owner uuid; config jsonb; next_time timestamptz;
begin
  -- Small deployment: one lock also serializes rebinds, device limits and claims.
  perform pg_catalog.pg_advisory_xact_lock(6172309410123::bigint);
  if p_action is null or p_action not in ('enable','time','disable','remove-device') then raise exception 'INVALID: Invalid notification action'; end if;
  if p_time is not null and p_time !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then raise exception 'INVALID: Invalid notification time'; end if;
  if p_action='time' and p_time is null then raise exception 'INVALID: Invalid notification time'; end if;
  insert into nutrilog_private.push_settings(user_id) values(owner_id) on conflict do nothing;
  select coalesce(p_time::time,reminder_time) into requested_time from nutrilog_private.push_settings where user_id=owner_id;
  next_time := nutrilog_private.push_next_time(requested_time,clock_timestamp());
  if p_action='enable' then
    config := nutrilog_private.push_config();
    if config is null or not(config ?& array['publicKey','privateKey','subject','dispatchToken','projectUrl','appUrl']) then raise exception 'NOT_CONFIGURED: Push notifications not configured'; end if;
    target_endpoint := p_subscription->>'endpoint'; target_keys := p_subscription->'keys';
    -- Defense in depth for direct RPC calls: known public push services only.
    -- Canonical HTTPS authorities exclude credentials, ports, IPs and redirects.
    if jsonb_typeof(p_subscription) is distinct from 'object'
      or target_endpoint is null or length(target_endpoint) not between 20 and 4096
      or target_endpoint !~ '^https://(fcm\.googleapis\.com|([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+push\.services\.mozilla\.com|web\.push\.apple\.com)/[^[:space:][:cntrl:]#]+$'
      or strpos(target_endpoint,E'\\')>0
      or jsonb_typeof(target_keys) is distinct from 'object'
      or coalesce(target_keys->>'p256dh','') !~ '^[A-Za-z0-9_-]{87}$'
      or coalesce(target_keys->>'auth','') !~ '^[A-Za-z0-9_-]{22}$' then raise exception 'INVALID: Invalid push subscription'; end if;
    select user_id into previous_owner from nutrilog_private.push_subscriptions where endpoint=target_endpoint;
    if previous_owner is distinct from owner_id and (select count(*) from nutrilog_private.push_subscriptions where user_id=owner_id)>=5 then raise exception 'LIMIT: Device limit reached'; end if;
    if previous_owner is not null and previous_owner<>owner_id then
      delete from nutrilog_private.push_subscriptions where endpoint=target_endpoint;
      update nutrilog_private.push_settings set enabled=false where user_id=previous_owner
        and not exists(select 1 from nutrilog_private.push_subscriptions where user_id=previous_owner);
    end if;
    insert into nutrilog_private.push_subscriptions(user_id,endpoint,endpoint_hash,keys,eligible_after)
      values(owner_id,target_endpoint,encode(sha256(convert_to(target_endpoint,'UTF8')),'hex'),jsonb_build_object('p256dh',target_keys->>'p256dh','auth',target_keys->>'auth'),next_time)
      on conflict(endpoint) do update set keys=excluded.keys,eligible_after=excluded.eligible_after;
    -- A re-enable/time edit must not immediately send to another existing device.
    if not (select enabled from nutrilog_private.push_settings where user_id=owner_id)
      or requested_time is distinct from (select reminder_time from nutrilog_private.push_settings where user_id=owner_id) then
      update nutrilog_private.push_subscriptions set eligible_after=next_time where user_id=owner_id;
    end if;
    update nutrilog_private.push_settings set enabled=true,reminder_time=requested_time where user_id=owner_id;
  elsif p_action='time' then
    update nutrilog_private.push_settings set reminder_time=requested_time where user_id=owner_id;
    update nutrilog_private.push_subscriptions set eligible_after=next_time where user_id=owner_id;
  elsif p_action='disable' then
    update nutrilog_private.push_settings set enabled=false where user_id=owner_id;
  elsif p_action='remove-device' then
    delete from nutrilog_private.push_subscriptions where id=p_id and user_id=owner_id;
    if not found then raise exception 'NOT_FOUND: Device not found'; end if;
    update nutrilog_private.push_settings set enabled=false where user_id=owner_id
      and not exists(select 1 from nutrilog_private.push_subscriptions where user_id=owner_id);
  end if;
  return public.fuelmetry_notification_settings();
end $$;
revoke all on function public.fuelmetry_update_notifications(text,text,jsonb,uuid) from public,anon;
grant execute on function public.fuelmetry_update_notifications(text,text,jsonb,uuid) to authenticated;

create function nutrilog_private.due_push_subscriptions(p_now timestamptz)
returns table(subscription_id uuid,user_id uuid,delivery_date date,endpoint text,endpoint_hash text,keys jsonb)
language sql stable security invoker set search_path = '' as $$
  select s.id,s.user_id,(p_now at time zone 'Asia/Tokyo')::date,s.endpoint,s.endpoint_hash,s.keys
  from nutrilog_private.push_subscriptions s join nutrilog_private.push_settings n on n.user_id=s.user_id
  cross join lateral (select (((p_now at time zone 'Asia/Tokyo')::date+n.reminder_time) at time zone 'Asia/Tokyo') as scheduled) t
  where n.enabled and s.eligible_after<=t.scheduled and p_now>=t.scheduled and p_now<t.scheduled+interval '10 minutes'
    and not exists(select 1 from public.nutrilog_days d where d.user_id=s.user_id and d.date=(p_now at time zone 'Asia/Tokyo')::date and d.status in ('complete','skipped'))
    and not exists(select 1 from nutrilog_private.push_deliveries d where d.endpoint_hash=s.endpoint_hash and d.delivery_date=(p_now at time zone 'Asia/Tokyo')::date);
$$;
revoke all on function nutrilog_private.due_push_subscriptions(timestamptz) from public,anon,authenticated,service_role;

-- At most one provider attempt per endpoint/Japan date. A claimed job is never
-- retried, even if the worker crashes or the network outcome is ambiguous.
-- This favors no duplicate notifications over guaranteed delivery.
create function public.fuelmetry_claim_push_reminders(p_limit integer default 100) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare job record; delivery_id uuid; jobs jsonb := '[]'; claim_time timestamptz;
begin
  if p_limit is null or p_limit<1 or p_limit>100 then raise exception 'INVALID: Invalid reminder limit'; end if;
  perform pg_catalog.pg_advisory_xact_lock(6172309410123::bigint);
  claim_time := clock_timestamp();
  for job in select * from nutrilog_private.due_push_subscriptions(claim_time) order by subscription_id limit p_limit loop
    delivery_id := null;
    insert into nutrilog_private.push_deliveries(user_id,subscription_id,endpoint_hash,delivery_date,claimed_at)
      values(job.user_id,job.subscription_id,job.endpoint_hash,job.delivery_date,claim_time)
      on conflict(endpoint_hash,delivery_date) do nothing returning id into delivery_id;
    if delivery_id is not null then
      jobs := jobs || jsonb_build_array(jsonb_build_object('id',delivery_id,'subscriptionId',job.subscription_id,'userId',job.user_id,'date',job.delivery_date,'endpoint',job.endpoint,'keys',job.keys));
    end if;
  end loop;
  return jobs;
end $$;
revoke all on function public.fuelmetry_claim_push_reminders(integer) from public,anon,authenticated;
grant execute on function public.fuelmetry_claim_push_reminders(integer) to service_role;

-- Recheck immediately before dispatch to cancel removed/rebound/disabled devices
-- and days completed after claiming. The provider request itself is not atomic
-- with a later user edit; generic notification text contains no meal information.
create function public.fuelmetry_push_reminder_is_current(p_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists(
    select 1 from nutrilog_private.push_deliveries d
    join nutrilog_private.push_subscriptions s on s.id=d.subscription_id and s.user_id=d.user_id and s.endpoint_hash=d.endpoint_hash
    join nutrilog_private.push_settings n on n.user_id=d.user_id
    where d.id=p_id and d.outcome='attempted' and n.enabled
      and d.delivery_date=(statement_timestamp() at time zone 'Asia/Tokyo')::date
      and statement_timestamp()<d.claimed_at+interval '10 minutes'
      and s.eligible_after<=d.claimed_at
      and not exists(select 1 from public.nutrilog_days day where day.user_id=d.user_id and day.date=d.delivery_date and day.status in ('complete','skipped'))
  );
$$;
revoke all on function public.fuelmetry_push_reminder_is_current(uuid) from public,anon,authenticated;
grant execute on function public.fuelmetry_push_reminder_is_current(uuid) to service_role;

create function public.fuelmetry_finish_push_reminder(p_id uuid,p_outcome text) returns void
language plpgsql security definer set search_path = '' as $$
declare delivery nutrilog_private.push_deliveries%rowtype;
begin
  if p_outcome is null or p_outcome not in ('sent','failed','expired') then raise exception 'INVALID: Invalid reminder outcome'; end if;
  perform pg_catalog.pg_advisory_xact_lock(6172309410123::bigint);
  update nutrilog_private.push_deliveries set outcome=p_outcome where id=p_id and outcome='attempted' returning * into delivery;
  if found and p_outcome='expired' then
    delete from nutrilog_private.push_subscriptions where id=delivery.subscription_id and user_id=delivery.user_id
      and endpoint_hash=delivery.endpoint_hash and eligible_after<=delivery.claimed_at;
    update nutrilog_private.push_settings set enabled=false where user_id=delivery.user_id
      and not exists(select 1 from nutrilog_private.push_subscriptions where user_id=delivery.user_id);
  end if;
end $$;
revoke all on function public.fuelmetry_finish_push_reminder(uuid,text) from public,anon,authenticated;
grant execute on function public.fuelmetry_finish_push_reminder(uuid,text) to service_role;

create function nutrilog_private.dispatch_push_reminders() returns void
language plpgsql security invoker set search_path = '' as $$
declare config jsonb;
begin
  -- All OFF, complete/skipped, or already claimed means zero Edge invocations.
  if not exists(select 1 from nutrilog_private.due_push_subscriptions(clock_timestamp())) then return; end if;
  config := nutrilog_private.push_config();
  if config is null or coalesce(config->>'dispatchToken','')='' or coalesce(config->>'projectUrl','') !~ '^https://[a-z0-9]+\.supabase\.co$' then return; end if;
  perform net.http_post(url:=config->>'projectUrl'||'/functions/v1/fuelmetry-push-dispatch',
    headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||(config->>'dispatchToken')),
    body:='{}'::jsonb,timeout_milliseconds:=10000);
end $$;
revoke all on function nutrilog_private.dispatch_push_reminders() from public,anon,authenticated,service_role;

create function nutrilog_private.cleanup_push_reminders() returns void
language plpgsql security invoker set search_path = '' as $$
declare cutoff timestamptz := statement_timestamp()-interval '7 days';
begin
  delete from nutrilog_private.push_deliveries where claimed_at<cutoff;
  if to_regclass('cron.job_run_details') is not null then
    delete from cron.job_run_details where jobid in (
      select jobid from cron.job where jobname in ('fuelmetry-push-dispatch','fuelmetry-push-cleanup') and username=current_user and database=current_database()
    ) and coalesce(end_time,start_time)<cutoff;
  end if;
end $$;
revoke all on function nutrilog_private.cleanup_push_reminders() from public,anon,authenticated,service_role;

-- CRON_SETUP: disposable PGlite tests omit only this extension scheduling block.
-- Vault already exists on Supabase; no secrets or opt-ins are inserted here.
create extension if not exists supabase_vault with schema vault;
create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron;
select cron.schedule('fuelmetry-push-dispatch','* * * * *','select nutrilog_private.dispatch_push_reminders();');
select cron.schedule('fuelmetry-push-cleanup','10 19 * * *','select nutrilog_private.cleanup_push_reminders();');
