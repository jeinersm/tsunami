-- Coaching review: add practice skills to the shared checklist. Keep existing skill IDs for saved statuses and notes.
update public.skills
set title = '2 m box, 5 m and 6 m lines',
    summary = 'Explain the goal area, the 5 m penalty mark, and the 6 m line for direct free-throw shots.'
where id = 'rec-rules';

insert into public.skills (id, tier, category, title, summary, sort) values
  ('rec-free-throw', 'recreational', 'Ball control', 'Restart with a free throw',
    'Create room with a hip pivot, put the ball visibly into play, then pass or dribble under light pressure.', 25),
  ('rec-treading-pass', 'recreational', 'Passing', 'Catch and pass while treading',
    'Keep hips up on eggbeater, catch the ball dry, and return a pass without losing height.', 35),
  ('int-man-down', 'intermediate', 'Team systems', 'Five-player defense basics',
    'On an exclusion, find your spot, guard the passing lanes, and shift together as the ball moves.', 145),
  ('int-field-block', 'intermediate', 'Defense', 'Block the shooting lane',
    'Get upright, show a high blocking arm, and stay in the lane the goalie asks you to cover.', 155),
  ('comp-draw-exclusions', 'competitive', 'Offense', 'Draw exclusions with legal position',
    'Win inside water at set or on a drive. Seal with your hips '
    'and show your hands without grabbing or pushing off.', 215),
  ('comp-man-up-clock', 'competitive', 'Game IQ', 'Manage the 6-on-5 clock and re-entry',
    'Track both clocks, work for a clean shot, '
    'and call who picks up the returning defender or covers the counter.', 235);
