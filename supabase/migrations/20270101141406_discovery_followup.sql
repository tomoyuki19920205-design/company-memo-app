-- No writes to existing objects or data. No function replacement, privilege change, or scheduler invocation.
-- Private, caller-rights views. A missing document is not a negative finding.
create view cv_discovery.quarter_review_v1 with (security_invoker=true) as
with quarters as (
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
from public.discovery_feed v cross join bins b left join source s on s.ticker=v.ticker and s.start_day=b.start_day;

-- Live comparisons are separate from the immutable original and any completed review.
create view cv_discovery.review_due_v1 with (security_invoker=true) as
select o.version_id,e.ticker,o.quarter_count,o.due,o.checked,o.action,o.kpi,o.earnings,o.payout,o.evidence,
 case when o.checked is not null then '照合記録あり'
 when o.due>(now() at time zone 'Asia/Tokyo')::date then '期間未経過'
 when v.id is null then '対象外・要確認' else '原典照合待ち' end as status,
 v.id as latest_version,v.body->'financial_as_of' as last_financial,v.body->'op' as latest_acceleration,
 v.body->'sales' as latest_sales_acceleration,v.body->'yield' as latest_yield
from cv_discovery.observations o join cv_discovery.events e using(version_id)
left join public.discovery_feed v on v.ticker=e.ticker;
