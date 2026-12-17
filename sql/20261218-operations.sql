begin;
create schema if not exists sss_audit;
create table if not exists sss_audit.changes (
  seq bigint generated always as identity primary key,
  changed_at timestamptz not null default clock_timestamp(),
  actor uuid, source_table text not null, operation text not null, row_id text
);
revoke all on sss_audit.changes from public,anon,authenticated;
alter table sss_audit.changes enable row level security;
create or replace function sss_audit.record_change() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
begin
  insert into sss_audit.changes(actor,source_table,operation,row_id)
  values(auth.uid(),tg_table_name,tg_op,
    case when tg_op='DELETE' then to_jsonb(old)->>'id' else to_jsonb(new)->>'id' end);
  return null;
end $$;
revoke all on function sss_audit.record_change() from public,anon,authenticated;
do $$
declare t text;
begin
  foreach t in array array['members','trades','settlements','annual_settlements',
    'study_fees','study_expenses','schedules','presentations','picks','trade_accounts']
  loop
    if to_regclass('public.'||t) is not null then
      execute format('create or replace trigger sss_change_log after insert or update or delete on public.%I
        for each row execute function sss_audit.record_change()',t);
    end if;
  end loop;
end $$;
create or replace function public.sss_recent_changes()
returns table(changed_at timestamptz,actor uuid,source_table text,operation text,row_id text)
language plpgsql security definer set search_path=pg_catalog as $$
begin
  perform public.sss_ca_require(true);
  return query select c.changed_at,c.actor,c.source_table,c.operation,c.row_id
    from sss_audit.changes c order by c.seq desc limit 30;
end $$;
revoke all on function public.sss_recent_changes() from public,anon;
grant execute on function public.sss_recent_changes() to authenticated;
commit;
