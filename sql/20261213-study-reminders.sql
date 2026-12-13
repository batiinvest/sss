begin;
alter table sss_audit.notice_events add column if not exists study_at timestamp;

create or replace function sss_audit.study_due(kst timestamp)
returns table(sid uuid,starts timestamp,kind text) language sql stable
set search_path=pg_catalog as $$
 select s.id, s.event_date+coalesce(s.event_time,time '00:00'), d.kind
 from public.schedules s cross join lateral (values
 ('study_day',s.event_date-1+time '20:00'),
 ('study_soon',s.event_date+s.event_time-interval '2 hours')
 ) d(kind,due)
 where s.event_date between kst::date and kst::date+1
 and kst>=d.due and kst<d.due+interval '15 minutes'
 and (d.kind='study_day' or d.due::date=s.event_date)
$$;
revoke all on function sss_audit.study_due(timestamp) from public,anon,authenticated;

create or replace function sss_audit.study_dispatch(kst timestamp default (now() at time zone 'Asia/Seoul'))
returns int language plpgsql set search_path=pg_catalog,sss_audit as $$
declare job record; total int:=0;
begin
 for job in
   insert into notice_events as e(request_id,uid,kind,study_at)
   select d.sid,u.id,d.kind,d.starts from study_due(kst) d cross join auth.users u
   where u.email_confirmed_at is not null and u.deleted_at is null
     and (select count(*) from public.members m where m.is_active and lower(m.email)=lower(u.email))=1
   on conflict(request_id,uid,kind) do update
     set study_at=excluded.study_at,created=clock_timestamp(),id=gen_random_uuid(),seen=false,claimed=null,sent=null
     where e.study_at is distinct from excluded.study_at
   returning e.id,e.uid
 loop
   total:=total+1;
   if exists(select from notice_devices where uid=job.uid) then perform notice_post(job.id); end if;
 end loop;
 return total;
end $$;
revoke all on function sss_audit.study_dispatch(timestamp) from public,anon,authenticated;

create or replace function public.sss_inbox(p jsonb default '{}')
returns jsonb language plpgsql security definer set search_path=pg_catalog,sss_audit as $$
declare
 base jsonb; u uuid:=auth.uid(); sid uuid; ts timestamp; eid uuid;
 result text; reminders jsonb; stale int;
begin
 base:=public.sss_notices(p);
 if u is null then raise exception 'Member required'; end if;
 if p->>'action'='test' then
   perform pg_advisory_xact_lock(hashtext('study_test'||u::text));
   select id,event_date+coalesce(event_time,time '00:00') into sid,ts from public.schedules
     where event_date+coalesce(event_time,time '23:59')>now() at time zone 'Asia/Seoul'
     order by event_date,event_time,id limit 1;
   if sid is null then result:='empty';
   elsif exists(select from notice_events where uid=u and kind='study_test' and created>now()-interval '1 minute') then result:='wait';
   else
     insert into notice_events(request_id,uid,kind,study_at) values(sid,u,'study_test',ts)
       on conflict(request_id,uid,kind) do update set id=gen_random_uuid(),study_at=excluded.study_at,
         created=clock_timestamp(),seen=false,claimed=null,sent=null returning id into eid;
     if exists(select from notice_devices where uid=u) then
       perform notice_post(eid); result:='queued';
     else result:='inbox'; end if;
     base:=public.sss_notices('{}'::jsonb);
   end if;
 end if;
 with recent as (
   select n.id,n.request_id,n.kind,n.created,n.seen,s.id as valid,
     coalesce(nullif(s.title,''),case s.category when 'dinner' then '회식' when 'industry' then '산업 분석' when 'stock' then '기업 분석' else '스터디 일정' end) as title,
     to_char(s.event_date,'YYYY.MM.DD')||' '||coalesce(to_char(s.event_time,'HH24:MI'),'시간 미정') as when_kst
   from notice_events n left join public.schedules s on s.id=n.request_id
     and n.study_at=s.event_date+coalesce(s.event_time,time '00:00')
   where n.uid=u and n.kind in ('study_day','study_soon','study_test') and n.created>now()-interval '90 days'
 )
 select coalesce(jsonb_agg(to_jsonb(r)-'valid') filter(where valid is not null),'[]'::jsonb),
   count(*) filter(where valid is null and not seen) into reminders,stale from recent r;
 return base||jsonb_build_object('test',result,'unread',greatest(0,(base->>'unread')::int-stale),
   'items',coalesce((select jsonb_agg(x order by (x->>'created')::timestamptz desc)
    from (select x from jsonb_array_elements((base->'items')||reminders) x order by (x->>'created')::timestamptz desc limit 50) q),'[]'::jsonb));
end $$;
revoke all on function public.sss_inbox(jsonb) from public,anon;
grant execute on function public.sss_inbox(jsonb) to authenticated;
select cron.schedule('sss-study-reminders','*/5 * * * *','select sss_audit.study_dispatch()');
commit;
