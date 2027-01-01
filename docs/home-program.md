# The at-home program

Train at home (`#at-home`) is a 12-week strength program for people who play water polo. This page says how it was put
together, for the coach who reviews it and for anyone who changes it.

## Shape

- Three sessions a week: legs & hips, shoulders & core, whole body. One swim a week is extra.
- Three blocks of four weeks. Weeks 1 to 4 teach the exercises, 5 to 8 build strength, 9 to 12 add speed and jumps. The
  number of sets goes up within a block and drops in weeks 4, 8 and 12.
- Every exercise has an easier, a standard and a harder version, like the drill bank. Nothing is set by gender, age or
  weight, and the four tests compare a person only with themselves. The three versions have their own drawings, and people
  see the one they picked (James, December 31, 2026).
- Every exercise is written for someone who has never done it and has nobody to ask (James, December 31, 2026): numbered
  steps, where they'll feel it and a common mistake. "New to working out?" explains words such as rep, set and plank.
- Goalies get corner reaches and wall blocks where field players fake and pass. Someone with no ball gets sessions
  without the ball work.

## Bands, body weight and dumbbells

People pick what they have, on the Program tab or on any session, class or exercise list, and it stays that way until they
change it. Each version trains the same muscles in the same order, with the same sets and reps, so the 12 weeks and the
classes don't change.

- **Bands** is the usual version and what someone gets until they pick. `site/home-exercises.js` has it.
- **Body weight** needs a floor, a wall, a doorway, a chair, a pillow and a towel. **Dumbbells** needs one, or two for a few exercises.
  `site/home-gear.js` has only what these two change. A change with a name is another exercise and has its own drawing. The
  others change a few words, such as the harder version of a wall sit.
- In a class, warm-ups and cool-downs never use a weight, and the stretch classes are body weight for everyone, so they
  don't ask what someone has. Push-ups and glute bridges stay the same in classes,
  because people count their push-ups and there's little time between exercises. No version jumps with a weight.
- The log says which version it was, and "Last time" in a workout only shows sets done with the same equipment.
- `tests/site/home-training.cjs` fails if a version asks for something its people don't have.

Read as search summaries in December 2026: a review of eight studies found bands build strength about as well as machines
and weights (Lopes and others, SAGE Open Medicine 2019). In a study of seven exercises, turning a light weight up while
lying on the side worked the muscles that slow a throw the most (Reinold and others, 2004, PubMed 15296366). Bands that
snap or slip cause eye injuries (University of Utah Health), so "Before you start" says to check the band and keep your
face out of its way. Which exercise replaces which is judgment. The coach or physical therapist who
reads the program should read all three versions.

## Why these exercises

Read as search summaries of the papers, not the full papers, in December 2026:

- **Shoulders.** Reviews of water polo put shoulder injuries at 24% to 51% of players. A warm-up with rotation, shoulder
  blade and upper-back work, three times a week, lowered shoulder problems in elite handball players (Andersson and
  others, Br J Sports Med 2017, 660 players). That is why every session has band or shoulder blade work.
- **Groin.** One inner thigh exercise with three levels, three times a week before the season, went with a 41% lower risk
  of groin problems in soccer players (Harøy and others, Br J Sports Med 2019). Water polo players report a lot of hip
  and groin pain, and heavy eggbeater is a likely reason. That is why the inner thigh lift is here, starting small.
- **Strength at home.** The American College of Sports Medicine's 2026 position stand says bands, body weight and home
  sessions work, and that training each major muscle group twice a week matters more than a complicated plan.

- **Trans and nonbinary players.** A closed section covers binding, tucking, hormones and surgery, and opening it is
  not recorded. University binding guides say not to exercise in a binder or say to use a sports bra. Top surgery
  handouts (Kaiser Permanente, University of Washington) hold off lifting overhead for 2 to 4 weeks and swimming until
  the incisions heal, often 4 to 6 weeks. A review of 15 studies found strength goes up or stays the same on
  masculinizing hormones and goes down or stays the same on feminizing ones, mostly in the first year. The advice on
  tucking and on adding weight slowly on testosterone is judgment: there is little research. Trans and nonbinary
  teammates and a clinician should read this section.

The movements were compared in December 2026 with guides from the American Academy of Orthopaedic Surgeons, Cleveland Clinic,
UMass Memorial, the NHS, the University of Calgary, Human Kinetics, NASM, Hinge Health and others, mostly read as search
summaries. No physical therapist has checked the drawings or the steps.

The strength studies are about handball, soccer and general adults. None tested this program. The sets, reps and order are
judgment, and a coach or physical therapist should read them.

## Classes

The Classes tab has twenty-two classes that run by themselves on a clock, like a class at a studio: seven for any time of
year, six for a ski trip and nine for stretching and mobility. What they borrow is the shape (stations, work and rest by the clock, blocks that swap between fast and
floor work, colored light, one screen for a group), not any studio's workouts or names.

- A class is a list of blocks in `site/home-classes.js`. Each block has its stations, work and rest seconds, and rounds.
  `site/home-class.js` runs it. An exercise done on one side says "Switch sides" halfway, and the rest get a few words on the screen. `site/home-studio.js` is the tab itself and `site/home-posters.js` has the posters and the trail map.
- `count` names the exercise people count in its last round. That number goes in their log, and the class page shows their
  best. With friends there's no count, because everyone ends on a different exercise.
- Before every exercise the screen says "Rest" or "Get ready", the drawing of what's next is faded and marked "Just watch
  for now", and the room is dark. The room lights up and the screen says "Go" when it's time to move (James, December 31,
  2026: rests weren't clear). A session from the 12 weeks (`site/home-workout.js`) uses the same screen, posters and music
  buttons as a class, so people learn one thing. The one difference is that nothing moves on until they say a set is done.
- The beeps (`signals` in `site/home-workout.js`) hold one loud, buzzy note, because a soft one is lost under music. They
  play over someone's music, so on an iPhone silent mode mutes them. No web page can beep in silent mode and leave the
  music playing, so people on an iPhone choose: "Over my music" or "In silent mode too". "Hear the beeps" plays them before
  someone starts. A phone can leave the app silent after a visit to another app, so the sound is started again on the next
  tap.
- Every workout and class ends with "That's a wrap": what they did, how it felt, and then a stretch and what's next.
- Music plays in someone's own Spotify or Apple Music. Each class has a playlist for both in `site/home-music.js`, and the
  class adds only beeps, so nothing talks over a song or stops it. The stretches have a slow playlist, Tsunami Low Tide. Playing Spotify inside the app was ruled out in December
  2026: without business approval an app can have six users, and Spotify's rules forbid other sound over its music. The eight
  playlists are Tsunami's own, the same in both apps, and sit in the app owner's accounts. Leave out everything after the
  question mark in an Apple Music address, because it invites people to edit the playlist.
- Today's class comes from the ski plan when there is one. Otherwise it's a different hard class each day, or an easy one
  the day after a hard session.
- With friends, each person starts at a different station and everyone moves one on. The warm-up and cool-down are done
  together.
- The jumps with the most force, squat jumps and fast push-ups, are left out because they need a full minute of rest.
- Classes marked `easy` have no running or jumping. The test checks it.
- Another page can run its own steps on this clock, so people learn one timer. Give `runClass` a class with `own`: each
  station's `name`, `words`, `picture(moving)` and, if it differs from the rest, `seconds`. Leave out `level` and the buttons
  for easier and harder versions go away. Nothing is logged unless that page does it.

**Goalies.** Show Stopper is for goalies and open to everyone: a wide squat and seated eggbeater, short pushes to each
side with more rest than work, then overhead strength, core and eggbeater again on tired legs. A paper on goalies calls
eggbeater their most important skill (Nekooei and Majlesi, 2013), and a Great Britain goalie on swimming.org ties a
flexible upper body to a wider eggbeater and higher jumps. Both were read as search summaries in December 2026. We found no
study of a dryland program for goalies, so the choice and order are judgment. Wall blocks are left out because they need a
ball and an outside wall. Someone who picks Goalie in the 12 weeks gets this class on the days when others get Eggs
Benefit. A goalie should read it too.

**Skiing.** The ski classes train slow and held leg strength, hamstrings, core, one-leg balance and soft sideways landings.
Read as search summaries in December 2026: a program of core and knee control exercises at Swedish ski high schools went
with fewer ACL injuries (3.9% of skiers, against 8.1% before; Westin and others, Front Sports Act Living 2020). Those were
young racers, compared with earlier seasons. A 2013 review in Sports Medicine found no training advice tested on people who
ski for fun. So the app says the classes get legs ready, and doesn't say they prevent injuries.

Everyone gets a countdown to the team's trip, March 11 to 14, 2027 (`TEAM_TRIP` in `site/home-classes.js`). Someone can pick
their own dates or say they aren't going. Until the ski plans start, everyone going does the same class each week, and it
gets harder toward the trip (`teamClass` in `site/home-today.js`). A team event with "ski" in its name shows that class
too, so people can train together.

The ski plan counts back from the first day of skiing: a class every other day for up to four weeks, the class with no
jumping three days before, and a stretch the day before. That spacing is judgment. The coach or physical therapist who
reads the program should read the classes too.

## Stretching and mobility

James asked for a lot more stretching, a series after every practice, and then more again, because "flexibility and
mobility is huge for water polo" (December 31, 2026). There are nine series besides Après:

- **Moving, with short holds or none:** Bend and Snap before practice, Spin Cycle for eggbeater hips and ankles, and Loose
  Cannon for the throwing arm and upper back.
- **Holding:** Wring Out for the pool deck, and Long and Loose, Shoulder Season, Hips Don't Lie, The Deep End and Lights Out
  for home. The Deep End holds everything for a minute or more.

Every session starts with two or three mobility drills and ends with five stretches. The stretches change every week, in
turns of three. Every class cool-down has four or five.

- A series is a class with `stretch: true`. Its blocks come from `ease` in `site/home-classes.js`: every stretch once,
  with the full time on each side when there are two (`each`, and `SIDES` says which have two).
- After a practice someone had a spot in, the Practices page offers Wring Out, from 10 minutes before the end until 30
  minutes after, and then Long and Loose for the rest of five hours (`stretchRow` in `site/practices-view.js`). Opening
  it takes the row away. On the day of a practice, the card on Training also offers Bend and Snap. After it, the card offers Long and Loose for the rest of that day, and the next day it takes
  turns between shoulder exercises and Shoulder Season.

Read as search summaries in December 2026: water polo players lose inward rotation in the throwing shoulder (PMC9145995,
PMC8329310), and stretching the back of the shoulder for eight weeks gave people who throw or serve more of it (PubMed
28731885). Advice for swimmers is to stretch the chest and the sides of the back, with the elbow bent, and not to pull on
the front of the shoulder joint. About a third of water polo players report hip or groin pain (PMC7872447). The American
College of Sports Medicine says to hold a stretch for 10 to 30 seconds, or 30 to 60 for older adults, two or three times a
week or more. A 2024 review of many trials found holding a stretch makes people more flexible than moving through it,
and that more than about 4 minutes in a session, or 10 in a week, added nothing (Sports Medicine). Moving suits a warm-up
better. Eggbeater asks for thighs that turn inward and lift to the side (a preprint on SportRxiv, 227, and advice from a
physical therapy clinic for the sport), which is what the hip circles, hip switches and frog are for. Physical therapy
libraries show the upper back over a rolled towel. We found no source for passing a towel overhead and behind, so that one
is judgment. No trial shows that stretching prevents injuries, so the app doesn't say it does. Which stretch goes where,
and the times, are judgment, for the coach or physical therapist who reads the program.

## What to do today

The card at the top of Training gives one answer (`pickToday` in `site/home-today.js`), and the Classes tab gives the same one
from what it knows. The first of these that fits wins: a practice they booked for today, a stretch if they already trained
today or had practice, the ski trip or their ski plan, an easier class the day after something hard, the next workout if they did one of the 12
weeks in the last 21 days, this week's ski class, and then today's class. Someone who has logged nothing gets Tea Dance,
which has no jumping. The order is judgment too.

The card on Training starts with "Train at home:", because people there haven't opened Train at home yet and a name like
Bunny Slope doesn't say what it is (a tester's feedback, December 30, 2026). The Classes tab leaves that out.

Links open one thing: `#at-home/classes`, `#at-home/bunny` (a class), `#at-home/2-b` (week 2, second session) or
`#at-home/trans` (the section for trans and nonbinary players, already open).

After week 12 someone can start again. Sessions they did before keep counting for badges, and the new ones carry a round
number in the log.

## Changing it

- Exercises, weeks and tests are in `site/home-exercises.js`, and the other two versions in `site/home-gear.js`. 
- `site/exercise-moves.js` says how the player moves in each drawing: a few poses, how long each takes and where the
  camera is. A pose says where the hips, chest, hands and feet are, and the code works out the knees and elbows
  (`site/exercise-figure.js`). `palm` says which way a palm faces when that matters, such as flat on a wall. `site/exercise-art.js` plays the poses. A hand or foot that's on the floor stays where it is
  until a pose lifts it.
- `site/exercise-levels.js` has the easier and harder drawings. Each one says only what's different from the standard one:
  a chair to hold, a backpack, a lighter or heavier band, a slower count, another way to stand. `squat` has them for
  everyone, and `squat-body` for body weight, where that's done another way. The words are in `site/home-exercises.js` and
  `site/home-gear.js`, so change both together. The tests fail if two versions of an exercise use the same drawing.
- The players are solid 3D models, built from code for each picture. `site/exercise-players.js` shapes the cartoon swimmers and
  sea creatures, and `site/exercise-mesh.js` draws them with WebGL, or by hand on a phone that has it turned off. One
  drawing surface serves the whole page, because a phone allows only a few.
- `site/exercise-bands.js` has the bands and towels: around a hand, under a foot, over a door. A band gets thinner and paler
  as it stretches. Where its two ends face different ways, it turns into a cord instead of folding over itself.
- `tests/site/exercise-overlaps.cjs` finds hands, legs, balls, weights, bands and furniture that go through each other, in
  every drawing. If a new pose fails, move the hand or knee a little until it only touches. It also finds anything that is
  suddenly somewhere else, such as an elbow that flips or a hand that turns over at once. If that fails, look for an arm
  that's nearly straight, or two poses with palms facing opposite ways.
- `tests/site/exercise-joints.cjs` finds knees, feet, wrists and necks that bend further than a body can, hands that hide the
  face, and a ball that isn't round. If a knee or a foot fails, check `way` first: for a foot on the floor, leave it out, and
  the knee follows the toes.
- `tests/site/exercise-turns.cjs` finds a hand, an elbow or a knee that spins around in the middle of a move. Each picture of
  it looks fine, so nobody can see it in stills. `exercise-art.js` shares a turn out evenly over the whole move, so this
  fails mostly when two poses point an elbow in opposite directions: bring them closer.
- These checks don't replace looking. Watch a new drawing move, at full size, before it goes in.
- The words under a drawing (`says`) stand out one at a time while it moves. When a movement is too quick to read along,
  they all stay as they are.
- The players are cartoons on purpose. A more realistic version looked uncanny (James, December 31, 2026).
- `site/home-focus.js` says which exercises go with each skill on the checklist, for the two that match the month's focus.
  Claude chose them, so a coach should read the list. `tests/site/coach-reads.cjs` fails if a new skill isn't in it.
- Changing an exercise, a class or the weeks takes away "Checked by Tsunami" until someone checks it again.
- `tests/site/home-training.cjs` fails if an exercise has no drawing, isn't used, or needs a clock it doesn't have.
- The log, badges and jokes are in `site/home-log.js`. It is saved in the browser under `tsunami.home_program`.
  Signing out puts it away under that person's id, because it has no other copy, and signing in again brings it back.
  Closing the account erases it.
