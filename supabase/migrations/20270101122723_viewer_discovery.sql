-- Additive. No writes or triggers on existing relations.
create schema cv_discovery;
revoke all on schema cv_discovery from public, anon, authenticated;
create table public.discovery_runs(
 id uuid primary key default gen_random_uuid(), started timestamptz not null default now(), finished timestamptz,
 mode text not null, state text not null, stats jsonb not null default '{}', reason text, next_at timestamptz
);
create table public.discovery_facts(
 ticker text not null check(ticker ~ '^[A-Z0-9]{4}$'), case_key text not null check(length(case_key) between 1 and 64),
 received timestamptz not null default clock_timestamp(), review_on date not null,
 payload jsonb not null check(jsonb_typeof(payload)='object' and payload ?& array['axis','change','risk','next','sources','level','path']
 and jsonb_array_length(payload->'sources')>0), primary key(ticker,case_key,received)
);
create table public.discovery_versions(
 id bigint generated always as identity primary key, run_id uuid not null references public.discovery_runs,
 ticker text not null, first_seen timestamptz not null, frozen timestamptz not null default now(),
 version text not null, fingerprint text not null, tags text[] not null, stage text not null,
 audit text not null, position int not null, body jsonb not null, review_on date not null,
 unique(run_id,ticker)
);
create index discovery_history on public.discovery_versions(ticker,id desc);
create table public.discovery_current(ticker text primary key, version_id bigint not null references public.discovery_versions, first_seen timestamptz not null, fingerprint text not null);
create table public.discovery_notes(
 id bigint generated always as identity primary key,day date not null,ticker text not null,
 version_id bigint not null references public.discovery_versions,kind text not null, unique(day,ticker,kind)
);
create table public.discovery_reads(
 user_id uuid not null default auth.uid() references auth.users on delete cascade,
 note_id bigint not null references public.discovery_notes, seen timestamptz not null default now(),
 primary key(user_id,note_id)
);
create table public.discovery_results(
 version_id bigint not null references public.discovery_versions, origin text not null, lag int not null, horizon int not null,
 entry_day date not null, end_day date not null, net_pct numeric, benchmark_pct numeric, issue text,
 primary key(version_id,origin,lag,horizon)
);
create table cv_discovery.control(
 singleton bool primary key default true check(singleton),enabled bool default true,
 live_at timestamptz, failures int default 0,next_try timestamptz, scheduled bool default false
);
insert into cv_discovery.control(singleton) values(true);
create table cv_discovery.queue(
 ticker text primary key,version_id bigint not null,queued timestamptz default now(),due date not null,
 state text default '未読', lease uuid,expires timestamptz,attempts int default 0,available timestamptz default now(),
 reason text,remaining jsonb
);
create table cv_discovery.members(run_id uuid not null,ticker text not null,version_id bigint not null,position int not null,primary key(run_id,ticker));
create table cv_discovery.events(version_id bigint primary key,visible timestamptz,detected timestamptz, ticker text,stage text);
do $$
declare t text;
begin
 foreach t in array array['runs','facts','versions','current','notes','reads','results'] loop
 execute format('alter table public.discovery_%s enable row level security',t);
 execute format('revoke all on public.discovery_%s from public,anon,authenticated,service_role',t);
 if t <> 'facts' then
 execute format('grant select on public.discovery_%s to authenticated,service_role',t);
 execute format('create policy discovery_allow on public.discovery_%s for select to authenticated using ((select tse33_delivery.can_read()) %s)',t,
 case when t='reads' then 'and user_id=(select auth.uid())' else '' end);
 end if;
 end loop;
end $$;
grant insert(note_id) on public.discovery_reads to authenticated;
create policy discovery_read_own on public.discovery_reads for insert to authenticated with check
 ((select tse33_delivery.can_read()) and user_id=(select auth.uid()));
create view public.discovery_feed with(security_invoker=true) as
 select v.* from public.discovery_current c join public.discovery_versions v on c.version_id=v.id;
revoke all on public.discovery_feed from public,anon,authenticated,service_role;
grant select on public.discovery_feed to authenticated,service_role;

-- Only a trusted reader can claim. This preflight does not substitute for a fresh host quota check.
create function cv_discovery.claim(remaining_pct numeric, resets timestamptz, unit_ceiling numeric)
returns cv_discovery.queue language plpgsql set search_path='' as $$
declare item cv_discovery.queue;
begin
 if not coalesce(remaining_pct<=100 and unit_ceiling>0 and remaining_pct-unit_ceiling>10 and resets>now(),false)
 or not (select enabled from cv_discovery.control) then return null; end if;
 update cv_discovery.queue set state='隔離',reason='再試行上限' where attempts>=4 and expires<=now() and state='作業中';
 with take as (
 select q.ticker,c.version_id from cv_discovery.queue q join public.discovery_current c using(ticker)
 join public.discovery_versions v on v.id=c.version_id
 where q.attempts<4 and q.state not in ('完了','隔離') and (q.expires is null or q.expires<=now()) and q.available<=now()
 order by (extract(epoch from now()-q.queued)/86400+
 case when q.due<=current_date then 10 when v.stage='優先調査' then 6 when cardinality(v.tags)=0 then 3 else 0 end) desc,
 q.queued,q.ticker limit 1 for update of q skip locked)
 update cv_discovery.queue q set lease=gen_random_uuid(),expires=now()+interval '20 minutes',available=now()+interval '20 minutes'+interval '2 minutes'*power(2,q.attempts),
 attempts=q.attempts+1,version_id=take.version_id,state='作業中' from take where q.ticker=take.ticker returning q.* into item;
 return item;
end $$;
create function cv_discovery.finish(key uuid,unread jsonb,detail text) returns text language sql set search_path='' as $$
 update cv_discovery.queue q set state=case when unread='[]' then '完了' when attempts>=4 then '隔離' else '部分確認' end,
 reason=detail,remaining=unread,lease=null,expires=null
 from public.discovery_current c where q.ticker=c.ticker and q.version_id=c.version_id and lease=key and expires>now()
 returning q.state
$$;

create function cv_discovery.evaluate() returns void language sql set search_path='' as $$
 with calendar as (
 select date,row_number() over(order by date) i from public.margin_trading_day
 where date <= (select max(date) from public.market_data)
 ), origins as (
 select e.version_id,e.ticker,t.origin,(t.day at time zone 'Asia/Tokyo')::date start_date
 from cv_discovery.events e cross join lateral(values('公開',e.visible),('検出',e.detected)) t(origin,day)
 where t.day is not null
 ), slots as (
 select distinct start_date,(select min(i) from calendar where date>o.start_date) first_i from origins o
 ), windows as (
 select o.*,a.date a,b.date b,h,d from origins o join slots using(start_date)
 cross join unnest(array[5,20,60,120,250]) h cross join unnest(array[0,1]) d
 join calendar a on true join calendar b on b.i=a.i+h-1
 where a.i=first_i+d and not exists(select 1 from public.discovery_results r where r.version_id=o.version_id and r.origin=o.origin and r.horizon=h and r.lag=d)
 )
 insert into public.discovery_results
 select w.version_id,w.origin,w.d,w.h,w.a,w.b,
 case when p.ok and p.entry>0 and p.exit>0 and p.sessions=w.h then round((p.exit/(p.entry*p.factor)-1)*100-0.20,5) end,
 case when i.open>0 and j.close>0 then round((j.close/i.open-1)*100,5) end,
 case when not coalesce(p.ok and p.entry>0 and p.exit>0 and p.sessions=w.h,false) then '売買停止・価格・権利の照合待ち'
 when i.open is null or j.close is null then 'TOPIX不足' end
 from windows w left join lateral (
 select max(open::numeric) filter(where date=w.a) entry,max(close::numeric) filter(where date=w.b) exit,count(*) sessions,
 bool_and(adj_factor is not null and adj_factor>0 and volume>0 and close>0) ok,
 coalesce(exp(sum(ln(adj_factor::numeric)) filter(where date>w.a and adj_factor>0)),1) factor
 from public.market_data where ticker=w.ticker and date between w.a and w.b
 ) p on true left join public.margin_index_daily i on i.code='TOPIX' and i.date=w.a
 left join public.margin_index_daily j on j.code='TOPIX' and j.date=w.b
 on conflict do nothing
$$;
create function cv_discovery.run(p_mode text default 'delta',p_tickers text[] default null) returns uuid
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
 select v.*,c.fingerprint prior,c.version_id old_id,o.tags old_tags,o.stage old_stage,
 coalesce(c.first_seen,now()) first_seen,md5(jsonb_build_array('cv1',v.body,v.tags,v.stage,v.audit)::text) fp,
 row_number() over(order by ('複合条件'=any(v.tags)) desc,(v.body->'facts'<>'null'::jsonb) desc,(v.body->>'op')::numeric desc nulls last,v.ticker) pos
 from verdict v left join public.discovery_current c using(ticker) left join public.discovery_versions o on o.id=c.version_id;
 get diagnostics n=row_count;
 if n=0 or (p_tickers is null and n<>(select expected_row_count from public.screener_batches where batch_id::text=(select body->>'batch_id' from pg_temp.discovery_stage limit 1))) then
 raise exception 'incomplete snapshot'; end if;
 if exists(select 1 from pg_temp.discovery_stage s join public.discovery_versions v on s.old_id=v.id where v.frozen>now() or v.body->>'universe_date'>s.body->>'universe_date') then raise exception 'older version'; end if;
 insert into public.discovery_versions(run_id,ticker,first_seen,version,fingerprint,tags,stage,audit,position,body,review_on)
 select rid,ticker,first_seen,'cv1',fp,tags,stage,audit,pos,body,
 least((body->>'due')::date,(body->>'next_check')::date,today+case when stage='優先調査' then 7 else 30 end)
 from pg_temp.discovery_stage where fp is distinct from prior;
 get diagnostics changes_n=row_count;
 insert into public.discovery_current
 select ticker,id,first_seen,fingerprint from public.discovery_versions where run_id=rid
 on conflict(ticker) do update set version_id=excluded.version_id,first_seen=excluded.first_seen,fingerprint=excluded.fingerprint;
 if p_tickers is null then
 delete from public.discovery_current c where not exists (select from pg_temp.discovery_stage s where s.ticker=c.ticker);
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
 'waiting',(select count(*) from cv_discovery.queue q join public.discovery_current c using(ticker) where q.state<>'完了'),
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
revoke all on all functions in schema cv_discovery from public,anon,authenticated;
