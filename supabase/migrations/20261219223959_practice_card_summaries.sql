-- Keep card counts authoritative while limiting the closed roster to its three
-- visible avatars and the caller's own waitlist position.
create function public.practice_card_summaries(p_practices uuid[])
returns table (practice_id uuid, field_taken bigint, goalie_taken bigint, field_waitlist bigint,
  goalie_waitlist bigint, preview jsonb, my_waitlist_place bigint)
language sql stable security invoker set search_path = '' as $$
  with listed as materialized (
    select r.* from public.practice_roster r where r.practice_id=any(p_practices)
  ), ordered as (
    select r.practice_id,r.user_id,r.display_name,
      row_number() over (partition by r.practice_id order by r.role,r.created_at,r.user_id,r.display_name) as position
    from listed r where r.status <> 'waitlist'
  ), previews as (
    select o.practice_id, jsonb_agg(jsonb_build_object('user_id',o.user_id,'display_name',o.display_name)
      order by o.position) as people
    from ordered o where o.position <= 3 group by o.practice_id
  ), my_place as (
    select r.practice_id, r.place from listed r where r.status='waitlist' and r.user_id=auth.uid()
  )
  select c.practice_id,c.field_taken,c.goalie_taken,c.field_waitlist,c.goalie_waitlist,
    coalesce(p.people,'[]'::jsonb),w.place
  from public.practice_signup_counts c
  left join previews p on p.practice_id=c.practice_id
  left join my_place w on w.practice_id=c.practice_id
  where c.practice_id=any(p_practices)
  order by c.practice_id;
$$;
revoke all on function public.practice_card_summaries(uuid[]) from public, anon;
grant execute on function public.practice_card_summaries(uuid[]) to authenticated;
