-- A booking carried over from TeamUp shows players the name on that person's account here. Until they have joined, it
-- says "TeamUp booking". Staff still see TeamUp's name, for check-in. Nothing else about the view changes, and the
-- booking still counts and holds its spot.
create or replace view public.practice_roster WITH (security_barrier='true') AS
 SELECT r.practice_id,
    r.user_id,
    r.role,
    r.status,
    r.display_name,
    r.place,
    r.created_at,
        CASE
            WHEN (( SELECT COALESCE(((st.features -> 'club_events'::text))::boolean, false) AS "coalesce"
               FROM public.settings st
              WHERE (st.id = 1)) AND ( SELECT (EXISTS ( SELECT 1
                       FROM public.club_events e
                      WHERE ((e.title ~~* '%splish%'::text) AND (e.cancelled_at IS NULL) AND (e.ends_at > now())
                        AND ((((e.starts_at AT TIME ZONE 'America/Los_Angeles'::text))::date
                          - ((now() AT TIME ZONE 'America/Los_Angeles'::text))::date) < 7)))) AS "exists"))
            THEN r.drag_name
            ELSE NULL::text
        END AS drag_name,
        CASE
            WHEN (pr.kind <> 'event'::text) THEN r.pronouns
            ELSE NULL::text
        END AS pronouns
   FROM (( SELECT s.practice_id,
            s.user_id,
            s.role,
            (s.status)::text AS status,
            COALESCE(NULLIF(TRIM(BOTH FROM (p.first_name ||
                CASE
                    WHEN (p.last_name <> ''::text) THEN ((' '::text || "left"(p.last_name, 1)) || '.'::text)
                    ELSE ''::text
                END)), ''::text), 'Player'::text) AS display_name,
                CASE
                    WHEN (s.status = 'waitlist'::public.signup_status) THEN row_number()
                      OVER (PARTITION BY s.practice_id, s.role, s.status ORDER BY s.created_at, s.id)
                    ELSE NULL::bigint
                END AS place,
            s.created_at,
            p.drag_name,
                CASE
                    WHEN (p.pronouns_shown AND (p.pronouns <> 'Prefer not to answer'::text)) THEN p.pronouns
                    ELSE NULL::text
                END AS pronouns
           FROM (public.signups s
             JOIN public.profiles p ON ((p.id = s.user_id)))
          WHERE ((s.status = ANY (ARRAY['confirmed'::public.signup_status, 'waitlist'::public.signup_status]))
            OR ((s.status = 'pending'::public.signup_status) AND (s.hold_expires_at > now())))
        UNION ALL
         SELECT a.practice_id,
            NULL::uuid AS uuid,
            a.role,
            'confirmed'::text,
            -- The name on their account here. Until they have one, only staff see the name TeamUp has.
            COALESCE(
              NULLIF(TRIM(lp.first_name
                || CASE WHEN lp.last_name <> '' THEN ' ' || left(lp.last_name, 1) || '.' ELSE '' END), '')
                || ' (TeamUp)',
              CASE WHEN (SELECT public.roster_access()) = 'staff' THEN
                COALESCE(NULLIF(TRIM(split_part(TRIM(c.name), ' ', 1)
                  || COALESCE(' ' || left(NULLIF(regexp_replace(TRIM(c.name), '^\S+\s*', ''), ''), 1) || '.', '')),
                  ''), 'Player')
                  || ' (TeamUp)'
              END,
              'TeamUp booking'),
            NULL::bigint AS int8,
            a.starts_at,
            NULL::text AS text,
            NULL::text AS text
           FROM ((teamup.attendances a
             JOIN teamup.customers c ON ((c.email = a.email)))
             LEFT JOIN public.profiles lp ON ((lp.id = c.linked_user)))
          WHERE ((a.practice_id IS NOT NULL) AND (a.status = 'registered'::text) AND (NOT (EXISTS ( SELECT 1
                   FROM public.signups s2
                  WHERE ((s2.user_id = c.linked_user) AND (s2.practice_id = a.practice_id))))))) r
     JOIN public.practices pr ON ((pr.id = r.practice_id)))
  WHERE ((r.user_id = ( SELECT auth.uid() AS uid)) OR
        CASE ( SELECT public.roster_access() AS roster_access)
            WHEN 'staff'::text THEN true
            WHEN 'all'::text THEN (pr.ends_at > now())
            WHEN 'going'::text THEN ((pr.ends_at > now()) AND (EXISTS ( SELECT 1
               FROM public.signups me
              WHERE ((me.practice_id = r.practice_id) AND (me.user_id = ( SELECT auth.uid() AS uid))
                AND (me.status = 'confirmed'::public.signup_status)))))
            ELSE false
        END);
