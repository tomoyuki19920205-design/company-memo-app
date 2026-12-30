-- Opt-in only, after testing the production endpoint. Requires pg_cron, pg_net and Vault.
-- The cron command contains a secret NAME, never its value. All clock tests use JST.
do $$ begin
  if not exists(select 1 from vault.decrypted_secrets where name='edinet_cron_secret' and length(decrypted_secret)>=32)
  then raise exception 'Missing edinet_cron_secret'; end if;
end $$;
select cron.schedule('company-viewer-edinet','*/2 * * * *',$job$
  with local_clock as (select now() at time zone 'Asia/Tokyo' as jst, floor(extract(epoch from now()))::bigint::text as tick)
  select net.http_post(
    url := 'https://company-memo-app.vercel.app/api/edinet/sync',
    headers := jsonb_build_object('Content-Type','application/json','X-Edinet-Time',tick,
      'X-Edinet-Signature',encode(extensions.hmac('edinet:v1:'||tick||':sync',
        (select decrypted_secret from vault.decrypted_secrets where name='edinet_cron_secret'),'sha256'),'hex')),
    body := '{}'::jsonb, timeout_milliseconds := 60000)
  from local_clock where
   (extract(isodow from jst)<=5 and to_char(jst,'HH24MI') between '0830' and '1830')
   or to_char(jst,'HH24MI')='2210';
$job$);
