-- Apply after study-reminders, notice-details, share-fill, toss-auto.
-- The existing Edge Function receives one opaque job per device.
begin;
set local lock_timeout='4s';
set local search_path=sss_audit,pg_catalog;
create table if not exists notice_preferences(uid uuid primary key, settings jsonb not null default '{}');
create table if not exists notice_admins(uid uuid primary key references auth.users on delete cascade);
create table if not exists notice_jobs(
 token uuid primary key default gen_random_uuid(), eid uuid not null, endpoint text not null,
 tries int not null default 0, due timestamptz default now(), claimed_at timestamptz,
 result text not null default 'queued', created_at timestamptz default now(), unique(eid,endpoint)
);
create index if not exists notice_jobs_due on notice_jobs(due) where due is not null;
revoke all on notice_preferences,notice_admins,notice_jobs from public,anon,authenticated;
alter table notice_preferences enable row level security;
alter table notice_admins enable row level security;
alter table notice_jobs enable row level security;
alter table notice_events add column if not exists payload jsonb;
-- Seed the current operator once. Subsequent administrator sessions sync from sss_ca_require.
insert into notice_admins select id from auth.users where lower(email)='batiinvestment@gmail.com'
 and deleted_at is null and email_confirmed_at is not null on conflict do nothing;

create or replace view notice_people as
 select u.id, (array_agg(m.id))[1] member_id, exists(select from notice_admins a where a.uid=u.id) admin
 from auth.users u join public.members m on lower(m.email)=lower(u.email) and m.is_active
 where u.email_confirmed_at is not null and u.deleted_at is null group by u.id having count(*)=1;
revoke all on notice_people from public,anon,authenticated;
do $$begin
 if not exists(select from notice_people where admin) then raise exception 'Check active admin'; end if;
end$$;

create or replace function sss_audit.channel(k text) returns text language sql immutable as $$
 select case when k in ('study_assigned','study_week','study_three') then 'speaker'
 when k like 'study_%' then 'study' when k='broadcast' then 'news'
 when k in ('signup','sync_alert','price_alert','pending') then 'admin'
 when k='filled' then 'fills' else 'orders' end
$$;
create or replace function sss_audit.accept_event() returns trigger language plpgsql
set search_path=pg_catalog,sss_audit as $$
begin
 if new.kind<>'study_test' and exists(select from notice_preferences where uid=new.uid
   and settings->>channel(new.kind)='false') then return null; end if;
 return new;
end$$;
create or replace trigger accept_event before insert on notice_events for each row execute function accept_event();

do $$begin
 if to_regprocedure('sss_audit.notice_http(uuid)') is null then
   alter function sss_audit.notice_post(uuid) rename to notice_http;
   alter function public.sss_notice_worker(jsonb) rename to sss_notice_worker_base;
   alter function public.sss_inbox(jsonb) rename to sss_inbox_base;
 end if;
end$$;
revoke all on function public.sss_inbox_base(jsonb) from public,anon,authenticated;
revoke all on function public.sss_notice_worker_base(jsonb) from public,anon,authenticated,service_role;
create or replace function sss_audit.send_job(t uuid) returns void language plpgsql
set search_path=pg_catalog,sss_audit as $$
declare job uuid;
begin
 update notice_jobs set token=gen_random_uuid(),tries=tries+1,due=now()+interval '2 minutes',
  claimed_at=null,result='queued' where token=t and due<=now() and tries<3 returning token into job;
 if found then
  begin perform notice_http(job); exception when others then raise warning 'Push enqueue failed %',sqlstate; end;
 end if;
end$$;
create or replace function sss_audit.notice_post(event_id uuid) returns bigint language plpgsql security definer
set search_path=pg_catalog,sss_audit as $$
declare t uuid;
begin
 for t in insert into notice_jobs(eid,endpoint)
  select e.id,d.endpoint from notice_events e join notice_devices d on d.uid=e.uid where e.id=event_id
  on conflict do nothing returning token
 loop perform send_job(t); end loop;
 return 1;
end$$;

create or replace function sss_audit.message(n sss_audit.notice_events, detailed boolean)
returns jsonb language plpgsql stable set search_path=pg_catalog,sss_audit as $$
declare cat text; label text; info jsonb;
begin
 if n.payload is not null then
  if detailed then return n.payload; end if;
  return jsonb_build_object('title','SSS · '||(n.payload->>'label'),'body','앱에서 내용을 확인하세요.');
 end if;
 if n.kind in ('study_day','study_soon','study_test') then
  select category into cat from public.schedules where id=n.request_id;
  label:=case cat when 'dinner' then '회식' when 'stock' then '스터디' when 'industry' then '스터디' else '기타 일정' end;
  if detailed then info:=notice_detail(n); end if;
  if info is not null and label='스터디' then return info; end if;
  return jsonb_build_object('title','SSS · '||label||case n.kind when 'study_day' then ' 전날 안내' when 'study_test' then ' 테스트' else ' 시작 2시간 전' end,
   'body',coalesce(split_part(info->>'body',chr(10)||'🎤',1),case n.kind when 'study_day' then '내일 일정을 확인하세요.' when 'study_test' then '알림 수신 테스트입니다.' else '2시간 후에 시작합니다.' end));
 end if;
 if detailed then return notice_detail(n);end if;
 return null;
end$$;

create or replace function public.sss_notice_worker(p jsonb) returns jsonb language plpgsql security definer
set search_path=pg_catalog,sss_audit as $$
declare j notice_jobs; n notice_events; d notice_devices; k jsonb; success boolean; expired boolean;
begin
 select keys into k from notice_settings where hook=p->>'hook';
 if not found then raise exception 'Denied';end if;
 if p->>'event' is null then return public.sss_notice_worker_base(p);end if;
 select * into j from notice_jobs where token=(p->>'event')::uuid and due is not null for update;
 if not found then return '{}';end if;
 select * into n from notice_events where id=j.eid;
 select * into d from notice_devices where uid=n.uid and endpoint=j.endpoint;
 if p->>'op'='finish' then
  if j.claimed_at is null then return '{}';end if;
  success:=(p->>'sent')::int>0;
  expired:=coalesce((p->'expired')?j.endpoint,false);
  if expired then delete from notice_devices where endpoint=j.endpoint and uid=n.uid and updated<=j.claimed_at; end if;
  update notice_jobs set result=case when success then 'sent' when expired then 'expired' when tries>=3 then 'failed' else 'retry' end,
   due=case when not success and not expired and tries<3 then now()+interval '1 minute' end
   where token=j.token;
  update notice_events set sent=coalesce(sent,0)+success::int where id=j.eid;
  return 'true';
 end if;
 if j.claimed_at is not null or k is null then return '{}';end if;
 if d.uid is null or n.created<now()-interval '15 minutes' or
    not exists(select from notice_people where id=n.uid and (channel(n.kind)<>'admin' or admin))
    or (n.kind<>'study_test' and exists(select from notice_preferences where uid=n.uid and settings->>channel(n.kind)='false'))
    or (n.kind like 'study_%' and n.kind<>'study_cancel' and not exists(
      select from public.schedules where id=n.request_id and event_date+coalesce(event_time,time '00:00')=n.study_at
       and event_date+coalesce(event_time,time '23:59')>now() at time zone 'Asia/Seoul'))
    or (channel(n.kind)='speaker' and not exists(select from public.presentations a join notice_people b on b.member_id=a.member_id
      where b.id=n.uid and a.schedule_id=n.request_id and a.status='planned'))
    or (n.kind in ('pending','approved') and not exists(select from trade_requests where id=n.request_id and state=n.kind))
 then update notice_jobs set due=null,result='skipped' where token=j.token;return '{}';end if;
 update notice_jobs set claimed_at=now() where token=j.token;
 return jsonb_build_object('keys',k,'kind',n.kind,'request',n.request_id,'devices',jsonb_build_array(
  jsonb_build_object('endpoint',d.endpoint,'keys',d.sub->'keys','detail',message(n,d.detailed))));
end$$;
revoke all on function public.sss_notice_worker(jsonb) from public,anon,authenticated;
grant execute on function public.sss_notice_worker(jsonb) to service_role;

create or replace function sss_audit.emit(rid uuid, k text, label text, heading text, body text, starts timestamp default null,
 target uuid default null, admins boolean default false, repeat_change boolean default false)
returns int language plpgsql set search_path=pg_catalog,sss_audit as $$
declare eid uuid; total int:=0;
begin
 for eid in insert into notice_events as e(request_id,uid,kind,study_at,payload)
  select rid,u.id,k,starts,jsonb_build_object('label',label,'title',heading,'body',body)
   from notice_people u where (target is null or target=u.id) and (not admins or u.admin)
  on conflict(request_id,uid,kind) do update set payload=excluded.payload,study_at=excluded.study_at,
   id=gen_random_uuid(),created=clock_timestamp(),seen=false,claimed=null,sent=null
   where e.study_at is distinct from excluded.study_at or (repeat_change and e.payload is distinct from excluded.payload)
  returning e.id
 loop
  total:=total+1;
  perform notice_post(eid);
 end loop;
 return total;
end$$;

create or replace function sss_audit.notify_schedule(s public.schedules,k text, recipient uuid default null)
returns int language plpgsql set search_path=pg_catalog,sss_audit as $$
declare label text; category_label text; stamp timestamp;
begin
 category_label:=case s.category when 'dinner' then '회식' when 'industry' then '산업 분석' when 'stock' then '기업 분석' else '기타 일정' end;
 label:=case k when 'study_new' then '일정 등록' when 'study_change' then '일정 변경'
  when 'study_cancel' then '일정 취소' when 'study_assigned' then '내 발표 배정'
  when 'study_week' then '내 발표 7일 전' when 'study_three' then '내 발표 3일 전' end;
 if s.category in ('dinner','other') then label:=category_label||' · '||label;end if;
 stamp:=s.event_date+coalesce(s.event_time,time '00:00');
 return emit(s.id,k,label,label||' · '||coalesce(nullif(s.title,''),category_label),
  to_char(s.event_date,'YYYY.MM.DD')||' '||coalesce(to_char(s.event_time,'HH24:MI'),'시간 미정')||
  chr(10)||coalesce(nullif(s.location,''),'장소 미정'),stamp,recipient,false,k in ('study_change','study_cancel','study_new'));
end$$;
create or replace function sss_audit.schedule_changed() returns trigger language plpgsql security definer
set search_path=pg_catalog,sss_audit as $$
declare future boolean; was_future boolean; t timestamp:=now() at time zone 'Asia/Seoul';
begin
 if tg_op<>'INSERT' then was_future:=old.event_date+coalesce(old.event_time,time '23:59')>t;end if;
 if tg_op<>'DELETE' then future:=new.event_date+coalesce(new.event_time,time '23:59')>t;end if;
 if tg_op='UPDATE' and (old.event_date,old.event_time,old.category,old.title,old.location)
  is not distinct from (new.event_date,new.event_time,new.category,new.title,new.location) then return null;end if;
 if future then
  delete from notice_events where request_id=new.id and kind='study_cancel';
  perform notify_schedule(new,case when was_future then 'study_change' else 'study_new' end);
 elsif was_future then
  perform notify_schedule(old,'study_cancel');
 end if;
 return null;
exception when others then raise warning 'Schedule notice %',sqlstate;return null;
end$$;
create or replace trigger schedule_changed after insert or update or delete on public.schedules
 for each row execute function schedule_changed();

create or replace function sss_audit.assignment_changed() returns trigger language plpgsql security definer
set search_path=pg_catalog,sss_audit as $$
declare person uuid; s public.schedules;
begin
 if tg_op='UPDATE' and (old.member_id,old.schedule_id,old.status) is not distinct from
  (new.member_id,new.schedule_id,new.status) then return null;end if;
 if tg_op<>'INSERT' and old.status='planned' and old.schedule_id is not null then
  delete from notice_events where request_id=old.schedule_id and channel(kind)='speaker'
   and uid in (select id from notice_people where member_id=old.member_id)
   and not exists(select from public.presentations where member_id=old.member_id and schedule_id=old.schedule_id and status='planned');
 end if;
 if tg_op<>'DELETE' and new.status='planned' and new.schedule_id is not null then
  select id into person from notice_people where member_id=new.member_id;
  select * into s from public.schedules where id=new.schedule_id and category in ('stock','industry')
    and event_date+coalesce(event_time,time '23:59')>now() at time zone 'Asia/Seoul';
  if found and person is not null then perform notify_schedule(s,'study_assigned',person);end if;
 end if;
 return null;
exception when others then raise warning 'Assignment notice %',sqlstate;return null;
end$$;
create or replace trigger assignment_changed after insert or update or delete on public.presentations
 for each row execute function assignment_changed();

create or replace function sss_audit.signup_notice() returns trigger language plpgsql security definer
set search_path=pg_catalog,sss_audit as $$
begin
 if new.email_confirmed_at is not null and new.email is not null and new.deleted_at is null
  and (tg_op='INSERT' or old.email_confirmed_at is null)
  and not exists(select from public.members where lower(email)=lower(new.email)) then
   perform emit(new.id,'signup','회원 승인 요청','신규 회원 승인 요청','인증한 계정 · '||new.email||chr(10)||'참여자 관리에서 가입 여부를 확인하세요.',null,null,true);
 end if;
 return null;
exception when others then raise warning 'Signup notice %',sqlstate;return null;
end$$;
create or replace trigger sss_signup_notice after insert or update of email_confirmed_at on auth.users
 for each row execute function signup_notice();

create or replace function sss_audit.notice_trade() returns trigger language plpgsql security definer
set search_path=pg_catalog,sss_audit as $$
declare eid uuid;
begin
 if tg_op='UPDATE' and new.state=old.state then return new;end if;
 for eid in insert into notice_events(request_id,uid,kind)
  select new.id,id,new.state from notice_people where (new.state='pending' and admin) or
   (member_id=new.owner_id and new.state in ('approved','rejected','filled','closed'))
  on conflict do nothing returning id
 loop perform notice_post(eid); end loop;
 return new;
exception when others then raise warning 'Trade notice %',sqlstate;return new;
end$$;

create or replace function sss_audit.notice_tick(t timestamp default now() at time zone 'Asia/Seoul')
returns void language plpgsql set search_path=pg_catalog,sss_audit as $$
declare job uuid; rec record; day_key uuid:=md5(t::date::text)::uuid;
begin
 update notice_jobs set result='failed',due=null where due<=now() and (tries>=3 or created_at<now()-interval '15 minutes');
 for job in select token from notice_jobs where due<=now() order by due limit 100 for update skip locked
 loop perform send_job(job); end loop;
 delete from notice_jobs where created_at<now()-interval '30 days';
 if t::time>=time '20:00' then
  for rec in select distinct s as sched,u.id,s.event_date-t::date as days
   from public.schedules s join public.presentations p on p.schedule_id=s.id and p.status='planned'
   join notice_people u on u.member_id=p.member_id
   where s.category in ('stock','industry') and s.event_date-t::date in (7,3)
  loop perform notify_schedule(rec.sched,case rec.days when 7 then 'study_week' else 'study_three' end,rec.id);end loop;
 end if;
 if t::time>=time '21:30' and not exists(select from toss_monitor where checked_at >= (t at time zone 'Asia/Seoul')-interval '25 hours') then
  perform emit(day_key,'sync_alert','토스 동기화 지연','토스 동기화 지연','최근 25시간 동안 동기화 기록이 없습니다. 연동 상태를 확인하세요.',null,null,true);
 end if;
 if extract(isodow from t)<=5 and t::time>=time '17:30' and not exists(
  select from public.stock_prices where updated_at >= ((t::date+time '15:30') at time zone 'Asia/Seoul')) then
  perform emit(day_key,'price_alert','현재가 갱신 지연','현재가 갱신 지연','장 마감 이후 갱신 기록이 없습니다. 휴장 여부와 시세 수집을 확인하세요.',null,null,true);
 end if;
end$$;

create or replace function public.sss_inbox(p jsonb default '{}') returns jsonb language plpgsql security definer
set search_path=pg_catalog,sss_audit as $$
declare u uuid:=auth.uid(); base jsonb; prefs jsonb; items jsonb; a boolean:=false; k text:=p->>'channel';
begin
 base:=public.sss_inbox_base(p);
 begin perform public.sss_ca_require(true);a:=true;exception when others then a:=false;end;
 if a then insert into notice_admins values(u) on conflict do nothing;
 else delete from notice_admins where uid=u;end if;
 if p->>'action'='preference' then
  if k is null or not (k in ('speaker','study','orders','fills','news') or (a and k='admin'))
   or jsonb_typeof(p->'enabled') is distinct from 'boolean' then raise exception 'Invalid option';end if;
  insert into notice_preferences values(u,jsonb_build_object(k,p->'enabled'))
   on conflict(uid) do update set settings=notice_preferences.settings||excluded.settings;
 end if;
 select settings into prefs from notice_preferences where uid=u;
 with extra as (
  select jsonb_build_object('id',e.id,'request_id',e.request_id,'kind',e.kind,'created',e.created,'seen',e.seen,
   'detail',e.payload,'when_kst',to_char(e.study_at,'YYYY.MM.DD HH24:MI')) item
   from notice_events e where e.uid=u and e.created>now()-interval '90 days' and e.payload is not null
   and (a or channel(e.kind)<>'admin')
   and (e.kind not like 'study_%' or e.kind='study_cancel' or exists(select from public.schedules s
    where s.id=e.request_id and s.event_date+coalesce(s.event_time,time '00:00')=e.study_at))
   and (e.kind<>'study_new' or not exists(select from notice_events newer where newer.uid=u and newer.request_id=e.request_id and newer.kind='study_change' and newer.created>e.created))
  union all
  select case when x->>'kind' like 'study_%' then x||jsonb_build_object('detail',message(e,true)) else x end
  from jsonb_array_elements(base->'items') x join notice_events e on e.id=(x->>'id')::uuid and e.uid=u
 ), recent as (select item from extra order by (item->>'created')::timestamptz desc limit 50)
 select coalesce(jsonb_agg(item order by (item->>'created')::timestamptz desc),'[]') into items from recent;
 return base||jsonb_build_object('items',items,'preferences',coalesce(prefs,'{}'),'noticeAdmin',a,
 'unread',(select count(*) from jsonb_array_elements(items) x where x->>'seen'='false' and x->>'kind'<>'study_test'));
end$$;
revoke all on function public.sss_inbox(jsonb) from public,anon;
grant execute on function public.sss_inbox(jsonb) to authenticated;

create or replace function public.sss_notice_admin(p jsonb default '{}') returns jsonb language plpgsql security definer
set search_path=pg_catalog,sss_audit as $$
declare heading text:=trim(p->>'title'); body text:=trim(p->>'body'); total int; rid uuid;
begin
 perform public.sss_ca_require(true);
 if p->>'action'='send' then
  if coalesce(length(heading),0) not between 1 and 48 or coalesce(length(body),0) not between 1 and 500 then raise exception 'Check length';end if;
  perform pg_advisory_xact_lock(hashtext('sss_broadcast'));
  if exists(select from notice_events where kind='broadcast' and created>now()-interval '1 minute') then raise exception 'Wait one minute';end if;
  rid:=(p->>'id')::uuid;
  total:=emit(rid,'broadcast','관리자 공지',heading,body);
 end if;
 return jsonb_build_object('total',total,'history',coalesce((select jsonb_agg(to_jsonb(r) order by r.stamp desc) from (
  select e.kind, max(e.created) stamp,coalesce(max(e.payload->>'label'),e.kind) label,
   count(distinct e.uid) recipients,count(j.token) devices,count(*) filter(where j.result='sent') sent,
   count(*) filter(where j.result in ('failed','expired','skipped')) failed,
   count(*) filter(where j.tries>1) retried
   from notice_events e left join notice_jobs j on j.eid=e.id
   where e.created>now()-interval '30 days' group by e.request_id,e.kind order by stamp desc limit 30
 )r),'[]'));
end$$;
revoke all on function public.sss_notice_admin(jsonb) from public,anon;
grant execute on function public.sss_notice_admin(jsonb) to authenticated;
do $$declare f regprocedure;
begin
 for f in select p.oid::regprocedure from pg_proc p where pronamespace='sss_audit'::regnamespace and proname in
  ('notice_post','notice_http','send_job','channel','accept_event','message','notify_schedule','emit',
   'schedule_changed','assignment_changed','signup_notice','notice_trade','notice_tick')
 loop execute format('revoke all on function %s from public,anon,authenticated',f);end loop;
end$$;
select cron.schedule('sss-notice-maintenance','* * * * *','select sss_audit.notice_tick()');
notify pgrst,'reload schema';
commit;
