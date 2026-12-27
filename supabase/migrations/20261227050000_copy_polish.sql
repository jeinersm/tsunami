-- Polish player-facing skills descriptions (US English, plain club voice).

update public.skills set summary =
  'Throw catchable dry passes to the hand and wet passes to open water under light pressure.'
where id = 'rec-passing';

update public.skills set summary =
  'Protect the ball with your hip and make accurate passes under pressure.'
where id = 'int-pressure-pass';

update public.skills set summary =
  'Know when to drop toward hole set from the weak side and hold 4-2 spacing on 6-on-5.'
where id = 'int-drop-manup';

update public.skills set summary =
  'Call out and run team zone/drop rotations on defense and clear-out iso spacing on offense.'
where id = 'comp-6on6';

update public.skills set summary =
  'Hold a high, forward-leaning eggbeater base with hands up at the surface.'
where id = 'goalie-base';
