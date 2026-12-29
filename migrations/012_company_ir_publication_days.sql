-- Archive corrections only. The notification log, subscriptions and user state stay intact.
create table public.company_ir_publication_days (
  event_id uuid primary key references public.tdnet_events(id) on delete cascade,
  recorded_at timestamptz not null,
  published_on date,
  basis text not null default 'unknown',
  check ((published_on is null) = (basis = 'unknown')),
  check (published_on <= (recorded_at at time zone 'Asia/Tokyo')::date)
);
alter table public.company_ir_publication_days enable row level security;
revoke all on public.company_ir_publication_days from public, anon, authenticated;
grant select on public.company_ir_publication_days to authenticated;
create policy "Only read dates for visible IR events" on public.company_ir_publication_days
for select to authenticated using (
  event_id in (select id from public.tdnet_events where event_type in ('company_ir_material','company_ir_video'))
);

-- Older payloads include both JSON strings and objects. Mark only legacy
-- discovery dates. Verified overrides can be loaded independently by event ID.
with legacy as materialized (
  select id, disclosed_at, (raw_payload #>> '{}')::jsonb -> 'extracted' as x
  from public.tdnet_events
  where event_type in ('company_ir_material','company_ir_video') and disclosed_at is not null
)
insert into public.company_ir_publication_days(event_id,recorded_at)
select id, disclosed_at from legacy
where x->>'date_basis'='first_seen'
   or (x->>'date_basis' is null and
       ((x->>'first_seen_at')::timestamptz at time zone 'Asia/Tokyo')::date =
       (disclosed_at at time zone 'Asia/Tokyo')::date);

-- Keep the regular disclosure branch indexable. A corrected source timestamp
-- supersedes the archive override. Unknown dates remain SQL null.
create view public.viewer_tdnet_events with (security_invoker=true) as
select e.id, e.created_at, e.detected_at, e.ticker, e.company_name, e.market, e.event_type, e.event_subtype,
       e.headline, e.source_title, e.source_url, e.pdf_url, e.strength_score, e.priority_rank,
       e.primary_metric_name, e.primary_metric_value, e.primary_metric_yoy, e.display_title, e.display_summary,
       e.sort_key, e.dedupe_key, e.notify_to_discord, e.discord_sent_at, e.archived_at, e.status, e.schema_version, e.raw_payload,
       e.disclosed_at
from public.tdnet_events e
where e.event_type is null or e.event_type not in ('company_ir_material','company_ir_video')
union all
select e.id, e.created_at, e.detected_at, e.ticker, e.company_name, e.market, e.event_type, e.event_subtype,
       e.headline, e.source_title, e.source_url, e.pdf_url, e.strength_score, e.priority_rank,
       e.primary_metric_name, e.primary_metric_value, e.primary_metric_yoy, e.display_title, e.display_summary,
       e.sort_key, e.dedupe_key, e.notify_to_discord, e.discord_sent_at, e.archived_at, e.status, e.schema_version, e.raw_payload,
       case when p.event_id is not null then p.published_on::timestamp at time zone 'Asia/Tokyo'
            else e.disclosed_at end as disclosed_at
from public.tdnet_events e
left join public.company_ir_publication_days p on p.event_id=e.id and p.recorded_at=e.disclosed_at
where e.event_type in ('company_ir_material','company_ir_video');
revoke all on public.viewer_tdnet_events from public, anon, authenticated;
grant select on public.viewer_tdnet_events to authenticated;
notify pgrst, 'reload schema';
