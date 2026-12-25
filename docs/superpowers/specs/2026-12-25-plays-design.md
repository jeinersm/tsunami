# Plays and "Plan for tonight": design

**Asked for by James, Dec 25, 2026:** player development in the app, starting with plays. James tried a phone mock-up and
said to build it, with plays shown to anyone who has been to a practice.

## What it does

- A coach attaches plays to a practice. Players see "Plan for tonight" on that practice's card and open a play from it.
- A **Plays** page lists every play. A play is a drawing of half a pool with numbered players and the ball.
- **Follow my spot:** the player picks a number; everyone else fades and one line says what that spot does.
- Two kinds of play. In a play with **steps**, Back, Play and Next walk through it. In a play **by ball**, tapping who
  has the ball moves the players to where they should be.

## Rules

- The repo is public. No play goes in the code, tests or a migration. James later asked for the first two to be kept in
  `docs/plays/`; ask before adding others.
  Tests use made-up ones. A coach adds a play by opening a file in the app; a play editor comes next.
- **Who can see plays:** coaches and admins after two-step sign-in, and any player who has been to a practice, here or in
  TeamUp. Being there means what it means for season milestones: confirmed, not a no-show, not cancelled, over, and
  not an event. A blocked player can't. Anyone can make an account, so signing in isn't enough.
- Coaches and admins can add, replace, remove and attach plays. Each change is in the activity log. A removed play is
  hidden, not deleted.

## Approaches

1. **Show the coaches' animations as they are.** Quick, but the text is too small on a phone, and nobody can pause or
   follow one spot.
2. **Positions as data, drawn by the app (chosen).** Small, readable in light and dark, works for quizzes later, and an
   editor can write the same data.
3. **A play-drawing service.** A cost, another sign-in, and the plays leave the club's control.

## A play's data

`plays.body`, checked by `play_problem` in the database:

- `steps`: 1 to 40 of `{ say, at, ball, line, shooter, jobs, name }`. Only `at` is required.
- `at`: a position `[x, y]` for each player on a 720 by 415 drawing, goal at the bottom. Offense is `1` to `6`, defense
  `X1` to `X6`, the goalie `G`. A player left out of a step isn't drawn in it.
- `ball`: a position. `line`: 2 to 6 positions for a dotted arrow, in the color of `shooter`.
- `jobs`: what each spot does in this step. `name`: the button's label in a play by ball.

## Not in this version

The editor, quizzes, skills checklist, new player path, workouts, video, news and game stats, in that order.
