-- Keep the original recipient checks and message history. No event is sent by this migration.
begin;
set local lock_timeout='4s';
alter table sss_audit.trade_requests add column if not exists rejection_reason text;

create or replace function sss_audit.readable_item(x jsonb) returns jsonb
language plpgsql stable set search_path=pg_catalog,sss_audit as $$
declare s public.schedules; k text:=x->>'kind'; rid uuid:=(x->>'request_id')::uuid;
begin
 if k like 'study_%' and k<>'study_cancel' then
  select * into s from public.schedules where id=rid;
  if found then
   return x||jsonb_build_object('eventTitle',s.title,'eventDate',s.event_date,'eventTime',s.event_time,
    'place',s.location,'category',s.category,'speakerId',case when channel(k)='speaker' then
    (select member_id from notice_people where id=auth.uid()) end);
  end if;
 elsif k in ('approved','rejected','closed') then
  return x||jsonb_build_object('reason',case when k='rejected' then (select rejection_reason from trade_requests where id=rid) end,
   'delivery',(select status from order_attempts where request_id=rid));
 end if;
 return x;
end$$;

create or replace function sss_audit.push_copy(n sss_audit.notice_events,detailed boolean) returns jsonb
language plpgsql stable set search_path=pg_catalog,sss_audit as $$
declare k text:=n.kind; h text; b text; v jsonb; s public.schedules; r trade_requests; status_text text; diff jsonb;
begin
 h:=case k when 'study_new' then '새 일정이 등록됐어요' when 'study_change' then '일정이 변경됐어요'
 when 'study_cancel' then '일정이 취소됐어요' when 'study_assigned' then '발표 일정이 배정됐어요'
 when 'study_day' then '내일 일정이 있어요' when 'study_soon' then '곧 일정이 시작돼요'
 when 'study_group_week' then '스터디가 예정돼 있어요' when 'study_week' then '내 발표를 준비해 주세요'
 when 'study_three' then '내 발표를 확인해 주세요' when 'study_test' then '일정 알림 테스트'
 when 'pending' then '새 매매 요청이 있어요' when 'approved' then '주문 처리가 시작됐어요'
 when 'rejected' then '매매 요청이 반려됐어요' when 'closed' then '매매 신청이 종료됐어요'
 when 'filled' then '매매 체결이 확인됐어요' when 'signup' then '가입 승인 요청이 있어요'
 when 'sync_alert' then '토스 동기화가 지연되고 있어요' when 'price_alert' then '현재가 갱신이 지연되고 있어요'
 else '새 공지가 있어요' end;
 b:=case when k='study_test' then '알림 수신을 확인했어요.' when k='approved' then '접수와 체결 여부를 따로 확인해 주세요.'
 else '앱에서 자세한 내용을 확인해 주세요.' end;
 if detailed is true then
  v:=message(n,true);
  if k='study_cancel' then
   b:=concat_ws(E'\n',regexp_replace(v->>'title','^.*일정 취소 · ',''),v->>'body');
  elsif k like 'study_%' and k<>'study_test' then
   select * into s from public.schedules where id=n.request_id;
   if found then
    diff:=v->'previous';
    h:=case when k='study_change' and diff is not null then case when diff ? 'date' then '날짜가 변경됐어요' when diff ? 'time' then '시간이 변경됐어요' when diff ? 'place' then '장소가 변경됐어요' else h end
      when k in ('study_week','study_three','study_group_week','study_day','study_soon') then
       (case when channel(k)='speaker' then '내 발표' when s.category in ('industry','stock') then '스터디' when s.category='dinner' then '회식' else '일정' end)
       ||case when s.event_date=(now() at time zone 'Asia/Seoul')::date+1 then ' · 내일 '
        when s.event_date=(now() at time zone 'Asia/Seoul')::date then ' · 오늘 '
        else ' · '||to_char(s.event_date,'FMMM월 FMDD일')||'('||substr('일월화수목금토',extract(dow from s.event_date)::int+1,1)||') ' end
       ||coalesce(to_char(s.event_time,'HH24:MI'),'시간 미정')
      else h end;
    b:=concat_ws(E'\n',nullif(s.title,''),case when k in ('study_new','study_change','study_assigned') then
      coalesce((diff->>'date')||' → ','')||to_char(s.event_date,'FMMM월 FMDD일')||' '||
      coalesce((diff->>'time')||' → ','')||coalesce(to_char(s.event_time,'HH24:MI'),'시간 미정') end,
      coalesce((diff->>'place')||' → ','')||nullif(s.location,''));
   end if;
  elsif k='filled' then
   select * into r from trade_requests where id=n.request_id;
   if v is not null and r.stock is not null then
    h:=r.stock||case when r.side='buy' then ' 매수 체결' else ' 매도 체결' end;
    b:=split_part(v->>'body',E'\n',2)||E'\n'||split_part(v->>'body',E'\n',3)||E'\n'||split_part(v->>'body',E'\n',4);
   end if;
  elsif k in ('approved','rejected','closed','pending') then
   select * into r from trade_requests where id=n.request_id;
   select status into status_text from order_attempts where request_id=n.request_id;
   if k='closed' and status_text='declined' then h:='증권사가 주문을 거절했어요';end if;
   b:=concat_ws(' · ',r.stock,case when r.side='buy' then '매수' else '매도' end,r.qty||'주',
    case when k='rejected' then coalesce(r.rejection_reason,'사유 미등록') when k='approved' then '체결 여부를 확인해 주세요.' end);
  elsif k='broadcast' then h:=v->>'title';b:=v->>'body';
  elsif k<>'study_test' then b:=v->>'body';end if;
 end if;
 return jsonb_build_object('title',left(h,64),'body',case when length(b)>140 then left(b,139)||'…' else b end);
end$$;
revoke all on function sss_audit.push_copy(sss_audit.notice_events,boolean),sss_audit.readable_item(jsonb) from public,anon,authenticated;

-- Capture only changed fields after emit(), in the same transaction.
do $patch$
declare proc regprocedure; src text; anchor text; replacement text;
begin
 for proc,anchor,replacement in select * from (values
 ('sss_audit.schedule_changed()'::regprocedure,
 $a$perform notify_schedule(new,case when was_future then 'study_change' else 'study_new' end);$a$,
 $b$perform notify_schedule(new,case when was_future then 'study_change' else 'study_new' end);
 if was_future then
  update notice_events set payload=payload||jsonb_build_object('previous',jsonb_strip_nulls(jsonb_build_object(
   'date',case when old.event_date is distinct from new.event_date then old.event_date end,
   'time',case when old.event_time is distinct from new.event_time then coalesce(to_char(old.event_time,'HH24:MI'),'시간 미정') end,
   'place',case when old.location is distinct from new.location then coalesce(nullif(old.location,''),'장소 미정') end,
   'title',case when old.title is distinct from new.title then coalesce(nullif(old.title,''),'제목 없음') end,
   'category',case when old.category is distinct from new.category then coalesce(old.category,'other') end)))
  where request_id=new.id and kind='study_change' and study_at=new.event_date+coalesce(new.event_time,time '00:00');
 end if;$b$),
 ('sss_audit.inbox_before_later(jsonb)'::regprocedure,$a$jsonb_agg(item order by$a$,$b$jsonb_agg(readable_item(item) order by$b$),
 ('public.sss_notice_worker(jsonb)'::regprocedure,$a$message(n,d.detailed)$a$,$b$push_copy(n,d.detailed)$b$),
 ('public.sss_trade_desk(jsonb)'::regprocedure,$a$set state='rejected',reviewer=auth.uid()$a$,
 $b$set state='rejected',rejection_reason=nullif(left(trim(p->>'reason'),120),''),reviewer=auth.uid()$b$)
 ) changes loop
  src:=pg_get_functiondef(proc);
  if strpos(src,replacement)>0 then continue;end if;
  if strpos(src,anchor)=0 then raise exception 'Unexpected definition %',proc;end if;
  execute replace(src,anchor,replacement);
 end loop;
end $patch$;
commit;
