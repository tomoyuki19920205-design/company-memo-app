-- No database changes. Run in a fresh administrative session. Row statistics are cumulative estimates.
begin transaction isolation level repeatable read read only;
set local statement_timeout='12s';
set local lock_timeout='2s';
with scope as (
select c.oid,n.nspname as ns,c.relname as rel,c.relrowsecurity rls from pg_class c join pg_namespace n on c.relnamespace=n.oid
where (n.nspname='cv_discovery' or (n.nspname='public' and left(c.relname,10)='discovery_')) and c.relkind='r')
select now() as observed, (select jsonb_agg(jsonb_build_array(ns||'.'||rel,rls,s.n_live_tup,s.n_tup_ins,s.n_tup_upd,s.n_tup_del) order by rel) from scope c left join pg_stat_user_tables s on s.relid=c.oid) stats,
(select count(*) from pg_trigger t join scope c on c.oid=t.tgrelid where not t.tgisinternal) custom_triggers,
(select jsonb_agg(pg_get_constraintdef(k.oid)) from pg_constraint k where k.contype='f' and k.conrelid in(select oid from scope) and k.confrelid not in(select oid from scope)) references_out,
(select count(*) from pg_constraint k where k.contype='f' and k.confrelid in(select oid from scope) and k.conrelid not in(select oid from scope)) references_in,
(select count(*) from pg_attribute where attrelid='public.discovery_research'::regclass and attname='timeline' and not attisdropped) followup,
(select stats_reset from pg_stat_database where datname=current_database()) stats_since;

select now() as observed,(select count(*) from public.discovery_versions) versions,(select count(*) from public.discovery_current) current_count,
(select count(*) from public.discovery_feed v join public.discovery_basis b on b.version_id=v.id join public.discovery_research r using(ticker)) covered,
(select count(*) from public.discovery_current c left join public.discovery_versions v on v.id=c.version_id where v.id is null) dangling,
(select count(*) from public.discovery_versions v left join public.discovery_basis b on b.version_id=v.id where b.version_id is null) no_basis,
(select count(*) from cv_discovery.events where visible is not null) visible,
(select count(*) from public.discovery_facts) facts,(select count(*) from public.discovery_notes) notes,(select count(*) from public.discovery_reads) reads,
(select count(*) from cv_discovery.documents where lease is not null) leased,
(select count(*) from cv_discovery.documents where attempts>0) attempted,
(select count(*) from cv_discovery.queue where lease is not null) claimed,
(select count(*) from cv_discovery.observations where checked is null and due<=current_date) due,
(select count(*) from cv_discovery.holdings) holdings,
(select count(*) from public.discovery_tickets) tickets,
(select count(*) from cv_discovery.profile_history) history,
(select count(*) from cv_discovery.documents where published>=now()-interval '3 years') published3y,
(select count(*) from pg_proc where pronamespace='cv_discovery'::regnamespace and prosecdef) security_definer,
(select count(*) from pg_rewrite r where r.ev_class in (select c.oid from pg_class c where c.relnamespace='cv_discovery'::regnamespace or (c.relnamespace='public'::regnamespace and left(c.relname,10)='discovery_')) and r.ev_type<>'1') rewrite,
(select jsonb_agg(distinct x[2]) from pg_proc p cross join lateral regexp_matches(p.prosrc,'(update|into|delete[[:space:]]+from|truncate|drop)[[:space:]]+((public|cv_discovery|auth)[.][a-z0-9_]+)','gi') a(x) where pronamespace='cv_discovery'::regnamespace) targets;

with protected as (
select n.nspname,c.relname,c.oid,pg_has_role(c.relowner,'USAGE') as own
from pg_class c join pg_namespace n on n.oid=c.relnamespace where c.relkind='r' and
(n.nspname='catalyst_research' or (n.nspname='public' and
 (c.relname ~ '(financial|memo|catalyst|kpi|notification|news|alert|tdnet_event|dividend|segments|per_share|edinet_event|forecast_revision|op_acceleration_read|market_data)' and left(c.relname,10)<>'discovery_')))
), writes as (
select distinct x[2] target from pg_proc p cross join lateral regexp_matches(p.prosrc,'(update|into|delete[[:space:]]+from|truncate|drop)[[:space:]]+(([a-z0-9_]+)[.][a-z0-9_]+)','gi') a(x)
where pronamespace='cv_discovery'::regnamespace
)
select now() as observed,count(*) relations,count(*) filter(where target is not null) write_matches,
 (select jsonb_agg(target) from writes where target not like 'public.discovery\_%' and target not like 'cv_discovery.%') others,
 (select count(*) from pg_proc where pronamespace='cv_discovery'::regnamespace and prosrc~* '\mexecute\M') dynamic_functions,
 (select count(*) from pg_constraint where conrelid in(select oid from protected) and confrelid in(select c.oid from pg_class c where c.relnamespace='cv_discovery'::regnamespace or
 (c.relnamespace='public'::regnamespace and left(c.relname,10)='discovery_'))) reverse_fks,
 (select count(*) from public.company_catalysts) catalysts,
 (select count(*) from public.company_memos) company_memos,(select count(*) from public.company_kpi_definitions) kpi_definitions,
 (select count(*) from public.company_kpi_values) kpi_values,(select count(*) from catalyst_research.v2_work) v2_work,
 (select count(*) from public.tdnet_event_reads) tdnet_reads
from protected p left join writes w on w.target=p.nspname||'.'||p.relname;

select now() as observed,
(select count(*) from public.financials) financials,(select count(*) from public.segment_financials) segment_financials,
(select count(*) from public.memos) memos,(select count(*) from public.quarterly_memos) quarterly_memos,
(select count(*) from public.company_memo_grids) memo_grids,(select count(*) from public.company_paste_memos) pasted_memos,
(select count(*) from public.order_kpis) order_kpis,(select count(*) from public.tdnet_events) tdnet_events,
(select count(*) from public.edinet_events) edinet_events,(select count(*) from public.canonical_news_events) news,
(select count(*) from catalyst_research.v21_draft_history) v21_drafts,(select count(*) from catalyst_research.v2_updates) v2_updates;

with slots as (with quarters as (
 select date_trunc('quarter', now() at time zone 'Asia/Tokyo')::date q
), bins as (
 select g.dt::date start_day from quarters cross join lateral
 generate_series((q-interval '3 years')::timestamp,q::timestamp,interval '3 months') g(dt)
), source as (
 select ticker,date_trunc('quarter',published at time zone 'Asia/Tokyo')::date start_day,
 count(*) documents,count(digest) extracted,count(issue) retrieval_issues,
 count(*) filter(where title~'事業|設備|撤退|改革') business,
 count(*) filter(where title~'資本|投資|譲渡|買収') capital,
 count(*) filter(where title~'人事|代表|社長|役員') people,
 count(*) filter(where title~'配当|自己株|還元') payout
 from cv_discovery.documents where published<=now() group by 1,2
)
select v.ticker,b.start_day,s.documents,s.extracted,s.retrieval_issues,s.business,s.capital,s.people,s.payout,
 case when s.documents is null then '公開有無不明'
 when s.retrieval_issues>0 then '一部取得不可'
 when s.extracted=0 then '本文未取得' else '抽出・精読要確認' end as coverage
from public.discovery_feed v cross join bins b left join source s on s.ticker=v.ticker and s.start_day=b.start_day),followups as (select o.version_id,e.ticker,o.quarter_count,o.due,o.checked,o.action,o.kpi,o.earnings,o.payout,o.evidence,
 case when o.checked is not null then '照合記録あり'
 when o.due>(now() at time zone 'Asia/Tokyo')::date then '期間未経過'
 when v.id is null then '対象外・要確認' else '原典照合待ち' end as status,
 v.id as latest_version,v.body->'financial_as_of' as last_financial,v.body->'op' as latest_acceleration,
 v.body->'sales' as latest_sales_acceleration,v.body->'yield' as latest_yield
from cv_discovery.observations o join cv_discovery.events e using(version_id)
left join public.discovery_feed v on v.ticker=e.ticker)
select now() as observed,count(*) slots, count(distinct ticker) tickers,count(documents) observed_periods,count(*) filter(where documents is null) unknown_periods,
(select count(*) from followups where status='期間未経過') pending,(select count(*) from followups where status='原典照合待ち') due from slots;

select now(),issued,started,finished,collected,jsonb_array_length(work->'docs') queued,result->'status' series,(select count(*) from information_schema.columns where table_name='discovery_research' and column_name='timeline') installed from discovery_tickets order by issued desc limit 1;
rollback;
