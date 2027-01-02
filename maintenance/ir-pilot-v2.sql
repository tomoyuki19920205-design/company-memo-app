-- CV IR pilot v2.1. Explicit immutable issuer bindings only. No automatic migration.
begin;
set local lock_timeout='1s';
set local statement_timeout='8s';
create view cv_discovery.ir_manifest_v2 with (security_invoker=true) as
select * from (values
 (1,'7259','決算説明プレゼンテーション資料(2,758KB)','https://www.aisin.com/jp/investors/settlement/fy2026_q4_presentation-f-j_4.pdf','2026-03','2026-04-28','ae01b14a8daf563929ced6cb7da7a8f4e905d9bec3b972f74ec63e6d305e66c7',26,2823486,'2027-01-02T05:20:51.435Z'),
 (2,'6787','2026年3月期 第２四半期決算説明資料','https://www.meiko-elec.com/pdf/ir/presentation/2026/Q2.pdf','2025-09','2025-11-06','7fd82f27c3fed3f9a39f6f6dbece21235541733e6c5b855c14fea13f5ad56c8c',5,1387333,'2027-01-02T05:11:27.006Z'),
 (3,'2207','2026年3月期 第２四半期決算説明資料','https://www.meito-abc.co.jp/content/wp-content/uploads/ir/6469/4b554c12321a2ab5dc4403f7e66fb6cb.pdf','2025-09','2025-11-25','c9ab0c06e1173df2bf9bf948b1579eb32850213674c2c8d64e70d8e8eef1cbe5',49,2407939,'2027-01-02T05:11:26.912Z')
) a(priority,ticker,title,url,period,day,digest,pages,bytes,seen);
create table cv_discovery.ir_log_v2(
 received timestamptz not null default clock_timestamp(),
 ticker text not null, digest text not null, bytes int not null check(bytes between 1 and 2048),
 primary key(ticker,digest)
);
alter table cv_discovery.ir_log_v2 enable row level security;
revoke all on cv_discovery.ir_log_v2,cv_discovery.ir_manifest_v2 from public,anon,authenticated,service_role;

create function cv_discovery.ir_import_v2(batch jsonb) returns int
language plpgsql security invoker set search_path='' as $$
declare x jsonb; a record; n int:=0; used int; volume int; amount int;
begin
 if batch is null or jsonb_typeof(batch)<>'array' or jsonb_array_length(batch) not between 1 and 25
 or octet_length(batch::text)>51200 then raise exception 'batch';end if;
 if current_setting('transaction_isolation')<>'read committed' or
 not pg_try_advisory_xact_lock(712845024) then raise exception 'busy';end if;
 if not exists(select from cv_discovery.control where enabled) or pg_database_size(current_database())>5500000000
 or pg_total_relation_size('cv_discovery.ir_log_v2')>16777216 then raise exception 'health';end if;
 select count(*),coalesce(sum(bytes),0) into used,volume from cv_discovery.ir_log_v2 where received>clock_timestamp()-interval '24 hours';
 for x in select value from jsonb_array_elements(batch) loop
  amount:=octet_length(x::text);
  select * into a from cv_discovery.ir_manifest_v2 m
    where x=to_jsonb(m)-'priority' and amount<=2048 and exists(select from public.discovery_feed f where f.ticker=m.ticker);
  if not found then raise exception 'unverified';end if;
  if exists(select from cv_discovery.ir_log_v2 where ticker=a.ticker and digest=a.digest)
    or exists(select from cv_discovery.documents where ticker=a.ticker and (url=a.url or digest=a.digest or revision=a.digest))
    or exists(select from cv_discovery.ai_journal where ticker=a.ticker and kind='read' and detail->>'digest'=a.digest) then continue;end if;
  if exists(select from cv_discovery.ai_busy_v1 where ticker=a.ticker) or exists(select from public.discovery_parallel where kind='start' and ticker=a.ticker and at_time>now()-interval '12 minutes') then continue;end if;
  if used+n>=100 or volume+amount>204800 then raise exception 'quota';end if;
  insert into cv_discovery.documents(ticker,document_id,revision,title,url,published,detected,kind,digest,state,coverage)
  values(a.ticker,'ir2-'||a.digest,a.digest,a.title||'（資料日・時刻未確認）',a.url,(a.day::date+time '23:59:59') at time zone 'Asia/Tokyo',
   a.seen::timestamptz,'公式IR・決算説明資料',a.digest,'原本照合済',jsonb_build_object('pages',a.pages,'period',a.period,'dateBasis','issuer-document'));
  insert into cv_discovery.ir_log_v2(ticker,digest,bytes) values(a.ticker,a.digest,amount);
  n:=n+1; volume:=volume+amount;
 end loop;
 return n;
end $$;

create function cv_discovery.ir_take_v2(remaining numeric,renewal timestamptz,measured timestamptz,boot timestamptz)
returns jsonb language plpgsql security invoker set search_path='' as $$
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

 if boot is null or boot>measured or boot<now()-interval '10 minutes' or pg_database_size(current_database())>5500000000
 or exists(select from cv_discovery.ai_journal where kind='start' and at_time>=boot)
 or exists(select from public.discovery_parallel s where s.kind='start' and s.at_time>=now()-interval '12 minutes'
  and not exists(select from public.discovery_parallel r where r.ticket=s.ticket and r.kind='result'))
 then return '{"state":"busy"}';end if;
 select m.*,d.document_id,d.revision,d.published into chosen from cv_discovery.ir_manifest_v2 m
 join cv_discovery.ir_log_v2 l using(ticker,digest)
 join cv_discovery.documents d on d.ticker=m.ticker and d.document_id='ir2-'||m.digest and d.revision=m.digest and d.url=m.url and d.digest=m.digest
 where exists(select from public.discovery_feed where ticker=m.ticker)
 and not exists(select from cv_discovery.ai_busy_v1 where ticker=m.ticker)
 and not exists(select from cv_discovery.ai_journal j where j.ticker=m.ticker and j.document_id=d.document_id and j.kind='start')
 and not exists(select from cv_discovery.documents k where k.ticker=d.ticker and k.url=d.url and k.captured>d.captured)
 order by m.priority limit 1;
 if not found then return '{"state":"empty"}';end if;
 insert into cv_discovery.ai_journal(ticket,kind,ticker,document_id,revision,measured_remaining,reset_at,detail)
 values(tok,'start',chosen.ticker,chosen.document_id,chosen.revision,remaining,renewal,to_jsonb(chosen));
 return to_jsonb(chosen)||jsonb_build_object('ticket',tok,'state','start','ordinal',serial_no+1);
end $$;

create function cv_discovery.ir_store_v2(tok uuid,remaining numeric,renewal timestamptz,measured timestamptz,report jsonb)
returns text language plpgsql security invoker set search_path='' as $$
begin
 if not exists(select from cv_discovery.ai_journal s join cv_discovery.ir_manifest_v2 m on s.ticker=m.ticker and s.revision=m.digest
 where s.kind='start' and s.ticket=tok and s.document_id='ir2-'||m.digest and s.detail->>'url'=m.url
 and (length(trim(report->>'issue'))>0 or (report->>'url'=m.url and report->>'digest'=m.digest and report->>'total'=m.pages::text)))
 then return 'mismatch';end if;
 return cv_discovery.ai_store_v1(tok,remaining,renewal,measured,report);
end $$;
revoke all on function cv_discovery.ir_import_v2(jsonb),
 cv_discovery.ir_take_v2(numeric,timestamptz,timestamptz,timestamptz),
 cv_discovery.ir_store_v2(uuid,numeric,timestamptz,timestamptz,jsonb)
 from public,anon,authenticated,service_role;
commit;
