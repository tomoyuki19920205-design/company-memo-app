-- Freeze the public revisions separately from a user's editable forecasts.
create table public.discovery_basis(
 version_id bigint primary key references public.discovery_versions, observed timestamptz not null default now(),
 inputs jsonb not null
);
alter table public.discovery_basis enable row level security;
revoke all on public.discovery_basis from public,anon,authenticated,service_role;
grant select on public.discovery_basis to authenticated,service_role;
create policy discovery_basis_allowed on public.discovery_basis for select to authenticated using ((select tse33_delivery.can_read()));
create function cv_discovery.capture_basis() returns bigint language sql set search_path='' as $$
with current_rows as materialized (select * from public.discovery_feed),
unfilled as materialized (select * from current_rows v where not exists(select from public.discovery_basis b where b.version_id=v.id)),
peer as (
 select body->>'sector' sector,body->>'price_as_of' d,
 percentile_cont(array[0.25,0.5,0.75]) within group(order by (body->>'per')::numeric) quartiles,count(*) n
 from current_rows where (body->>'per')::numeric>0 and body->>'price_as_of'=body->>'d1'
 and not coalesce((body->>'fiscal_period_changed')::boolean,true)
 group by 1,2 having count(*)>=10
), latest as (
 select distinct on (e.ticker,e.metric) e.ticker,e.metric,e.revised_value,e.previous_value,e.disclosed_at,e.target_fiscal_year,e.disclosure_id,e.source,e.is_split_only_change
 from public.forecast_revision_events e join unfilled u using(ticker)
 where e.updated_at<=now() and e.disclosed_at<=(u.body->>'universe_date')::date
 and e.disclosed_at>=(u.body->>'universe_date')::date-180
 and e.target_fiscal_year between (u.body->>'universe_date')::date and (u.body->>'universe_date')::date+365
 order by e.ticker,e.metric,e.disclosed_at desc,e.updated_at desc,e.disclosure_id desc
), rev as (
 select ticker,max(target_fiscal_year) period,max(disclosed_at) as_of,
 jsonb_object_agg(metric,jsonb_build_object('value',revised_value,'old',previous_value,'date',disclosed_at,'id',disclosure_id,'source',source,'split',is_split_only_change)) entries
 from latest group by ticker having count(distinct target_fiscal_year)=1
), stored as (
 insert into public.discovery_basis(version_id,inputs)
 select u.id,jsonb_build_object('period',r.period,'asOf',r.as_of,'entries',r.entries,'quartiles',p.quartiles,'count',p.n)
 from unfilled u left join rev r using(ticker)
 left join peer p on p.sector=u.body->>'sector' and p.d=u.body->>'price_as_of'
 on conflict do nothing returning 1
)
select count(*) from stored
$$;
revoke all on function cv_discovery.capture_basis() from public,anon,authenticated;
