-- Apply after 20261230142800. Identity keys never depend on current spelling or state.
begin;
create table if not exists public.edinet_seed_log (
  seed_key text primary key,
  original_name text not null,
  confirmed_code text,
  investor uuid references public.edinet_investors(id),
  disposition text not null check (disposition in ('added','preserved','review')),
  applied_at timestamptz not null default clock_timestamp(),
  check ((disposition='review') = (investor is null))
);
alter table public.edinet_seed_log enable row level security;
revoke all on public.edinet_seed_log from public, anon, authenticated, service_role;
grant select on public.edinet_seed_log to service_role;

do $$
declare
  seed record;
  candidate uuid;
  candidates uuid[];
  conflict boolean;
  result text;
begin
  -- Same lock order as edinet_manage. No registration, edit or publication can interleave.
  perform 1 from public.edinet_monitor where singleton for update;
  if not found then raise exception 'Apply the initial investor migration first'; end if;
  for seed in select * from (values
     ('individual-001','片山晃','E31109'),
     ('individual-002','重田康光',null),
     ('individual-003','岩崎泰次',null),
     ('individual-004','ヨシダトモヒロ',null),
     ('individual-005','清原達郎',null),
     ('individual-006','大田宜明',null),
     ('individual-007','新海秀治',null),
     ('individual-008','若杉精三郎',null),
     ('individual-009','外池榮一郎',null)
  ) as seeds(k,n,c)
  loop
    continue when exists (select 1 from public.edinet_seed_log where seed_key=seed.k);
    -- Search current, paused, deleted and historical names, including explicitly registered aliases.
    with identities as (
      select id, name, aliases, code from public.edinet_investors
      union all
      select investor, identity_data->>'name',
        array(select jsonb_array_elements_text(identity_data->'aliases')), identity_data->>'code'
      from public.edinet_periods
    ), hits as (
      select distinct d.id from identities d
      where d.code=seed.c or exists (
        select from unnest(array[d.name]||d.aliases) a
        where regexp_replace(normalize(a,NFKC),'[[:space:]]','','g')=normalize(seed.n,NFKC)
      )
    )
    select array_agg(i.id),bool_or(seed.c is not null and i.code is not null and i.code<>seed.c)
      into candidates,conflict from hits h join public.edinet_investors i on h.id=i.id;
    candidate:=null;
    if cardinality(candidates)>1 or conflict then
      result:='review';
    elsif cardinality(candidates)=1 then
      result:='preserved';
      candidate:=candidates[1];
    elsif seed.k='individual-001' then
      -- The v1 marker proves this person was initialized, even following a legacy removal.
      result:='review';
    else
      candidate:=public.edinet_manage(null,seed.n,seed.c,'{}','active');
      result:='added';
    end if;
    insert into public.edinet_seed_log(seed_key,original_name,confirmed_code,investor,disposition)
      values(seed.k,seed.n,seed.c,candidate,result);
  end loop;
end $$;
commit;
