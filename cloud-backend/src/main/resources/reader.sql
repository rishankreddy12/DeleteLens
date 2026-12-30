select current_setting('transaction_read_only')='on' and not exists(
 select from pg_roles p where pg_has_role(p.oid,'SET') and
 (p.rolsuper or p.rolbypassrls or p.rolcreatedb or p.rolcreaterole or p.rolreplication
 or has_database_privilege(p.oid,current_database(),'CREATE')
 or exists(select from pg_namespace n where n.nspname !~ '^pg_' and has_schema_privilege(p.oid,n.oid,'CREATE'))
 or exists(select from pg_class t join pg_namespace n on n.oid=t.relnamespace
 where n.nspname !~ '^pg_' and t.relkind in ('r','p','v','f') and
 (has_table_privilege(p.oid,t.oid,'INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER') or has_any_column_privilege(p.oid,t.oid,'INSERT,UPDATE'))))) as safe