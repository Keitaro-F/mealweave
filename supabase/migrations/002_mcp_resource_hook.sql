-- Optional MCP OAuth setup. Run 001 first. Register your specific ChatGPT OAuth
-- client and insert its ID/resource using the SQL editor before enabling this hook.
create table if not exists public.nutrilog_mcp_clients (
  client_id text primary key,
  resource text not null check (resource ~ '^https://[^/]+/api/mcp$')
);
alter table public.nutrilog_mcp_clients enable row level security;
revoke all on public.nutrilog_mcp_clients from public, anon, authenticated;

create or replace function public.nutrilog_access_token_hook(event jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  claims jsonb := event->'claims';
  target_resource text;
begin
  select resource into target_resource from public.nutrilog_mcp_clients
    where client_id = claims->>'client_id';
  if target_resource is not null then
    -- Keep Supabase's authenticated audience; bind an additional signed resource.
    claims := jsonb_set(claims, '{resource}', to_jsonb(target_resource));
    claims := jsonb_set(claims, '{scope}', '"openid"'::jsonb);
  end if;
  return jsonb_set(event, '{claims}', claims);
end;
$$;
revoke all on function public.nutrilog_access_token_hook(jsonb) from public, anon, authenticated;
grant usage on schema public to supabase_auth_admin;
grant execute on function public.nutrilog_access_token_hook(jsonb) to supabase_auth_admin;
