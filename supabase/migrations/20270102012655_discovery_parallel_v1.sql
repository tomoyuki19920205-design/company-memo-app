-- New objects only. No scheduling, existing grants, or existing functions are changed.
create table public.discovery_parallel(
 id uuid primary key default gen_random_uuid(), at_time timestamptz not null default clock_timestamp(),
 lane text not null check(lane in ('baseline','summary','source','review','deep')),
 kind text not null check(kind in ('snapshot','start','result','meter')),
 ticker text check(ticker ~ '^[0-9]{3}[A-Z0-9]$'), ticket uuid not null,
 basis text not null, body jsonb not null check(jsonb_typeof(body)='object'),
 unique(ticket,kind)
);
alter table public.discovery_parallel enable row level security;
-- Remove Supabase's automatic default privileges on this brand-new empty table only.
revoke all on public.discovery_parallel from public,anon,authenticated,service_role;
grant select on public.discovery_parallel to authenticated;
create policy discovery_parallel_reader on public.discovery_parallel for select to authenticated
 using ((select tse33_delivery.can_read()) and kind in ('snapshot','result') and not (body ? 'private'));
create unique index parallel_snap on public.discovery_parallel(lane,basis) where kind='snapshot';
create index parallel_seen on public.discovery_parallel(ticker,lane,kind,at_time desc);
create unique index parallel_finished on public.discovery_parallel(ticker,lane,basis)
 where kind='result' and body->>'status'='done';

-- Single source for both calendar slots and the financial quarter actually reported.
create view cv_discovery.parallel_docs_v1 with(security_invoker=true) as
with docs as (
 select d.*,regexp_replace(translate(d.title,'０１２３４５６７８９','0123456789'),'[[:space:]　]','','g') label,
 date_trunc('quarter',d.published at time zone 'Asia/Tokyo')::date as cal,
 case when d.url ~ '^https://www[.]release[.]tdnet[.]info/inbs/[0-9]{18}[.]pdf$'
 or (d.url ~ '^https://www2[.]jpx[.]co[.]jp/disc/[0-9A-Z]{4}0/[0-9]{18}[.]pdf$' and split_part(d.url,'/',5)=d.ticker||'0')
 then right(d.url,22) end as file
 from cv_discovery.documents d where d.captured<=now() and d.detected<=now() and d.published<=now()
), typed as (
 select d.*,case when label~'訂正|修正|撤回' then 'revision' when label~'決算短信' then 'earnings'
 when label~'質疑|書き起こし|説明会|説明資料|補足|月次' then 'briefing'
 when label~'中期|経営計画|統合報告|有価証券報告|半期報告' then 'plan'
 when label~'異動|再編|買収|譲渡|減損|設備|子会社|合併' then 'change'
 when label~'配当|自己株|消却|保有株|総会|還元|資本政策' then 'return' else 'other' end family,
 regexp_match(label,'(20[0-9]{2})年(0?[1-9]|1[0-2])月期') ym
 from docs d)
select t.*, case when ym is not null and family='earnings' and label!~'変則|決算期変更|上場廃止となった子会社'
then (make_date(ym[1]::integer,ym[2]::integer,1) -
 make_interval(months=>case when label~'第1四半期' then 9 when label~'第2四半期|中間' then 6
 when label~'第3四半期' then 3 else 0 end))::date end as fiscal
from typed t;

-- Eight complete calendar quarters. A missing item is not evidence of non-publication.
create view cv_discovery.parallel_coverage_v1 with(security_invoker=true) as
with q as (select date_trunc('quarter',now() at time zone 'Asia/Tokyo')::date cut),
 roster as (
 select v.ticker,v.body->>'name' company,v.stage,v.tags,v.id,v.body->>'price' price,
 v.body->>'price_as_of' price_day,v.body->>'r20' r20,v.body->>'per' pe,
 (v.audit='価格照合済み' and v.body->>'financial_as_of' is not null and v.body->>'sector' is not null
 and v.body->>'price_as_of' is not null and v.body->>'price' is not null) checked,
 case when not coalesce((v.body->>'fiscal_period_changed')::boolean,true)
 and r.profile->'history'->0->>'period' ~ '^20[0-9]{2}-[0-9]{2}-[0-9]{2}$'
 and not exists (select from jsonb_array_elements(nullif(r.profile->'history','null')) h
 where substr(h->>'period',6,2)<>substr(r.profile->'history'->0->>'period',6,2))
 then date_trunc('month',(r.profile->'history'->0->>'period')::date)::date end fy
 from public.discovery_feed v left join public.discovery_research r using(ticker)
), docs as materialized (select ticker,cal,fiscal,family,file,digest,title,published,detected,document_id,revision
 from cv_discovery.parallel_docs_v1,q where cal>=cut-interval '3 years'),
 anchor as (select r.*,q.cut,case when fy is not null then
 (fy+make_interval(months=>3*floor(((extract(year from q.cut)::int-extract(year from fy)::int)*12+
 extract(month from q.cut)::int-extract(month from fy)::int-1)/3.0)::int))::date end last_fy
 from roster r cross join q)
select a.*,coalesce(cal.n,0) quarters,coalesce(cal.kinds,'{}') kinds,coalesce(cal.npdf,0) official,
 coalesce(cal.verified,0) extracted,coalesce(cal.captured,0) fetched,
 case when last_fy is not null then coalesce(fp.periods,0) end periods,fp.last_filing,
 coalesce(cal.compare,0) comparisons,coalesce(cal.correction,false) correction
from anchor a left join (
 select ticker,count(distinct cal) filter(where in_window) n,
 jsonb_build_object('earnings',count(distinct cal) filter(where in_window and family='earnings'),
 'revision',count(distinct cal) filter(where in_window and family='revision'),
 'briefing',count(distinct cal) filter(where in_window and family='briefing'),
 'plan',count(distinct cal) filter(where in_window and family='plan'),
 'change',count(distinct cal) filter(where in_window and family='change'),
 'return',count(distinct cal) filter(where in_window and family='return')) kinds,
 count(distinct file) filter(where in_window) npdf,
 count(distinct file) filter(where in_window and (digest is not null or revision~'^[0-9a-f]{64}$' and document_id like 'jpx-%' or ai)) captured,
 count(distinct file) filter(where in_window and (digest is not null or ai or document_id like 'jpx-%' and revision~'^[0-9a-f]{64}$')) verified,
 count(distinct file) filter(where family='earnings') compare,
 bool_or(family='revision' and detected>now()-interval '14 days') correction
 from (select d.*,cal>=cut-interval '2 years' and cal<cut in_window, j.ticket is not null ai
 from docs d cross join q left join cv_discovery.ai_journal j on j.kind='read' and j.ticker=d.ticker
 and j.document_id=d.document_id and j.revision=d.revision) w group by ticker) cal using(ticker)
left join (select d.ticker,count(distinct d.fiscal) periods,max(d.fiscal) last_filing
 from docs d join anchor x using(ticker)
 where d.fiscal between x.last_fy-interval '21 months' and x.last_fy
 and mod((extract(month from x.last_fy)-extract(month from d.fiscal))::int,3)=0
 group by d.ticker) fp using(ticker);
create view cv_discovery.parallel_targets_v1 with(security_invoker=true) as
with baseline as (select body from public.discovery_parallel where lane='baseline' limit 1),
 facts as (
 select ticker,min(received) since,max(received) newest,md5(string_agg(case_key||extract(epoch from received)::text,'|' order by received,case_key)) stamp,
 bool_or(payload->>'axis' in ('経営転換','還元予兆','海外先行','供給不足','損益転換','業績急変')) signal
 from public.discovery_facts group by 1
), ai as (
 select ticker,min(at_time) first_at,max(at_time) latest,max((detail->>'total')::int) pages,
 md5(string_agg(revision,'|' order by id)) stamp
 from cv_discovery.ai_journal where kind='read' group by ticker
), initial as (select jsonb_array_elements_text(body->'initial') ticker from baseline),
 codes as (select ticker from facts union select ticker from ai union select ticker from initial
 union select ticker from public.discovery_feed where body->>'facts' is not null),
 candidates as (
 select k.ticker,v.id,v.stage,v.tags,ai.pages,i.ticker is not null initial,least(f.since,ai.first_at) since,
 v.body->>'name' company,v.body->>'r20' r20,
 md5(concat_ws('|',k.ticker,f.stamp,ai.stamp,(select extract(epoch from max(d.captured)) from cv_discovery.documents d where d.ticker=k.ticker and d.title~'訂正|撤回|決算短信|中期経営|方針変更'),date_trunc('quarter',now() at time zone 'Asia/Tokyo')::date)) basis,
 coalesce(f.signal,false) or v.stage='優先調査' or v.tags && array['経営転換','還元予兆','供給不足','海外先行'] deep,
 coalesce(v.tags && array['経営転換','還元予兆','供給不足'],false) early,
 coalesce(v.body->>'facts','')='' weak_evidence
 from codes k left join initial i using(ticker) left join facts f using(ticker)
 left join ai using(ticker) left join public.discovery_feed v using(ticker))
select c.*, case when c.id is null then '理由付き対象外' when done.compared then '再調査済み'
 when active.ticket is not null then '進行中' when done.attempted then '補完待ち' else '未着手' end progress,
 coalesce(done.model,false) model_done, done.checked
from candidates c left join lateral (
 select bool_or(p.body->>'status'='done') compared,bool_or(p.lane='deep' and p.body->>'status'='done') model,
 count(*)>0 attempted, max(at_time) checked from public.discovery_parallel p
 where p.ticker=c.ticker and p.basis=c.basis and p.lane in ('review','deep') and p.kind='result') done on true
left join lateral (select s.ticket from public.discovery_parallel s where s.ticker=c.ticker
 and s.kind='start' and s.lane in ('deep','review') and s.at_time>now()-interval '12 minutes'
 and not exists(select from public.discovery_parallel r where r.ticket=s.ticket and r.kind='result') limit 1) active on true;

-- The coordinator shares a time budget with v1. It never calls or changes a v1 function.
create function cv_discovery.parallel_start_v1(task text,remaining numeric,renewal timestamptz,measured timestamptz,boot timestamptz)
returns jsonb language plpgsql security invoker set search_path='' set timezone='UTC' as $$
declare tok uuid:=gen_random_uuid(); x record; allowed int; spent int; pick text; base timestamptz; a numeric; b numeric; c numeric;
 elapsed numeric; period date:=date_trunc('quarter',now() at time zone 'Asia/Tokyo')::date;
 snap jsonb; old jsonb; items jsonb; payload jsonb; cap numeric; pcost numeric;
begin
 if task not in ('baseline','summary','plan','source','deep','review') or task is null then return '{"state":"invalid"}'; end if;
 if not pg_try_advisory_xact_lock(712845025) then return '{"state":"busy"}'; end if;
 if not exists(select from cv_discovery.control where enabled) then return '{"state":"disabled"}'; end if;
 if pg_database_size(current_database())>5500000000 or pg_total_relation_size('public.discovery_parallel')>134217728
 or (select count(*) from pg_stat_activity where datname=current_database() and state='active')>12 then return '{"state":"load"}';end if;
 select (body->>'t0')::timestamptz into base from public.discovery_parallel where lane='baseline';
 if task in ('baseline','summary') and not coalesce(remaining>15 and remaining<=100 and renewal>now() and measured between now()-interval '2 minutes' and now()+interval '10 seconds',false) then return '{"state":"quota"}';end if;
 if task='baseline' then
 if base is not null then return '{"state":"exists"}';end if;
 if boot is null or boot>now() or boot<now()-interval '1 day' then return '{"state":"invalid"}';end if;
 select jsonb_build_object('t0',boot,'initial',coalesce(jsonb_agg(ticker order by ticker),'[]'::jsonb)) into snap from (
 select ticker from public.discovery_facts where received<=boot
 union select ticker from cv_discovery.ai_journal where at_time<=boot and kind='read'
 union select ticker from (select distinct on(ticker) ticker,body from public.discovery_versions where frozen<=boot order by ticker,id desc) v
 where v.body->>'facts' is not null) k;
 insert into public.discovery_parallel(lane,kind,ticket,basis,body) values('baseline','snapshot',tok,'t0',snap);
 return snap;
 end if;
 if base is null then return '{"state":"disabled"}';end if;
 if task='summary' then
 if exists(select from public.discovery_parallel where lane='summary' and basis=current_date::text) then return '{"state":"exists"}';end if;
 select jsonb_build_object('cut',period,'cards',jsonb_object_agg(ticker,jsonb_build_array(quarters,periods,kinds,official,fetched,extracted,last_fy,checked,comparisons,correction)),
 'through',now()) into snap
 from cv_discovery.parallel_coverage_v1;
 if snap is null or octet_length(snap::text)>1600000 then return '{"state":"size"}';end if;
 insert into public.discovery_parallel(lane,kind,ticket,basis,body) values('summary','snapshot',tok,current_date::text,snap);
 return jsonb_build_object('state','summary','bytes',octet_length(snap::text));
 end if;
 select greatest(2,coalesce(max((detail->>'cost')::numeric),0)+1) into cap from cv_discovery.ai_journal where kind='meter' and at_time>now()-interval '7 days';
 select coalesce(max((body->>'cost')::numeric),0)+1 into pcost from public.discovery_parallel where kind='meter' and at_time>now()-interval '7 days';
 if not coalesce(remaining between 0 and 100 and remaining>15 and remaining-greatest(cap,pcost)>10
 and renewal>now()+interval '2 minutes' and measured between now()-interval '2 minutes' and now()+interval '10 seconds'
 and boot between now()-interval '12 minutes' and now()+interval '10 seconds',false) then return '{"state":"quota"}';end if;
 allowed:=case when remaining>60 then 3 when remaining>35 then 2 else 1 end;
 select count(*),max(before_pct) into spent,cap from (
 select measured_remaining before_pct from cv_discovery.ai_journal where kind='start' and at_time>=boot
 union all select (body->>'remaining')::numeric from public.discovery_parallel where kind='start' and lane in ('deep','review') and at_time>=boot) m;
 if cap-remaining>=2 then return '{"state":"quota"}';end if;
 if task='plan' then
 select coalesce(sum(least(720,extract(epoch from r.at_time-s.at_time))),0) into a from cv_discovery.ai_journal s
 join cv_discovery.ai_journal r using(ticket) where s.kind='start' and r.kind in ('read','failed') and s.at_time>=base;
 select coalesce(sum((body->>'seconds')::numeric) filter(where lane='deep'),0),
 coalesce(sum((body->>'seconds')::numeric) filter(where lane='review'),0) into b,c
 from public.discovery_parallel where kind='result' and lane in ('review','deep') and at_time>=base;
 elapsed:=a+b+c+45;
 select route into pick from (values ('first',0.60*elapsed-a),('deep',0.30*elapsed-b),('review',0.10*elapsed-c)) d(route,debt) order by debt desc limit 1;
 if spent=0 and (allowed>1 or not exists(select from cv_discovery.ai_journal where kind='read' and at_time>now()-interval '50 minutes')) then pick:='first'; end if;
 if spent>0 and b=0 and c=0 then pick:='deep';elsif spent>0 and c=0 then pick:='review';end if;
 return jsonb_build_object('state','plan','next',pick,'used',spent,'limit',allowed,'seconds',jsonb_build_array(a,b,c));
 end if;
 if task='source' then
 if exists(select from public.discovery_parallel where lane='source' and kind='start' and at_time>=least(boot,now()-interval '12 minutes')) then return '{"state":"paced"}';end if;
 else
 if spent>=allowed or
 (select count(*) from public.discovery_parallel where kind='start' and lane in ('deep','review') and at_time>now()-interval '1 hour')+
 (select count(*) from cv_discovery.ai_journal where kind='start' and at_time>now()-interval '1 hour') >= (case when remaining>60 then 12 when remaining>35 then 6 when remaining>20 then 3 else 1 end)
 then return '{"state":"paced"}';end if;
 end if;
 if exists(select from public.discovery_parallel s where s.kind='start' and s.at_time>now()-interval '12 minutes'
 and not exists(select from public.discovery_parallel r where r.ticket=s.ticket and r.kind='result'))
 or exists(select from cv_discovery.ai_journal s where s.kind='start' and s.at_time>now()-interval '20 minutes'
 and not exists(select from cv_discovery.ai_journal r where r.ticket=s.ticket and r.kind in ('read','failed'))) then return '{"state":"busy"}';end if;
 if task='source' then
 with previous as (select ticker,max(at_time) tried,count(*) tries from public.discovery_parallel where lane='source' and kind='start' group by 1),
 pool as (select v.*,t.pages,t.deep,p.tried,p.tries from cv_discovery.parallel_coverage_v1 v
 left join cv_discovery.parallel_targets_v1 t using(ticker) left join previous p using(ticker)
 where (v.quarters<8 or v.periods is distinct from 8 or v.comparisons<8 or v.fetched<v.official)
 and not exists(select from cv_discovery.ai_busy_v1 z where z.ticker=v.ticker)
 and not exists(select from cv_discovery.ai_journal k where k.ticker=v.ticker and k.kind='start' and k.at_time>=boot)
 and (p.tried is null or p.tried<now()-interval '1 day'*least(30,power(2,p.tries)))
 and not exists(select from public.discovery_parallel h where h.lane='source' and h.ticker=v.ticker
 and h.body->>'status' in ('対象外','公開なしを確認','隔離') and h.at_time>=period))
 select * into x from pool order by tried nulls first,
 case when (select count(*) from public.discovery_parallel where lane='source' and kind='start')%4=3 then ticker end,
 (ticker in ('3840','6186')) desc, (comparisons=1) desc,(pages<=2) desc nulls last,
 (stage='優先調査') desc,deep desc nulls last,quarters,ticker limit 1;
 if not found then return '{"state":"empty"}';end if;
 select jsonb_agg(q::date order by q) into items from generate_series((period-interval '2 years')::timestamp,(period-interval '3 months')::timestamp,interval '3 months') q
 where not exists(select from cv_discovery.parallel_docs_v1 d where d.ticker=x.ticker and d.cal=q::date and d.family='earnings');
 payload:=jsonb_build_object('ticker',x.ticker,'company',x.company,'missing',items,'lastFiscalMonth',x.last_fy,'tried',x.tries,
 'lookup',(select jsonb_agg(distinct right(url,22)) from cv_discovery.documents where ticker=x.ticker and url~'https://www[.]release[.]tdnet[.]info/inbs/[0-9]{18}[.]pdf$' and url not like 'https://www.release.%' and title like '%短信%'),
 'basis',period||'/'||x.id||'/'||coalesce(x.tries,0),'sourceIds',(select jsonb_agg(distinct right(url,22)) from cv_discovery.documents where ticker=x.ticker and url like '%.pdf' and url~'^https://(www2[.]jpx[.]co[.]jp|www[.]release[.]tdnet[.]info)/'));
 else
 with hist as (select ticker,max(at_time) last_try,count(*) tries from public.discovery_parallel where kind='start' and lane=task group by ticker)
 select t.*,p.correction,p.comparisons,p.periods,p.price,p.price_day,p.pe,p.last_fy,h.last_try into x
 from cv_discovery.parallel_targets_v1 t join cv_discovery.parallel_coverage_v1 p using(ticker) left join hist h using(ticker)
 where t.id is not null and t.progress<>'進行中' and
 (case when task='review' then t.progress<>'再調査済み' else (t.deep or t.stage='優先調査') and not t.model_done end)
 and not exists(select from cv_discovery.ai_busy_v1 k where k.ticker=t.ticker)
 and not exists(select from public.discovery_parallel k where k.ticker=t.ticker and k.kind='start' and k.at_time>=boot)
 and not exists(select from cv_discovery.ai_journal k where k.ticker=t.ticker and k.kind='start' and k.at_time>=boot)
 and (h.last_try is null or h.last_try<now()-interval '1 hour'*least(168,power(2,h.tries))
 or exists(select from cv_discovery.documents y where y.ticker=t.ticker and y.captured>h.last_try))
 order by h.last_try nulls first,
 case when (select count(*) from public.discovery_parallel where kind='start' and lane=task)%5=4 then t.since end,
 (t.pages is not null and p.comparisons>0) desc nulls last,(t.ticker in ('3840','6186')) desc,(t.pages between 1 and 2 and p.comparisons>0) desc nulls last,
 (case when task='deep' then t.early else p.correction end) desc, t.weak_evidence desc,
 (p.comparisons>0) desc,p.comparisons desc,t.since,t.ticker limit 1;
 if not found then return '{"state":"empty"}';end if;
 select jsonb_build_object('hypothesis',f.payload,'received',f.received,'doc',j.document_id,'revision',j.revision,
 'hash',j.detail->>'digest','location',j.detail->>'location','pageCount',j.detail->'total') into old
 from public.discovery_facts f left join cv_discovery.ai_journal j on j.ticker=f.ticker and j.kind='read' and j.detail->>'case_key'=f.case_key
 where f.ticker=x.ticker order by (j.id is not null) desc, f.received desc limit 1;
 select jsonb_agg(to_jsonb(y) order by published desc) into items from (
 select distinct on (family,n) family,n,document_id,revision,title,published,detected,url,fiscal,file from (
 select *,dense_rank() over(partition by family order by published desc) n from cv_discovery.parallel_docs_v1
 where ticker=x.ticker and file is not null and published>now()-interval '3 years'
 and family in ('earnings','briefing','revision','plan','change','return')) d where n<=case when family='earnings' then 8 else 2 end
 order by family,n,captured desc) y;
 payload:=to_jsonb(x)||jsonb_build_object('previous',old,'documents',items,
 'priorWork',(select body from public.discovery_parallel where ticker=x.ticker and kind='result' and lane in ('deep','review') order by at_time desc limit 1),
 'annual',(select profile->'history' from public.discovery_research where ticker=x.ticker),
 'perShare',(select profile->'perShare' from public.discovery_research where ticker=x.ticker),
 'basisInputs',(select inputs from public.discovery_basis where version_id=x.id));
 end if;
 if clock_timestamp()>boot+interval '12 minutes' then return '{"state":"timeout"}';end if;
 insert into public.discovery_parallel(lane,kind,ticker,ticket,basis,body) values(task,'start',x.ticker,tok,payload->>'basis',
 (payload-'priorWork')||jsonb_build_object('private',true,'boot',boot,'remaining',remaining,'renewal',renewal));
 return payload||jsonb_build_object('state','start','ticket',tok,'lane',task);
end $$;

create function cv_discovery.parallel_finish_v1(tok uuid,remaining numeric,renewal timestamptz,measured timestamptz,report jsonb)
returns text language plpgsql security invoker set search_path='' set timezone='UTC' as $$
declare s public.discovery_parallel; r jsonb; doc jsonb; links jsonb; outcome text:=report->>'status';
 oldsrc text; orig text; compare text; y text; n int; age numeric;
begin
 if not pg_try_advisory_xact_lock(712845025) then return 'busy';end if;
 select * into s from public.discovery_parallel where ticket=tok and kind='start';
 if not found then return 'unknown';end if;
 if exists(select from public.discovery_parallel where ticket=tok and kind='result') then return 'already recorded';end if;
 age:=extract(epoch from clock_timestamp()-s.at_time);
 if pg_database_size(current_database())>5500000000 or pg_total_relation_size('public.discovery_parallel')>134217728
 or (select count(*) from pg_stat_activity where datname=current_database() and state='active')>12 then return 'load';end if;
 if age>720 or clock_timestamp()>(s.body->>'boot')::timestamptz+interval '12 minutes' or not exists(select from cv_discovery.control where enabled) then return 'expired';end if;
 if not coalesce(remaining between 0 and 100 and renewal>now() and measured between now()-interval '2 minutes' and now()+interval '10 seconds',false) then return 'quota';end if;
 if exists(select from cv_discovery.ai_busy_v1 v where v.ticker=s.ticker)
 or exists(select from cv_discovery.ai_journal j where j.ticker=s.ticker and j.kind='start' and j.at_time>=s.at_time)
 then return 'collision';end if;
 if not coalesce(jsonb_typeof(report)='object' and octet_length(report::text)<38000 and report->>'ticker'=s.ticker
 and outcome in ('done','補完待ち','未発見','公開なしを確認','対象外','未公表','取得失敗','画像未確認','容量超過','隔離','一部確認'),false) then return 'invalid';end if;
 if outcome<>'done' then
 if not coalesce(length(report->>'reason') between 5 and 400,false) then return 'reason';end if;
 r:=jsonb_build_object('status',outcome,'reason',report->>'reason','resume',left(report->>'resume',400),
 'retry',now()+case when s.lane='source' then interval '2 days' else interval '2 hours' end);
 elsif s.lane='source' then
 if not coalesce(jsonb_typeof(report->'docs')='array' and jsonb_array_length(report->'docs') between 1 and 2,false) then return 'limit';end if;
 links:='[]';
 for doc in select value from jsonb_array_elements(report->'docs') loop
 if not coalesce(doc->>'url' ~ ('^https://www2[.]jpx[.]co[.]jp/disc/'||s.ticker||'0/[0-9]{18}[.]pdf$')
 and doc->>'digest'~'^[a-f0-9]{64}$' and doc->>'day'~'^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
 and (doc->>'day')::date between current_date-interval '3 years' and current_date-1
 and doc->>'company'=s.body->>'company' and length(doc->>'title') between 4 and 150
 and (doc->>'total')::int between 1 and 80 and (doc->>'bytes')::int between 1 and 12582912
 and doc->>'issuer'=s.ticker and doc->>'verified'='true',false) then return 'source';end if;
 end loop;
 if (select sum((x->>'bytes')::int) from jsonb_array_elements(report->'docs') x)>16777216 then return 'size';end if;
 for doc in select value from jsonb_array_elements(report->'docs') loop
 select revision into orig from cv_discovery.documents where ticker=s.ticker and url~'^https://(www2[.]jpx[.]co[.]jp|www[.]release[.]tdnet[.]info)/' and right(url,22)=right(doc->>'url',22) order by captured desc limit 1;
 if exists(select from cv_discovery.documents where ticker=s.ticker and (revision=doc->>'digest' or digest=doc->>'digest')) then continue;end if;
 if orig is not null and orig!~'^[0-9a-f]{64}$' then continue;end if;
 insert into cv_discovery.documents(ticker,document_id,revision,title,url,published,detected,kind)
 values(s.ticker,'jpx-'||left(right(doc->>'url',22),18),doc->>'digest',doc->>'title'||'（公表時刻未確認）',
 doc->>'url',((doc->>'day')::date+time '23:59:59') at time zone 'Asia/Tokyo',clock_timestamp(),'JPX原典・日末判定・並行補完')
 on conflict do nothing;
 get diagnostics n=row_count;
 if n>0 then links:=links||jsonb_build_array(jsonb_build_object('url',doc->>'url','digest',doc->>'digest','day',doc->>'day',
 'title',doc->>'title','total',(doc->>'total')::int,'supersedes',orig,'stage','文字抽出済み'));end if;
 end loop;
 r:=jsonb_build_object('status',case when jsonb_array_length(links)>0 then 'done' else '重複' end,'docs',links);
 else
 if not exists(select from cv_discovery.parallel_targets_v1 v where v.ticker=s.ticker and v.basis=s.basis) then return 'changed';end if;
 if not coalesce(report->>'decision' in ('維持','強化','弱化','撤回','判断保留')
 and jsonb_typeof(report->'evidence')='array' and jsonb_array_length(report->'evidence') between 2 and 16
 and (report->>'due')::date between current_date and current_date+370,false) then return 'comparison';end if;
 foreach y in array array['before','delta','risk','next','driver','uncertain','check'] loop
 if not coalesce(length(trim(report->>y)) between 6 and 700,false) then return 'required '||y;end if;
 end loop;
 oldsrc:=s.body#>>'{previous,hypothesis,sources,0,url}';
 if oldsrc is null then return 'old source';end if;
 for doc in select value from jsonb_array_elements(report->'evidence') loop
 if not coalesce(doc->>'digest'~'^[0-9a-f]{64}$' and length(doc->>'finding') between 6 and 450
 and (doc->>'page')::int between 1 and (doc->>'total')::int and (doc->>'total')::int between 1 and 80
 and doc->>'url'~'^https://(www[.]release[.]tdnet[.]info/inbs/|www2[.]jpx[.]co[.]jp/disc/[A-Z0-9]{4}0/)[0-9]{18}[.]pdf$'
 and (doc->>'url' not like 'https://www2.%' or split_part(doc->>'url','/',5)=s.ticker||'0'),false) then return 'page';end if;
 if right(doc->>'url',22)=right(oldsrc,22) then
 if s.body#>>'{previous,hash}' is not null and s.body#>>'{previous,hash}'<>doc->>'digest' then return 'revision';end if;
 orig:=doc->>'digest';
 elsif exists(select from jsonb_array_elements(s.body->'documents') d join cv_discovery.documents z
 on z.ticker=s.ticker and z.revision=d->>'revision' and z.document_id=d->>'document_id'
 where right(doc->>'url',22)=d->>'file' and (z.document_id not like 'jpx-%' or z.revision=doc->>'digest')
 and not exists(select from cv_discovery.documents k where k.ticker=z.ticker and k.url=z.url and k.captured>z.captured)) then
 compare:=doc->>'digest';
 else return 'unknown source';end if;
 end loop;
 if orig is null or compare is null or orig=compare then return 'distinct';end if;
 if s.lane='deep' and not coalesce(jsonb_typeof(report->'model')='object'
 and length(report->'model'->>'rationale')>=12 and length(report->'model'->>'breakEven')>=6
 and length(report->'model'->>'peer')>=4 and length(report->'model'->>'timing')>=4
 and (report->'model'->>'mode'='threshold' or (report->'model'->>'mode'='range'
 and jsonb_array_length(report->'model'->'scenarios')=3)),false) then return 'model';end if;
 r:=jsonb_build_object('status','done','decision',report->>'decision','before',report->>'before',
 'delta',report->>'delta','risk',report->>'risk','next',report->>'next','driver',report->>'driver',
 'uncertain',report->>'uncertain','check',report->>'check','due',report->>'due','evidence',report->'evidence',
 'model',case when s.lane='deep' then report->'model' end,'previousKey',s.body#>>'{previous,hypothesis,key}',
 'previousAt',s.body#>>'{previous,received}','version',s.body->'id','price',s.body->'price','priceDay',s.body->'price_day',
 'periods',s.body->'periods','lastFiscalMonth',s.body->'last_fy','pe',s.body->'pe',
 'priority',jsonb_build_object('early',s.body->'early','correction',s.body->'correction','r20',s.body->'r20','since',s.body->'since'));
 end if;
 insert into public.discovery_parallel(lane,kind,ticker,ticket,basis,body)
 values(s.lane,'result',s.ticker,tok,s.basis,r||jsonb_build_object('seconds',round(age,1)));
 return r->>'status';
end $$;

create function cv_discovery.parallel_meter_v1(tok uuid,remaining numeric,renewal timestamptz,measured timestamptz)
returns text language plpgsql security invoker set search_path='' as $$
begin
 if not coalesce(remaining between 0 and 100 and renewal>now() and measured between now()-interval '2 minutes' and now()+interval '10 seconds',false) then return 'quota';end if;
 if pg_database_size(current_database())>5500000000 or pg_total_relation_size('public.discovery_parallel')>134217728
 or (select count(*) from pg_stat_activity where datname=current_database() and state='active')>12 then return 'load';end if;
 insert into public.discovery_parallel(lane,kind,ticker,ticket,basis,body)
 select s.lane,'meter',s.ticker,tok,s.basis,jsonb_build_object('private',true,'remaining',remaining,
 'cost',case when abs(extract(epoch from renewal-(s.body->>'renewal')::timestamptz))<=2 then greatest(0,(s.body->>'remaining')::numeric-remaining) end)
 from public.discovery_parallel s join public.discovery_parallel r using(ticket)
 where s.ticket=tok and s.kind='start' and r.kind='result' and measured>=s.at_time
 on conflict do nothing;
 if found then return 'metered';end if;
 return 'no change';
end $$;

revoke execute on function cv_discovery.parallel_start_v1(text,numeric,timestamptz,timestamptz,timestamptz),
cv_discovery.parallel_finish_v1(uuid,numeric,timestamptz,timestamptz,jsonb),
cv_discovery.parallel_meter_v1(uuid,numeric,timestamptz,timestamptz) from public,anon,authenticated,service_role;
revoke all on cv_discovery.parallel_coverage_v1,cv_discovery.parallel_docs_v1,cv_discovery.parallel_targets_v1 from public,anon,authenticated,service_role;
