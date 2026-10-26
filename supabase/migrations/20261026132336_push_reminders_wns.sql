-- Windows Edge uses WNS endpoints under *.notify.windows.com. Extend only the
-- canonical HTTPS push-provider allowlist; preserve all authorization and locks.
-- Microsoft: https://learn.microsoft.com/en-us/deployedge/microsoft-edge-policies/ForceBuiltInPushMessagingClient
create or replace function public.fuelmetry_update_notifications(p_action text,p_time text default null,p_subscription jsonb default null,p_id uuid default null) returns jsonb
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
      or target_endpoint !~ '^https://(fcm\.googleapis\.com|([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+push\.services\.mozilla\.com|web\.push\.apple\.com|([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+notify\.windows\.com)/[^[:space:][:cntrl:]#]+$'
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
