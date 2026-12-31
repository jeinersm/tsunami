-- Tsunami has no coaches. The board runs the club, and the Player Development Committee (PDC) helps with practices.
-- Messages and emails that said "coach" now name the board, the PDC or Tsunami, and Coach tools is now called Club
-- tools. Only words change: who can do what stays the same. Names of functions, columns and roles stay too, and so do
-- the "Coaches only." refusals, which the server matches and players don't see.
do $do$
declare
  edits constant jsonb := $json$[
    ["public.activity_trigger()", " a coach (attendance only)", " a PDC member (attendance only)"],
    ["public.answer_tournament(uuid,text,text)", "Talk to a coach about any change.",
      "Contact the board about any change."],
    ["public.answer_tournament(uuid,text,text)", "Ask a coach about a spot.", "Contact the board about a spot."],
    ["public.cancel_signup_db(uuid,uuid,boolean)", "or ask a coach if it''s wrong.",
      "or contact the board if it''s wrong."],
    ["public.cancellation_quote_for(uuid,uuid)", "ask a coach about a refund.", "contact the board about a refund."],
    ["public.check_app_health()", "See Coach tools, ", "See Club tools, "],
    ["public.claim_comeback_practice()", "ask a coach.", "contact the board."],
    ["public.claim_held_spot(uuid)", "Talk to a coach.", "Contact the board."],
    ["public.claim_open_spot(uuid)", "Talk to a coach.", "Contact the board."],
    ["public.coach_add_player(uuid,uuid,text,text)", "'A coach added you to '", "'You were added to '"],
    ["public.coach_checkin_radar()", "in Coach tools, Setup", "in Club tools, Setup"],
    ["public.coach_invite_staff(text,public.app_role)", "Choose admin or coach.", "Choose admin or PDC."],
    ["public.coach_invite_staff(text,public.app_role)", "'a coach (attendance only)'",
      "'a PDC member (attendance only)'"],
    ["public.coach_post_team_news", "in Coach tools, Setup", "in Club tools, Setup"],
    ["public.coach_remove_compliance(uuid)", "in Coach tools, Setup", "in Club tools, Setup"],
    ["public.coach_save_compliance", "in Coach tools, Setup", "in Club tools, Setup"],
    ["public.coach_save_plan(uuid,jsonb)", "in Coach tools, Setup", "in Club tools, Setup"],
    ["public.coach_save_plan_times(uuid,jsonb)", "in Coach tools, Setup", "in Club tools, Setup"],
    ["public.coach_set_read(text,text,text)", "'Took away \"read by a coach\" from '",
      "'Took away the checked mark from '"],
    ["public.coach_set_read(text,text,text)", "'Marked as read by a coach: '", "'Marked as checked: '"],
    ["public.coach_set_skill_note(uuid,text,text)", "'Cleared coach note on '", "'Cleared the private note on '"],
    ["public.coach_set_skill_note(uuid,text,text)", "'Updated coach note on '", "'Updated the private note on '"],
    ["public.coach_set_skill_note(uuid,text,text)", "Keep coach notes to", "Keep notes to"],
    ["public.coach_set_tier(uuid,uuid,date,text)", "in Coach tools, Setup", "in Club tools, Setup"],
    ["public.coach_voting_members()", "in Coach tools, Setup", "in Club tools, Setup"],
    ["public.guard_bookings_pause()", "in Coach tools, Setup", "in Club tools, Setup"],
    ["public.guard_features()", "in Coach tools, Setup", "in Club tools, Setup"],
    ["public.join_problem(uuid,uuid)", "Talk to a coach.", "Contact the board."],
    ["public.join_problem(uuid,uuid)", "so ask a coach to set one.", "so ask the board to set one."],
    ["public.my_data()", "It leaves out coaches'' notes on your profile ",
      "It leaves out admins'' notes on your profile "],
    ["public.my_data()", "and the coaches'' log of changes ", "and the log of changes the PDC and admins make "],
    ["public.new_account_problem(uuid,timestamp with time zone)", "Ask a coach to clear yours",
      "Ask the board to clear yours"],
    ["public.owed_charge(uuid,uuid)", "They have not allowed coaches to charge their saved card.",
      "They have not allowed Tsunami to charge their saved card."],
    ["public.practice_cancel_guard()", "in Coach tools to cancel", "in Club tools to cancel"],
    ["public.practice_lead_is_staff()", "Pick a coach or an admin to lead", "Pick a PDC member or an admin to lead"],
    ["public.process_teamup_import_queue()", "The coach who started", "The admin who started"],
    ["public.profile_delete_guard()", "in Coach tools instead", "in Club tools instead"],
    ["public.queue_first_practice_messages()", "The coach can''t check you in", "We can''t check you in"],
    ["public.queue_first_practice_messages()", "Look for the coach.", "Look for the person leading practice."],
    ["public.refuse_tier_changes_when_off()", "in Coach tools, Setup", "in Club tools, Setup"],
    ["public.remove_after_practice(uuid)", "Only a coach or whoever suggested it can remove this.",
      "Only whoever suggested it, the PDC or an admin can remove this."],
    ["public.require_feature(text,text)", "in Coach tools, Setup", "in Club tools, Setup"],
    ["public.reserve_coach_charge", " (added by a coach)", " (added at practice)"],
    ["public.run_tournament_payments()", "Talk to a coach if", "Contact the board if"],
    ["public.save_after_practice", "Only coaches and players with a spot can suggest a place.",
      "Only players with a spot, the PDC and admins can suggest a place."],
    ["public.self_check_in(uuid,text)", "Ask a coach to add you.", "Ask the person checking people in to add you."],
    ["public.self_check_in(uuid,text)", "yet. Ask a coach.", "yet. Ask the person leading practice."],
    ["public.self_check_in(uuid,text)", "The coach has it on their check-in screen.",
      "Ask the person checking people in for it."],
    ["public.staff_referees(uuid)", "in Coach tools, Setup", "in Club tools, Setup"],
    ["public.staff_set_referee(uuid,text)", "in Coach tools, Setup", "in Club tools, Setup"],
    ["public.start_tournament_payment(uuid,uuid)", "Talk to a coach about paying.",
      "Contact the board about paying."],
    ["public.tournament_join_problem(uuid)", "Talk to a coach.", "Contact the board."],
    ["teamup.apply(uuid,uuid)", "A coach ended", "An admin ended"]
  ]$json$;
  edit jsonb;
  target regprocedure;
  source text;
begin
  for edit in select value from jsonb_array_elements(edits) loop
    -- A name without its arguments must belong to one function only: to_regproc finds nothing when there are two.
    target := case when strpos(edit ->> 0, '(') > 0 then to_regprocedure(edit ->> 0)
                   else to_regproc(edit ->> 0)::regprocedure end;
    if target is null then raise exception 'There is no function %.', edit ->> 0; end if;
    source := pg_get_functiondef(target);
    if strpos(source, edit ->> 1) = 0 then
      raise exception 'The words "%" are not in %.', edit ->> 1, edit ->> 0;
    end if;
    execute replace(source, edit ->> 1, edit ->> 2);
  end loop;
end;
$do$;
