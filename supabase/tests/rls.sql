-- Execute as the migration owner on a scratch project. Every fixture rolls back.
begin;
insert into wardlight_private.tenants(id,display_name) values
 ('00000000-0000-0000-0000-000000000001','Test hospital A'),('00000000-0000-0000-0000-000000000002','Test hospital B');
insert into wardlight_private.memberships values ('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000010','planner'),
 ('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000020','clinician');
insert into wardlight.persons values ('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000030');
insert into wardlight.encounters(tenant,person,id,start_at) values
 ('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000030','00000000-0000-0000-0000-000000000040',now());
insert into wardlight_private.assignments values ('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000040','00000000-0000-0000-0000-000000000020');
insert into wardlight_private.grants(tenant,person,purpose,encounter,field_scope) values
 ('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000030','visit_care','00000000-0000-0000-0000-000000000040',array['symptom']);
insert into wardlight.field_catalog values ('00000000-0000-0000-0000-000000000001','symptom',1,'{}');
insert into wardlight.findings(tenant,person,encounter,field,field_version,revision,reviewed_at,approved_value,purposes) values
 ('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000030','00000000-0000-0000-0000-000000000040','symptom',1,1,now(),'"fictional A"',array['visit_care']),
 ('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000030','00000000-0000-0000-0000-000000000040','symptom',1,1,now(),'"fictional B"',array['community_research']);
insert into wardlight.panel_runs(tenant,spec,snapshot_digest,seed,algorithm_version,aggregate_counts)
 select id,'{}','test',42,'test','{}' from wardlight_private.tenants where id in ('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000002');
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000010',true);
do $$ begin
  if (select count(*) from wardlight.panel_runs) <> 1 then raise exception 'Planner tenant isolation failed'; end if;
  if exists(select from wardlight.findings) then raise exception 'Planner read an excerpt'; end if;
  if has_table_privilege(current_user,'wardlight_private.contacts','select')
    or has_table_privilege(current_user,'wardlight_private.panel_members','select')
    or has_table_privilege(current_user,'wardlight_private.evidence','select')
    or has_schema_privilege(current_user,'wardlight_demo','usage') then raise exception 'Private table privilege leak'; end if;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000020',true);
do $$ begin
  if (select count(*) from wardlight.findings) <> 1 then raise exception 'Clinician purpose boundary failed'; end if;
  if exists(select from wardlight.panel_runs) then raise exception 'Clinician read a planner run'; end if;
end $$;
reset role;
update wardlight_private.grants set withdrawn_at=now() where tenant='00000000-0000-0000-0000-000000000001';
set local role authenticated;
do $$ begin
  if exists(select from wardlight.findings) then raise exception 'Revocation failed'; end if;
end $$;
rollback;
