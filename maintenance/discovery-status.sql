-- Administrator readback only. Never export worker credentials or user data.
select jobname,schedule,active,start_time,end_time,status,return_message
from cron.job left join cron.job_run_details using(jobid)
where jobname='company-viewer-discovery-bounded-v2' order by start_time desc limit 5;
select * from public.discovery_runtime;
select enabled,scheduled,reader_enabled,failures,next_try,last_check from cv_discovery.control;
select issued,expires,started,finished,collected,jsonb_array_length(work->'docs') documents
from public.discovery_tickets order by issued desc limit 5;
select state,count(*) from cv_discovery.documents group by state;
select count(*) as universe,count(r.ticker) as profiles,count(b.version_id) as frozen_inputs
from public.discovery_feed v left join public.discovery_research r using(ticker)
left join public.discovery_basis b on b.version_id=v.id;
-- Emergency stop (only the Viewer). Expire pending work as well.
-- begin;
-- update cv_discovery.control set reader_enabled=false,enabled=false where singleton;
-- update public.discovery_tickets set expires=now() where collected is null;
-- update public.discovery_runtime set state='停止',next_at=null where singleton;
-- commit;
-- After examining the failure, manually restore only the requested components.
-- update cv_discovery.control set enabled=true,failures=0,next_try=null where singleton;
-- select cv_discovery.pulse(false);
-- For the daily reader first investigate missed Vercel runs and recheck authentication.
-- Following a successful authorized reader test, clear the old timeout streak with that
-- successful ticket, then set reader_enabled=true. Do not edit historical receipts.
-- Original guarded registration for recovery only, requires separate authorization.
-- -- User explicitly approved a new Company Viewer-only job with bounded load, automatic stop and no paid API. Leave EdgeScout and all existing tasks untouched.
-- with time_slot as (select extract(minute from (now() at time zone 'UTC') + interval '3 minutes')::int m), activated as (
-- update cv_discovery.control set scheduled=true,minute_utc=m from time_slot where singleton and enabled and not scheduled and not exists(select 1 from cron.job where jobname='company-viewer-discovery-bounded-v2') returning m
-- )
-- select cron.schedule('company-viewer-discovery-bounded-v2', m::text||' * * * *', $job$set statement_timeout='40s'; set lock_timeout='2s'; select cv_discovery.pulse(true);$job$) id,m,now() from activated;
