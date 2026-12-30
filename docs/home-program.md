# The at-home program

Train at home (`#at-home`) is a 12-week strength program for people who play water polo. This page says how it was put
together, for the coach who reviews it and for anyone who changes it.

## Shape

- Three sessions a week: legs & hips, shoulders & core, whole body. One swim a week is extra.
- Three blocks of four weeks. Weeks 1 to 4 teach the exercises, 5 to 8 build strength, 9 to 12 add speed and jumps. The
  number of sets goes up within a block and drops in weeks 4, 8 and 12.
- Every exercise has an easier, a standard and a harder version, like the drill bank. Nothing is set by gender, age or
  weight, and the four tests compare a person only with themselves.
- Goalies get corner reaches and wall blocks where field players fake and pass. Someone with no band or ball gets
  exercises without one.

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

The strength studies are about handball, soccer and general adults. None tested this program. The sets, reps and order are
judgment, and a coach or physical therapist should read them.

## Changing it

- Exercises, weeks and tests are in `site/home-exercises.js`. The drawings are in `site/exercise-art.js`: a pose says
  where the hips, chest, hands and feet are, and the code works out the knees and elbows.
- `tests/site/home-training.cjs` fails if an exercise has no drawing, isn't used, or needs a clock it doesn't have.
- The log, badges and jokes are in `site/home-log.js`. It is saved in the browser under `tsunami.home_program`.
