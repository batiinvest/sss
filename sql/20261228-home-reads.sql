-- Run after 20261126-separate-trades-and-ideas.sql. Safe to repeat.
begin;
set local lock_timeout = '3s';

-- Preserve the caller's view permissions and choose the latest row BEFORE
-- the client checks whether its status allows a carryover.
create or replace function public.sss_latest_prior_ideas(p_month text)
returns setof public.investment_ideas
language sql stable security invoker
as $$
  select distinct on (i.member_id) i.*
  from public.investment_ideas i
  where i.month < p_month and i.member_id is not null
  order by i.member_id, i.month desc, i.id;
$$;
revoke all on function public.sss_latest_prior_ideas(text) from public, anon;
grant execute on function public.sss_latest_prior_ideas(text) to authenticated;

create index if not exists presentations_member_recent_idx
  on public.presentations (member_id, presented_at desc nulls last, created_at desc, id);
notify pgrst, 'reload schema';
commit;
