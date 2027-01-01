-- Historical draft only. Do not install alongside the runtime_v2 and discovery_reader migrations.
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
create function cv_discovery.tick() returns uuid language plpgsql set search_path='' set timezone='UTC' as $$
declare rid uuid; added int; next_tick timestamptz; previous timestamptz;
begin
 if not pg_try_advisory_xact_lock(712845019) then return null; end if;
 select max(started) into previous from public.discovery_runs where mode='scheduled' and state='ok';
 rid:=cv_discovery.run('scheduled');
 if rid is null or not exists(select from public.discovery_runs where id=rid and state='ok') then return rid; end if;
 begin
 insert into cv_discovery.documents(ticker,document_id,revision,title,url,published,detected,kind)
 select t.ticker,t.id::text,md5(jsonb_build_array(t.headline,t.source_title,t.pdf_url,t.source_url,t.disclosed_at,t.event_type,t.schema_version)::text),
 left(coalesce(t.headline,t.source_title,t.display_title),160),coalesce(t.pdf_url,t.source_url),t.disclosed_at,t.detected_at,t.event_type
 from public.viewer_tdnet_events t join public.discovery_current c using(ticker)
 where t.status='active' and t.archived_at is null and t.detected_at<=now() and (t.disclosed_at is null or t.disclosed_at<=now())
 and t.detected_at>=case when previous is null or date_trunc('day',previous+interval '9 hours')<>date_trunc('day',now()+interval '9 hours')
 then now()-interval '3 years' else previous-interval '1 day' end
 on conflict do nothing;
 get diagnostics added=row_count;
 insert into cv_discovery.observations(version_id,quarter_count,due)
 select e.version_id,q,((e.detected at time zone 'Asia/Tokyo')::date+make_interval(months=>3*q))::date
 from cv_discovery.events e join public.discovery_versions v on v.id=e.version_id
 cross join unnest(array[2,4,8]) q where v.tags && array['経営転換','還元予兆']
 on conflict do nothing;
 update cv_discovery.queue set state='要確認',available=now(),attempts=0
 where state='完了' and due<=(now() at time zone 'Asia/Tokyo')::date;
 next_tick:=date_trunc('hour',now())+interval '17 minutes';
 if next_tick<=now() then next_tick:=next_tick+interval '30 minutes'; end if;
 if next_tick<=now() then next_tick:=next_tick+interval '30 minutes'; end if;
 update public.discovery_runs set finished=clock_timestamp(),next_at=next_tick,
 stats=stats||jsonb_build_object('newDocuments',added,'unread',(select count(*) from cv_discovery.documents where state='未読'),
 'followups',(select count(*) from cv_discovery.observations where checked is null)) where id=rid;
 exception when others then
 update public.discovery_runs set state='partial',reason='資料台帳 '||sqlstate where id=rid;
 end;
 return rid;
end $$;
revoke all on function cv_discovery.tick() from public,anon,authenticated;
