-- Feature switches (Wave 6, PR 17): an admin turns optional parts of the app on and off in Coach tools, Setup,
-- Features. settings.features holds only the switches an admin has changed; feature_defaults() lists every switch and
-- how it starts. Turning a feature off hides its screens and refuses new changes to it. Its data stays as it is.
--
-- To add a switch, in the same pull request as the feature it controls: add its key to feature_defaults() (in a new
-- migration) and to FEATURE_DEFAULTS in site/app-state.js, describe it in FEATURES in site/coach-setup.js, and have
-- the feature's own functions call feature_enabled(). Every signed-in player can read settings, so a switch is never
-- secret.
alter table public.settings
  add column features jsonb not null default '{}'::jsonb,
  add constraint settings_features_check check (jsonb_typeof(features) = 'object');
comment on column public.settings.features is
  'Feature switches an admin has changed from feature_defaults(). Change it only with coach_set_features().';

create function public.feature_defaults() returns jsonb
language sql immutable set search_path = '' as $$
  select '{"tiers": false}'::jsonb
$$;
revoke all on function public.feature_defaults() from public, anon, authenticated;

create function public.feature_enabled(p_key text) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare fallback jsonb := public.feature_defaults() -> p_key;
begin
  if fallback is null then raise exception 'Unknown feature: %', coalesce(p_key, 'none'); end if;
  return coalesce((select st.features -> p_key from public.settings st where st.id = 1), fallback)::boolean;
end;
$$;
revoke all on function public.feature_enabled(text) from public, anon, authenticated;

-- Takes only the switches to change, such as {"tiers": true}, and returns every switch as it now stands.
create function public.coach_set_features(p_features jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare defaults jsonb := public.feature_defaults(); before jsonb; f record;
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  if p_features is null or jsonb_typeof(p_features) <> 'object' then
    raise exception 'Choose a feature to change.';
  end if;
  for f in select * from jsonb_each(p_features) loop
    if not defaults ? f.key then raise exception 'Unknown feature: %', f.key; end if;
    if jsonb_typeof(f.value) <> 'boolean' then raise exception 'A feature is either on or off.'; end if;
  end loop;

  select defaults || st.features into before from public.settings st where st.id = 1 for update;
  perform set_config('tsunami.feature_switch', 'on', true);
  update public.settings set features = features || p_features where id = 1 and before || p_features <> before;
  perform set_config('tsunami.feature_switch', '', true);

  for f in select * from jsonb_each(p_features) order by key loop
    if before -> f.key is distinct from f.value then
      perform public.log_action((select auth.uid()), 'feature', null, null,
        case when f.value = 'true'::jsonb then 'Turned on ' else 'Turned off ' end || replace(f.key, '_', ' '));
    end if;
  end loop;
  return before || p_features;
end;
$$;
revoke all on function public.coach_set_features(jsonb) from public, anon;
grant execute on function public.coach_set_features(jsonb) to authenticated;

-- Admins can update the settings row directly, so the switches are checked and logged only if they go through the
-- function above.
create function public.guard_features() returns trigger
language plpgsql set search_path = '' as $$
begin
  if coalesce(current_setting('tsunami.feature_switch', true), '') <> 'on' then
    raise exception 'Use Features in Coach tools, Setup, to turn a feature on or off.';
  end if;
  return new;
end;
$$;
revoke all on function public.guard_features() from public, anon, authenticated;
create trigger settings_guard_features before update on public.settings
  for each row when (new.features is distinct from old.features) execute function public.guard_features();

-- The first switch: player tiers, off since December 12 and until now switched by a constant in the site. While off,
-- nobody can add or edit a tier, put a player on one, or limit another event to tiers. Tiers and limits set earlier
-- keep working, and blocking a player (coach_set_blocked) is separate.
create function public.refuse_tier_changes_when_off() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is not null and not public.feature_enabled('tiers') then
    raise exception 'Player tiers are off. An admin can turn them on in Coach tools, Setup, Features.';
  end if;
  return coalesce(new, old);
end;
$$;
revoke all on function public.refuse_tier_changes_when_off() from public, anon, authenticated;
create trigger tiers_feature_switch before insert or update or delete on public.tiers
  for each row execute function public.refuse_tier_changes_when_off();
create trigger practices_tiers_feature_switch_insert before insert on public.practices
  for each row when (new.eligibility = 'tiers') execute function public.refuse_tier_changes_when_off();
create trigger practices_tiers_feature_switch_update before update of eligibility on public.practices
  for each row when (new.eligibility = 'tiers' and old.eligibility <> 'tiers')
  execute function public.refuse_tier_changes_when_off();

create or replace function public.coach_set_tier(p_user uuid, p_tier uuid, p_until date, p_note text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  if not public.feature_enabled('tiers') then
    raise exception 'Player tiers are off. An admin can turn them on in Coach tools, Setup, Features.';
  end if;
  if p_tier is not null and not exists (select 1 from public.tiers where id = p_tier) then
    raise exception 'No such tier.';
  end if;
  update public.profiles set tier_id = p_tier, tier_until = case when p_tier is null then null else p_until end,
    tier_note = coalesce(p_note, '')
  where id = p_user;
  if not found then raise exception 'No such player.'; end if;
end;
$$;
