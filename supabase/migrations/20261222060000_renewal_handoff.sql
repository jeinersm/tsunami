-- The per-member renewal handoff for the switch from TeamUp (gold-standard plan, "Before the freeze"). One row for each
-- TeamUp person with an active Monthly, Quarterly, Annual or Complimentary membership: what carries over, when TeamUp
-- would charge them next, whether they have an account here, what they have here, which system should take the next
-- charge, and what to do so each upcoming charge has exactly one billing owner and nobody loses paid coverage.
--
-- TeamUp's export leaves renewal_date empty, so "TeamUp's next charge" is the next billing date counted from the start
-- date, the same date teamup.entitlements uses: carried-over coverage runs to the day before it. Annual memberships
-- are paid up front and covered through their expiration date.
--
-- Read-only, coaches only (two-step sign-in, like the rest of the TeamUp tab).

create or replace function public.coach_renewal_handoff()
returns table (
  name text, email text, teamup_membership text, teamup_type text, teamup_next_charge date, covered_until date,
  connected boolean, tsunami_plan text, tsunami_status text, tsunami_until date, tsunami_renews boolean,
  billing_owner text, action text, needs_attention boolean)
language plpgsql stable security definer set search_path = public, teamup as $$
declare
  tz constant text := 'America/Los_Angeles';
  c record; e jsonb; best jsonb; tu teamup.memberships; mem record; ends date; skipped_reason text;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  for c in
    select distinct cu.* from teamup.customers cu
    join teamup.memberships m on m.email = cu.email
    where m.status = 'active' and m.membership ~* '(monthly|quarterly|annual|complimentary)'
      and m.membership !~* '^\s*tsunami (member|waitlist)'
    order by cu.name, cu.email
  loop
    e := teamup.entitlements(c.id);
    best := nullif(e -> 'membership', 'null'::jsonb);   -- entitlements gives JSON null when nothing carries over
    select * into tu from teamup.memberships m
      where m.email = c.email and m.status = 'active'
        and (m.membership = best ->> 'membership'
             or (best is null and m.membership ~* '(monthly|quarterly|annual|complimentary)'))
      order by m.start_date desc nulls last, m.id limit 1;
    select s ->> 'reason' into skipped_reason from jsonb_array_elements(e -> 'skipped') s
      where s ->> 'membership' = tu.membership limit 1;
    ends := case when best ->> 'ends' is not null then ((best ->> 'ends')::timestamptz at time zone tz)::date - 1 end;
    select pl.name as plan, m.status, m.source, m.stripe_subscription_id, m.cancel_at_period_end,
           (m.current_period_end at time zone tz)::date - 1 as until
      into mem
      from public.memberships m left join public.plans pl on pl.id = m.plan_id
      where c.linked_user is not null and m.user_id = c.linked_user;

    name := coalesce(nullif(c.name, ''), c.email);
    email := c.email;
    teamup_membership := tu.membership;
    teamup_type := tu.type;
    covered_until := ends;
    teamup_next_charge := case when tu.type = 'recurring' and best is not null and not (best ->> 'complimentary')::boolean
                               then ends + 1 end;
    connected := c.linked_user is not null;
    tsunami_plan := mem.plan;
    tsunami_status := mem.status;
    tsunami_until := mem.until;
    tsunami_renews := mem.stripe_subscription_id is not null and mem.status in ('active', 'trialing')
                      and not coalesce(mem.cancel_at_period_end, false);
    needs_attention := false;

    if best is null then
      billing_owner := 'Nobody yet';
      action := 'Nothing carries over (' || coalesce(skipped_reason, 'already ended') || '). Make sure TeamUp will not '
                || 'charge again, and ask them to buy a membership here.';
      needs_attention := true;
    elsif (best ->> 'complimentary')::boolean then
      billing_owner := 'None (Complimentary)';
      action := 'No charges. Check TeamUp has no renewal set.';
    elsif c.linked_user is null then
      billing_owner := 'Tsunami, once they sign up';
      action := case when teamup_next_charge is not null
                  then 'Stop the TeamUp renewal before ' || to_char(teamup_next_charge, 'FMMon FMDD, YYYY') || '. '
                  else 'Check TeamUp will not renew it. ' end
                || 'No account here yet: they need one, and a membership here, before cover ends '
                || to_char(ends, 'FMMon FMDD, YYYY') || '.';
      needs_attention := true;
    elsif tsunami_renews then
      billing_owner := 'Tsunami (Stripe)';
      action := case when teamup_next_charge is not null
                  then 'Stop the TeamUp renewal before ' || to_char(teamup_next_charge, 'FMMon FMDD, YYYY')
                       || ': their membership here renews by itself.'
                  else 'Check TeamUp will not renew it: their membership here renews by itself.' end;
      -- A subscription here that takes its first charge before the TeamUp cover ends would charge twice for those days.
      needs_attention := mem.until is not null and ends is not null and mem.until < ends;
      if needs_attention then
        action := action || ' Its paid period ends before the TeamUp cover does: check for a double charge.';
      end if;
    else
      billing_owner := 'Tsunami, when they renew here';
      action := case when teamup_next_charge is not null
                  then 'Stop the TeamUp renewal before ' || to_char(teamup_next_charge, 'FMMon FMDD, YYYY') || '. '
                  else 'Check TeamUp will not renew it. ' end
                || 'Covered here until ' || to_char(ends, 'FMMon FMDD, YYYY') || '; they buy their next membership here.';
    end if;
    return next;
  end loop;
end;
$$;

revoke execute on function public.coach_renewal_handoff() from public, anon;
grant execute on function public.coach_renewal_handoff() to authenticated;
