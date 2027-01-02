-- Read-only. Snapshot and compare the entire review universe without starting leases.
with t as materialized (select * from cv_discovery.parallel_targets_v1),
expected as (
 select ticker from public.discovery_facts union select ticker from cv_discovery.ai_journal where kind='read'
 union select ticker from public.discovery_feed where body->>'facts' is not null
 union select jsonb_array_elements_text(body->'initial') from public.discovery_parallel where lane='baseline'
), pairs as (
 select s.ticker,s.lane,s.at_time,r.at_time ended,m.at_time measured,r.body->>'status' outcome,
 (r.body->>'seconds')::numeric elapsed,(m.body->>'cost')::numeric pp,
 coalesce(jsonb_array_length(r.body->'docs'),0) files
 from public.discovery_parallel s left join public.discovery_parallel r on r.ticket=s.ticket and r.kind='result'
 left join public.discovery_parallel m on m.ticket=s.ticket and m.kind='meter' where s.kind='start'
), rollup as (
 select lane,count(*) starts,count(*) filter(where outcome='done') succeeded,
 count(*) filter(where ended is null and at_time<now()-interval '12 minutes') expired,
 count(ended) results,count(measured) measured,max(ended) last_result,sum(files) added,
 round(avg(elapsed),1) seconds,round(avg(pp),3) shared_change from pairs group by 1
)
select now() checked,pg_database_size(current_database()) db_bytes,
 pg_total_relation_size('public.discovery_parallel') parallel_bytes,
 (select count(*) from pg_stat_activity where state='active' and datname=current_database()) active,
 (select count(*) from expected) expected,count(*) targets,count(distinct ticker) unique_targets,
 (select count(*) from (select ticker from expected except select ticker from t) missing) missing,
 count(*) filter(where initial) initial,count(*) filter(where not initial) added,
 (select jsonb_object_agg(progress,n) from(select progress,count(*) n from t group by 1)a) progress,
 count(*) filter(where deep and not model_done) deep_waiting,count(*) filter(where model_done) deep_results,
 (select jsonb_agg(r) from rollup r) scheduled,
 (select count(*) from (select ticket from public.discovery_parallel where kind<>'snapshot' group by ticket having count(*)>3) violated) excess,
 (select count(*) from pairs where files>2) excess_files,
 (select jsonb_agg(x) from (select ticker,lane,at_time,body->>'status' outcome,body->>'decision' decision,
 body->>'before' previous,body->>'delta' delta,body->'docs' docs,body->'evidence' evidence,body#>>'{model,mode}' model from public.discovery_parallel where kind='result' order by at_time desc limit 6)x) examples
from t;
