-- Apply after 001 and 002. No data or table privileges are changed.
-- The allowlist and resource must match the MCP server configuration.
create or replace function public.nutrilog_mutate(operation text, payload jsonb, request_key text default null, payload_hash text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := auth.uid();
  previous jsonb;
  meal jsonb;
  draft jsonb;
  receipt public.nutrilog_receipts%rowtype;
  meal_id uuid;
  day_date date;
begin
  if owner_id is null then raise insufficient_privilege using message = 'Authentication required'; end if;
  -- Existing draft callers keep their semantics. Only a registered MCP client
  -- bound to its signed resource can create/update; other Web mutations stay denied.
  if coalesce(auth.jwt()->>'client_id','') <> '' and operation <> 'draft' then
    if operation not in ('create','update') or not exists (
      select 1 from public.nutrilog_mcp_clients c
      where c.client_id = auth.jwt()->>'client_id'
        and c.resource = auth.jwt()->>'resource'
        and auth.jwt()->>'role' = 'authenticated'
        and (auth.jwt()->'aud' = '"authenticated"'::jsonb
          or (jsonb_typeof(auth.jwt()->'aud') = 'array'
            and auth.jwt()->'aud' @> '["authenticated"]'::jsonb))
        and 'openid' = any(string_to_array(auth.jwt()->>'scope',' '))
    ) then
      raise insufficient_privilege using message = 'MCP operation not permitted';
    end if;
    if request_key is null or request_key !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then
      raise exception 'Invalid MCP idempotency key';
    end if;
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(owner_id::text,0));
  if operation in ('create','update') then
    if request_key is null or length(request_key) not between 8 and 128 or payload_hash is null then raise exception 'Invalid idempotency key'; end if;
    select * into receipt from public.nutrilog_receipts r where r.user_id=owner_id and r.request_id=request_key;
    if found then
      if receipt.payload_hash <> payload_hash then raise exception 'CONFLICT: request id already used'; end if;
      return receipt.result;
    end if;
  end if;
  if operation = 'create' then
    meal := payload->'meal'; meal_id := (meal->>'id')::uuid;
    if (meal->>'revision')::integer is distinct from 1 or meal->>'requestId' is distinct from request_key then raise exception 'Invalid meal'; end if;
    insert into public.nutrilog_meals values(owner_id,meal_id,(meal->>'date')::date,meal);
    delete from public.nutrilog_days where user_id=owner_id and date=(meal->>'date')::date;
  elsif operation in ('update','delete') then
    meal_id := (payload->>'id')::uuid;
    select data into previous from public.nutrilog_meals where user_id=owner_id and id=meal_id for update;
    if not found then raise exception 'NOT_FOUND: meal'; end if;
    if (previous->>'revision')::integer is distinct from (payload->>'revision')::integer then raise exception 'CONFLICT: revision'; end if;
    delete from public.nutrilog_days where user_id=owner_id and date=(previous->>'date')::date;
    if operation='delete' then
      delete from public.nutrilog_meals where user_id=owner_id and id=meal_id;
      return jsonb_build_object('ok',true);
    end if;
    meal := payload->'meal';
    if meal->>'id' is distinct from meal_id::text or (meal->>'revision')::integer is distinct from (payload->>'revision')::integer+1 or meal->>'requestId' is distinct from request_key then raise exception 'Invalid meal'; end if;
    meal := jsonb_set(meal,'{createdAt}',previous->'createdAt');
    update public.nutrilog_meals set date=(meal->>'date')::date,data=meal where user_id=owner_id and id=meal_id;
    delete from public.nutrilog_days where user_id=owner_id and date=(meal->>'date')::date;
  elsif operation='goals' then
    insert into public.nutrilog_goals values(owner_id,payload->'goals') on conflict(user_id) do update set data=excluded.data;
    return payload->'goals';
  elsif operation='day' then
    day_date := (payload->>'date')::date;
    if payload->>'status'='skipped' and exists(select 1 from public.nutrilog_meals where user_id=owner_id and date=day_date) then raise exception 'CONFLICT: meals exist'; end if;
    if payload->>'status' is null then delete from public.nutrilog_days where user_id=owner_id and date=day_date;
    else insert into public.nutrilog_days values(owner_id,day_date,payload->>'status') on conflict(user_id,date) do update set status=excluded.status;
    end if;
    return jsonb_build_object('ok',true);
  elsif operation='draft' then
    draft := payload->'draft';
    if draft->>'targetMealId' is not null then
      select data into previous from public.nutrilog_meals where user_id=owner_id and id=(draft->>'targetMealId')::uuid;
      if not found then raise exception 'NOT_FOUND: meal'; end if;
      if (previous->>'revision')::integer is distinct from (draft->>'revision')::integer then raise exception 'CONFLICT: revision'; end if;
    end if;
    -- Use server time even if the caller supplies a different expiry.
    draft := jsonb_set(jsonb_set(draft,'{createdAt}',to_jsonb(now())),'{expiresAt}',to_jsonb(now()+interval '24 hours'));
    insert into public.nutrilog_drafts values(owner_id,(draft->>'id')::uuid,draft);
    return draft;
  else raise exception 'Unknown operation';
  end if;
  insert into public.nutrilog_receipts values(owner_id,request_key,payload_hash,meal);
  return meal;
end $$;
revoke all on function public.nutrilog_mutate(text,jsonb,text,text) from public,anon;
grant execute on function public.nutrilog_mutate(text,jsonb,text,text) to authenticated;

