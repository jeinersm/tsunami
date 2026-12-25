-- The app moves from signup.tsunamipolo.org to app.tsunamipolo.org. Links in emails and phone alerts, and the check
-- that the site loads (check_app_health), use settings.site_url. The old address keeps working and sends browsers on
-- (site/config.js). Only the old live address is changed, so staging keeps its own.
-- Apply only once the new address loads: until then those links would not open.

alter table public.settings alter column site_url set default 'https://app.tsunamipolo.org';
update public.settings set site_url = 'https://app.tsunamipolo.org'
  where site_url = 'https://signup.tsunamipolo.org';
