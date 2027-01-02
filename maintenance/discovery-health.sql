-- Company Viewer. Aggregate counts only. Run separately from the production jobs.
with attempts as (
  select a.ticket,a.ticker,a.at_time, r.kind outcome, r.detail, r.at_time ended,
   f.case_key is not null saved, m.id is not null metered,
   exists(select from public.discovery_feed v cross join lateral jsonb_array_elements(nullif(v.body->'facts','null')) x
          where v.ticker=a.ticker and x->>'key'=f.case_key) visible
  from cv_discovery.ai_journal a
  left join cv_discovery.ai_journal r on r.ticket=a.ticket and r.kind in ('read','failed')
  left join cv_discovery.ai_journal m on m.ticket=a.ticket and m.kind='meter'
  left join public.discovery_facts f on f.ticker=a.ticker and f.case_key=r.detail->>'case_key'
  where a.kind='start'
), firms as (
  select v.ticker,v.stage,v.tags,v.audit,v.body,r.profile,b.version_id,
    case when exists(select from attempts a where a.ticker=v.ticker and a.saved) then 'AI保存'
    when v.body->>'facts' is not null then '他資料'
    when exists(select from attempts a where a.ticker=v.ticker and a.outcome is null and a.at_time>now()-interval '20 minutes') then '処理中'
    when exists(select from attempts a where a.ticker=v.ticker) then '再確認'
    else '未着手' end progress
  from public.discovery_feed v left join public.discovery_research r using(ticker)
  left join public.discovery_basis b on b.version_id=v.id
), ai as (
  select count(*) starts,count(ended) finished,count(*) filter(where outcome='failed') failed,
    count(*) filter(where outcome is null and at_time<=now()-interval '20 minutes') expired,
    count(*) filter(where metered) measured,count(*) filter(where outcome='read') reports,
    count(*) filter(where saved) saved,count(*) filter(where visible) visible,
    count(distinct detail->>'digest') unique_files, sum((detail->>'total')::int) pages,
    count(*) filter(where outcome='read' and (jsonb_array_length(detail->'pages') is distinct from (detail->>'total')::int
       or not saved or not metered)) inconsistent,
    max(ended) filter(where outcome='read') last_read,
    round(avg(extract(epoch from ended-at_time)) filter(where outcome='read'),1) seconds_per_doc
  from attempts
)
select now() observed,
  (select to_jsonb(ai) from ai) ai,
  (select jsonb_object_agg(progress,n) from (select progress,count(*) n from firms group by 1) x) progress,
  (select jsonb_object_agg(stage,n) from (select stage,count(*) n from firms group by 1) x) stages,
  (select jsonb_object_agg(audit,n) from (select audit,count(*) n from firms group by 1) x) audit,
  (select jsonb_object_agg(tag,n) from (select tag,count(*) n from firms, lateral unnest(tags) tag group by 1) x) routes,
  (select jsonb_object_agg(axis,n) from (select detail->>'axis' axis,count(*) n from attempts where outcome='read' group by 1) x) axes,
  count(*) universe,count(version_id) frozen,count(profile) profiles,count(profile->>'segments') segments,
  count(profile->>'orders') orders,count(profile->>'credit') credit,count(profile->>'history') annual,
  count(*) filter(where jsonb_array_length(nullif(profile->'history','null'))>=4) four_year,
  count(profile->>'perShare') per_share,count(body->>'keys') catalysts,
  (select count(*) from public.discovery_versions) versions,(select count(*) from public.discovery_facts) facts,
  (select count(*) from public.discovery_notes) notes,(select count(*) from public.discovery_nav) nav,
  (select count(*) from public.discovery_results) results,(select count(*) from cv_discovery.review_due_v1) followups,
  (select min(due) from cv_discovery.review_due_v1 where checked is null) first_due,
  (select count(*) from cv_discovery.documents) docs,
  (select count(*) from cv_discovery.extractions) extracts,
  (select count(*) from public.discovery_tickets where collected is not null and finished is not null) daily,
  (select count(*) from cron.job_run_details d join cron.job j using(jobid)
   where j.jobname='company-viewer-discovery-bounded-v2' and j.active and d.status='succeeded') hourly
from firms;
