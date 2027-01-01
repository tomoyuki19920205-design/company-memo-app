-- Bounded, independent Company Viewer worker. Installation does not start it.
alter table cv_discovery.control add column minute_utc integer check(minute_utc between 0 and 59),
 add column last_input text, add column last_day date, add column last_check timestamptz;
-- Keep source references and the reader's position private, including superseded documents.
create table cv_discovery.documents(
 ticker text not null, document_id text not null, revision text not null, title text,
 url text, published timestamptz, detected timestamptz, captured timestamptz not null default now(),
 kind text, state text default '未読', coverage jsonb, primary key(ticker,document_id,revision)
);
create index discovery_unread on cv_discovery.documents(state,ticker);
create table cv_discovery.observations(
 version_id bigint references public.discovery_versions, quarter_count int check(quarter_count in(2,4,8)),
 due date not null, action text, kpi text, earnings text, payout text, checked timestamptz, evidence jsonb,
 primary key(version_id,quarter_count)
);

alter table cv_discovery.documents add column attempts int not null default 0,
 add column available timestamptz default now(), add column lease uuid,add column expires timestamptz,
 add column digest text,add column last_checked timestamptz, add column issue text;
create index discovery_docs_source on cv_discovery.documents(ticker,url,detected desc);
create table public.discovery_runtime(
 singleton boolean primary key default true check(singleton), checked timestamptz, succeeded timestamptz,
 scheduled boolean default false, next_at timestamptz, state text, reason text,
 last_id uuid, stats jsonb not null default '{}'
);
insert into public.discovery_runtime(state) values('未登録');
create table public.discovery_research(
 ticker text primary key, captured timestamptz not null default now(), profile jsonb not null,
 evidence jsonb not null default '[]', coverage jsonb not null default '{}', reviewed timestamptz
);
create table cv_discovery.profile_history(
 ticker text, captured timestamptz, inputs jsonb not null,primary key(ticker,captured)
);
create table public.discovery_nav(
 day date primary key, cash numeric, nav numeric, positions int, drawdown numeric, turnover numeric,
 missed jsonb, benchmark numeric
);
do $$ declare t text; begin
 foreach t in array array['runtime','research','nav'] loop
 execute format('alter table public.discovery_%s enable row level security',t);
 execute format('revoke all on public.discovery_%s from public,anon,authenticated,service_role',t);
 execute format('grant select on public.discovery_%s to authenticated,service_role',t);
 execute format('create policy viewer_only on public.discovery_%s for select to authenticated using ((select tse33_delivery.can_read()))',t);
 end loop;
end $$;

-- Calendar quarters are coverage slots, never a claim that an issuer has published a document.
create function cv_discovery.catalogue(reconcile boolean default false) returns int
language plpgsql set search_path='' set timezone='UTC' as $$
declare added int; horizon timestamptz;
begin
 select case when reconcile or last_check is null then now()-interval '3 years' else greatest(now()-interval '3 years', last_check-interval '2 days') end
 into horizon from cv_discovery.control;
 insert into cv_discovery.documents(ticker,document_id,revision,title,url,published,detected,kind)
 select t.ticker,t.id::text,md5(jsonb_build_array(t.headline,t.source_title,t.pdf_url,t.source_url,t.disclosed_at,t.event_type,t.schema_version)::text),
 left(coalesce(t.headline,t.source_title,t.display_title),160),coalesce(t.pdf_url,t.source_url),t.disclosed_at,t.detected_at,t.event_type
 from public.viewer_tdnet_events t join public.discovery_current c using(ticker)
 where t.status='active' and t.archived_at is null and t.detected_at between horizon and now()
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

-- Reuse the Viewer's canonical priority. A small ticker batch keeps window functions local.
create function cv_discovery.profiles(batch text[]) returns int
language plpgsql set search_path='' set timezone='UTC' as $$
declare n int;
begin
 if cardinality(batch)>400 or batch is null then raise exception 'profile cap'; end if;
 with segments as (
 select ticker,period,quarter,segment_name,segment_key,sales,profit,profit_basis,source,accounting_scope,currency,
 dense_rank() over(partition by ticker order by period desc,quarter desc) r
 from public.api_latest_segments where ticker=any(batch)
 and period>=(current_date-interval '4 years')::date::text
 and source not in ('manual','override','excel_legacy')
 ), seg as (
 select ticker,jsonb_agg(jsonb_build_object('period',period,'quarter',quarter,'name',segment_name,'key',segment_key,'sales',sales,
 'profit',profit,'basis',profit_basis,'source',source,'scope',accounting_scope,'currency',currency,'seq',r)
 order by r,profit desc nulls last,segment_key,segment_name) parts from segments where r<=2 group by ticker
 ), annual as (
 select ticker,jsonb_agg(jsonb_build_object('period',period,'sales',sales,'op',operating_profit,'net',net_income,'source',source) order by period desc) history
 from public.api_latest_financials_canonical where ticker=any(batch) and quarter='FY' and period between (current_date-interval '7 years')::date::text and current_date::text
 and source not in ('manual','override','excel_legacy') group by ticker
 ), mdates as (select date,published_date from public.margin_daily where published_date<=current_date and fetched_at<=now() order by date desc limit 2),
 credit as (
 select left(code,4) ticker,jsonb_agg(jsonb_build_object('date',m.date,'published',d.published_date,'shares',m.long_volume,'yen',m.long_value_yen) order by m.date desc) points
 from public.margin_security_daily m join mdates d using(date) where left(code,4)=any(batch) and code=left(code,4)||'0' group by left(code,4)
 ), data as (
 select v.ticker,jsonb_build_object('segments',s.parts,'history',a.history,'credit',c.points,
 'orders',o.orders,'perShare',ps.data,'classified',v.body->>'sector') profile
 from public.discovery_feed v left join seg s using(ticker) left join annual a using(ticker) left join credit c using(ticker)
 left join lateral (select jsonb_agg(to_jsonb(x) order by x.period desc,x.doc_id,x.segment_name) orders from
 (select doc_id,period,segment_name,orders_received,order_backlog,source_unit from public.edinet_order_data
 where ticker=v.ticker and created_at<=now() and (orders_received is not null or order_backlog is not null)
 order by period desc,doc_id,segment_name limit 6) x) o on true
 left join lateral (select jsonb_build_object('period',period,'date',disclosed_date,'eps',forecast_eps,'dividend',forecast_dividend_annual,
 'shares',shares_outstanding,'treasury',treasury_stock,'bps',bps,'source',source) data from public.per_share_data
 where ticker=v.ticker and disclosed_date<=current_date::text and source not in ('manual','override','excel_legacy')
 order by disclosed_date desc nulls last,updated_at desc,id desc limit 1) ps on true
 where v.ticker=any(batch)
 ), written as (
 insert into public.discovery_research as r(ticker,profile) select ticker,profile from data
 on conflict(ticker) do update set profile=excluded.profile,captured=now() where r.profile is distinct from excluded.profile
 returning ticker,captured,profile)
 insert into cv_discovery.profile_history select ticker,captured,profile from written;
 get diagnostics n=row_count;
 return n;
end $$;
create table cv_discovery.holdings(ticker text primary key, qty numeric, start_day date, age int);
create table cv_discovery.fills(version_id bigint primary key,day date, ticker text,action text,budget numeric,price numeric);
-- Price-only NAV, including split-adjusted units, paired with price TOPIX. Never posts an order.
create function cv_discovery.account(max_days int default 5) returns int language plpgsql set search_path='' as $$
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
 where m.close is null or m.close<=0 or m.adj_factor is null or m.adj_factor<=0) then exit; end if;
 before_nav:=equity;tranche:=equity*0.05;total:=0;missed_orders:='[]';
 update cv_discovery.holdings h set qty=h.qty/m.adj_factor,age=h.age+1 from public.market_data m
 where m.date=d and m.ticker=h.ticker;
 select count(*) into count_held from cv_discovery.holdings;
 for candidate in select e.version_id,e.ticker,m.open,m.volume, v.position from cv_discovery.events e
 join public.discovery_versions v on e.version_id=v.id left join public.market_data m on m.ticker=e.ticker and m.date=d
 where e.stage='優先調査' and (e.visible at time zone 'Asia/Tokyo')::date>=prev and (e.visible at time zone 'Asia/Tokyo')::date<d
 and not exists (select from cv_discovery.events newer where newer.ticker=e.ticker and newer.visible>e.visible and (newer.visible at time zone 'Asia/Tokyo')::date<d)
 order by v.position,e.ticker,e.version_id desc limit 500 loop
 open_p:=candidate.open;
 if count_held>=20 or free<tranche or coalesce(open_p,0)<=0 or coalesce(candidate.volume,0)<=0
 or exists(select from cv_discovery.holdings where ticker=candidate.ticker) then
 missed_orders:=missed_orders||jsonb_build_array(jsonb_build_object('ticker',candidate.ticker,'reason',
 case when exists(select from cv_discovery.holdings where ticker=candidate.ticker) then '重複'
 when count_held>=20 then '上限' when free<tranche then '余力不足' else '未約定' end));
 continue; end if;
 insert into cv_discovery.holdings values(candidate.ticker,tranche/(1.001*open_p),d,1);
 insert into cv_discovery.fills values(candidate.version_id,d,candidate.ticker,'仮想',tranche,open_p);
 free:=free-tranche;count_held:=count_held+1;total:=total+tranche;
 end loop;
 with sold as (delete from cv_discovery.holdings h using public.market_data m where m.ticker=h.ticker and m.date=d
 and age>=120 and m.close>0 and m.volume>0 returning h.qty*m.close amount)
 select coalesce(sum(amount),0) into sells from sold;
 free:=free+sells*0.999;
 select free+coalesce(sum(h.qty*m.close),0),count(*) into equity,count_held from cv_discovery.holdings h join public.market_data m on h.ticker=m.ticker and m.date=d;
 insert into public.discovery_nav values(d,free,equity,count_held,equity/greatest(100,equity,(select max(nav) from public.discovery_nav))-1,
 (total+sells)/nullif(before_nav,0),missed_orders,(select 100*i.close/nullif(first_open,0) from public.margin_index_daily i where i.code='TOPIX' and i.date=d));
 prev:=d;done:=done+1;
 end loop;
 return done;
end $$;
-- Prepare a fair rotation even when every snapshot has the same business data.
create table cv_discovery.rotation(ticker text primary key, touched timestamptz);
create function cv_discovery.rotate_profiles(max_symbols int default 80) returns int language plpgsql set search_path='' as $$
declare batch text[]; n int;
begin
 select array_agg(ticker) into batch from (
 select v.ticker from public.discovery_feed v left join cv_discovery.rotation r using(ticker)
 where r.touched is null or r.touched<now()-interval '24 hours'
 order by r.touched nulls first,case when v.stage='優先調査' then 0 when v.review_on<=current_date then 1 else 2 end,v.ticker
 limit least(greatest(max_symbols,0),400)) todo;
 if batch is null then return 0;end if;
 n:=cv_discovery.profiles(batch);
 insert into cv_discovery.rotation select unnest(batch),now() on conflict(ticker) do update set touched=excluded.touched;
 return n;
end $$;

-- Replaced only after the Viewer-side reader is deployed and verified.
create function cv_discovery.dispatch() returns int language sql set search_path='' as $$select 0$$;
create function cv_discovery.pulse(scheduled_call boolean default false) returns text
language plpgsql set search_path='' set timezone='UTC' as $$
declare cfg cv_discovery.control; signature text; day_jst date:=(now() at time zone 'Asia/Tokyo')::date;
 previous jsonb; next_run timestamptz; rid uuid; changes int:=0; added int:=0; analysed int:=0; nav_days int; fetches int:=0; summary jsonb; cause text;
begin
 if not pg_try_advisory_xact_lock(712845019) then return 'busy';end if;
 select * into cfg from cv_discovery.control where singleton;
 if not cfg.enabled or cfg.failures>=4 or (scheduled_call and not cfg.scheduled) then return 'disabled'; end if;
 if cfg.next_try>now() then return 'backoff';end if;
 if scheduled_call and cfg.last_check>now()-interval '45 minutes' and cfg.last_input is not null
 and exists(select from public.discovery_runtime where scheduled and succeeded>now()-interval '45 minutes') then return 'rate limited';end if;
 if cfg.scheduled then
 next_run:=date_trunc('hour',now())+make_interval(mins=>cfg.minute_utc);
 if next_run<=now() then next_run:=next_run+interval '1 hour';end if;
 end if;
 begin
 if (select count(*) from public.screener_metrics_current) not between 1 and 5000 then raise exception 'universe cap';end if;
 select md5(jsonb_build_array(day_jst,(select max(batch_id::text) from public.screener_metrics_current),
 (select max(detected_at) from public.tdnet_events),(select max(detected) from public.edinet_events where visible),
 (select max(received) from public.discovery_facts),(select max(date) from public.market_data),
 (select md5(string_agg(md5(to_jsonb(c)::text),'' order by ticker,event_key)) from public.company_catalysts c where not archived))::text) into signature;
 if cfg.last_input is distinct from signature then
 rid:=cv_discovery.run(case when scheduled_call then 'scheduled' else 'delta' end);
 select stats,reason into previous,cause from public.discovery_runs where id=rid;
 if rid is null or cause is not null then raise exception 'snapshot %',coalesce(cause,'locked');end if;
 changes:=(previous->>'changed')::int;
 perform cv_discovery.capture_basis();
 added:=cv_discovery.catalogue(cfg.last_day is distinct from day_jst);
 if scheduled_call and added>1500 then raise exception 'reconcile manually'; end if;
 update cv_discovery.queue set state='要確認',available=now(),attempts=0 where state='完了' and due<=day_jst;
 else
 select stats into previous from public.discovery_runs where state='ok' and stats?'total' order by started desc limit 1;
 end if;
 analysed:=cv_discovery.rotate_profiles(100);
 nav_days:=cv_discovery.account();
 fetches:=cv_discovery.dispatch();
 summary:=jsonb_build_object('changed',changes,'newDocuments',added,'profileChanges',analysed,'navDays',nav_days,'issued',fetches,
 'profiles',(select count(*) from public.discovery_research),'documents',(select count(*) from cv_discovery.documents),
 'unread',(select count(*) from cv_discovery.documents where state='未読'),'analysed',(select count(*) from cv_discovery.documents where digest is not null),
 'quarantined',(select count(*) from cv_discovery.documents where attempts>=3 and issue is not null),
 'followups',(select count(*) from cv_discovery.observations where checked is null),
 'toReview',(select count(*) from cv_discovery.observations where checked is null and due<=day_jst));
 if scheduled_call and rid is null then
 insert into public.discovery_runs(mode,state,finished,stats,next_at) values('scheduled','ok',clock_timestamp(),previous||jsonb_build_object('changed',0,'notes',0),next_run) returning id into rid;
 end if;
 update public.discovery_runs set stats=stats||summary,finished=clock_timestamp(),next_at=next_run where id=rid;
 update cv_discovery.control set last_check=clock_timestamp(),last_input=signature,last_day=day_jst,failures=0,next_try=null;
 update public.discovery_runtime set checked=clock_timestamp(),state='ok',reason=null,next_at=next_run,scheduled=cfg.scheduled,
 succeeded=case when scheduled_call then clock_timestamp() else succeeded end,last_id=coalesce(rid,last_id),stats=summary;
 return 'ok';
 exception when query_canceled or others then
 cause:=sqlstate||' '||left(sqlerrm,140);
 update cv_discovery.control set failures=failures+1,next_try=now()+interval '15 minutes'*power(2,failures),enabled=(failures+1<4);
 update public.discovery_runtime set state=case when cfg.failures>=3 then '停止' else 'failed' end,reason=cause,
 checked=clock_timestamp(),next_at=case when cfg.failures<3 then next_run end;
 insert into public.discovery_runs(mode,state,finished,reason) values(case when scheduled_call then 'scheduled' else 'delta' end,'failed',clock_timestamp(),cause);
 return cause;
 end;
end $$;
revoke all on all functions in schema cv_discovery from public,anon,authenticated;
