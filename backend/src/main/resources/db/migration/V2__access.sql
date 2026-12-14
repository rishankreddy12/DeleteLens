grant select,insert on workspaces to lens_app;
grant update(name) on workspaces to lens_app;
grant select,insert on history to lens_app;
create table audit_events (
 id bigint generated always as identity primary key,
 occurred_at timestamptz not null default now(),
 event text not null,
 workspace uuid,
 reference uuid
);
create index on audit_events(occurred_at);
grant insert on audit_events to lens_app;
create function audit_changes() returns trigger language plpgsql as $$
begin
 if tg_table_name='history' then
  insert into audit_events(event,workspace,reference) values(new.kind,new.workspace,new.id);
 else
  insert into audit_events(event,workspace) values('WORKSPACE_'||tg_op,new.id);
 end if;
 return new;
end $$;
create trigger workspace_event after insert or update on workspaces for each row execute function audit_changes();
create trigger report_event after insert on history for each row execute function audit_changes();

