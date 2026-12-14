create table workspaces(id uuid primary key,name text not null,mode text not null,host text,port int,db text,username text,created timestamptz default now());
create table history(id uuid primary key,workspace uuid references workspaces,kind text,body jsonb,created timestamptz default now());
create index on history(workspace,created desc);

