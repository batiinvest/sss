-- Per-account inbox actions. Delivery uses the existing authenticated push worker.
begin;
set local lock_timeout='4s';
create table if not exists sss_audit.notice_later(
 eid uuid primary key, uid uuid not null, due timestamptz not null
);
alter table sss_audit.notice_later enable row level security;
revoke all on sss_audit.notice_later from public,anon,authenticated;
do $$begin
 if to_regprocedure('sss_audit.inbox_before_later(jsonb)') is null then
  alter function public.sss_inbox(jsonb) rename to inbox_before_later;
  alter function public.inbox_before_later(jsonb) set schema sss_audit;
 end if;
end$$;
revoke all on function sss_audit.inbox_before_later(jsonb) from public,anon,authenticated;
create or replace function public.sss_inbox(p jsonb default '{}') returns jsonb language plpgsql security definer
set search_path=pg_catalog,sss_audit as $$
declare base jsonb; u uuid:=auth.uid(); ids uuid[]; e notice_events; stamp timestamptz;
begin
 if p->>'action' in ('mark','later','cancelLater') then
  base:=inbox_before_later('{}');
  if p->>'action'='mark' then
   if jsonb_typeof(p->'seen') is distinct from 'boolean' or jsonb_array_length(p->'ids') not between 1 and 50 then raise exception 'Invalid mark';end if;
   select array_agg(x::uuid) into ids from jsonb_array_elements_text(p->'ids') x;
   update notice_events set seen=(p->>'seen')::boolean where uid=u and id=any(ids);
  elsif p->>'action'='cancelLater' then
   delete from notice_later where eid=(p->>'id')::uuid and uid=u;
  else
   stamp:=(p->>'due')::timestamptz;
   select * into e from notice_events where id=(p->>'id')::uuid and uid=u and kind<>'study_test'
    and exists(select from jsonb_array_elements(base->'items') i where i->>'id'=p->>'id') for update;
   if not found or stamp is null or stamp<now()+interval '30 seconds' or stamp>now()+interval '30 days'
    or e.kind='study_cancel' or (e.study_at is not null and stamp>=(select (event_date+coalesce(event_time,time '23:59')) at time zone 'Asia/Seoul' from public.schedules where id=e.request_id))
   then raise exception 'Invalid reminder';end if;
   insert into notice_later values(e.id,u,stamp) on conflict(eid) do update set due=excluded.due where notice_later.uid=u;
   update notice_events set seen=true where id=e.id and uid=u;
  end if;
  p:='{}';
 end if;
 base:=inbox_before_later(p);
 return base||jsonb_build_object('later',coalesce((select jsonb_object_agg(eid,due) from notice_later where uid=u),'{}'::jsonb),'actionsEnabled',true);
end$$;
revoke all on function public.sss_inbox(jsonb) from public,anon;
grant execute on function public.sss_inbox(jsonb) to authenticated;

create or replace function sss_audit.wake_notices() returns void language plpgsql
set search_path=pg_catalog,sss_audit as $$
declare r record; e notice_events; new_id uuid;
begin
 for r in delete from notice_later where due<=now() returning * loop
  select * into e from notice_events where uid=r.uid and id=r.eid for update;
  if not found or not exists(select from notice_people where id=r.uid and (channel(e.kind)<>'admin' or admin))
   or exists(select from notice_preferences where uid=r.uid and not notice_allowed(settings,e.kind))
   or (e.study_at is not null and not exists(select from public.schedules s where s.id=e.request_id
     and s.event_date+coalesce(s.event_time,time '00:00')=e.study_at and s.event_date+coalesce(s.event_time,time '23:59')>now() at time zone 'Asia/Seoul'))
   or (e.kind in ('pending','approved') and not exists(select from trade_requests where id=e.request_id and state=e.kind))
  then continue;end if;
  update notice_events set id=gen_random_uuid(),created=clock_timestamp(),seen=false,sent=null,claimed=null
    where id=e.id and uid=r.uid returning id into new_id;
  perform notice_post(new_id);
 end loop;
end$$;
revoke all on function sss_audit.wake_notices() from public,anon,authenticated;
select cron.schedule('sss-wake-notices','* * * * *','select sss_audit.wake_notices()');
notify pgrst,'reload schema';
commit;
