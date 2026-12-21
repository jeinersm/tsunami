create or replace function public.pack_refund_quote(p_purchase uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare pp public.pack_purchases; unused int := 0; card int := 0; credit int := 0; problem text;
begin
  select * into pp from public.pack_purchases where id = p_purchase;
  if not found then return jsonb_build_object('problem', 'No such pack.'); end if;
  if pp.credit_id is not null then unused := greatest(least(public.credits_left(pp.credit_id), pp.sessions), 0); end if;
  problem := case when pp.status = 'refunded' then 'This pack was already refunded.'
                  when pp.status <> 'paid' then 'This pack was never paid for.'
                  when unused = 0 then 'Every session of this pack is used or booked, so there is nothing to refund.' end;
  if pp.status = 'paid' and pp.refund_planned_at is not null and pp.refund_plan_sessions is null then
    problem := 'An older card refund is unresolved. Match it with Stripe before refunding again.';
  end if;
  if pp.status = 'paid' and pp.refund_plan_sessions is not null then
    unused := pp.refund_plan_sessions;
    problem := null;
  end if;
  credit := round(pp.credit_cents * unused::numeric / pp.sessions)::int;
  if pp.payment_intent is not null and pp.amount_cents > 0 then
    -- Round the total once; the card gets the remainder after the rounded credit share.
    card := least(round((pp.amount_cents::numeric + pp.credit_cents) * unused / pp.sessions)::int - credit,
                  greatest(pp.amount_cents - public.refunded_so_far(pp.payment_intent), 0));
  end if;
  if pp.status = 'paid' and pp.refund_plan_sessions is not null then card := pp.refund_plan_cents; end if;
  return jsonb_build_object('purchase_id', pp.id, 'user_id', pp.user_id, 'name', public.person_name(pp.user_id),
    'label', public.pack_label(pp.sessions, pp.bootcamp), 'sessions', pp.sessions, 'unused', unused,
    'card_cents', card, 'pending', pp.status = 'paid' and pp.refund_plan_sessions is not null,
    'credit_cents', case when pp.status = 'paid' then coalesce(pp.refund_plan_credit_cents, credit) else 0 end,
    'paid_cents', pp.amount_cents, 'paid_credit_cents', pp.credit_cents, 'payment_intent', pp.payment_intent,
    'payment_id', (select id from public.payments where kind = 'pack' and stripe_id = pp.payment_intent), 'problem', problem);
end;
$$;
