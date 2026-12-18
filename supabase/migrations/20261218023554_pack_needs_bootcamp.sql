-- The bootcamp pack is for sale only while a bootcamp is on the schedule (James, Dec 18): at least one bootcamp session
-- that isn't cancelled and hasn't started. Players don't see it otherwise, and the checkout function can't start a
-- purchase (both go through pack_problem). Someone already paying keeps their hold: complete_pack_purchase checks only
-- that they don't own this bootcamp's pack yet. Pack sessions people already have are unaffected.

create or replace function public.bootcamp_scheduled() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.practices where kind = 'bootcamp' and not cancelled and starts_at > now());
$$;

create or replace function public.pack_problem(p_user uuid) returns text
language sql stable security definer set search_path = public as $$
  select case when not (select pack_on_sale from public.settings) then 'The bootcamp pack is not on sale right now.'
              when not public.bootcamp_scheduled() then 'The bootcamp pack goes on sale when a bootcamp is scheduled.'
              else public.pack_owned(p_user) end;
$$;

create or replace function public.my_pack() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('price_cents', st.pack_price_cents, 'sessions', st.pack_sessions,
                            'on_sale', st.pack_on_sale and public.bootcamp_scheduled(), 'bootcamp_scheduled', public.bootcamp_scheduled(),
                            'bootcamp', st.pack_bootcamp, 'problem', public.pack_problem(auth.uid()),
                            'paid_at', (select paid_at from public.pack_purchases
                                        where user_id = auth.uid() and status = 'paid' and bootcamp = st.pack_bootcamp))
  from public.settings st where auth.uid() is not null;
$$;

revoke execute on function public.bootcamp_scheduled(), public.pack_problem(uuid) from public, anon, authenticated;
revoke execute on function public.my_pack() from public, anon;
grant execute on function public.my_pack() to authenticated;
