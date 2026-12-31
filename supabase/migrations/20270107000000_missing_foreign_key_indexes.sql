-- Five foreign keys added since 20261222090000 had no index, so deleting the row each points at read the whole table.
create index coach_refund_attempts_actor_id_idx on public.coach_refund_attempts (actor_id);
create index tournaments_created_by_idx on public.tournaments (created_by);
create index club_alerts_practice_id_idx on public.club_alerts (practice_id);
create index superlative_votes_award_season_idx on public.superlative_votes (award_id, season);
create index superlative_winners_award_season_idx on public.superlative_winners (award_id, season);
