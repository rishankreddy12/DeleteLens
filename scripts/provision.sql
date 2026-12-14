grant connect on database playground to lens_sandbox;
grant usage on schema public to lens_sandbox;
begin;
create or replace function public.provision_workspace(w uuid) returns void
language plpgsql security definer set search_path=pg_catalog as $$
declare r text := 'w'||replace(w::text,'-','');
begin
  execute format('create role %I nologin noinherit',r);
  execute format('grant %I to lens_sandbox with inherit false, set true',r);
  execute format('create schema %I authorization %I',r,r);
end
$$;
revoke all on function public.provision_workspace(uuid) from public;
grant execute on function public.provision_workspace(uuid) to lens_sandbox;
commit;

