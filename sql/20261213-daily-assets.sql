-- SSS valuation snapshots, one row per Seoul calendar day. No trade mutations.
begin;
create extension if not exists pg_cron;
create schema if not exists sss_valuation;
revoke all on schema sss_valuation from public, anon, authenticated;
create table if not exists sss_valuation.daily (
  day date primary key, recorded_at timestamptz not null,
  fund numeric not null, personal jsonb not null, positions jsonb not null,
  oldest_quote timestamptz
);
alter table sss_valuation.daily enable row level security;
revoke all on table sss_valuation.daily from public, anon, authenticated;
create or replace function sss_valuation.capture_daily() returns date
language plpgsql set search_path = pg_catalog, pg_temp as $$
declare
  d date := (now() at time zone 'Asia/Seoul')::date;
  saved date;
begin
  perform pg_advisory_xact_lock(hashtext('sss_valuation.capture_daily'));
  with active as materialized (
    select id,base_amount from public.members where is_active
  ), raw as materialized (
    select p.id,p.member_id,p.stock_code,q.price,q.updated_at,public.sss_ca_state(p.id) as state
    from public.trade_positions p join active m on m.id=p.member_id
    left join public.stock_prices q on q.stock_code=p.stock_code
  ), lots as materialized (
    select *, (state->>'quantity')::numeric qty, (state->>'averagePrice')::numeric cost,
      (select max((e->>'ex_date')::date) from jsonb_array_elements(state->'history') e) as ex_day
    from raw
  ), held as (select * from lots where qty>0), totals as (
    select m.id,m.base_amount+coalesce(sum(h.qty*(h.price-h.cost)),0) as asset
    from active m left join held h on h.member_id=m.id group by m.id,m.base_amount
  )
  insert into sss_valuation.daily(day,recorded_at,fund,personal,positions,oldest_quote)
  select d,now(),round(sum(asset)),jsonb_object_agg(id,round(asset)),
    coalesce((select jsonb_object_agg(id,jsonb_build_object('code',stock_code,'r',round(100*(price-cost)/cost,4))) from held),'{}'::jsonb),
    (select min(updated_at) from held)
  from totals having count(*)>0 and bool_and(asset is not null)
    and not exists(select from lots where qty is null or qty<0)
    and not exists(select from held where cost is null or cost<=0 or price is null or price<=0 or updated_at is null
      or (updated_at at time zone 'Asia/Seoul')::date < ex_day)
    and not exists(select from public.trades t join active m on m.id=t.member_id
      where not exists(select from lots h where h.id=t.pick_id and h.member_id=t.member_id))
  on conflict(day) do update set recorded_at=excluded.recorded_at,fund=excluded.fund,personal=excluded.personal,
    positions=excluded.positions,oldest_quote=excluded.oldest_quote
  where excluded.recorded_at>=sss_valuation.daily.recorded_at returning day into saved;
  if saved is null then raise exception 'SSS valuation incomplete or outdated'; end if;
  return saved;
end $$;
revoke all on function sss_valuation.capture_daily() from public,anon,authenticated;
create or replace function public.sss_daily_assets()
returns table(day date,recorded_at timestamptz,fund numeric,mine numeric,positions jsonb,oldest_quote timestamptz)
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  with me as (
    select m.id from public.members m join auth.users u on u.email=m.email and u.id=auth.uid()
    where m.is_active and u.email_confirmed_at is not null
  )
  select s.day,s.recorded_at,s.fund,(s.personal->>me.id::text)::numeric,s.positions,s.oldest_quote
  from sss_valuation.daily s cross join me
  where (select count(*) from me)=1 and s.day >= (now() at time zone 'Asia/Seoul')::date - 364
  order by s.day;
$$;
revoke all on function public.sss_daily_assets() from public,anon;
grant execute on function public.sss_daily_assets() to authenticated;
select sss_valuation.capture_daily();
select cron.schedule('sss-daily-assets','30 12 * * *','select sss_valuation.capture_daily()');
commit;
