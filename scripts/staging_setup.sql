-- Staging only: links in its emails open the test site, and its scheduled jobs can call its own Edge Functions.
-- staging.yml runs it after the migrations, once it has checked that the database is staging's. Running it again
-- changes nothing. It prints the jobs' token, which the workflow stores as the function secret MONEY_CHECK_TOKEN.
-- Run: psql -qAt -v ON_ERROR_STOP=1 -v site_url=... -v project_url=... -f scripts/staging_setup.sql
begin;
set local search_path = '';
update public.settings set site_url = :'site_url' where site_url is distinct from :'site_url';
\o /dev/null
select vault.create_secret(:'project_url', 'project_url')
where not exists (select from vault.secrets where name = 'project_url');
select vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'money_check_token')
where not exists (select from vault.secrets where name = 'money_check_token');
\o
select decrypted_secret from vault.decrypted_secrets where name = 'money_check_token';
commit;
