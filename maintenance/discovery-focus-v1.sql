-- Company Viewer focus v1.0. No existing objects or ACLs are replaced.
begin;
set local lock_timeout='2s';
set local statement_timeout='10s';
-- The immutable version journal is also the checkpoint: replay every committed
-- transition, including backdated ones. Only the seed is synthetic, not a signal.
create view cv_discovery.focus_events_v1 with(security_invoker=true) as
with seed(ticker,id) as (values ('1662',4176),('1967',4228),('2212',4283),('2872',24),('3036',40),('3150',49),('3611',45),('4027',3889),('4062',34),('4093',48),('4118',53),('4204',51),('4246',56),('4249',3888),('4403',39),('4410',3965),('4463',47),('5185',46),('5333',59),('5393',42),('5406',35),('5444',29),('5971',36),('5991',25),('5998',28),('6134',26),('6146',61),('6272',44),('6278',43),('6294',38),('6675',27),('6787',33),('6850',31),('6861',60),('6871',32),('6969',3902),('6996',30),('6999',4090),('7270',22),('7864',57),('7917',37),('7988',54),('8012',58),('8225',52),('9301',3893)), h as (
 select ticker,id,frozen,stage,lag(stage) over(partition by ticker order by frozen,id) prior
 from public.discovery_versions where frozen<=now()
)
select s.ticker,s.id::bigint event_id,'2027-01-02 15:39:30+09'::timestamptz entered,true initial
from seed s join h on h.ticker=s.ticker and h.id=s.id and h.stage='優先調査'
union all
select ticker,id,frozen,false from h where frozen>'2027-01-02 15:39:30+09'
 and stage='優先調査' and prior is distinct from '優先調査';
create view cv_discovery.focus_pool_v1 with(security_invoker=true) as
with tracked as materialized(
 select distinct on(ticker) * from cv_discovery.focus_events_v1 order by ticker,entered desc,event_id desc
), past as materialized(
 select ticker,document_id,revision,count(*) filter(where kind='start') attempts,max(at_time) filter(where kind='start') last_attempt,
 bool_or(kind='read') completed from cv_discovery.ai_journal group by 1,2,3
), done as (
 select ticker,max(at_time) last_read from cv_discovery.ai_journal where kind='read' group by 1
), candidate as (
 select d.ticker,d.document_id,d.revision,d.title,d.url,d.published,d.detected,v.body->>'name' company,v.stage,
 v.id version_id, v.review_on,
 (f.last_read is null and v.body->>'facts' is null) untouched,
 (d.published>now()-interval '21 days' and d.title~'訂正|決算短信|経営計画|構造改革|配当政策|還元方針|業績予想|代表取締役|事業譲渡|中期計画|経営方針|撤回') urgent,
 case when d.title~'訂正|撤回|経営計画|還元方針|業績予想|構造改革|配当政策|代表取締役|事業譲渡' then 0
 when d.title~'決算短信|説明会|質疑|業績|成長可能性' then 1 else 2 end importance,
 f.last_read,coalesce(p.attempts,0) attempts
 from cv_discovery.documents d join public.discovery_feed v using(ticker) join tracked using(ticker)
 left join past p using(ticker,document_id,revision) left join done f using(ticker)
 where d.published<=now() and d.published>=now()-interval '3 years' and d.detected<=now()
 and d.title is not null and d.ticker~'^[0-9]{3}[A-Z0-9]$' and d.lease is null and d.attempts<3
 and (d.url~'^https://www[.]release[.]tdnet[.]info/inbs/[0-9]{18}[.]pdf$'
 or (d.url~'^https://www2[.]jpx[.]co[.]jp/disc/[A-Z0-9]{4}0/[0-9]{18}[.]pdf$' and split_part(d.url,'/',5)=d.ticker||'0'))
 and not exists(select from cv_discovery.ai_busy_v1 b where b.ticker=d.ticker)
 and not exists(select from cv_discovery.documents z where z.ticker=d.ticker and z.url=d.url and z.captured>d.captured)
 and not coalesce(p.completed,false) and coalesce(p.attempts,0)<3
 and (p.last_attempt is null or p.last_attempt<now()-interval '1 hour'*power(2,p.attempts))
 and not exists(select from cv_discovery.ai_journal j where j.kind='read' and j.ticker=d.ticker
 and j.detail->>'file'=right(d.url,22) and j.revision=d.revision)

), best as (
 select distinct on(ticker) * from candidate order by ticker,
 (urgent and title~'訂正|撤回|下方修正') desc,attempts,
 case when title~'決算説明|決算補足|説明会資料' then 0 when title~'決算短信' then 1 else 2 end,
 published desc,document_id
), hist as (
 select ticker,max(at_time) latest,count(*) n from (
 select ticker,at_time from cv_discovery.ai_journal where kind='start' and detail?'focusEvent'
 union all select ticker,at_time from public.discovery_parallel where kind='start' and body?'focusEvent'
 ) s group by ticker
), refs as (
 select d.ticker,count(distinct d.file) files,max(d.captured) newest,
 max(d.captured) filter(where d.title~'訂正|撤回|下方修正|配当予想|自己株式取得') changed
 from cv_discovery.parallel_docs_v1 d join tracked using(ticker)
 where d.file is not null and d.published between now()-interval '3 years' and now() and d.detected<=now()
 and d.family in ('earnings','briefing','revision','plan','change','return') group by 1
)
select t.*,f.id version_id,f.stage,f.tags,f.body->>'name' company,h.latest,h.n,z.files,z.newest,
 (z.changed>coalesce(h.latest,t.entered)) urgent_change,
 case when r.last_read is null then 'first' else 'deep' end task,
 case when r.last_read is null then to_jsonb(b) end first_doc,
 case when f.id is null then '現行版なし'
 when exists(select from cv_discovery.ai_busy_v1 k where k.ticker=t.ticker) then '競合'
 when exists(select from cv_discovery.ir_manifest_v2 m where m.ticker=t.ticker
 and not exists(select from cv_discovery.ai_journal j where j.ticker=t.ticker and j.document_id='ir2-'||m.digest and j.kind='start')) then '固定試行待ち'
 when r.last_read is null and b.ticker is null then '初回原典待ち'
 when r.last_read is not null and coalesce(z.files,0)<1 then '比較原典待ち'
 when (r.last_read is null or h.latest>r.last_read) and h.latest>=t.entered and h.latest>=coalesce(z.newest,t.entered) and
 (h.latest>now()-interval '2 hours' or h.n>=8 and h.latest>now()-interval '7 days') then '再照合待ち'
 when exists(select from public.discovery_parallel p where p.ticker=t.ticker and p.kind='result' and p.lane='deep'
 and p.body->>'status'='done' and p.at_time>=greatest(t.entered,z.newest,r.last_read)
 and p.body#>>'{model,focus,verified}'='true' and p.body#>>'{model,mode}'='range' and jsonb_typeof(p.body#>'{model,focus,checks}')='array'
 and jsonb_array_length(p.body#>'{model,focus,checks}')=9
 and p.body->>'due'>current_date::text) then '次回確認待ち' end hold
from tracked t left join public.discovery_feed f using(ticker) left join done r using(ticker)
left join best b using(ticker) left join hist h using(ticker) left join refs z using(ticker);
revoke all on cv_discovery.focus_events_v1,cv_discovery.focus_pool_v1 from public,anon,authenticated,service_role;
-- plan is read-only. take uses one existing slot, never a second job.
create function cv_discovery.focus_start_v1(action text,remaining numeric,renewal timestamptz,measured timestamptz,boot timestamptz)
returns jsonb language plpgsql security invoker set search_path='' set timezone='UTC' as $$
declare tok uuid:=gen_random_uuid(); x record; u record; items jsonb; old jsonb; payload jsonb; plan jsonb;
 spent int; allowed int; n int; task text; route text; recent text; prefer boolean; work jsonb; base text; prev int;
 a numeric; b numeric; c numeric; d numeric; budget numeric; last_lane text;
begin
 if action is null or action not in ('plan','take') then return '{"state":"invalid"}';end if;
 if not pg_try_advisory_xact_lock(712845024) or not pg_try_advisory_xact_lock(712845025) then return '{"state":"busy"}';end if;
 if not coalesce(boot<=measured and boot>now()-interval '10 minutes',false) then return '{"state":"timeout"}';end if;
 plan:=cv_discovery.parallel_start_v1('plan',remaining,renewal,measured,boot);
 if plan->>'state' is distinct from 'plan' then return plan;end if;
 spent:=(plan->>'used')::int; allowed:=(plan->>'limit')::int;
 select least(allowed,case when min(before_pct)>60 then 3 when min(before_pct)>35 then 2 else 1 end)
 into n from (select measured_remaining before_pct from cv_discovery.ai_journal where kind='start' and at_time>=boot
 union all select (body->>'remaining')::numeric from public.discovery_parallel where kind='start' and lane in ('deep','review') and at_time>=boot) r;
 if (spent>0 and spent>=n) or spent>=allowed or
 (select count(*) from public.discovery_parallel where kind='start' and lane in ('deep','review') and at_time>now()-interval '1 hour')+
 (select count(*) from cv_discovery.ai_journal where kind='start' and at_time>now()-interval '1 hour') >= (case when remaining>60 then 12 when remaining>35 then 6 when remaining>20 then 3 else 1 end)
 then return '{"state":"paced"}';end if;
 if exists(select from public.discovery_parallel s where s.kind='start' and s.at_time>now()-interval '12 minutes'
 and not exists(select from public.discovery_parallel r where r.ticket=s.ticket and r.kind='result'))
 or exists(select from cv_discovery.ai_journal s where s.kind='start' and s.at_time>now()-interval '20 minutes'
 and not exists(select from cv_discovery.ai_journal r where r.ticket=s.ticket and r.kind in ('read','failed'))) then return '{"state":"busy"}';end if;
 -- First and deep measurements are mutually exclusive. One rolling window, bounded carry.
 with elapsed as (
 select case when s.detail?'focusEvent' or exists(select from cv_discovery.ir_manifest_v2 m
 where m.digest=s.revision and m.ticker='6787') then 'focus' else 'first' end lane,
 least(720,extract(epoch from r.at_time-s.at_time)) seconds,s.at_time from cv_discovery.ai_journal s
 join cv_discovery.ai_journal r using(ticket) where s.kind='start' and r.kind in ('read','failed')
 and s.at_time>=greatest(now()-interval '24 hours','2027-01-02 15:39:30+09'::timestamptz)
 union all select case when s.body?'focusEvent' then 'focus' else s.lane end,least(720,(r.body->>'seconds')::numeric),s.at_time
 from public.discovery_parallel s join public.discovery_parallel r using(ticket)
 where s.kind='start' and r.kind='result' and s.lane in ('deep','review')
 and s.at_time>=greatest(now()-interval '24 hours','2027-01-02 15:39:30+09'::timestamptz)
 )
 select coalesce(sum(seconds) filter(where lane='focus'),0),coalesce(sum(seconds) filter(where lane='first'),0),
 coalesce(sum(seconds) filter(where lane='deep'),0),coalesce(sum(seconds) filter(where lane='review'),0),
 (array_agg(lane order by at_time desc))[1] into a,b,c,d,last_lane from elapsed;
 select s.kind,s.initial into recent,prefer from (
 select 'first' kind,at_time,(detail->>'seed')::boolean initial from cv_discovery.ai_journal where kind='start' and detail?'focusEvent'
 union all select 'deep',at_time,(body->>'seed')::boolean from public.discovery_parallel where kind='start' and body?'focusEvent'
 ) s order by at_time desc limit 1;
 select p.* into u from cv_discovery.focus_pool_v1 p where p.hold is null
 and not exists(select from cv_discovery.ai_journal j where j.kind='start' and j.ticker=p.ticker and j.at_time>=boot)
 and not exists(select from public.discovery_parallel j where j.kind='start' and j.ticker=p.ticker and j.at_time>=boot)
 order by p.urgent_change desc nulls last, (not p.initial and (p.latest is null or p.entered>p.latest) and coalesce(prefer,true)) desc,
 (p.task<>coalesce(recent,'deep')) desc, (p.initial<>coalesce(prefer,false)) desc,
 p.latest nulls first,p.entered,
 (p.first_doc->>'revision'='59df1b8e20903ffcefedec4fe8a23500' and p.ticker='3150' and p.latest is null) desc nulls last,(p.first_doc->>'title'~'決算説明|説明会資料|決算補足') desc nulls last,p.files desc nulls last,p.ticker limit 1;
 budget:=a+b+c+d+60;
 if u.ticker is not null and (recent is null or u.urgent_change or
   (not u.initial and (u.latest is null or u.entered>u.latest) and coalesce(prefer,true))) then route:='focus';
 else
 select name into route from (values
 ('focus',case when u.ticker is null then null else 0.4*budget-a end),
 ('first',case when u.ticker is null then 0.6*(budget-a)-b else 0.3*budget-b end),
 ('deep',case when u.ticker is null then 0.3*(budget-a)-c else 0.2*budget-c end),
 ('review',case when u.ticker is null then 0.1*(budget-a)-d else 0.1*budget-d end)
 ) q(name,debt) where debt is not null order by least(240,debt)-case when last_lane=name and debt>240 then 120 else 0 end desc,name limit 1;
 end if;
 if action='plan' then return jsonb_build_object('state','plan','next',route,'candidate',u.ticker,'task',u.task,
 'seconds',jsonb_build_array(a,b,c,d),'used',spent,'limit',allowed);end if;
 if route<>'focus' then
 if route='first' then return cv_discovery.ai_take_v1(remaining,renewal,measured)||'{"lane":"first"}'::jsonb;end if;
 return cv_discovery.parallel_start_v1(route,remaining,renewal,measured,boot);
 end if;
 if clock_timestamp()>boot+interval '10 minutes' then return '{"state":"timeout"}';end if;
 payload:=jsonb_build_object('focusEvent',u.event_id,'seed',u.initial,'entered',u.entered,'focusVersion',u.version_id,'focusTags',u.tags);
 if u.task='first' then
 payload:=payload||u.first_doc;
 insert into cv_discovery.ai_journal(ticket,kind,ticker,document_id,revision,measured_remaining,reset_at,detail)
 values(tok,'start',u.ticker,payload->>'document_id',payload->>'revision',remaining,renewal,payload);
 return payload||jsonb_build_object('state','start','lane','first','ticket',tok);end if;
 select t.*,p.correction,p.comparisons,p.periods,p.price,p.price_day,p.pe,p.last_fy into x
 from cv_discovery.parallel_targets_v1 t join cv_discovery.parallel_coverage_v1 p using(ticker)
 where t.ticker=u.ticker and t.id=u.version_id and t.progress<>'進行中';
 if not found then return '{"state":"empty"}';end if;
 select jsonb_build_object('hypothesis',f.payload,'received',f.received,'doc',j.document_id,'revision',j.revision,
 'hash',j.detail->>'digest','location',j.detail->>'location','pageCount',j.detail->'total') into old
 from public.discovery_facts f join cv_discovery.ai_journal j on j.ticker=f.ticker and j.kind='read' and j.detail->>'case_key'=f.case_key
 where f.ticker=x.ticker order by j.at_time desc limit 1;
 if old is null then return '{"state":"empty"}';end if;
 select count(*) into prev from public.discovery_parallel where ticker=x.ticker and kind='result' and body->>'status'='done' and lane='deep';
 with docs as (
 select distinct on(file) family,document_id,revision,title,published,detected,url,fiscal,file
 from cv_discovery.parallel_docs_v1 k where ticker=x.ticker and file is not null and lease is null
 and detected<=now() and published between now()-interval '3 years' and now() and attempts<3
 and family in ('earnings','briefing','revision','plan','change','return')
 and not exists(select from cv_discovery.documents z where z.ticker=k.ticker and z.url=k.url and z.captured>k.captured)
 order by file,captured desc
 ), ranked as (
 select *,row_number() over(partition by family order by published desc,file) n
 from docs where file<>right(old#>>'{hypothesis,sources,0,url}',22)
 )
 select jsonb_agg(to_jsonb(y) order by published desc) into items from ranked y
 where y.n<=case when y.family in ('earnings','briefing') then 8 else 2 end;
 if items is null then return '{"state":"empty"}';end if;
 base:='focus/'||u.event_id||'/'||x.basis||'/'||prev;
 payload:=payload||to_jsonb(x)||jsonb_build_object('basis',base,'targetBasis',x.basis,'previous',old,'documents',items,
 'annual',(select profile->'history' from public.discovery_research where ticker=x.ticker),
 'perShare',(select profile->'perShare' from public.discovery_research where ticker=x.ticker),
 'basisInputs',(select inputs from public.discovery_basis where version_id=x.id));
 if octet_length(payload::text)>110000 or clock_timestamp()>boot+interval '10 minutes' then return '{"state":"limit"}';end if;
 insert into public.discovery_parallel(lane,kind,ticker,ticket,basis,body) values('deep','start',x.ticker,tok,base,
 payload||jsonb_build_object('private',true,'boot',boot,'remaining',remaining,'renewal',renewal));
 return payload||jsonb_build_object('state','start','ticket',tok,'lane','deep','priorWork',
 (select body from public.discovery_parallel where ticker=x.ticker and kind='result' and lane='deep' and body->>'status'='done' order by at_time desc limit 1));
end $$;
create function cv_discovery.focus_finish_v1(tok uuid, remaining numeric, renewal timestamp with time zone, measured timestamp with time zone, report jsonb)
 RETURNS text
 LANGUAGE plpgsql
 SET search_path TO ''
 SET "TimeZone" TO 'UTC'
AS $function$
declare s public.discovery_parallel; r jsonb; doc jsonb; links jsonb; outcome text:=report->>'status';
 oldsrc text; orig text; compare text; y text; n int; age numeric;
begin
 if not pg_try_advisory_xact_lock(712845025) then return 'busy';end if;
 select * into s from public.discovery_parallel where ticket=tok and kind='start';
 if not found or s.lane<>'deep' or not (s.body?'focusEvent') then return 'unknown';end if;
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
 else
 if not exists(select from cv_discovery.parallel_targets_v1 v where v.ticker=s.ticker and v.basis=s.body->>'targetBasis' and v.id::text=s.body->>'focusVersion') then return 'changed';end if;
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
 and ((doc->>'url'=oldsrc and exists(select from cv_discovery.ir_manifest_v2 m join cv_discovery.ir_log_v2 l using(ticker,digest)
 where m.ticker=s.ticker and m.url=oldsrc and m.digest=doc->>'digest' and m.pages=(doc->>'total')::int
 and m.digest=s.body#>>'{previous,hash}')) or (doc->>'url'~'^https://(www[.]release[.]tdnet[.]info/inbs/|www2[.]jpx[.]co[.]jp/disc/[A-Z0-9]{4}0/)[0-9]{18}[.]pdf$'
 and (doc->>'url' not like 'https://www2.%' or split_part(doc->>'url','/',5)=s.ticker||'0'))),false) then return 'page';end if;
 if doc->>'url'=oldsrc or (oldsrc~'/[0-9]{18}[.]pdf$' and right(doc->>'url',22)=right(oldsrc,22)) then
 if s.body#>>'{previous,pageCount}'<>doc->>'total' or not exists(select from cv_discovery.documents z where z.ticker=s.ticker
 and z.document_id=s.body#>>'{previous,doc}' and z.revision=s.body#>>'{previous,revision}'
 and not exists(select from cv_discovery.documents k where k.ticker=z.ticker and k.url=z.url and k.captured>z.captured)) then return 'stale';end if;
 if s.body#>>'{previous,hash}' is not null and s.body#>>'{previous,hash}'<>doc->>'digest' then return 'revision';end if;
 orig:=doc->>'digest';
 elsif exists(select from jsonb_array_elements(s.body->'documents') d join cv_discovery.documents z
 on z.ticker=s.ticker and z.revision=d->>'revision' and z.document_id=d->>'document_id'
 where right(doc->>'url',22)=d->>'file' and (z.revision!~'^[a-f0-9]{64}$' and z.document_id not like 'jpx-%' or z.revision=doc->>'digest')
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
 'focusVersion',s.body->'focusVersion','priority',jsonb_build_object('early',s.body->'early','correction',s.body->'correction','r20',s.body->'r20','since',s.body->'since'));
 end if;
 insert into public.discovery_parallel(lane,kind,ticker,ticket,basis,body)
 values(s.lane,'result',s.ticker,tok,s.basis,r||jsonb_build_object('focusEvent',s.body->'focusEvent','seconds',round(age,1)));
 return r->>'status';
end $function$
;
revoke all on function cv_discovery.focus_start_v1(text,numeric,timestamptz,timestamptz,timestamptz),
 cv_discovery.focus_finish_v1(uuid,numeric,timestamptz,timestamptz,jsonb) from public,anon,authenticated,service_role;
commit;
