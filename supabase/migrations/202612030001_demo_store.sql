-- Private durable workspace storage for the synthetic web demo. Keep this schema
-- outside PostgREST's exposed schemas. The server login inherits the runtime role.
begin;
create schema wardlight_demo;
revoke all on schema wardlight_demo from public;
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'wardlight_demo_runtime') then
    create role wardlight_demo_runtime nologin;
  end if;
end $$;
create table wardlight_demo.workspaces (
  id uuid primary key,
  expires timestamptz not null,
  state jsonb not null check (jsonb_typeof(state) = 'object')
);
create index on wardlight_demo.workspaces(expires);
create table wardlight_demo.sessions (
  hash text primary key,
  workspace uuid not null references wardlight_demo.workspaces on delete cascade,
  role text not null check (role in ('patient','planner','outreach','clinician','admin')),
  facilitator boolean not null,
  paired boolean not null default false
);
create index on wardlight_demo.sessions(workspace);
create table wardlight_demo.links (
  hash text primary key,
  kind text not null check (kind in ('visit','survey','team')),
  workspace uuid not null references wardlight_demo.workspaces on delete cascade,
  record_id text not null,
  expires timestamptz not null
);
create index on wardlight_demo.links(expires);
create index on wardlight_demo.links(workspace);
grant usage on schema wardlight_demo to wardlight_demo_runtime;
grant select, insert, update, delete on all tables in schema wardlight_demo to wardlight_demo_runtime;
alter table wardlight_demo.workspaces enable row level security;
alter table wardlight_demo.sessions enable row level security;
alter table wardlight_demo.links enable row level security;
create policy server_workspace on wardlight_demo.workspaces to wardlight_demo_runtime using (true) with check (true);
create policy server_session on wardlight_demo.sessions to wardlight_demo_runtime using (true) with check (true);
create policy server_link on wardlight_demo.links to wardlight_demo_runtime using (true) with check (true);
commit;
