-- Derive this month's selection at read time. Never update picks or the ledger.
begin;
set local lock_timeout = '3s';
create or replace function public.sss_top_pick_balances()
returns jsonb language plpgsql stable security invoker set search_path=pg_catalog,public as $$
begin
  if current_user='postgres' then
    return (select jsonb_agg(public.sss_ca_state(a.id)) from public.trade_accounts a);
  end if;
  return public.sss_corporate_positions(array(select id from public.trade_accounts),now());
end $$;
revoke all on function public.sss_top_pick_balances() from public,anon;
grant execute on function public.sss_top_pick_balances() to authenticated;
create or replace view public.investment_ideas with (security_invoker=true) as
with period as (
  select to_char(now() at time zone 'Asia/Seoul','YYYY-MM') as ym
), balances as materialized (
  select (s->>'pick_id')::uuid as id, (s->>'quantity')::numeric as qty
  from jsonb_array_elements(public.sss_top_pick_balances()) s
), latest as materialized (
  select distinct on (a.member_id) a.member_id,a.stock_code,a.stock_name,a.market,
    t.traded_at,t.price,t.id as trade_id,period.ym
  from balances b join public.trade_accounts a on a.id=b.id
  join public.trades t on t.pick_id=a.id and t.member_id=a.member_id
  join public.members m on m.id=a.member_id and m.is_active
  cross join period
  where b.qty>0 and t.trade_type='buy' and t.traded_at<=now()
  order by a.member_id,t.traded_at desc,to_jsonb(t)->>'created_at' desc nulls last,t.id desc
), effective as (
  select p.*,false as automatic from public.picks p
  where p.month <> (select ym from period)
  union all
  select case when p.month=l.ym then p.id else l.trade_id end,l.member_id,l.ym,l.stock_name,l.stock_code,l.market,
    p.reason,p.current_cap,p.target_cap,p.target_price,
    coalesce(p.submitted_at,l.traded_at),coalesce(p.price_at,l.price),
    coalesce(p.carried_from,nullif(p.month,l.ym)),true
  from latest l left join lateral (
    select * from public.picks x where x.member_id=l.member_id and x.month<=l.ym
    order by x.month desc limit 1
  ) p on p.stock_code=l.stock_code
)
select e.id,e.member_id,e.month,e.stock_name,e.stock_code,e.market,e.reason,
  e.current_cap,e.target_cap,e.target_price,e.submitted_at,e.price_at,e.carried_from,
  e.id as pick_id,m.name as member_name,null::numeric as buy_price,
  0::numeric as buy_quantity,null::numeric as sell_price,null::numeric as realized_return,
  'idea'::text as status,e.automatic as is_auto_pick
from effective e left join public.members m on m.id=e.member_id;
notify pgrst,'reload schema';
commit;
