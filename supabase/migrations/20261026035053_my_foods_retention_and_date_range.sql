-- Keep meal history. Compact auxiliary results after seven days, retaining retry keys.
alter table public.nutrilog_receipts add column created_at timestamptz;
-- Existing operations get a full grace period; meal.createdAt is not operation time.
update public.nutrilog_receipts set created_at = clock_timestamp();
alter table public.nutrilog_receipts alter column created_at set default clock_timestamp();
alter table public.nutrilog_receipts alter column created_at set not null;
alter table public.nutrilog_receipts alter column result drop not null;
create index nutrilog_receipts_retention on public.nutrilog_receipts(created_at) where result is not null;

create table public.nutrilog_my_foods (
  user_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null,
  name text not null check (length(name) between 1 and 100),
  data jsonb not null check (jsonb_typeof(data) = 'object' and data->>'id' = id::text and data->>'name' = name),
  primary key(user_id,id)
);
alter table public.nutrilog_my_foods enable row level security;
create policy own_my_foods on public.nutrilog_my_foods for select to authenticated using ((select auth.uid()) = user_id);
revoke all on public.nutrilog_my_foods from public,anon,authenticated;
grant select on public.nutrilog_my_foods to authenticated;

create schema if not exists nutrilog_private;
revoke all on schema nutrilog_private from public,anon,authenticated;

-- The public mutation RPC is callable directly, so validate stored favorites here too.
create function nutrilog_private.validate_my_food(food jsonb) returns void
language plpgsql immutable security invoker set search_path = '' as $$
declare nutrient text; amount jsonb; alias_value jsonb; source_url text; authority text; source_host text; source_port text;
begin
  if jsonb_typeof(food) is distinct from 'object' or octet_length(food::text) > 30000
    or not (food ?& array['name','aliases','per100g','portionGrams','portionLabel','notes']) then
    raise exception 'Invalid my food';
  end if;
  if jsonb_typeof(food->'name') is distinct from 'string' or length(btrim(food->>'name')) not between 1 and 100
    or jsonb_typeof(food->'portionLabel') is distinct from 'string' or length(btrim(food->>'portionLabel')) not between 1 and 30
    or jsonb_typeof(food->'notes') is distinct from 'string' or length(food->>'notes') > 1000
    or jsonb_typeof(food->'aliases') is distinct from 'array'
    or jsonb_typeof(food->'per100g') is distinct from 'object'
    or jsonb_typeof(food->'portionGrams') is distinct from 'number' then
    raise exception 'Invalid my food';
  end if;
  if (food->>'portionGrams')::numeric <= 0 or (food->>'portionGrams')::numeric > 5000
    or jsonb_array_length(food->'aliases') > 10 then raise exception 'Invalid my food'; end if;
  for alias_value in select value from jsonb_array_elements(food->'aliases') loop
    if jsonb_typeof(alias_value) is distinct from 'string' or length(alias_value #>> '{}') > 50 then raise exception 'Invalid my food alias'; end if;
  end loop;
  foreach nutrient in array array['energyKcal','proteinG','fatG','carbsG','fiberG','saltG'] loop
    amount := food->'per100g'->nutrient;
    if amount is null or jsonb_typeof(amount) not in ('number','null') then raise exception 'Invalid my food nutrient'; end if;
    if jsonb_typeof(amount) = 'number' then
      if (amount::text)::numeric < 0 or (amount::text)::numeric > (case when nutrient='energyKcal' then 1000 else 100 end) then raise exception 'Invalid my food nutrient'; end if;
    end if;
  end loop;
  if food ? 'sourceUrl' then
    source_url := food->>'sourceUrl';
    if jsonb_typeof(food->'sourceUrl') is distinct from 'string' or length(source_url) > 2000
      or source_url !~ '^https?://' or source_url ~ '[[:space:][:cntrl:]]' or strpos(source_url,E'\\') > 0 then
      raise exception 'Invalid my food source';
    end if;
    -- Browser validation canonicalizes hostnames to ASCII. Validate the authority
    -- independently of paths, including IPv6 brackets and the HTTP port range.
    authority := substring(source_url from '^https?://([^/?#]+)');
    if authority is null then raise exception 'Invalid my food source'; end if;
    if left(authority,1)='[' then
      if authority !~ '^\[[0-9a-fA-F:.]+\](:[0-9]{1,5})?$' then raise exception 'Invalid my food source'; end if;
      source_host := substring(authority from '^\[([^]]+)\]');
      source_port := substring(authority from '^\[[^]]+\]:([0-9]+)$');
      begin
        if family(source_host::inet) <> 6 then raise exception 'Invalid my food source'; end if;
      exception when invalid_text_representation then raise exception 'Invalid my food source'; end;
    else
      if authority !~ '^[-A-Za-z0-9._]+(:[0-9]{1,5})?$' then raise exception 'Invalid my food source'; end if;
      source_host := split_part(authority,':',1);
      source_port := nullif(split_part(authority,':',2),'');
      if source_host ~ '(^|\.)[0-9]+\.?$' then
        begin
          if family(source_host::inet) <> 4 then raise exception 'Invalid my food source'; end if;
        exception when invalid_text_representation then raise exception 'Invalid my food source'; end;
      end if;
    end if;
    if source_port is not null and source_port::integer > 65535 then raise exception 'Invalid my food source'; end if;
  end if;
end $$;
revoke all on function nutrilog_private.validate_my_food(jsonb) from public,anon,authenticated;

create or replace function public.nutrilog_mutate(operation text, payload jsonb, request_key text default null, payload_hash text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := auth.uid();
  previous jsonb;
  meal jsonb;
  food jsonb;
  draft jsonb;
  receipt public.nutrilog_receipts%rowtype;
  meal_id uuid;
  day_date date;
begin
  if owner_id is null then raise insufficient_privilege using message = 'Authentication required'; end if;
  -- Preserve existing draft behavior. Registered MCP clients may also save favorites;
  -- deletion, day marks, and goals still require a first-party web session.
  if coalesce(auth.jwt()->>'client_id','') <> '' and operation <> 'draft' then
    if operation not in ('create','update','myfood_save') or not exists (
      select 1 from public.nutrilog_mcp_clients c
      where c.client_id = auth.jwt()->>'client_id'
        and c.resource = auth.jwt()->>'resource'
        and auth.jwt()->>'role' = 'authenticated'
        and (auth.jwt()->'aud' = '"authenticated"'::jsonb
          or (jsonb_typeof(auth.jwt()->'aud') = 'array' and auth.jwt()->'aud' @> '["authenticated"]'::jsonb))
        and 'openid' = any(string_to_array(auth.jwt()->>'scope',' '))
    ) then raise insufficient_privilege using message = 'MCP operation not permitted'; end if;
    if request_key is null or request_key !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then raise exception 'Invalid MCP idempotency key'; end if;
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(owner_id::text,0));
  if operation in ('create','update','myfood_save') then
    if request_key is null or length(request_key) not between 8 and 128 or payload_hash is null then raise exception 'Invalid idempotency key'; end if;
    select * into receipt from public.nutrilog_receipts r where r.user_id=owner_id and r.request_id=request_key;
    if found then
      if receipt.payload_hash <> payload_hash then raise exception 'CONFLICT: request id already used'; end if;
      if receipt.result is null or receipt.created_at <= statement_timestamp()-interval '7 days' then raise exception 'RESULT_EXPIRED: operation already processed; check history'; end if;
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
  elsif operation='myfood_save' then
    food := payload->'food';
    perform nutrilog_private.validate_my_food(food);
    meal_id := (food->>'id')::uuid;
    if payload ? 'id' then
      if (payload->>'id')::uuid is distinct from meal_id then raise exception 'Invalid my food id'; end if;
      select data into previous from public.nutrilog_my_foods where user_id=owner_id and id=meal_id for update;
      if not found then raise exception 'NOT_FOUND: my food'; end if;
      if (previous->>'revision')::integer is distinct from (payload->>'revision')::integer then raise exception 'CONFLICT: revision'; end if;
      if (food->>'revision')::integer is distinct from (payload->>'revision')::integer+1 then raise exception 'Invalid my food revision'; end if;
      food := jsonb_set(food,'{createdAt}',previous->'createdAt');
    else
      if payload ? 'revision' or (food->>'revision')::integer is distinct from 1 then raise exception 'Invalid my food revision'; end if;
      food := jsonb_set(food,'{createdAt}',to_jsonb(clock_timestamp()));
    end if;
    food := jsonb_set(food,'{updatedAt}',to_jsonb(clock_timestamp()));
    if payload ? 'id' then
      update public.nutrilog_my_foods set name=food->>'name',data=food where user_id=owner_id and id=meal_id;
    else
      insert into public.nutrilog_my_foods(user_id,id,name,data) values(owner_id,meal_id,food->>'name',food);
    end if;
    meal := food;
  elsif operation='myfood_delete' then
    meal_id := (payload->>'id')::uuid;
    select data into previous from public.nutrilog_my_foods where user_id=owner_id and id=meal_id for update;
    if not found then raise exception 'NOT_FOUND: my food'; end if;
    if (previous->>'revision')::integer is distinct from (payload->>'revision')::integer then raise exception 'CONFLICT: revision'; end if;
    delete from public.nutrilog_my_foods where user_id=owner_id and id=meal_id;
    return jsonb_build_object('ok',true);
  elsif operation='goals' then
    insert into public.nutrilog_goals values(owner_id,payload->'goals') on conflict(user_id) do update set data=excluded.data;
    return payload->'goals';
  elsif operation='day' then
    day_date := (payload->>'date')::date;
    if payload->>'status'='skipped' and exists(select 1 from public.nutrilog_meals where user_id=owner_id and date=day_date) then raise exception 'CONFLICT: meals exist'; end if;
    if payload->>'status' is null then delete from public.nutrilog_days where user_id=owner_id and date=day_date;
    else insert into public.nutrilog_days values(owner_id,day_date,payload->>'status') on conflict(user_id,date) do update set status=excluded.status; end if;
    return jsonb_build_object('ok',true);
  elsif operation='draft' then
    draft := payload->'draft';
    if draft->>'targetMealId' is not null then
      select data into previous from public.nutrilog_meals where user_id=owner_id and id=(draft->>'targetMealId')::uuid;
      if not found then raise exception 'NOT_FOUND: meal'; end if;
      if (previous->>'revision')::integer is distinct from (draft->>'revision')::integer then raise exception 'CONFLICT: revision'; end if;
    end if;
    draft := jsonb_set(jsonb_set(draft,'{createdAt}',to_jsonb(now())),'{expiresAt}',to_jsonb(now()+interval '24 hours'));
    insert into public.nutrilog_drafts values(owner_id,(draft->>'id')::uuid,draft);
    return draft;
  else raise exception 'Unknown operation'; end if;
  insert into public.nutrilog_receipts(user_id,request_id,payload_hash,result) values(owner_id,request_key,payload_hash,meal);
  return meal;
end $$;
revoke all on function public.nutrilog_mutate(text,jsonb,text,text) from public,anon;
grant execute on function public.nutrilog_mutate(text,jsonb,text,text) to authenticated;

-- One bounded SELECT returns meals, marks and goals from the same snapshot.
create function public.nutrilog_get_range(start_date date, end_date date) returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare result jsonb;
begin
  if auth.uid() is null then raise insufficient_privilege using message = 'Authentication required'; end if;
  if start_date is null or end_date is null or end_date < start_date or end_date-start_date > 365
    or start_date < date '1900-01-01' or end_date > date '2199-12-31' then raise exception 'Invalid date range'; end if;
  select jsonb_build_object(
    'meals',coalesce((select jsonb_agg(data order by date,id) from public.nutrilog_meals where user_id=(select auth.uid()) and date between start_date and end_date),'[]'::jsonb),
    'goals',(select data from public.nutrilog_goals where user_id=(select auth.uid())),
    'days',coalesce((select jsonb_object_agg(date::text,status) from public.nutrilog_days where user_id=(select auth.uid()) and date between start_date and end_date),'{}'::jsonb)
  ) into result;
  return result;
end $$;
revoke all on function public.nutrilog_get_range(date,date) from public,anon;
grant execute on function public.nutrilog_get_range(date,date) to authenticated;

create or replace function public.nutrilog_export() returns jsonb
language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    'meals',coalesce((select jsonb_agg(data order by date,id) from public.nutrilog_meals where user_id=(select auth.uid())),'[]'::jsonb),
    'goals',(select data from public.nutrilog_goals where user_id=(select auth.uid())),
    'days',coalesce((select jsonb_object_agg(date::text,status) from public.nutrilog_days where user_id=(select auth.uid())),'{}'::jsonb),
    'myFoods',coalesce((select jsonb_agg(data order by name,id) from public.nutrilog_my_foods where user_id=(select auth.uid())),'[]'::jsonb)
  );
$$;
revoke all on function public.nutrilog_export() from public,anon;
grant execute on function public.nutrilog_export() to authenticated;

-- This function is deliberately outside exposed schemas and has no client grants.
-- Cron runs it as postgres; SECURITY INVOKER avoids creating a privileged RPC.
create function nutrilog_private.cleanup_auxiliary() returns void
language plpgsql security invoker set search_path = '' as $$
declare cutoff timestamptz := statement_timestamp()-interval '7 days';
begin
  delete from public.nutrilog_drafts where (data->>'expiresAt')::timestamptz <= cutoff;
  update public.nutrilog_receipts set result=null where result is not null and created_at <= cutoff;
  -- Keep only this app's own cron logs; leave unrelated jobs untouched.
  if to_regclass('cron.job_run_details') is not null then
    delete from cron.job_run_details where jobid in (
      select jobid from cron.job where jobname='mealweave-auxiliary-cleanup' and username=current_user and database=current_database()
    ) and end_time <= cutoff;
  end if;
end $$;
revoke all on function nutrilog_private.cleanup_auxiliary() from public,anon,authenticated;

-- CRON_SETUP: local SQL fixtures can omit this extension-only scheduling section.
create extension if not exists pg_cron;
select cron.schedule('mealweave-auxiliary-cleanup','0 19 * * *','select nutrilog_private.cleanup_auxiliary();');
