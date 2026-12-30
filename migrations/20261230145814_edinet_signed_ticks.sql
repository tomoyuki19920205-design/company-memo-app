begin;
-- Serialize authenticated requests, including retries, across function instances.
alter table public.edinet_monitor add column if not exists last_signed_tick bigint not null default 0;
commit;
