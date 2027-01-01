-- Live readback only. No use for granting an AI lease or estimating remaining account quota.
begin transaction isolation level repeatable read read only;
set local statement_timeout='12s';
set local lock_timeout='2s';
with d as (
 select v.ticker,count(x.document_id) n,count(x.document_id) filter(where x.published between now()-interval '3 years' and now()) dated,
 count(x.document_id) filter(where x.published between now()-interval '3 years' and now() and x.detected<=now() and x.title is not null and (x.url ~ '^https://www[.]release[.]tdnet[.]info/inbs/[0-9]{18}[.]pdf$' or (x.url ~ '^https://www2[.]jpx[.]co[.]jp/disc/[A-Z0-9]{4}0/[0-9]{18}[.]pdf$' and split_part(x.url,'/',5)=x.ticker||'0'))) official
 from public.discovery_feed v left join cv_discovery.documents x using(ticker) group by v.ticker)
 select count(*) total,sum(n) all_docs,sum(dated) dated_docs,sum(official) eligible_docs,count(*) filter(where n=0) none,count(*) filter(where n>0 and dated=0) undated,count(*) filter(where dated>0 and official=0) unsupported,count(*) filter(where official>0) eligible_firms,
 (select count(*) from cv_discovery.ai_busy_v1) busy, (select count(*) from cv_discovery.ai_next_v1) available from d;
with paired as (
select a.ticker,a.at_time started,r.at_time finished,(r.detail->>'total')::int pages,
 extract(epoch from r.at_time-a.at_time) seconds,
 case when abs(extract(epoch from a.reset_at-m.reset_at))<=2 and a.measured_remaining>=m.measured_remaining
 then a.measured_remaining-m.measured_remaining end shared_change_pp,
 f.case_key is not null saved,
 exists(select from public.discovery_feed v cross join lateral jsonb_array_elements(nullif(v.body->'facts','null'::jsonb)) x
 where v.ticker=a.ticker and x->>'key'=f.case_key) visible
 from cv_discovery.ai_journal a join cv_discovery.ai_journal r on a.ticket=r.ticket and r.kind='read'
 left join cv_discovery.ai_journal m on a.ticket=m.ticket and m.kind='meter'
 left join public.discovery_facts f on f.ticker=a.ticker and f.case_key=r.detail->>'case_key'
 where a.kind='start' and a.at_time>=now()-interval '7 days'
)
select (started at time zone 'Asia/Tokyo')::date day_jst,count(*) reports,count(distinct ticker) companies,
 sum(pages) pages,round(avg(seconds),1) seconds_per_document,
 count(*) filter(where saved) saved,count(*) filter(where visible) visible,
 count(shared_change_pp) measured_intervals,round(avg(shared_change_pp),3) displayed_shared_change_pp
from paired group by 1 order by 1;
select kind,count(*) events,max(at_time) last_action from cv_discovery.ai_journal group by kind;
select count(*) as not_yet_studied from public.discovery_feed v
 where v.body->>'facts' is null and not exists(select from cv_discovery.ai_journal j where j.kind='read' and j.ticker=v.ticker);
rollback;
