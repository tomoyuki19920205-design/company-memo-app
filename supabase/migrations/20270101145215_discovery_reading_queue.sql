-- Company Viewer, append only. No schedule, external communication or modifications to existing objects.
create table cv_discovery.ai_journal(
 id bigint generated always as identity primary key, at_time timestamptz not null default clock_timestamp(),
 ticket uuid not null, kind text not null check(kind in ('start','read','failed','meter')),
 ticker text not null, document_id text not null, revision text not null,
 measured_remaining numeric not null check(measured_remaining between 0 and 100),
 reset_at timestamptz not null, detail jsonb not null, unique(ticket,kind)
);
create unique index ai_one_result on cv_discovery.ai_journal(ticker,document_id,revision) where kind='read';
create unique index ai_one_finish on cv_discovery.ai_journal(ticket) where kind in ('read','failed');
create index ai_progress on cv_discovery.ai_journal(ticker,document_id,revision,kind);
create view cv_discovery.ai_busy_v1 with (security_invoker=true) as
select ticker from catalyst_research.v2_work where state in ('working','staged','verify') or expires>now() and state='pending'
union select ticker from catalyst_research.v21_runs where state in ('working','staged','verify') and (expires>now() or expires is null)
union select ticker from cv_discovery.queue where expires>now() and lease is not null
union select ticker from cv_discovery.documents where lease is not null and expires>now();

create view cv_discovery.ai_next_v1 with (security_invoker=true) as
with past as materialized(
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
 from cv_discovery.documents d join public.discovery_feed v using(ticker)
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
 select distinct on(ticker) * from candidate order by ticker,urgent desc nulls last,attempts,importance,published desc,document_id
)
select * from best;

-- get_usage_limits is measured by the authenticated Codex host. Missing or stale readings fail closed.
create function cv_discovery.ai_take_v1(remaining numeric,renewal timestamptz,measured timestamptz)
returns jsonb language plpgsql set search_path='' as $$
declare chosen record; serial_no bigint; tok uuid:=gen_random_uuid(); band int; ceiling numeric;
begin
 if not pg_try_advisory_xact_lock(712845024) then return '{"state":"busy"}';end if;
 select greatest(2,coalesce(max(greatest(0,(detail->>'cost')::numeric)),0)+1) into ceiling
 from cv_discovery.ai_journal where kind='meter' and at_time>now()-interval '7 days';
 if not coalesce(remaining<=100 and remaining>15 and remaining-ceiling>10 and renewal>now()+interval '2 minutes'
 and measured between now()-interval '2 minutes' and now()+interval '10 seconds',false) then return '{"state":"quota"}';end if;
 if not exists(select from cv_discovery.control where enabled) then return '{"state":"stopped"}';end if;
 if exists(select from cv_discovery.ai_journal j where kind='start' and at_time>now()-interval '20 minutes'
 and not exists(select from cv_discovery.ai_journal e where e.ticket=j.ticket and e.kind in ('read','failed'))) then return '{"state":"busy"}';end if;
 select count(*),count(*)%3 into serial_no,band from cv_discovery.ai_journal where kind='start';
 if (select count(*) from cv_discovery.ai_journal where kind='start' and at_time>now()-interval '1 hour')>=
 (case when remaining>60 then 12 when remaining>35 then 6 when remaining>20 then 3 else 1 end) then return '{"state":"paced"}';end if;
 select * into chosen from cv_discovery.ai_next_v1 order by
 case when band=1 then untouched::int else urgent::int end desc nulls last,
 case when band=1 then (stage in ('未確認','見送り'))::int else untouched::int end desc nulls last,
 last_read nulls first,attempts,importance,published desc,ticker limit 1;
 if not found then return '{"state":"empty"}';end if;
 insert into cv_discovery.ai_journal(ticket,kind,ticker,document_id,revision,measured_remaining,reset_at,detail)
 values(tok,'start',chosen.ticker,chosen.document_id,chosen.revision,remaining,renewal,to_jsonb(chosen));
 return to_jsonb(chosen)||jsonb_build_object('ticket',tok,'state','start','ordinal',serial_no+1);
end $$;

create function cv_discovery.ai_store_v1(tok uuid,remaining numeric,renewal timestamptz,measured timestamptz,report jsonb)
returns text language plpgsql set search_path='' set timezone='Asia/Tokyo' as $$
declare j cv_discovery.ai_journal; fact jsonb; key text; pages int; why text; fail text;
begin
 if not pg_try_advisory_xact_lock(712845024) then return 'busy';end if;
 select * into j from cv_discovery.ai_journal where ticket=tok and kind='start';
 if not found or j.at_time<now()-interval '20 minutes' or not exists(select from cv_discovery.control where enabled) then return 'expired';end if;
 if exists(select from cv_discovery.ai_journal where ticket=tok and kind in ('read','failed')) then return 'already recorded';end if;
 if not coalesce(remaining between 0 and 100 and renewal>now() and measured between now()-interval '2 minutes' and now()+interval '10 seconds',false) then return 'unknown usage';end if;
 fail:=nullif(left(report->>'issue',120),'');
 if exists(select from cv_discovery.ai_busy_v1 b where b.ticker=j.ticker) then fail:='同一銘柄の先行調査あり';end if;
 if not exists(select from cv_discovery.documents d join public.discovery_feed v using(ticker)
 where d.ticker=j.ticker and d.document_id=j.document_id and d.revision=j.revision and d.url=j.detail->>'url'
 and not exists(select from cv_discovery.documents z where z.ticker=d.ticker and z.url=d.url and z.captured>d.captured)) then fail:='入力差替え'; end if;
 if fail is null then
 pages:=(report->>'total')::int;
 if not coalesce(pages between 1 and 80 and report->>'digest'~'^[0-9a-f]{64}$'
 and report->>'ticker'=j.ticker and report->>'revision'=j.revision
 and (report->>'url'=j.detail->>'url' or report->>'url'='https://www2.jpx.co.jp/disc/'||j.ticker||'0/'||right(j.detail->>'url',22))
 and jsonb_typeof(report->'pages')='array' and jsonb_array_length(report->'pages')=pages
 and (select count(distinct (x->>'page')::int) from jsonb_array_elements(report->'pages') x
 where (x->>'page')::int between 1 and pages and length(trim(x->>'finding')) between 5 and 240)=pages
 and length(report->>'analysis') between 20 and 600 and length(report->>'location') between 2 and 120
 and report->>'axis' in ('経営転換','還元予兆','海外先行','供給不足','業績急変','カタリスト','株価・需給','損益転換','事業監視')
 and length(report->>'level') between 2 and 45
 and octet_length(report::text)<50000,false) then raise exception 'invalid coverage or source';end if;
 foreach why in array array['before','change','path','risk','next'] loop
 if not coalesce(length(trim(report->>why)) between 8 and 540,false) then raise exception 'missing %',why;end if;
 end loop;
 key:='ai-'||substr(md5(j.ticker||j.document_id),1,30);
 fact:=jsonb_build_object('ticker',j.ticker,'key',key,'axis',report->>'axis','level',report->>'level',
 'before',report->>'before','change',report->>'change','path',report->>'path','risk',report->>'risk','next',report->>'next',
 'scope','AI原典精読 '||pages||'ページ。'||left(report->>'analysis',460),'review',current_date+14,
 'sources',jsonb_build_array(jsonb_build_object('date',(j.detail->>'published')::timestamptz::date,'title',j.detail->>'title',
 'url',report->>'url','at',report->>'location','speaker','会社開示')));
 insert into public.discovery_facts(ticker,case_key,review_on,payload) values(j.ticker,key,current_date+14,fact);
 end if;
 insert into cv_discovery.ai_journal(ticket,kind,ticker,document_id,revision,measured_remaining,reset_at,detail)
 values(tok,case when fail is null then 'read' else 'failed' end,j.ticker,j.document_id,j.revision,remaining,renewal,
 case when fail is null then report||jsonb_build_object('file',right(j.detail->>'url',22),'case_key',key)
 else jsonb_build_object('issue',fail) end);
 return coalesce(fail,'read');
end $$;
create function cv_discovery.ai_meter_v1(tok uuid,remaining numeric,renewal timestamptz,measured timestamptz)
returns text language plpgsql set search_path='' as $$
declare n int;
begin
 if not coalesce(remaining between 0 and 100 and renewal>now() and measured between now()-interval '2 minutes' and now()+interval '10 seconds',false) then return 'unknown usage';end if;
 insert into cv_discovery.ai_journal(ticket,kind,ticker,document_id,revision,measured_remaining,reset_at,detail)
 select j.ticket,'meter',j.ticker,j.document_id,j.revision,remaining,renewal,
 jsonb_build_object('cost',case when renewal=j.reset_at and j.measured_remaining>=remaining then j.measured_remaining-remaining end,
 'seconds',round(extract(epoch from (measured-j.at_time)),2),'outcome',e.kind)
 from cv_discovery.ai_journal j join cv_discovery.ai_journal e using(ticket)
 where j.ticket=tok and j.kind='start' and e.kind in ('read','failed') and measured>=j.at_time
 on conflict do nothing;
 get diagnostics n=row_count;
 return case when n=1 then 'metered' else 'no change' end;
end $$;
