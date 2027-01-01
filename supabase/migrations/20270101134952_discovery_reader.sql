-- Local queue for Company Viewer only. No network calls, credentials or changes to existing ACLs.
alter table cv_discovery.control add column reader_enabled boolean not null default false;
alter table public.discovery_runtime add column reader jsonb not null default '{}';
create table public.discovery_tickets(
 id text primary key, issued timestamptz not null default now(), expires timestamptz not null,
 started timestamptz, finished timestamptz, work jsonb not null, result jsonb, collected timestamptz
);
alter table public.discovery_tickets enable row level security;
revoke all on public.discovery_tickets from public,anon,authenticated,service_role;
grant select,update(started,finished,result) on public.discovery_tickets to service_role;
create table public.discovery_series(
 symbol text, day date, observed timestamptz not null default now(), value numeric not null, unit text, source text,
 primary key(symbol,day,observed)
);
alter table public.discovery_series enable row level security;
revoke all on public.discovery_series from public,anon,authenticated,service_role;
grant select on public.discovery_series to authenticated,service_role;
create policy viewer_only on public.discovery_series for select to authenticated using ((select tse33_delivery.can_read()));

create table cv_discovery.extractions(ticker text,document_id text,revision text,digest text,checked timestamptz,coverage jsonb,
primary key(ticker,document_id,revision,checked));
create function cv_discovery.harvest() returns integer language plpgsql set search_path='' as $$
declare job public.discovery_tickets; d cv_discovery.documents; report jsonb; n int:=0; s jsonb; last_value numeric;
begin
 for job in select * from public.discovery_tickets where collected is null and (expires<now() or finished is not null)
 order by issued limit 3 for update skip locked loop
 for d in select * from cv_discovery.documents where lease::text=job.work->>'batch' for update loop
 select x into report from jsonb_array_elements(job.result->'docs') x where x->>'key'=d.document_id and x->>'revision'=d.revision limit 1;
 if report->>'digest' ~ '^[a-f0-9]{64}$' and jsonb_array_length(report->'pages') between 1 and 80 then
 insert into cv_discovery.extractions values(d.ticker,d.document_id,d.revision,report->>'digest',now(),report);
 update cv_discovery.documents set issue=null,attempts=0,lease=null,expires=null,last_checked=now(),
 state=case when digest is not null and digest<>report->>'digest' then '差替え要確認' else '抽出・未精読' end,
 digest=report->>'digest',coverage=report,available=now()+interval '30 days'
 where (ticker,document_id,revision)=(d.ticker,d.document_id,d.revision);
 n:=n+1;
 else
 update cv_discovery.documents set lease=null,expires=null,issue=coalesce(left(report->>'issue',80),'応答なし'),
 state=case when attempts>=3 then '隔離' else '再試行' end,available=now()+interval '2 hours'*power(2,attempts-1)
 where (ticker,document_id,revision)=(d.ticker,d.document_id,d.revision);
 end if;
 update public.discovery_research r set reviewed=now(),
 coverage=(select jsonb_build_object('all',count(*),'parsed',count(digest),'failed',count(issue)) from cv_discovery.documents where ticker=d.ticker),
 evidence=coalesce((select jsonb_agg(jsonb_build_object('url',url,'title',title,'published',published,'state',state,'report',coverage) order by published desc)
 from (select * from cv_discovery.documents where ticker=d.ticker and digest is not null order by published desc limit 12) recent),'[]')
 where r.ticker=d.ticker;
 end loop;
 for s in select x from jsonb_array_elements(job.result->'series') x where x->>'symbol' in ('WPU102502','DEXJPUS') limit 36 loop
 select value into last_value from public.discovery_series where symbol=s->>'symbol' and day=(s->>'day')::date order by observed desc limit 1;
 if last_value is distinct from (s->>'value')::numeric and (s->>'value')::numeric>0 and (s->>'day')::date<=current_date then
 insert into public.discovery_series values(s->>'symbol',(s->>'day')::date,now(),(s->>'value')::numeric,s->>'unit',s->>'source') on conflict do nothing;
 end if;
 end loop;
 update public.discovery_tickets set collected=now() where id=job.id;
 update public.discovery_runtime set reader=jsonb_build_object('last',job.issued,'completed',job.finished,'ok',n,'series',job.result->'status','state',case when job.finished is null then '応答なし' else '受信' end);
 end loop;
 return n;
end $$;
create or replace function cv_discovery.dispatch() returns int language plpgsql set search_path='' as $$
declare batch_id uuid:=gen_random_uuid(); docs jsonb; macro boolean; missed int;
begin
 if not pg_try_advisory_xact_lock(712845019) then return 0;end if;
 perform cv_discovery.harvest();
 if not exists(select from cv_discovery.control where enabled and reader_enabled)
 or exists(select from public.discovery_tickets where collected is null or issued>now()-interval '20 hours') then return 0;end if;
 select count(*) into missed from (select finished from public.discovery_tickets order by issued desc limit 3) t where finished is null;
 if missed>=3 then
 update cv_discovery.control set reader_enabled=false;
 update public.discovery_runtime set reader=reader||'{"state":"連続未応答で停止"}'::jsonb;
 return 0;end if;
 macro:=true;
 with eligible as materialized (
 select distinct on(d.ticker) d.ticker,d.document_id,d.revision,d.published,d.title,d.attempts,d.last_checked,
 v.review_on,v.stage,v.body->>'cap' cap,r.reviewed,v.position,coalesce(jsonb_array_length(nullif(v.body->'facts','null'::jsonb)),0) partial_count
 from cv_discovery.documents d join public.discovery_feed v using(ticker) join public.discovery_research r using(ticker)
 where d.available<=now() and d.attempts<3 and d.lease is null
 and (d.url ~ '^https://www\.release\.tdnet\.info/inbs/[0-9]{18}\.pdf$' or d.url ~ ('^https://www2\.jpx\.co\.jp/disc/'||d.ticker||'0/[0-9]{18}\.pdf$'))
 and not exists(select from cv_discovery.documents newer where newer.ticker=d.ticker and newer.url=d.url and newer.captured>d.captured)
 order by d.ticker,d.last_checked nulls first,d.attempts,d.published desc nulls last,d.document_id
 ), urgent as (select * from eligible order by review_on<=current_date desc,partial_count>0 desc,stage='優先調査' desc,published desc nulls last,position,ticker limit 1),
 neglected as (select * from eligible where ticker not in(select ticker from urgent) order by reviewed nulls first,stage in ('未確認','見送り') desc,ticker limit 1),
 recent as (select * from eligible where ticker not in(select ticker from urgent union all select ticker from neglected)
 order by published desc nulls last,reviewed nulls first,ticker limit 1),
 chosen as (select * from urgent union all select * from neglected union all select * from recent),
 taken as (update cv_discovery.documents d set lease=batch_id,expires=now()+interval '27 hours',attempts=d.attempts+1 from chosen c
 where (d.ticker,d.document_id,d.revision)=(c.ticker,c.document_id,c.revision)
 returning d.ticker,d.url,d.published,d.title,d.document_id,d.revision)
 select coalesce(jsonb_agg(to_jsonb(taken)),'[]') into docs from taken;
 if docs='[]' and not macro then return 0;end if;
 insert into public.discovery_tickets(id,expires,work)
 values(batch_id::text,now()+interval '27 hours',jsonb_build_object('batch',batch_id,'docs',docs,'macro',macro));

 return jsonb_array_length(docs);
end $$;
revoke all on function cv_discovery.harvest() from public,anon,authenticated;
notify pgrst, 'reload schema';
