-- A report can leave RUNNING only once. Completed payloads stay immutable to the application role.
create function public.finish_preview(job_id uuid, workspace_id uuid, payload jsonb)
returns boolean language plpgsql security definer set search_path=pg_catalog as $$
begin
 if payload->>'state' is null or payload->>'state' not in ('DONE','CANCELLED','FAILED','STALE','INTERRUPTED') then
  raise exception 'Invalid preview state';
 end if;
 update public.history set body=payload where id=job_id and workspace=workspace_id
   and kind='REPORT' and body->>'state'='RUNNING';
 if not found then return false; end if;
 insert into public.audit_events(event,workspace,reference) values(payload->>'state',workspace_id,job_id);
 return true;
end $$;
revoke all on function public.finish_preview(uuid,uuid,jsonb) from public;
grant execute on function public.finish_preview(uuid,uuid,jsonb) to lens_app;
create index on public.history(id) where kind='REPORT' and body->>'state'='RUNNING';

