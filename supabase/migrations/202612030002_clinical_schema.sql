-- Relational pilot foundation. Provision real identity, grants and assignments
-- with a separately authorized hospital integration before exposing this schema.
-- The synthetic demo runtime has zero privileges on these tables.
begin;
create schema wardlight;
create schema wardlight_private;
revoke all on schema wardlight, wardlight_private from public;
create table wardlight_private.tenants (
  id uuid primary key default gen_random_uuid(), display_name text not null
);
create table wardlight_private.memberships (
  tenant uuid not null references wardlight_private.tenants, actor uuid not null,
  role text not null check (role in ('patient','clinician','planner','outreach','admin')),
  primary key (tenant,actor,role)
);
create table wardlight.persons (
  tenant uuid not null references wardlight_private.tenants, id uuid not null default gen_random_uuid(),
  primary key (tenant,id)
);
create table wardlight_private.identities (
  tenant uuid not null, person uuid not null, account uuid, external_id text, street_address text,
  primary key (tenant,person), unique (tenant,account), unique (tenant,external_id),
  foreign key (tenant,person) references wardlight.persons
);
create table wardlight_private.contacts (
  tenant uuid not null, person uuid not null, id uuid not null default gen_random_uuid(),
  channel text not null check (channel in ('email','sms','call')), address text not null,
  verified_at timestamptz, primary key (tenant,id),
  foreign key (tenant,person) references wardlight.persons
);
create table wardlight.encounters (
  tenant uuid not null, person uuid not null, id uuid not null default gen_random_uuid(),
  start_at timestamptz not null, version integer not null default 0 check (version >= 0),
  primary key (tenant,id), unique (tenant,id,person),
  foreign key (tenant,person) references wardlight.persons
);
create table wardlight_private.assignments (
  tenant uuid not null, encounter uuid not null, clinician uuid not null,
  primary key (tenant,encounter,clinician),
  foreign key (tenant,encounter) references wardlight.encounters
);
create table wardlight_private.grants (
  tenant uuid not null, id uuid not null default gen_random_uuid(), person uuid not null,
  purpose text not null check (purpose in ('visit_care','community_research','recontact')),
  encounter uuid, field_scope text[] not null, channel text check (channel in ('email','sms','call')),
  valid_from timestamptz not null default now(), withdrawn_at timestamptz,
  check ((purpose='recontact')=(channel is not null)),
  check ((purpose='visit_care')=(encounter is not null)),
  check (cardinality(field_scope)>0), check (withdrawn_at is null or withdrawn_at>=valid_from),
  primary key (tenant,id), foreign key (tenant,person) references wardlight.persons,
  foreign key (tenant,encounter,person) references wardlight.encounters(tenant,id,person)
);
create index on wardlight_private.grants(tenant,person,purpose) where withdrawn_at is null;
create table wardlight_private.imports (
  tenant uuid not null, person uuid not null, encounter uuid not null,
  key text not null, request_digest text not null, revision integer not null,
  primary key (tenant,person,encounter,key),
  foreign key (tenant,encounter,person) references wardlight.encounters(tenant,id,person)
);
create table wardlight.field_catalog (
  tenant uuid not null references wardlight_private.tenants, code text not null, version integer not null check (version>0),
  definition jsonb not null check (jsonb_typeof(definition)='object'), primary key (tenant,code,version)
);
create table wardlight.findings (
  tenant uuid not null, id uuid not null default gen_random_uuid(), person uuid not null, encounter uuid not null,
  field text not null, field_version integer not null, revision integer not null check (revision>0),
  reviewed_at timestamptz not null, event_at timestamptz,
  approved_value jsonb not null, purposes text[] not null,
  supersedes integer, primary key (tenant,id,revision), unique (tenant,id,revision,person,encounter),
  foreign key (tenant,encounter,person) references wardlight.encounters(tenant,id,person),
  foreign key (tenant,field,field_version) references wardlight.field_catalog,
  foreign key (tenant,id,supersedes,person,encounter) references wardlight.findings(tenant,id,revision,person,encounter),
  check (supersedes is null or supersedes<revision),
  check (purposes <@ array['visit_care','community_research']::text[])
);
create table wardlight_private.evidence (
  tenant uuid not null, person uuid not null, encounter uuid not null, finding uuid not null,
  revision integer not null, locator text not null, content_version text not null, excerpt text not null,
  speaker text not null check (speaker in ('patient','assistant','chart')),
  source_at timestamptz, approved_at timestamptz not null,
  primary key (tenant,finding,revision,locator),
  foreign key (tenant,finding,revision,person,encounter) references wardlight.findings(tenant,id,revision,person,encounter)
);
create table wardlight_private.panel_features (
  tenant uuid not null, person uuid not null, code text not null, catalog_version integer not null,
  feature_value jsonb, confirmed_at timestamptz not null,
  primary key (tenant,person,code), foreign key (tenant,person) references wardlight.persons,
  foreign key (tenant,code,catalog_version) references wardlight.field_catalog
);
create table wardlight.benchmarks (
  id text primary key, vintage text not null, unit text not null, geography_version text not null,
  source_url text not null, transformation text not null
);
create table wardlight.benchmark_cells (
  benchmark text not null references wardlight.benchmarks, geography text not null, population bigint not null check (population>=0),
  primary key (benchmark,geography)
);
create table wardlight.panel_runs (
  tenant uuid not null references wardlight_private.tenants, id uuid not null default gen_random_uuid(),
  frozen_at timestamptz not null default now(), spec jsonb not null, snapshot_digest text not null,
  seed integer not null, algorithm_version text not null, aggregate_counts jsonb not null,
  primary key (tenant,id)
);
create table wardlight_private.panel_members (
  tenant uuid not null, run uuid not null, person uuid not null, rank integer not null check (rank>0),
  reserve boolean not null default false, primary key (tenant,run,person), unique (tenant,run,rank),
  foreign key (tenant,person) references wardlight.persons, foreign key (tenant,run) references wardlight.panel_runs
);
create table wardlight_private.waves (
  tenant uuid not null, id uuid not null default gen_random_uuid(), run uuid not null,
  questionnaire jsonb not null, question_version uuid not null, opens_at timestamptz not null, closes_at timestamptz not null,
  primary key (tenant,id), unique (tenant,id,run), unique (tenant,id,question_version), check (closes_at>opens_at),
  foreign key (tenant,run) references wardlight.panel_runs
);
create table wardlight_private.invitations (
  tenant uuid not null, wave uuid not null, run uuid not null, person uuid not null, token_hash text not null unique,
  disposition text not null, primary key (tenant,wave,person),
  foreign key (tenant,wave,run) references wardlight_private.waves(tenant,id,run),
  foreign key (tenant,run,person) references wardlight_private.panel_members(tenant,run,person)
);
create table wardlight_private.outbox (
  tenant uuid not null, wave uuid not null, person uuid not null, message_key text not null,
  provider_key text not null unique, state text not null check (state in ('queued','attempted','delivered','ambiguous','failed','cancelled')),
  primary key (tenant,wave,person,message_key), foreign key (tenant,wave,person) references wardlight_private.invitations
);
create table wardlight_private.responses (
  tenant uuid not null, wave uuid not null, person uuid not null, question_version uuid not null,
  revision integer not null check (revision>0), answer jsonb not null, recorded_by text not null check (recorded_by in ('participant','coordinator')),
  received_at timestamptz not null default now(), superseded_at timestamptz,
  primary key (tenant,wave,person,question_version,revision), foreign key (tenant,wave,person) references wardlight_private.invitations,
  foreign key (tenant,wave,question_version) references wardlight_private.waves(tenant,id,question_version)
);
create unique index responses_one_active on wardlight_private.responses(tenant,wave,person,question_version) where superseded_at is null;
create table wardlight_private.audit_events (
  id bigint generated always as identity primary key, tenant uuid not null references wardlight_private.tenants,
  actor uuid, action text not null, target uuid not null, occurred_at timestamptz not null default now()
);

-- Scope checks use a fixed path and the validated Supabase Auth principal.
create function wardlight_private.has_role(t uuid,r text) returns boolean language sql stable
security definer set search_path='' as $$
  select exists(select 1 from wardlight_private.memberships m where m.tenant=t and m.role=r and m.actor=auth.uid())
$$;
create function wardlight_private.owns_person(t uuid,p uuid) returns boolean language sql stable
security definer set search_path='' as $$
  select exists(select 1 from wardlight_private.identities i where i.tenant=t and i.person=p and i.account=auth.uid())
$$;
create function wardlight_private.can_read_care(t uuid,e uuid,p uuid,f text) returns boolean language sql stable
security definer set search_path='' as $$
  select wardlight_private.has_role(t,'clinician')
    and exists(select 1 from wardlight_private.assignments a where a.tenant=t and a.encounter=e and a.clinician=auth.uid())
    and exists(select 1 from wardlight_private.grants g where g.tenant=t and g.person=p and g.encounter=e and g.purpose='visit_care'
      and g.valid_from<=now() and (g.withdrawn_at is null or g.withdrawn_at>now()) and (f=any(g.field_scope) or '*'=any(g.field_scope)))
$$;
revoke all on all functions in schema wardlight_private from public;
grant usage on schema wardlight to authenticated;
grant usage on schema wardlight_private to authenticated;
grant execute on function wardlight_private.has_role(uuid,text), wardlight_private.owns_person(uuid,uuid),
  wardlight_private.can_read_care(uuid,uuid,uuid,text) to authenticated;
revoke all on all tables in schema wardlight_private,wardlight from public,anon,authenticated;
grant select on wardlight.findings,wardlight.panel_runs,wardlight.field_catalog,wardlight.benchmarks,wardlight.benchmark_cells to authenticated;
do $$
declare item record;
begin
  for item in select schemaname,tablename from pg_tables where schemaname in ('wardlight','wardlight_private') loop
    execute format('alter table %I.%I enable row level security',item.schemaname,item.tablename);
  end loop;
end $$;
create policy findings_self_or_assigned on wardlight.findings for select to authenticated using (
  wardlight_private.owns_person(tenant,person)
  or ('visit_care'=any(purposes) and wardlight_private.can_read_care(tenant,encounter,person,field))
);
create policy frozen_panel_aggregate on wardlight.panel_runs for select to authenticated using (wardlight_private.has_role(tenant,'planner'));
create policy catalog_member on wardlight.field_catalog for select to authenticated using (
  wardlight_private.has_role(tenant,'planner') or wardlight_private.has_role(tenant,'admin')
);
create policy public_benchmark on wardlight.benchmarks for select to authenticated using (true);
create policy public_benchmark_cells on wardlight.benchmark_cells for select to authenticated using (true);
commit;
