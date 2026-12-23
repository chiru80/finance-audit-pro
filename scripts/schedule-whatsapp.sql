-- Optional staging installation. Requires pg_cron, pg_net, Vault, and a deployed
-- whatsapp-dispatch worker. Keep DISPATCH_ENABLED false during setup.
-- Vault must contain finance_dispatch_url (full HTTPS function URL) and
-- finance_dispatch_secret (the same random value as DISPATCH_SECRET).
do $$
begin
 if not exists(select 1 from vault.decrypted_secrets where name='finance_dispatch_url' and decrypted_secret like 'https://%/functions/v1/whatsapp-dispatch')
 or not exists(select 1 from vault.decrypted_secrets where name='finance_dispatch_secret' and length(decrypted_secret)>=32)
 then raise exception 'Set the two dispatch Vault secrets first';end if;
end $$;
select cron.schedule('finance-whatsapp-dispatch','*/5 * * * *',$job$
 select net.http_post(
  url := (select decrypted_secret from vault.decrypted_secrets where name='finance_dispatch_url'),
  headers := jsonb_build_object('Content-Type','application/json','x-dispatch-secret',
    (select decrypted_secret from vault.decrypted_secrets where name='finance_dispatch_secret')),
  body := '{}'::jsonb, timeout_milliseconds := 145000
 );
$job$);
-- Disable with select cron.unschedule('finance-whatsapp-dispatch');
