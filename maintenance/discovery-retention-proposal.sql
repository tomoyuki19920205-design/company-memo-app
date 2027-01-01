-- Review-only forward patch. Never applied automatically. Existing Viewer tables are read-only.
-- Install only in a transaction, with this exact source revision and an idle dedicated worker.
begin;
set local lock_timeout='2s';
set local statement_timeout='10s';
do $guard$
begin
 if not pg_try_advisory_xact_lock(712845019) then raise exception 'discovery busy'; end if;
 if (select count(*) from pg_proc p join (values
 ('account','e8e9407a60d32fd583a1b06b508e7bfa'),('catalogue','c3312c70d54d2e911dcdbaf5b9cc644a'),
 ('claim','7b0bae6e23765c76d6d77e97a548e27c'),('finish','989c744e15fd870ec80e36eb82cb5236'),
 ('run','4977567bc7522e8d49fe6ed140f2ed31')) a(name,sig)
 on p.proname=a.name and md5(replace(p.prosrc,chr(13),''))=a.sig
 where p.pronamespace='cv_discovery'::regnamespace and not p.prosecdef)<>5 then
 raise exception 'Review changed discovery definitions before proceeding';end if;
end $guard$;
alter table public.discovery_current add column retired_at timestamptz;
alter table cv_discovery.holdings add column closed_on date;
create table cv_discovery.retirements(ticker text,version_id bigint,retired_at timestamptz,primary key(ticker,version_id));
create table cv_discovery.exits(ticker text,start_day date,closed_on date,qty numeric,age int,price numeric,
 primary key(ticker,start_day));
create or replace view public.discovery_feed with(security_invoker=true) as
 select v.* from public.discovery_current c join public.discovery_versions v on c.version_id=v.id
 where c.retired_at is null;


create or replace function cv_discovery.claim(remaining_pct numeric, resets timestamptz, unit_ceiling numeric)
returns cv_discovery.queue language plpgsql set search_path='' as $$
declare item cv_discovery.queue;
begin
 if not coalesce(remaining_pct<=100 and unit_ceiling>0 and remaining_pct-unit_ceiling>10 and resets>now(),false)
 or not (select enabled from cv_discovery.control) then return null; end if;
 update cv_discovery.queue set state='隔離',reason='再試行上限' where attempts>=4 and expires<=now() and state='作業中';
 with take as (
 select q.ticker,c.version_id from cv_discovery.queue q join public.discovery_current c using(ticker)
 join public.discovery_versions v on v.id=c.version_id
 where c.retired_at is null and q.attempts<4 and q.state not in ('完了','隔離') and (q.expires is null or q.expires<=now()) and q.available<=now()
 order by (extract(epoch from now()-q.queued)/86400+
 case when q.due<=current_date then 10 when v.stage='優先調査' then 6 when cardinality(v.tags)=0 then 3 else 0 end) desc,
 q.queued,q.ticker limit 1 for update of q skip locked)
 update cv_discovery.queue q set lease=gen_random_uuid(),expires=now()+interval '20 minutes',available=now()+interval '20 minutes'+interval '2 minutes'*power(2,q.attempts),
 attempts=q.attempts+1,version_id=take.version_id,state='作業中' from take where q.ticker=take.ticker returning q.* into item;
 return item;
end $$;

create or replace function cv_discovery.finish(key uuid,unread jsonb,detail text) returns text language sql set search_path='' as $$
 update cv_discovery.queue q set state=case when unread='[]' then '完了' when attempts>=4 then '隔離' else '部分確認' end,
 reason=detail,remaining=unread,lease=null,expires=null
 from public.discovery_current c where c.retired_at is null and q.ticker=c.ticker and q.version_id=c.version_id and lease=key and expires>now()
 returning q.state
$$;

create or replace function cv_discovery.run(p_mode text default 'delta',p_tickers text[] default null) returns uuid
language plpgsql set search_path='' set timezone='UTC' as $fn$
declare
 rid uuid; cfg cv_discovery.control; today date:=(now() at time zone 'Asia/Tokyo')::date;
 n int; changes_n int; note_n int; summary jsonb; delta_n int;
begin
 if not pg_try_advisory_xact_lock(712845019) then return null; end if;
 select * into cfg from cv_discovery.control where singleton;
 if not cfg.enabled or cfg.failures>=4 or cfg.next_try>now() then return null; end if;
 if p_mode not in ('backfill','delta','evaluate','scheduled') then raise exception 'mode'; end if;
 insert into public.discovery_runs(mode,state) values(p_mode,'running') returning id into rid;
 begin
 if p_mode<>'evaluate' then
 create temp table discovery_stage on commit drop as
 with dates as (
 select date from public.margin_trading_day where date <= (now() at time zone 'Asia/Tokyo')::date
 and date <= (select max(price_as_of) from public.screener_metrics_current) order by date desc limit 21
), span as (select min(date) d0,max(date) d1,count(*) n from dates),
news as (
 select ticker, bool_or(event_type='management_strategy' or headline ~ '代表取締役|社長交代|事業譲渡|構造改革') strategy,
 bool_or(event_type in ('buyback','dividend')) payout,bool_or(headline ~ '公開買付|MBO') tender,
 jsonb_agg(jsonb_build_object('id',id,'title',left(coalesce(headline,source_title,display_title),140),
 'url',coalesce(pdf_url,source_url),'kind',event_type,'published',disclosed_at,'seen',detected_at)
 order by detected_at desc,id) as docs
 from public.viewer_tdnet_events where detected_at between now()-interval '35 days' and now()
 and (disclosed_at is null or disclosed_at<=now()) and status='active' and archived_at is null
 group by ticker
), catalysts as (
 select ticker,array_agg(event_key order by sort_date,event_key) keys,
 md5(string_agg(to_jsonb(c)::text,'|' order by event_key)) revision,
 bool_or(title ~ '増産|新工場|増強|量産|稼働' and sort_date <= ((now() at time zone 'Asia/Tokyo')::date+366)
 and review_after >= (now() at time zone 'Asia/Tokyo')::date) capacity,
 bool_or(title ~ '供給不足|品薄|逼迫|供給制約|需給ひっ迫') shortage,
 bool_or(title ~ '海外|米国|台湾|欧州|中国|韓国|インドネシア') overseas,
 bool_or(title ~ '内製|構造改革|撤退|採算改善|事業譲渡|収益構造') reform,
 min(review_after) due from public.company_catalysts c where not archived and checked_on <= (now() at time zone 'Asia/Tokyo')::date group by ticker
), holdings as (
 select ticker,jsonb_agg(jsonb_build_object('doc',doc,'class',class,'filed',submitted,'seen',detected,
 'asOf',as_of,'pct',pct,'prev',previous_pct,'tob',initial_tob) order by detected desc,id) changes
 from public.edinet_events where visible and detected between now()-interval '14 days' and now() and submitted<=now() group by ticker
), src as (
 select s.ticker,company_name as name,sector33_name sector,market_name market,market_cap cap,batch_id,universe_date,price_as_of,
 price_status,latest_valid_price price,financial_as_of,forecast_as_of,master_as_of,accounting_standard,
 fiscal_period_changed,turnaround,profit_to_loss,forecast_missing,
 forward_per as per,forecast_dividend_yield_pct as yield,forward_peg as peg1,forecast_sales_growth_yoy_pct growth,
 case when not fiscal_period_changed then operating_profit_yoy_acceleration_pp end op,
 case when not fiscal_period_changed then sales_yoy_acceleration_pp end sales,
 return_20d_pct raw20,m.*,case when span.n=21 and m.sessions=21 and m.last_close=latest_valid_price and price_as_of=d1
 and m.verified and m.base>0 and m.last_close>0 then round((m.last_close::numeric/(m.base*m.factor)-1)*100,5) end r20,
 c.keys,c.revision,c.capacity,c.shortage,c.overseas,c.reform,c.due,t.docs,t.strategy,t.payout,t.tender,h.changes,
 f.facts,f.next_check,k.orders, d0,d1
 from public.screener_metrics_current s cross join span
 left join lateral (
 select count(*) sessions,min(close) filter(where date=d0) as base,max(close) filter(where date=d1) last_close,
 max(turnover) filter(where date=d1) turnover,
 bool_and(close is not null and close>0 and adj_factor is not null and adj_factor>0 and
 (adj_factor=1 or (greatest(adj_factor,1/nullif(adj_factor,0)) between 2 and 20 and
 abs(greatest(adj_factor,1/nullif(adj_factor,0))-round(greatest(adj_factor,1/nullif(adj_factor,0))))<1e-10))) verified,
 coalesce(exp(sum(ln(nullif(adj_factor::numeric,0))) filter(where date>d0 and adj_factor>0)),1) factor
 from public.market_data md where md.ticker=s.ticker and date between d0 and d1 and date in (select date from dates)
 ) m on true left join catalysts c on c.ticker=s.ticker left join news t on t.ticker=s.ticker left join holdings h on h.ticker=s.ticker
 left join (select ticker,jsonb_agg(jsonb_build_object('metric',canonical_kpi_name,'value',normalized_value,'unit',unit_normalized,'date',filing_date,'period',period_label,'page',source_page,'id',filing_id) order by filing_date desc,id) orders from public.order_kpis where review_status in ('auto_accepted','accepted','approved') and filing_date<=current_date and created_at<=now() group by ticker) k on k.ticker=s.ticker
 left join lateral (select jsonb_agg(payload order by case_key) facts,min(review_on) next_check from
 (select distinct on(case_key) case_key,payload,review_on from public.discovery_facts where ticker=s.ticker and received<=now() order by case_key,received desc) ff) f on true
 where s.calculated_at<=now() and (p_tickers is null or s.ticker=any(p_tickers))
), signals as (
 select *,array_remove(array[
 case when op>=10 and sales>0 then '業績急変' end,
 case when op>=10 and sales>0 and r20<=10 and capacity then '複合条件' end,
 case when shortage then '供給不足' end,case when overseas then '海外先行' end,
 case when keys is not null then 'カタリスト' end,
 case when strategy or reform then '経営転換' end,
 case when payout then '還元予兆' end,
 case when tender or changes is not null then 'TOB・大口' end,
 case when abs(r20)>=20 then '株価・需給' end,
 case when yield>=5 and price_as_of=d1 then '高配当成長' end,
 case when peg1>0 and peg1<1 and not forecast_missing then '低PEG（単年）' end,
 case when profit_to_loss or turnaround then '損益転換' end
 ],null) || coalesce(array(select distinct x->>'axis' from jsonb_array_elements(facts) x order by 1),'{}') routes
 from src
), verdict as (
 select ticker, to_jsonb(s)-'ticker'-'routes' as body, array(select distinct tag from unnest(routes) tag order by 1) tags,
 case when '撤回'=any(routes) then '撤回' when '複合条件'=any(routes) then '優先調査'
 when facts is not null then '継続監視'
 when op>=10 and sales>0 and r20>10 then '見送り'
 when cardinality(routes)>0 then '手掛かり' else '未確認' end stage,
 case when r20 is null then '価格・営業日・調整係数を再確認'
 when abs(raw20-r20)>0.05 then '既存騰落率を隔離し、未調整終値と期間中の係数から再計算'
 else '価格照合済み' end audit
 from signals s
)
 select v.*,case when c.retired_at is null then c.fingerprint end prior,c.version_id old_id,o.tags old_tags,o.stage old_stage,
 coalesce(c.first_seen,now()) first_seen,md5(jsonb_build_array('cv1',v.body,v.tags,v.stage,v.audit)::text) fp,
 row_number() over(order by ('複合条件'=any(v.tags)) desc,(v.body->'facts'<>'null'::jsonb) desc,(v.body->>'op')::numeric desc nulls last,v.ticker) pos
 from verdict v left join public.discovery_current c using(ticker) left join public.discovery_versions o on o.id=c.version_id;
 get diagnostics n=row_count;
 if n=0 or (p_tickers is null and (
   (select count(distinct body->>'batch_id') from pg_temp.discovery_stage)<>1
   or exists(select from pg_temp.discovery_stage where body->>'batch_id' is null)
   or n is distinct from (select expected_row_count from public.screener_batches where batch_id::text=(select body->>'batch_id' from pg_temp.discovery_stage limit 1))
   or n<>(select count(*) from public.screener_metrics_current)
 )) then
 raise exception 'incomplete snapshot'; end if;
 if exists(select 1 from pg_temp.discovery_stage s join public.discovery_versions v on s.old_id=v.id where v.frozen>now() or v.body->>'universe_date'>s.body->>'universe_date') then raise exception 'older version'; end if;
 insert into public.discovery_versions(run_id,ticker,first_seen,version,fingerprint,tags,stage,audit,position,body,review_on)
 select rid,ticker,first_seen,'cv1',fp,tags,stage,audit,pos,body,
 least((body->>'due')::date,(body->>'next_check')::date,today+case when stage='優先調査' then 7 else 30 end)
 from pg_temp.discovery_stage where fp is distinct from prior;
 get diagnostics changes_n=row_count;
 insert into public.discovery_current(ticker,version_id,first_seen,fingerprint)
 select ticker,id,first_seen,fingerprint from public.discovery_versions where run_id=rid
 on conflict(ticker) do update set version_id=excluded.version_id,first_seen=excluded.first_seen,fingerprint=excluded.fingerprint,retired_at=null;
 if p_tickers is null then
 with removed as (
 update public.discovery_current c set retired_at=clock_timestamp()
 where c.retired_at is null and not exists (select from pg_temp.discovery_stage s where s.ticker=c.ticker)
 returning ticker,version_id,retired_at)
 insert into cv_discovery.retirements select * from removed;
 end if;
 insert into cv_discovery.queue as q(ticker,version_id,due,state,reason)
 select ticker,id,review_on,case when body->>'facts' is null then '未読' else '部分確認' end,
 case when body->>'docs' is null then '公式IR一覧との照合待ち' else '原資料の確認待ち' end
 from public.discovery_versions where run_id=rid
 on conflict(ticker) do update set version_id=excluded.version_id,due=least(q.due,excluded.due),state=excluded.state,
 reason=excluded.reason,attempts=case when q.state='完了' then 0 else q.attempts end where q.expires is null or q.expires<=now();
 if changes_n>0 then
 insert into cv_discovery.members select rid,s.ticker,c.version_id,pos from pg_temp.discovery_stage s join public.discovery_current c using(ticker);
 end if;
 -- Freeze only changes of thesis or outcome class, not every daily price refresh.
 insert into cv_discovery.events(version_id,visible,detected,ticker,stage)
 select v.id,case when cfg.live_at is not null then clock_timestamp() end,v.frozen,v.ticker,v.stage
 from public.discovery_versions v join pg_temp.discovery_stage s using(ticker)
 left join public.discovery_versions o on o.id=s.old_id
 where v.run_id=rid and (v.stage is distinct from s.old_stage or v.tags is distinct from s.old_tags
 or v.body->'facts' is distinct from o.body->'facts');
 insert into public.discovery_notes(day,ticker,version_id,kind)
 select today,v.ticker,v.id,'新規' from public.discovery_versions v join pg_temp.discovery_stage s using(ticker)
 where v.run_id=rid and v.stage='優先調査' and s.old_stage is distinct from v.stage
 and not exists(select from public.discovery_notes z where z.day=today and z.kind='新規' and z.ticker=v.ticker)
 order by v.position limit (select greatest(0,3-count(*)) from public.discovery_notes where day=today and kind='新規') on conflict do nothing;
 get diagnostics note_n=row_count;
 insert into public.discovery_notes(day,ticker,version_id,kind)
 select today,v.ticker,v.id,'撤回' from public.discovery_versions v join pg_temp.discovery_stage s using(ticker)
 where v.run_id=rid and v.stage='撤回' and s.old_stage is distinct from v.stage on conflict do nothing;
 get diagnostics delta_n=row_count;
 select jsonb_build_object('total',n,'changed',changes_n,'notes',note_n+delta_n,
 'batch',max(body->>'universe_date'),'price',max(body->>'d1'),'financial',max(body->>'financial_as_of'),
 'valid',count(body->>'r20'),'isolated',count(*) filter(where audit like '既存%'),
 'op',count(body->>'op'),'sales',count(body->>'sales'),'per',count(body->>'per'),
 'opPass',count(*) filter(where (body->>'op')::numeric>=10),'salesPass',count(*) filter(where (body->>'sales')::numeric>0),
 'pricePass',count(*) filter(where (body->>'r20')::numeric<=10),'capacity',count(*) filter(where (body->>'capacity')::boolean),
 'priority',count(*) filter(where stage='優先調査'),'partial',count(body->>'facts'),'docs',count(body->>'docs'),
 'waiting',(select count(*) from cv_discovery.queue q join public.discovery_current c using(ticker) where c.retired_at is null and q.state<>'完了'),
 'due',(select count(*) from public.discovery_feed where review_on<today),
 'excluded',(select count(*) from catalyst_research.v2_work where not listed),
 'masterDiff',(select count(*) from (select ticker from catalyst_research.v2_work where listed) m full join public.screener_metrics_current s using(ticker) where s.ticker is null or m.ticker is null))
 into summary from pg_temp.discovery_stage;
 end if;
 perform cv_discovery.evaluate();
 update public.discovery_runs set finished=clock_timestamp(),state='ok',stats=coalesce(summary,'{}'),
 next_at=case when cfg.scheduled then date_trunc('hour',now())+interval '1 hour 17 minutes' end where id=rid;
 update cv_discovery.control set failures=0,next_try=null;
 exception when others then
 update cv_discovery.control set failures=failures+1,next_try=now()+interval '15 minutes'*power(2,failures);
 update public.discovery_runs set finished=clock_timestamp(),state='failed',reason=sqlstate||' '||left(sqlerrm,160) where id=rid;
 end;
 return rid;
end $fn$;

create or replace function cv_discovery.catalogue(reconcile boolean default false) returns int
language plpgsql set search_path='' set timezone='UTC' as $$
declare added int; horizon timestamptz;
begin
 select case when reconcile or last_check is null then now()-interval '3 years' else greatest(now()-interval '3 years', last_check-interval '2 days') end
 into horizon from cv_discovery.control;
 insert into cv_discovery.documents(ticker,document_id,revision,title,url,published,detected,kind)
 select t.ticker,t.id::text,md5(jsonb_build_array(t.headline,t.source_title,t.pdf_url,t.source_url,t.disclosed_at,t.event_type,t.schema_version)::text),
 left(coalesce(t.headline,t.source_title,t.display_title),160),coalesce(t.pdf_url,t.source_url),t.disclosed_at,t.detected_at,t.event_type
 from public.viewer_tdnet_events t join public.discovery_current c using(ticker)
 where c.retired_at is null and t.status='active' and t.archived_at is null and t.detected_at between horizon and now()
 and (t.disclosed_at is null or t.disclosed_at<=now())
 order by t.detected_at desc,t.id limit 40001
 on conflict do nothing;
 get diagnostics added=row_count;
 if added>40000 then raise exception 'document intake cap'; end if;
 insert into cv_discovery.observations(version_id,quarter_count,due)
 select e.version_id,q,((e.detected at time zone 'Asia/Tokyo')::date+make_interval(months=>3*q))::date
 from cv_discovery.events e join public.discovery_versions v on v.id=e.version_id
 cross join unnest(array[2,4,8]) q where v.tags && array['経営転換','還元予兆'] and e.visible is not null
 on conflict do nothing;
 return added;
end $$;

create or replace function cv_discovery.account(max_days int default 5) returns int language plpgsql set search_path='' as $$
declare start_day date; prev date; d date; open_p numeric; cost numeric; candidate record; count_held int; free numeric; equity numeric;
 tranche numeric; total numeric; sells numeric; before_nav numeric; missed_orders jsonb; first_open numeric; done int:=0;
begin
 select min((visible at time zone 'Asia/Tokyo')::date) into start_day from cv_discovery.events;
 select day,cash,nav into prev,free,equity from public.discovery_nav order by day desc limit 1;
 prev:=coalesce(prev,start_day);free:=coalesce(free,100);equity:=coalesce(equity,100);
 select i.open into first_open from public.margin_index_daily i where i.code='TOPIX' and i.date=(select min(date) from public.margin_trading_day where date>start_day);
 for d in select date from public.margin_trading_day where date>prev and date<=(select max(date) from public.market_data)
 order by date limit least(greatest(max_days,0),10) loop
 if exists(select from cv_discovery.holdings h left join public.market_data m on m.ticker=h.ticker and m.date=d
 where h.closed_on is null and (m.close is null or m.close<=0 or m.adj_factor is null or m.adj_factor<=0)) then exit; end if;
 before_nav:=equity;tranche:=equity*0.05;total:=0;missed_orders:='[]';
 update cv_discovery.holdings h set qty=h.qty/m.adj_factor,age=h.age+1 from public.market_data m
 where m.date=d and m.ticker=h.ticker and h.closed_on is null;
 select count(*) into count_held from cv_discovery.holdings where closed_on is null;
 for candidate in select e.version_id,e.ticker,m.open,m.volume, v.position from cv_discovery.events e
 join public.discovery_versions v on e.version_id=v.id left join public.market_data m on m.ticker=e.ticker and m.date=d
 where e.stage='優先調査' and (e.visible at time zone 'Asia/Tokyo')::date>=prev and (e.visible at time zone 'Asia/Tokyo')::date<d
 and not exists (select from cv_discovery.events newer where newer.ticker=e.ticker and newer.visible>e.visible and (newer.visible at time zone 'Asia/Tokyo')::date<d)
 order by v.position,e.ticker,e.version_id desc limit 500 loop
 open_p:=candidate.open;
 if count_held>=20 or free<tranche or coalesce(open_p,0)<=0 or coalesce(candidate.volume,0)<=0
 or exists(select from cv_discovery.holdings where ticker=candidate.ticker and closed_on is null) then
 missed_orders:=missed_orders||jsonb_build_array(jsonb_build_object('ticker',candidate.ticker,'reason',
 case when exists(select from cv_discovery.holdings where ticker=candidate.ticker and closed_on is null) then '重複'
 when count_held>=20 then '上限' when free<tranche then '余力不足' else '未約定' end));
 continue; end if;
 insert into cv_discovery.holdings as h(ticker,qty,start_day,age) values(candidate.ticker,tranche/(1.001*open_p),d,1)
 on conflict(ticker) do update set qty=excluded.qty,start_day=excluded.start_day,age=excluded.age,closed_on=null
 where h.closed_on is not null;
 if not found then raise exception 'duplicate holding'; end if;
 insert into cv_discovery.fills values(candidate.version_id,d,candidate.ticker,'仮想',tranche,open_p);
 free:=free-tranche;count_held:=count_held+1;total:=total+tranche;
 end loop;
 with closed as (
 update cv_discovery.holdings h set closed_on=d from public.market_data m
 where m.ticker=h.ticker and m.date=d and h.closed_on is null and h.age>=120 and m.close>0 and m.volume>0
 returning h.ticker,h.start_day,h.closed_on,h.qty,h.age,m.close
 ), sold as (insert into cv_discovery.exits select * from closed returning qty*price amount)
 select coalesce(sum(amount),0) into sells from sold;
 free:=free+sells*0.999;
 select free+coalesce(sum(h.qty*m.close),0),count(*) into equity,count_held from cv_discovery.holdings h join public.market_data m on h.ticker=m.ticker and m.date=d where h.closed_on is null;
 insert into public.discovery_nav values(d,free,equity,count_held,equity/greatest(100,equity,(select max(nav) from public.discovery_nav))-1,
 (total+sells)/nullif(before_nav,0),missed_orders,(select 100*i.close/nullif(first_open,0) from public.margin_index_daily i where i.code='TOPIX' and i.date=d));
 prev:=d;done:=done+1;
 end loop;
 return done;
end $$;

commit;
