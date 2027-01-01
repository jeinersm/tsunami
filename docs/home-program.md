# The at-home program

Train at home (`#at-home`) is a 12-week strength program for people who play water polo. This page says how it was put
together, for the coach who reviews it and for anyone who changes it.

## Shape

- Three sessions a week: legs & hips, shoulders & core, whole body. One swim a week is extra.
- Three blocks of four weeks. Weeks 1 to 4 teach the exercises, 5 to 8 build strength, 9 to 12 add speed and jumps. The
  number of sets goes from 2 to 3 and drops back in weeks 4, 8 and 12. It never goes above 3 (see "Sources").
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

A review of eight studies found people got about as strong with bands as with weights and machines (Lopes 2019). A band that
slips or snaps can hurt an eye (Satheesh 2026), so "Before you start" says to check the band and keep your face out of its way.
Out of seven exercises, turning a light weight up while lying on the side worked the muscles that slow a throw the most
(Reinold 2004), which is why the dumbbell version has it. Which exercise replaces which is judgment.

## Sources

James, December 31, 2026: "the more sourcing everywhere in this app the better". `site/home-sources.js` has every study, guide
and handout, with what it backs and the day somebody read it, and the pages show them: a small "From" line under a piece of
advice, "Why it's here" on a few exercises, and "Where this comes from" at the bottom of each page. Before you cite something
new, open it and read it. When only the summary was open to us, the source says so. The tests fail if a source isn't used.

None of the studies tested this program. What they back:

- **How much (ACSM 2026).** Bands, circuits and workouts at home all build strength. Two or three sets is enough, twice a week
  or more for each big muscle group, and more sets add little. An earlier version of this program went up to 4 sets, so
  weeks 6, 7, 10 and 11 now ask for a heavier band or a harder version instead. Power work should be fast and short, 24 reps
  or fewer in all, and the jumps here are 15 at most on each leg.
- **Rest (Singer 2024).** More than a minute between sets helps muscles grow a little, and more than a minute and a half adds
  nothing. The workout counts down 60 seconds.
- **A lighter week every fourth week** is common practice. The studies we found don't show that it's better or worse.
- **Swimmers (Mou 2026).** In 37 studies of young competitive swimmers, core, jump and strength training on land each made
  them a little faster.
- **Shoulders.** Ten weeks of band and light weight exercises gave 46 water polo players steadier shoulders that moved further,
  and only some of the strength tests went up (Asal 2026). Handball teams that did shoulder exercises had fewer shoulder problems (Andersson
  2017), but a review that put three handball studies together found no clear drop in injuries (Yonneau 2025). So the app says
  what the exercises work on, and never that they prevent injuries.
- **Groin.** In a survey of 153 water polo players, 38% had shoulder pain and 33% had hip or groin pain (Girdwood 2021). Soccer
  teams that did one inner thigh exercise three times a week before the season, and once a week during it, had 41% lower odds
  of groin problems (Harøy 2019). In rink hockey, players who did it more often had just as many (Quintana-Cepedal 2026). The
  inner thigh lift is here once a week, starting small. A 2025 review that is often cited for this (PMC12363431) was
  retracted, so don't use it.
- **Eggbeater.** In 12 players, hips that open and bend further and knees that move faster went with more lift (Oliveira 2015). In
  22 players, the better kickers turned their feet at the right moment (Kawai 2026).

**Your health.** Who should see a doctor first follows the American College of Sports Medicine (2015) and the NHS: it depends on
how active someone is, symptoms, and heart, kidney or metabolic disease, and not on age. The emergency signs for chest pain
are the NHS's. The two weeks before seeing someone about pain is the NHS's advice for shoulders, used here for everything. In
contact sports a shoulder mostly slips forward with the arm out to the side and turned back (Lau 2026), which is where the
doorway stretch puts it, so the three stretches to skip with a loose shoulder are our reading of that. The pregnancy advice is
from the NHS and a 2024 review (Duchette).

**Trans and nonbinary players.** A closed section covers binding, tucking, hormones and surgery, and opening it is not recorded.

- Binding: Trans Lifeline says to exercise only in a binder made for it or a size up, and that some people wear a sports bra.
  Callen-Lorde says no duct tape or elastic bandages, and never to go down a size. A review of 34 articles found that binding
  hurts many people and helps many people live their lives, and trans athletes said sport in a binder hurt. So the app says what
  is safest and then how to do it more safely, because some people won't train without one.
- Tucking: a review of 18 studies found pain and skin problems, and very little research. The emergency advice is the NHS's.
- Hormones: in a review, strength went up or stayed the same on testosterone and went down or stayed the same on estrogen, mostly in the
  first year (Nørlund 2026). A higher risk of tendon injuries on testosterone is possible and not proven (Farzam 2026).
- Top surgery: UW Medicine's handout (May 2025) gives the 4 weeks, the 8 pounds and the wait for the pool. Other surgeons differ.

Trans and nonbinary teammates and a clinician should read this section.

The movements were compared in December 2026 with guides from the American Academy of Orthopaedic Surgeons, Cleveland Clinic,
UMass Memorial, the NHS, the University of Calgary, Human Kinetics, NASM, Hinge Health and others, mostly read as search
summaries. They aren't listed in the app for that reason. No physical therapist has checked the drawings or the steps.

The reps, the order and which exercises go together are judgment, and a physical therapist should read them.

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
side with more rest than work, then overhead strength, core and eggbeater again on tired legs. It trains what went with more
lift in eggbeater: hips that open and bend, and fast knees (Oliveira 2015). We found no study of a dryland program for
goalies, so the choice and order are judgment. Wall blocks are left out because they need a
ball and an outside wall. Someone who picks Goalie in the 12 weeks gets this class on the days when others get Eggs
Benefit. A goalie should read it too.

**Skiing.** The ski classes train slow and held leg strength, hamstrings, core, one-leg balance and soft sideways landings.
A program of core and knee control exercises at Swedish ski high schools went with fewer ACL injuries (3.9% of skiers, against
8.1% before; Westin 2020). Those were young racers, compared with earlier seasons. A 2013 review found very little research
on training for people who ski for fun (Hébert-Losier). So the app says the classes get legs ready, and doesn't say they
prevent injuries. After four hours of skiing, the muscles that slow someone down were weaker for at least a day (Koller
2015), which is what Après and its advice to stop early are for.

Everyone gets a countdown to the team's trip, March 11 to 14, 2027 (`TEAM_TRIP` in `site/home-classes.js`). Someone can pick
their own dates or say they aren't going. Until the ski plans start, everyone going does the same class each week, and it
gets harder toward the trip (`teamClass` in `site/home-today.js`). A team event with "ski" in its name shows that class
too, so people can train together.

The ski plan counts back from the first day of skiing: a class every other day for up to four weeks, the class with no
jumping three days before, and a stretch the day before. That spacing is judgment. The physical therapist who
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

A panel of stretching researchers (Warneke 2025) agreed on holds of 30 seconds to 2 minutes, two or three in a day, to get
more flexible, and not to hold one for more than a minute right before sprinting or jumping. They agreed that
it isn't a way to prevent injuries, recover faster or fix posture, so the app doesn't say it is. A review of 189 studies found gains up to about 4 minutes in a day
and 10 minutes in a week for a muscle (Ingram 2025). So the app asks for most days rather than one long session, and keeps the long holds away from practice.

Warming up in the water beats warming up only on land for water polo players (Dias 2026), so Bend and Snap says to do both.
College athletes with a stiff shoulder who stretched the back of it every day for eight weeks could move it further (Chepeha 2018). They did it lying on
that side, which is the harder version of the cross-body stretch. We found no study of passing a towel overhead and behind, or of
the upper back over a rolled towel. Which stretch goes where, and the order, are judgment, for the physical therapist who reads
the program.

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
- `site/exercise-outfits.js` has what three of the swimmers wear. The headscarf covers hair, ears and neck, with long sleeves
  and leggings, so keep them that way in every exercise. There are two drag queens. `queen` is an aerobics queen, with big
  rolled curls, a padded leotard over leopard tights, a belt and leg warmers. `elf` is an ice elf, with long ears, pale
  blue skin, blonde pigtails with pompoms and zebra tights. Give both of them exercises where their face stays in view,
  because their hair hides it when they look down. None of the three is ever the joke.
- `who` in `exercise-moves.js` picks the player, and `socks` gives them another pair. Most socks are pride flags: rainbow,
  trans, lesbian, gay men's, bi, pan, asexual, aromantic, nonbinary, genderqueer, genderfluid, agender, intersex and bear.
  Two players stay in plain white so the flags stand out. The Progress Pride flag is on the towel in one exercise, and
  nowhere else. Check a new flag's stripes and their order against two sources.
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
- `site/home-sources.js` has the sources, which pages list them and what backs each class. `site/sources.js` draws them, and it's the
  same file the training guides use.
- Changing an exercise, a class or the weeks takes away "Checked by Tsunami" until someone checks it again.
- `tests/site/home-training.cjs` fails if an exercise has no drawing, isn't used, or needs a clock it doesn't have.
- The log, badges and jokes are in `site/home-log.js`. It is saved in the browser under `tsunami.home_program`.
  Signing out puts it away under that person's id, because it has no other copy, and signing in again brings it back.
  Closing the account erases it.
