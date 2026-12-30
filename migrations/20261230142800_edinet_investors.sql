-- No browser grants. All requests go through authenticated, allowlisted server endpoints.
begin;
create table if not exists public.edinet_monitor(
 singleton boolean primary key default true check(singleton),
 started timestamptz not null default now(), revision int not null default 0,
 lease uuid, expires timestamptz, last_list timestamptz, last_processed timestamptz,
 retry_at timestamptz, issue text, failures int not null default 0, cursor_day date, history_day date
);
create table if not exists public.edinet_investors(
 id uuid primary key default gen_random_uuid(), name text not null check(length(name) between 1 and 160),
 normalized text generated always as (regexp_replace(normalize(name,NFKC),'[[:space:]]','','g')) stored unique,
 code text unique check(code ~ '^E[0-9]{5}$'), aliases text[] not null default '{}',
 status text not null check(status in ('active','paused','deleted')),
 updated timestamptz not null default now(), check (normalized <> '')
);
create table if not exists public.edinet_periods(
 id uuid primary key default gen_random_uuid(), investor uuid not null references public.edinet_investors,
 since timestamptz not null default now(), until_at timestamptz, identity_data jsonb not null
);
create unique index if not exists edinet_open on public.edinet_periods(investor) where until_at is null;
create table if not exists public.edinet_days(day date primary key, checked timestamptz not null);
create table if not exists public.edinet_documents(
 doc text primary key check(doc ~ '^S[A-Z0-9]{7}$'), submitted timestamptz not null,
 meta jsonb not null, ticker text, state text not null default 'pending'
   check(state in ('pending','done','review','hidden','retry')),
 attempts int not null default 0, due timestamptz not null default now(), issue text,
 snapshot jsonb, processed timestamptz, historical boolean not null default false
);
create index if not exists edinet_due on public.edinet_documents(state,due,submitted desc);
create index if not exists edinet_history on public.edinet_documents(ticker,submitted);
create table if not exists public.edinet_events(
 id uuid primary key default gen_random_uuid(), doc text not null references public.edinet_documents,
 investor uuid not null references public.edinet_investors, ticker text not null, class text not null,
 submitted timestamptz not null, detected timestamptz not null default now(), as_of date,
 pct numeric, previous_pct numeric, payload jsonb not null, visible boolean not null default true,
 unique(doc,investor,ticker,class)
);
comment on column public.edinet_events.pct is 'Percentage points of ownership, e.g. 3.33 for 3.33%';
comment on column public.edinet_events.previous_pct is 'Previous percentage on the same basis';
create index if not exists edinet_stream on public.edinet_events(submitted desc,id desc) where visible;
create index if not exists edinet_investor_history on public.edinet_events(investor,ticker,submitted);
create table if not exists public.edinet_flags(
 user_id uuid not null references auth.users on delete cascade,
 event_id uuid not null references public.edinet_events,
 is_read boolean not null default false, is_starred boolean not null default false,
 primary key(user_id,event_id)
);

-- The monitor row doubles as the one-time seed marker and serializes changes with publication.
create or replace function public.edinet_manage(p_id uuid, p_name text, p_code text, p_aliases text[], p_status text)
returns uuid language plpgsql security invoker set search_path = public, pg_temp as $$
declare old_row edinet_investors; item edinet_investors; matches uuid[]; t timestamptz;
begin
 perform 1 from edinet_monitor where singleton for update;
 t := clock_timestamp();
 if p_id is null then
   select array_agg(id) into matches from edinet_investors
     where normalized=regexp_replace(normalize(p_name,NFKC),'[[:space:]]','','g') or code=p_code;
   if cardinality(matches)>1 then raise exception 'duplicate'; end if;
   select * into old_row from edinet_investors where id=matches[1];
   if found and (old_row.status <> 'deleted' or
     (p_code is not null and old_row.code is not null and old_row.code<>p_code)) then raise exception 'duplicate'; end if;
   p_code := coalesce(p_code,old_row.code);
 else
   select * into strict old_row from edinet_investors where id=p_id and status<>'deleted';
 end if;
 if exists (
   select 1 from edinet_investors i, unnest(i.aliases||array[i.name]) a, unnest(p_aliases||array[p_name]) b
   where i.id is distinct from old_row.id and i.status<>'deleted'
   and regexp_replace(normalize(a,NFKC),'[[:space:]]','','g')=regexp_replace(normalize(b,NFKC),'[[:space:]]','','g')
 ) then raise exception 'duplicate'; end if;
 insert into edinet_investors(id,name,code,aliases,status,updated)
 values(coalesce(old_row.id,gen_random_uuid()),p_name,p_code,p_aliases,p_status,t)
 on conflict(id) do update set name=p_name, code=p_code, aliases=p_aliases, status=p_status, updated=t
 returning * into item;
 update edinet_periods set until_at=t where investor=item.id and until_at is null;
 if item.status='active' then
   insert into edinet_periods(investor,since,identity_data) values(item.id,t,to_jsonb(item)-'normalized');
 end if;
 update edinet_monitor set revision=revision+1;
 return item.id;
end $$;
do $$ begin
 insert into edinet_monitor(singleton) values(true) on conflict do nothing;
 if found then perform edinet_manage(null,'片山晃','E31109','{}','active'); end if;
end $$;

-- Acquire one lease for the whole batch. Expired workers cannot publish.
create or replace function public.edinet_claim(token uuid) returns setof public.edinet_monitor
language sql security invoker set search_path = public, pg_temp as $$
 update edinet_monitor set lease=token,expires=now()+interval '90 seconds'
 where singleton and (expires is null or expires<now()) and (retry_at is null or retry_at<=now()) returning *
$$;
create or replace function public.edinet_enqueue(token uuid, items jsonb) returns void
language plpgsql security invoker set search_path = public, pg_temp as $$
begin
 perform 1 from edinet_monitor where lease=token and expires>now() for update;
 if not found then raise exception 'lease'; end if;
 insert into edinet_documents(doc,submitted,meta,historical)
 select m->>'doc',(m->>'submitted')::timestamptz,m,coalesce((m->>'historical')::boolean,false)
 from jsonb_array_elements(items) m
 on conflict(doc) do update set meta=excluded.meta,submitted=excluded.submitted,historical=edinet_documents.historical or excluded.historical,state='pending',
 attempts=0,due=now(),issue=null where edinet_documents.meta is distinct from excluded.meta;
end $$;

-- Replace a single issuer's derived view in the same transaction as the document.
-- Retain IDs and flags even when a withdrawal temporarily suppresses an event.
create or replace function public.edinet_finish(token uuid, rev int, target text, symbol text,
 data jsonb, outcome text, problem text, cards jsonb) returns void
language plpgsql security invoker set search_path = public, pg_temp as $$
declare old_symbol text;
begin
 perform 1 from edinet_monitor where lease=token and expires>now() and revision=rev for update;
 if not found then raise exception 'stale'; end if;
 select ticker into old_symbol from edinet_documents where doc=target;
 update edinet_documents set ticker=symbol,snapshot=data,state=outcome,processed=now(),issue=problem where doc=target;
 update edinet_events set visible=false where visible and (ticker=symbol or doc=target);
 insert into edinet_events(doc,investor,ticker,class,submitted,as_of,pct,previous_pct,payload)
 select d.doc,p.investor,symbol,c->>'class',d.submitted,(c->>'date')::date,
 (c->>'pct')::numeric,(c->>'previous')::numeric,c
 from jsonb_array_elements(cards) c
 join edinet_documents d on d.doc=c->>'doc' and d.ticker=symbol and d.state in ('done','review') and not d.historical
 join edinet_periods p on p.id=(c->>'period')::uuid and p.investor=(c->>'investor')::uuid
 where d.submitted>=p.since and (p.until_at is null or d.submitted<p.until_at)
 and (p.until_at is null or exists (select 1 from edinet_events e where e.doc=d.doc and e.investor=p.investor and e.class=c->>'class'))
 on conflict(doc,investor,ticker,class) do update set visible=true,payload=excluded.payload,
 submitted=excluded.submitted,as_of=excluded.as_of,pct=excluded.pct,previous_pct=excluded.previous_pct;
 if old_symbol is not null and old_symbol is distinct from symbol then
   update edinet_documents set state='pending',due=now() where doc=(
    select doc from edinet_documents where ticker=old_symbol and state='done' order by submitted desc limit 1);
 end if;
 if outcome='done' then
   update edinet_monitor set last_processed=now();
   update edinet_documents set state='pending',due=now(),attempts=0,issue=null
    where meta->>'parent'=target and issue='parent';
 end if;
end $$;
do $$
declare n text;
begin
 foreach n in array array['monitor','investors','periods','days','documents','events','flags'] loop
   execute format('alter table public.edinet_%s enable row level security',n);
   execute format('revoke all on public.edinet_%s from public, anon, authenticated',n);
   execute format('grant select, insert, update on public.edinet_%s to service_role',n);
 end loop;
end $$;
revoke execute on function public.edinet_manage, public.edinet_claim, public.edinet_enqueue, public.edinet_finish from public,anon,authenticated;
grant execute on function public.edinet_manage, public.edinet_claim, public.edinet_enqueue, public.edinet_finish to service_role;
commit;
