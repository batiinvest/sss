-- Keep the existing study master switch and speaker reminders independent.
begin;
set local lock_timeout='4s';
create or replace function sss_audit.notice_allowed(settings jsonb,k text)
returns boolean language sql stable set search_path=pg_catalog,sss_audit as $$
 select k='study_test' or (
  coalesce(settings->>channel(k),'true')<>'false'
  and (k not in ('study_new','study_change','study_cancel','study_group_week','study_day','study_soon')
       or coalesce(settings->>k,'true')<>'false'))
$$;
revoke all on function sss_audit.notice_allowed(jsonb,text) from public,anon,authenticated;
do $migration$
declare src text; anchor text; replacement text; proc regprocedure;
begin
 for proc,anchor,replacement in select * from (values
  ('sss_audit.accept_event()'::regprocedure,
   $a$settings->>channel(new.kind)='false'$a$,$b$not notice_allowed(settings,new.kind)$b$),
  ('public.sss_notice_worker(jsonb)'::regprocedure,
   $a$settings->>channel(n.kind)='false'$a$,$b$not notice_allowed(settings,n.kind)$b$),
  ('public.sss_inbox(jsonb)'::regprocedure,
   $a$k in ('speaker','study','orders','fills','news')$a$,
   $b$k in ('speaker','study','orders','fills','news','study_new','study_change','study_cancel','study_group_week','study_day','study_soon')$b$),
  ('public.sss_inbox(jsonb)'::regprocedure,
   $a$'noticeAdmin',a,$a$,$b$'noticeAdmin',a,'scheduleOptions',true,$b$)
 ) changes loop
  src:=pg_get_functiondef(proc);
  if strpos(src,replacement)>0 then continue;end if;
  if strpos(src,anchor)=0 then raise exception 'Unexpected function definition %',proc;end if;
  execute replace(src,anchor,replacement);
 end loop;
end $migration$;
notify pgrst,'reload schema';
commit;
