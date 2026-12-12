-- Least-privilege login role for the MILKIFY backend (password set out-of-band,
-- never committed). Connects through the Supabase connection pooler.
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'milkify_backend') then
    create role milkify_backend login noinherit;
  end if;
end $$;
grant usage on schema public to milkify_backend;
grant select, insert, update, delete on public.app_admins, public.devices, public.memberships, public.operations, public.device_events, public.calibration_records to milkify_backend;

create policy backend_all on public.app_admins for all to milkify_backend using (true) with check (true);
create policy backend_all on public.devices for all to milkify_backend using (true) with check (true);
create policy backend_all on public.memberships for all to milkify_backend using (true) with check (true);
create policy backend_all on public.operations for all to milkify_backend using (true) with check (true);
create policy backend_all on public.device_events for all to milkify_backend using (true) with check (true);
create policy backend_all on public.calibration_records for all to milkify_backend using (true) with check (true);

-- Email lookup for granting membership (auth.users is not otherwise readable).
create or replace function public.milkify_find_user(p_email text)
returns uuid language sql stable security definer set search_path = '' as $$
  select id from auth.users where lower(email) = lower(p_email) and email_confirmed_at is not null limit 1
$$;
revoke all on function public.milkify_find_user(text) from public, anon, authenticated;
grant execute on function public.milkify_find_user(text) to milkify_backend;
