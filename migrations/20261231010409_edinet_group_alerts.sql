-- Keep the existing event FK. Group rows are destinations only, never matching identities.
begin;
select 1 from public.edinet_monitor where singleton for update;
alter table public.edinet_seed_log add column if not exists evidence_doc text;
alter table public.edinet_investors
 add column if not exists category text not null default 'individual' check(category in ('individual','activist','other')),
 add column if not exists priority text check(priority in ('S','A','B')),
 add column if not exists is_group boolean not null default false,
 add column if not exists group_id uuid references public.edinet_investors;
create index if not exists edinet_members on public.edinet_investors(group_id);
create index if not exists edinet_codes_history on public.edinet_periods((identity_data->>'code'));
alter table public.edinet_monitor add column if not exists tob_checked timestamptz,
 add column if not exists tob_issue text, add column if not exists offers jsonb not null default '[]';
alter table public.edinet_events add column if not exists initial_tob jsonb;
create index if not exists edinet_reasons on public.edinet_events using gin ((payload->'signals'));
create index if not exists edinet_visible_symbol on public.edinet_events(ticker) where visible;

-- A group change closes each active identity window. Its independent status survives.
create or replace function public.edinet_window(who uuid, t timestamptz)
returns void language plpgsql security invoker set search_path=public,pg_temp as $$
declare i edinet_investors; g edinet_investors;
begin
 select * into strict i from edinet_investors where id=who;
 update edinet_periods set until_at=t where investor=who and until_at is null;
 if i.status<>'active' or i.is_group then return; end if;
 if i.group_id is not null then
   select * into strict g from edinet_investors where id=i.group_id and is_group;
   if g.status<>'active' then return; end if;
 end if;
 insert into edinet_periods(investor,since,identity_data) values(who,t,
   (to_jsonb(i)-'normalized') || jsonb_build_object('target',coalesce(g.id,i.id),
    'display',coalesce(g.name,i.name),'category',coalesce(g.category,i.category),
    'priority',case when g.id is null then i.priority else g.priority end));
end $$;

create or replace function public.edinet_save(p_id uuid, p_name text, p_code text, p_aliases text[], p_status text,
 p_category text, p_priority text, p_group uuid, p_is_group boolean)
returns uuid language plpgsql security invoker set search_path = public, pg_temp as $$
declare old_row edinet_investors; item edinet_investors; matches uuid[]; t timestamptz; member_id uuid;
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
   if old_row.id is not null then
     if cardinality(p_aliases)=0 then p_aliases:=old_row.aliases; end if;
     p_priority:=coalesce(p_priority,old_row.priority);
     p_group:=coalesce(p_group,old_row.group_id);
   end if;
 else
   select * into strict old_row from edinet_investors where id=p_id and status<>'deleted';
 end if;
 if old_row.id is not null and old_row.is_group<>p_is_group then raise exception 'duplicate'; end if;
 if p_is_group and (p_group is not null or p_code is not null or cardinality(p_aliases)>0)
    then raise exception 'invalid group'; end if;
 if p_group is not null and not exists (select from edinet_investors where id=p_group and is_group and status<>'deleted')
    then raise exception 'unknown group'; end if;
 if exists (
   select 1 from edinet_investors i, unnest(i.aliases||array[i.name]) a, unnest(p_aliases||array[p_name]) b
   where i.id is distinct from old_row.id and i.is_group=p_is_group
   and regexp_replace(normalize(a,NFKC),'[[:space:]]','','g')=regexp_replace(normalize(b,NFKC),'[[:space:]]','','g')
 ) then raise exception 'duplicate'; end if;
 insert into edinet_investors(id,name,code,aliases,status,updated,category,priority,group_id,is_group)
 values(coalesce(old_row.id,gen_random_uuid()),p_name,p_code,p_aliases,p_status,t,p_category,p_priority,p_group,p_is_group)
 on conflict(id) do update set name=p_name, code=p_code, aliases=p_aliases, status=p_status, updated=t,
 category=p_category,priority=p_priority,group_id=p_group
 returning * into item;
 for member_id in select id from edinet_investors where id=item.id or group_id=item.id loop
   perform edinet_window(member_id,t);
 end loop;
 update edinet_monitor set revision=revision+1;
 return item.id;
end $$;

-- Keep older API clients safe during a rolling update.
create or replace function public.edinet_manage(p_id uuid,p_name text,p_code text,p_aliases text[],p_status text)
returns uuid language plpgsql security invoker set search_path=public,pg_temp as $$
declare i edinet_investors;
begin
 perform 1 from edinet_monitor where singleton for update;
 select * into i from edinet_investors where id=p_id;
 return edinet_save(p_id,p_name,p_code,p_aliases,p_status,coalesce(i.category,'individual'),i.priority,i.group_id,coalesce(i.is_group,false));
end $$;

-- Aliases below include only literal spellings verified in the filing, including bilingual rows.
do $$
declare s record; gid uuid; candidate uuid; ids uuid[]; conflict boolean; outcome text; gkey text;
begin
 for s in select * from (values
  (1,'ありあけキャピタル','S','E38244','ありあけキャピタル株式会社','{}'::text[],'S100ZLJ8'),
  (1,'ありあけキャピタル','S','E38206','アリアケ・マスター・ファンド',array['Ariake Master Fund','アリアケ・マスター・ファンド（Ariake Master Fund）'],'S100PNOC'),
  (2,'3D Investment Partners','S','E33309','3D Investment Partners Pte. Ltd.',array['3Dインベストメント・パートナーズ・プライベート・リミティッド','3Dインベストメント・パートナーズ・プライベート・リミティッド（3D Investment Partners Pte. Ltd.）'],'S100ZR36'),
  (3,'Old Peak Group','A','E34245','Old Peak Group Ltd.',array['オールド・ピーク・グループ・リミテッド','オールド・ピーク・グループ・リミテッド（Old Peak Group Ltd.）'],'S100WGNO'),
  (4,'シルチェスター','A','E24872','シルチェスター・インターナショナル・インベスターズ・エルエルピー',array['Silchester International Investors LLP','シルチェスター・インターナショナル・インベスターズ・エルエルピー（Silchester International Investors LLP）'],'S100ZONI'),
  (5,'UGS','A','E32101','UGSアセットマネジメント株式会社','{}'::text[],'S100ZKI5'),
  (6,'ひびき・パース','B','E34566','ひびき・パース・アドバイザーズ',array['Hibiki Path Advisors Pte. Ltd.','ひびき・パース・アドバイザーズ（Hibiki Path Advisors Pte. Ltd.）'],'S100XGHJ'),
  (6,'ひびき・パース','B','E41402','ひびき・パース・アドバイザーズ・エスピーシー',array['Hibiki Path Advisors SPC','ひびき・パース・アドバイザーズ・エスピーシー（Hibiki Path Advisors SPC）'],'S100ZOWB'),
  (7,'ストラテジックキャピタル','B','E27325','株式会社ストラテジックキャピタル','{}'::text[],'S100PLA9'),
  (8,'AVI','B','E34595','アセット・バリュー・インベスターズ・リミテッド',array['Asset Value Investors Limited','アセット・バリュー・インベスターズ・リミテッド（Asset Value Investors Limited）'],'S100ZPTV'),
  (9,'エリオット','B','E35450','エリオット・インベストメント・マネージメント・エルピー',array['Elliott Investment Management L.P.','エリオット・インベストメント・マネージメント・エルピー（Elliott Investment Management L.P.）'],'S100Y53L')
 ) as seeds(n,label,priority,code,name,aliases,doc) loop
  continue when exists(select from edinet_seed_log where seed_key='holder-'||s.code);
  gkey:='activist-'||s.n;
  select investor into gid from edinet_seed_log where seed_key=gkey;
  if not found then
   select id into gid from edinet_investors where is_group and normalized=regexp_replace(normalize(s.label,NFKC),'[[:space:]]','','g');
   outcome:='preserved';
   if gid is null then
    begin
     gid:=edinet_save(null,s.label,null,'{}','active','activist',s.priority,null,true);
     outcome:='added';
    exception when unique_violation or raise_exception then
     gid:=null; outcome:='review';
    end;
   end if;
   insert into edinet_seed_log(seed_key,original_name,investor,disposition) values(gkey,s.label,gid,outcome);
  end if;
  with identities as (
    select id,name,aliases,code,group_id from edinet_investors where not is_group
    union all
    select investor,identity_data->>'name',array(select jsonb_array_elements_text(identity_data->'aliases')),
     identity_data->>'code',(identity_data->>'group_id')::uuid from edinet_periods
  ), hits as (
    select distinct i.id from identities i where i.code=s.code or exists (
      select from unnest(i.aliases||array[i.name]) a,unnest(s.aliases||array[s.name]) b
      where regexp_replace(normalize(a,NFKC),'[[:space:]]','','g')=regexp_replace(normalize(b,NFKC),'[[:space:]]','','g'))
  )
  select array_agg(distinct i.id),bool_or(coalesce(i.code<>s.code,false) or (i.group_id is not null and i.group_id<>gid))
   into ids,conflict from identities i join hits using(id);
  if exists (select from edinet_seed_log where investor=any(ids) and seed_key<>'holder-'||s.code)
    then conflict:=true; end if;
  candidate:=null; outcome:='review';
  if gid is not null and not coalesce(conflict,false) and coalesce(cardinality(ids),0)<=1 then
   if ids is null then
    candidate:=edinet_save(null,s.name,s.code,s.aliases,'active','activist',null,gid,false);
    outcome:='added';
   else
    candidate:=ids[1]; outcome:='preserved';
    -- Preserve former membership and the original subscription start in the previous window.
    update edinet_investors set group_id=gid,category='activist',code=coalesce(code,s.code)
     where id=candidate and group_id is null;
    if found then perform edinet_window(candidate,clock_timestamp()); end if;
   end if;
  end if;
  insert into edinet_seed_log(seed_key,original_name,confirmed_code,investor,disposition,evidence_doc)
   values('holder-'||s.code,s.name,s.code,candidate,outcome,s.doc);
 end loop;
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
 insert into edinet_events(doc,investor,ticker,class,submitted,as_of,pct,previous_pct,payload,initial_tob)
 select d.doc,(c->>'investor')::uuid,symbol,c->>'class',d.submitted,(c->>'date')::date,
 (c->>'pct')::numeric,(c->>'previous')::numeric,c,c->'tob'
 from jsonb_array_elements(cards) c
 join edinet_documents d on d.doc=c->>'doc' and d.ticker=symbol and d.state in ('done','review') and not d.historical
 join edinet_periods p on p.id=(c->>'period')::uuid and coalesce((p.identity_data->>'target')::uuid,p.investor)=(c->>'investor')::uuid
 where date_trunc('minute',d.submitted)>=p.since and (p.until_at is null or date_trunc('minute',d.submitted)<p.until_at)
 and (c->>'suspended' is distinct from 'true' or p.identity_data->>'group_id' is null
      or exists(select from edinet_events e where e.doc=d.doc and e.investor=(c->>'investor')::uuid and e.class=c->>'class'))
 and (p.until_at is null or exists (
    select 1 from jsonb_array_elements(c->'members') m join edinet_periods alt on alt.id=(m->>'period')::uuid
      where alt.until_at is null and alt.since<=date_trunc('minute',d.submitted)
      and coalesce((alt.identity_data->>'target')::uuid,alt.investor)=(c->>'investor')::uuid)
    or exists (select 1 from edinet_events e where e.doc=d.doc and e.investor=(c->>'investor')::uuid and e.class=c->>'class'))
 on conflict(doc,investor,ticker,class) do update set visible=true,payload=case when excluded.payload->>'suspended'='true' then edinet_events.payload else excluded.payload || jsonb_build_object('initialTob',coalesce(edinet_events.initial_tob,'[]'::jsonb),
 'tob',coalesce((select jsonb_agg(o || coalesce((select jsonb_build_object('later',prior->'later')
    from jsonb_array_elements(edinet_events.payload->'tob') prior where prior->>'url'=o->>'url' and prior ? 'later' limit 1),'{}'::jsonb))
    from jsonb_array_elements(excluded.payload->'tob') o),'[]'::jsonb)) end,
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

-- Classification-only updates never touch detected, visibility, flags or the initial decision.
create or replace function public.edinet_reclassify(token uuid, changes jsonb)
returns void language plpgsql security invoker set search_path=public,pg_temp as $$
begin
 perform 1 from edinet_monitor where lease=token and expires>now() for update;
 if not found then raise exception 'lease'; end if;
 update edinet_events e set payload=e.payload||jsonb_build_object('tob',c->'tob',
   'signals',c->'signals','initialTob',coalesce(e.initial_tob,'[]'::jsonb))
 from jsonb_array_elements(changes) c where e.id=(c->>'id')::uuid and e.visible;
end $$;
revoke execute on function public.edinet_reclassify from public,anon,authenticated;
grant execute on function public.edinet_reclassify to service_role;
revoke execute on function public.edinet_save,public.edinet_window,public.edinet_manage,public.edinet_finish from public,anon,authenticated;
grant execute on function public.edinet_save,public.edinet_window,public.edinet_manage,public.edinet_finish to service_role;
commit;
