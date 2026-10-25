-- Apply once in a Supabase SQL migration. No service-role credentials are used.
create table public.nutrilog_meals (
  user_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null,
  date date not null,
  data jsonb not null check (jsonb_typeof(data) = 'object' and data ?& array['id','date','revision','items','createdAt','updatedAt','requestId'] and (data->>'revision')::integer > 0),
  primary key(user_id,id),
  check (data->>'id' = id::text and (data->>'date')::date = date)
);
create index nutrilog_meals_date on public.nutrilog_meals(user_id,date);
create table public.nutrilog_goals (
  user_id uuid primary key references auth.users(id) on delete cascade,
  data jsonb not null check (jsonb_typeof(data) = 'object')
);
create table public.nutrilog_days (
  user_id uuid not null references auth.users(id) on delete cascade,
  date date not null,
  status text not null check (status in ('complete','skipped')),
  primary key(user_id,date)
);
create table public.nutrilog_receipts (
  user_id uuid not null references auth.users(id) on delete cascade,
  request_id text not null check (length(request_id) between 8 and 128),
  payload_hash text not null,
  result jsonb not null,
  primary key(user_id,request_id)
);
create table public.nutrilog_drafts (
  user_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null,
  data jsonb not null check (jsonb_typeof(data) = 'object'),
  primary key(user_id,id)
);
alter table public.nutrilog_meals enable row level security;
alter table public.nutrilog_goals enable row level security;
alter table public.nutrilog_days enable row level security;
alter table public.nutrilog_receipts enable row level security;
alter table public.nutrilog_drafts enable row level security;
create policy own_meals on public.nutrilog_meals for select to authenticated using ((select auth.uid()) = user_id);
create policy own_goals on public.nutrilog_goals for select to authenticated using ((select auth.uid()) = user_id);
create policy own_days on public.nutrilog_days for select to authenticated using ((select auth.uid()) = user_id);
create policy own_receipts on public.nutrilog_receipts for select to authenticated using ((select auth.uid()) = user_id);
create policy own_drafts on public.nutrilog_drafts for select to authenticated using ((select auth.uid()) = user_id);
revoke all on public.nutrilog_meals,public.nutrilog_goals,public.nutrilog_days,public.nutrilog_receipts,public.nutrilog_drafts from anon,authenticated;
grant select on public.nutrilog_meals,public.nutrilog_goals,public.nutrilog_days,public.nutrilog_receipts,public.nutrilog_drafts to authenticated;

-- Serialize each user's writes, including day marks and idempotency receipts.
-- The definer never accepts a user ID: all ownership comes from the signed JWT.
create function public.nutrilog_mutate(operation text, payload jsonb, request_key text default null, payload_hash text default null)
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
  -- OAuth clients may prepare drafts, but only the first-party web session commits.
  if coalesce(auth.jwt()->>'client_id','') <> '' and operation <> 'draft' then
    raise insufficient_privilege using message = 'Web confirmation required';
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

-- One SQL statement sees a consistent snapshot; RLS remains active.
create function public.nutrilog_export() returns jsonb
language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    'meals',coalesce((select jsonb_agg(data order by date,id) from public.nutrilog_meals where user_id=auth.uid()),'[]'::jsonb),
    'goals',(select data from public.nutrilog_goals where user_id=auth.uid()),
    'days',coalesce((select jsonb_object_agg(date::text,status) from public.nutrilog_days where user_id=auth.uid()),'{}'::jsonb)
  );
$$;
revoke all on function public.nutrilog_export() from public,anon;
grant execute on function public.nutrilog_export() to authenticated;
