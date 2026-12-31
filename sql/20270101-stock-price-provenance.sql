-- REVIEW ONLY. Deploy together with the four writer workflows; do not run as-is in production without review.
-- No existing source date is backfilled: old updated_at is a fetch timestamp.
begin;
alter table public.stock_prices add column if not exists quote_date date;
alter table public.stock_prices add column if not exists fetched_at timestamptz;
alter table public.stock_prices alter column change_rate drop not null;
comment on column public.stock_prices.quote_date is 'KRX trading session date; null for historical unverified rows';
comment on column public.stock_prices.fetched_at is 'Retrieval timestamp, not exchange quote time';
create or replace function public.sss_guard_stock_quote() returns trigger
language plpgsql set search_path=pg_catalog,pg_temp as $$
begin
  -- Reject old workflow payloads (including ON CONFLICT inserts) and incomplete source metadata.
  if new.quote_date is null or new.fetched_at is null or new.updated_at is distinct from new.fetched_at
     or new.quote_date is distinct from (new.fetched_at at time zone 'Asia/Seoul')::date
     or new.price is null or new.price<=0 then
    raise exception 'Verified quote date and fetch timestamp required';
  end if;
  -- Concurrent/retried workflow must not roll back newer verified data.
  if tg_op='UPDATE' and old.quote_date is not null and
      (new.quote_date<old.quote_date or
       (new.quote_date=old.quote_date and new.fetched_at<=old.fetched_at)) then
    return null;
  end if;
  return new;
end $$;
drop trigger if exists sss_guard_stock_quote on public.stock_prices;
create trigger sss_guard_stock_quote before insert or update on public.stock_prices
for each row execute function public.sss_guard_stock_quote();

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
    select p.id,p.member_id,p.stock_code,q.price,(q.quote_date::timestamp at time zone 'Asia/Seoul') as updated_at,public.sss_ca_state(p.id) as state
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

commit;
