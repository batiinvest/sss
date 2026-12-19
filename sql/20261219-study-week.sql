-- Extend the existing KST notice job. No backfill or extra cron job.
begin;
set local lock_timeout='4s';
create or replace function sss_audit.notify_schedule(s public.schedules,k text, recipient uuid default null)
returns int language plpgsql set search_path=pg_catalog,sss_audit as $$
declare label text; category_label text; stamp timestamp;
begin
 category_label:=case s.category when 'dinner' then '회식' when 'industry' then '산업 분석' when 'stock' then '기업 분석' else '기타 일정' end;
 label:=case k when 'study_new' then '일정 등록' when 'study_change' then '일정 변경'
  when 'study_cancel' then '일정 취소' when 'study_assigned' then '내 발표 배정'
  when 'study_group_week' then '스터디 7일 전'
  when 'study_week' then '내 발표 7일 전' when 'study_three' then '내 발표 3일 전' end;
 if s.category in ('dinner','other') then label:=category_label||' · '||label;end if;
 stamp:=s.event_date+coalesce(s.event_time,time '00:00');
 return emit(s.id,k,label,label||' · '||coalesce(nullif(s.title,''),category_label),
  to_char(s.event_date,'YYYY.MM.DD')||' '||coalesce(to_char(s.event_time,'HH24:MI'),'시간 미정')||
  chr(10)||coalesce(nullif(s.location,''),'장소 미정'),stamp,recipient,false,k in ('study_change','study_cancel','study_new'));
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
  -- One weekly alert per person. Prefer the personal reminder if enabled.
  for rec in
   select s as sched,u.id,case
    when s.event_date=t::date+3 then 'study_three'
    when a.speaker and coalesce(pref.settings->>'speaker','true')<>'false' then 'study_week'
    else 'study_group_week' end as kind
   from public.schedules s cross join notice_people u
   left join notice_preferences pref on pref.uid=u.id
   cross join lateral (select exists(
    select from public.presentations p where p.schedule_id=s.id and p.member_id=u.member_id and p.status='planned'
   ) as speaker) a
   where s.category in ('stock','industry')
    and (s.event_date=t::date+7 or (s.event_date=t::date+3 and a.speaker))
    and not exists(select from notice_events e where e.request_id=s.id and e.uid=u.id
     and e.study_at=s.event_date+coalesce(s.event_time,time '00:00')
     and ((s.event_date=t::date+7 and e.kind in ('study_group_week','study_week'))
       or (s.event_date=t::date+3 and e.kind='study_three')))
  loop perform notify_schedule(rec.sched,rec.kind,rec.id);end loop;
 end if;
 if t::time>=time '21:30' and not exists(select from toss_monitor where checked_at >= (t at time zone 'Asia/Seoul')-interval '25 hours') then
  perform emit(day_key,'sync_alert','토스 동기화 지연','토스 동기화 지연','최근 25시간 동안 동기화 기록이 없습니다. 연동 상태를 확인하세요.',null,null,true);
 end if;
 if extract(isodow from t)<=5 and t::time>=time '17:30' and not exists(
  select from public.stock_prices where updated_at >= ((t::date+time '15:30') at time zone 'Asia/Seoul')) then
  perform emit(day_key,'price_alert','현재가 갱신 지연','현재가 갱신 지연','장 마감 이후 갱신 기록이 없습니다. 휴장 여부와 시세 수집을 확인하세요.',null,null,true);
 end if;
end$$;
revoke all on function sss_audit.notice_tick(timestamp),sss_audit.notify_schedule(public.schedules,text,uuid) from public,anon,authenticated;
commit;
