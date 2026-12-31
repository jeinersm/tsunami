-- Outside payments (Reports, Money) can be recorded as PayPal, next to Zeffy, Venmo, cash and check. This is only a
-- label for money the club took outside the app; the app takes no PayPal payments.
alter table public.off_stripe_entries drop constraint off_stripe_entries_source_check;
alter table public.off_stripe_entries add constraint off_stripe_entries_source_check
  check (source in ('zeffy', 'venmo', 'paypal', 'cash', 'check'));

-- The same as before, with 'paypal' as a way to pay.
create or replace function public.coach_add_off_stripe(p_on date, p_source text, p_category text, p_amount_cents int,
  p_note text default '') returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid; words text := btrim(coalesce(p_note, ''));
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  perform public.require_feature('off_stripe_ledger', 'Outside payments');
  if p_on is null or p_on > (now() at time zone 'America/Los_Angeles')::date then
    raise exception 'Enter the day the money moved.';
  end if;
  if p_source is null or p_source not in ('zeffy', 'venmo', 'paypal', 'cash', 'check') then
    raise exception 'Pick how it was paid.';
  end if;
  if p_category is null
     or p_category not in ('fundraising', 'swag', 'wtw_external', 'scholarship_payout', 'expense') then
    raise exception 'Pick what it was for.';
  end if;
  if p_amount_cents is null or p_amount_cents not between 1 and 100000000 then
    raise exception 'Enter an amount.';
  end if;
  if char_length(words) > 200 then raise exception 'Keep the note to 200 characters.'; end if;
  insert into public.off_stripe_entries (on_date, source, category, amount_cents, note, added_by)
    values (p_on, p_source, p_category, p_amount_cents, words, auth.uid()) returning id into v_id;
  perform public.log_action(auth.uid(), 'off_stripe', null, null,
    'Recorded ' || public.fmt_money(p_amount_cents) || ' outside Stripe (' || p_source || ', ' ||
      replace(p_category, '_', ' ') || ')');
  return v_id;
end;
$$;
