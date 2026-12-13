begin;
-- Preserve private pending/rejected notices. A reconciled fill is shared.
do $change$
declare src text := pg_get_functiondef('public.sss_notices(jsonb)'::regprocedure);
begin
 if position('(a or me=r.owner_id)' in src)>0 then
  execute replace(src,'(a or me=r.owner_id)', '(a or me=r.owner_id or (n.kind=''filled'' and r.state=''filled'' and r.linked_trade is not null))');
 elsif position('n.kind=''filled'' and r.state=''filled''' in src)=0 then
  raise exception 'Review notice filter before migration';
 end if;
end $change$;

create or replace function sss_audit.share_fill()
returns trigger language plpgsql security definer set search_path=pg_catalog,sss_audit as $fn$
declare evt record;
begin
 if new.state is distinct from 'filled' or new.linked_trade is null or old.state='filled' then return new; end if;
 for evt in
   insert into sss_audit.notice_events(request_id,uid,kind)
   select new.id,u.id,'filled' from auth.users u
   where u.email_confirmed_at is not null and u.deleted_at is null
     and (select count(*) from public.members m where m.is_active and lower(m.email)=lower(u.email))=1
   on conflict(request_id,uid,kind) do nothing returning id,uid
 loop
   if exists(select from sss_audit.notice_devices d where d.uid=evt.uid) then
     begin perform sss_audit.notice_post(evt.id);
     exception when others then raise warning 'SSS fill push queue unavailable'; end;
   end if;
 end loop;
 return new;
exception when others then raise warning 'SSS fill notification failed %',sqlstate;return new;
end $fn$;
revoke all on function sss_audit.share_fill() from public,anon,authenticated;
create or replace trigger sss_trade_notice_shared after update of state on sss_audit.trade_requests
for each row execute function sss_audit.share_fill();
commit;
