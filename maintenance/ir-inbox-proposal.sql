-- Offline proposal only. Not a migration. No reader or automation grants.
begin;
create table cv_discovery.ir_candidate_v1(
  ticker text not null check (ticker ~ '^[0-9]{3}[A-Z0-9]$'),
  digest text not null check (digest ~ '^[a-f0-9]{64}$'),
  url text not null check (length(url)<=650 and url ~ '^https://[a-z0-9.-]+\.(jp|com|net)/[^?#[:space:]]+\.pdf$'),
  period text not null check (period ~ '^20[0-9]{2}-(0[1-9]|1[0-2])$'),
  kind text not null check (kind in ('briefing','qa','plan','earnings','monthly','change','correction','revision','return')),
  pages integer not null check(pages between 1 and 80),
  received timestamptz not null default clock_timestamp(),
  primary key(ticker,digest)
);
create index ir_candidate_received_v1 on cv_discovery.ir_candidate_v1(received);
alter table cv_discovery.ir_candidate_v1 enable row level security;
revoke all on cv_discovery.ir_candidate_v1 from public,anon,authenticated,service_role;
create function cv_discovery.import_ir_candidates_v1(batch jsonb) returns int
language plpgsql security invoker set search_path=pg_catalog as $$
declare
  x jsonb;
  added int := 0;
  delta int;
  used int;
begin
  if batch is null or jsonb_typeof(batch)<>'array' or jsonb_array_length(batch)>25
     or octet_length(batch::text)>51200 then raise exception 'batch'; end if;
  if not pg_try_advisory_xact_lock(193715211,71932) then raise exception 'busy'; end if;
  select count(*) into used from cv_discovery.ir_candidate_v1
    where received >= clock_timestamp()-interval '24 hours';
  for x in select value from jsonb_array_elements(batch) loop
    if jsonb_typeof(x)<>'object' or octet_length(x::text)>2048 or
      (x - array['ticker','digest','url','period','kind','pages']) <> '{}'::jsonb then raise exception 'metadata'; end if;
    insert into cv_discovery.ir_candidate_v1(ticker,digest,url,period,kind,pages)
      values(x->>'ticker',x->>'digest',x->>'url',x->>'period',x->>'kind',(x->>'pages')::int)
      on conflict(ticker,digest) do nothing;
    get diagnostics delta = row_count;
    added:=added+delta;
    if used+added>100 then raise exception 'quota'; end if;
  end loop;
  return added;
end $$;
revoke all on function cv_discovery.import_ir_candidates_v1(jsonb) from public,anon,authenticated,service_role;
commit;
