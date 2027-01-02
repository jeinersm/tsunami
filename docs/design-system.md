# Design system

The look is built from a small set of named steps at the top of `site/styles.css`. Open the app at `#styleguide` to see
every step and part in light and dark. Nothing in the app links to that page.

## Steps

| Kind    | Names              | Sizes                               |
| ------- | ------------------ | ----------------------------------- |
| Text    | `--fs-1` to `-6`   | 12, 14, 16, 20, 28, 36 px           |
| Space   | `--sp-1` to `-8`   | 2, 4, 6, 8, 12, 16, 24, 64 px       |
| Corners | `--r-1` to `-3`    | 8 px small parts, 12 px boxes, 16 px cards |
| Corners | `--r-pill`         | badges, bars and round things       |

- Text people read is 16 px, small print 14 px. 12 px is only for labels and badges.
- The colors and what each is for are in the comment at the top of `site/styles.css`.

The June Pride accent is a 2 px stripe at the bottom of the header on signed-in player pages such as Practices,
Training and Tournaments. It follows the Pacific calendar. The header text and backgrounds use the active theme.

## Rules

- Every text size, padding, margin, gap and corner uses a step. If none fits, use the nearest one.
- A screen has one main button (`.btn.primary`) at most. Everything else is plain or quiet (`.ghost`).
- Everything you tap is at least 44 by 44 px, except links inside a sentence. The team picker, where 2 to 4 teams share a
  phone's width, and the caps in the play editor may go down to 24.
- Short screens count as much as narrow ones. An iPhone Duo leaves Safari 382 by 580 px closed, 594 by 368 closed and on
  its side, and 385 by 571 for each of two windows. What stays on screen while you scroll takes a third of that at most.
- Color never carries a meaning alone. On a pool diagram offense is a ringed circle, a player in front of the goal has a
  double ring, defense is a dashed square and the goalie a plain square (`capNode` in `site/pool-svg.js`).
- Everything works from a keyboard. Buttons that share a word ("Edit") get an `aria-label` that says which one ("Edit
  tier Member"), and a tap that swaps part of a page moves focus to what it opened.
- Something waiting for the player is a row in the "needs you" area (`need(...)` in `site/booking.js`): what, by when,
  and one button. A banner is only for something they can do nothing about, or that belongs to one page.
- An error goes where it happened and stays: under its field (`showProblem(message, field)`, or throw `fieldError` inside
  `act()`), otherwise beside the button that was tapped. A toast only confirms something short. `site/problems.js` does
  the placing.
- A page with many parts keeps what people came for in view and puts the rest in rows that open on tap (`.fold`). Each row
  says how things stand under its name, so most visits need no tap.
- An explanation before a screen's content is one line, two at most on a phone. The rest goes behind "How this works":
  `explain(line, more)` in `site/view-helpers.js`. Keep what costs someone money or a spot in the visible line.
- Anything that takes more than a moment says what it is doing from the tap: `act(work, done, { doing: "Saving your spot…" })`.
  Leaving for Stripe goes through `leaveFor(url)`, which keeps the words up while its page loads.
- While part of a page loads, show grey shapes of it: `loading(words, rows)` in `site/view-helpers.js`. The words are for
  screen readers. No spinners.
- While a whole page loads, show the pool: `loadingPage(words)` in the same file, with a line under it that changes. The
  lines are jokes about getting in the water, one short sentence each. After 12 seconds it says that it's taking longer than
  usual. A page that opens within 0.3 seconds never shows it. When there is something real to show, such as the practices
  saved on the phone, that goes under the pool in place of the grey shapes.
- Motion says what happened, in 0.2 seconds or less: a new screen fades in, a dialog or message rises from the foot of the
  screen, a pressed button gives a little. Redrawing the same screen moves nothing, and neither does anything with Reduce
  Motion on. Motion started from JavaScript has to check that setting itself.
- An inline style is only for something worked out as the app runs, such as the width of a bar. Anything else is a class.
- To hide something, use the `hidden` attribute.
- A new kind of part goes in `site/styleguide.js` too.

`tests/site/palette.cjs` checks the steps, the contrast and the inline styles. The browser suite checks the main button, and
`tests/site/taps.cjs` the tap sizes.
The few fixed measurements it allows are listed, with the reason, in that file.

## Navigation

- The bar is on every page once someone is signed in: Schedule, Training, Team, and Club for staff. It marks the section
  the page is in. Account opens from the menu at the top. It is in no section, so nothing is marked.
- Schedule is one list in date order: practices, tournaments, socials and team events. What someone has to do comes
  first and stays until it's done, then their next practice, then the list. A row says enough to choose, and has Sign up.
- Each practice, tournament and event has its own page. A practice's page (`#practice-<id>`, `practicePage` in
  `site/practice-card.js`) has everything about it: signing up, who's going, the plan, the warm-up, and the staff tools
  for people who have them. An alert or email about a practice opens that page.
- Each section's own page starts with its drawing and its name, and has no back link. Schedule and Training have a low
  one (`.low`), so what people come for is near the top.
- Training is this week's workout, your position, and three buttons: Work out, Learn and Play. It fits on one phone
  screen. A new page goes in one of the three (`site/training.js`), not on Training itself. Its back link goes to the
  page that lists it (`LISTED` in `site/guide-parts.js`).
- Club opens on what needs doing, then Practices, People, Money and Setup (`site/club-home.js`). For PDC members without
  admin access it opens on Plan practices, with Attendance below. A new staff page goes in one of those groups.
- Account starts with what people come to do ("I want to"), then everything else.
- Every other page has one link back, first on the page, to the page above it. That page is in the section the bar marks.
  Its title has no drawing.
- A page is called the same thing in its title, in the row that opens it and in search.
- Old links keep working. When a page moves, its old address opens the new place.
- A new section page goes in `primaryNav` (`site/app.js`) and in the list in `tests/site/scenarios/navigation.cjs`.
- To switch between up to four parts of a page, use the grey bar (`.seg`). To filter a list, or with more choices than
  that, use the round buttons (`.filters`). A part that opens on the page is a `.fold`.
- Each thing lives on one page, and the others link to it. Workouts, stretches and warm-ups on land, with their clock and
  log, are in Train at home. The guides explain, and open Train at home for the doing.
- The swimmers from Train at home show how to do something. The narwhal is for posters, loading and jokes.
- A link can open one part of Swim sets & drills: `#sets/goalie`, `#sets/solo`, `#sets/drills`, `#sets/scrimmage`, or one
  swim for a whole practice, such as `#sets/swim-sprint`.

## Words

For everything people read: screens, emails, notifications and database error messages.

- Write for someone who has never seen the screen. Say what the thing is and what it lets them do, in a whole sentence
  with a subject. "The list is hidden. Introductions are kept." fails, because nothing says which list.
- A switch's description (`about` in `site/coach-features.js`) says what the feature does, and reads the same on or off.
- The line under a heading makes sense without the heading: "Choose who can see players' names", not "On practice
  rosters and cards".
- Put one idea in a sentence. Don't join sentences with a semicolon or a dash, and don't stack exceptions in one sentence.
- Leave out reassurance ("nothing changes until", "nobody loses a spot") unless the reader has to decide something with it.
  Then say what happens.
- Leave out how it was built: no "queued", "staged", "publication", "worker" or "sync" for something a player or coach does.
- Say what a thing does, not what it doesn't ("only X, never Y").
- Use the ordinary word for a button or a problem: "Needs review", "Share image", "The import failed". No cute names, and no
  questions as headings ("Need it?").
- Don't call anyone a coach: Tsunami has none. The board decides, refunds and fixes accounts ("contact the board"), and one
  person from it is "a board member". Tsunami charges cards. The people who help with practices are the Player Development
  Committee: write the full name first on each page or email, then PDC. Whoever runs tonight's practice is "the person
  leading practice". Lines about who can see private details name everyone who can.
- Say the useful thing and stop. These all read as written by AI, so rewrite them:
  - A closing line that sounds wise and tells the reader nothing: "Your hips are the shot", "A pass that never arrives can't
    hurt you".
  - A contrast for effect: "You don't have to get all the way around. You have to get somewhere better." Say the second half.
  - Three short parts in a row as a description: "Hold the spot, pick the shot, earn the kickout". Say what the page teaches.
  - A description that teases: "The part of the job they hate". Say what's in it.
  - A joke added to the end of an instruction. Keep jokes for the places below, where nobody needs the line to know what to do.
- Pool talk is how people say it on deck. No "crisp passes", "communicate and execute" or "pass patience".
- Notifications are "notifications", never "phone alerts" (a tester looked for a place to enter a phone number) or
  "in-app".
- Call it "the app", not "this website" (James, Dec 31). "How notifications work" is the one place that explains it opens in
  the browser, with nothing to download.
- US English: color, check and uncheck, expiration, canceled.
- The jokes in milestones, empty lists and holidays are on purpose. Payments, refunds, safety and alerts get none.

## Sources

James (2026-12-31): the more sourcing in the app, the better. `site/sources.js` is the one way to show it.

- `cite("USA Water Polo, WP 22.9", link)` goes right under a rule, a number or health advice that someone could question.
- `whereFrom([...sources], note)` goes at the bottom of a page or chapter: a closed fold named "Where this comes from". Books
  that more than one training page uses are in `guide-sources.js`, with what each skill, lesson and page of swim sets took from
  them. Keep other lists beside the page's words.
- A team name's explanation in `team-names.js` ends with the Wikipedia article that backs it. Leave the article out when it
  doesn't.
- Cite only a page that somebody opened and read. `read` is the day, kept in the code and never shown (James, January 1,
  2027). `backs` says in one plain sentence what the source
  backs on this page.
- When two sources disagree, say so on the page. When something is only how Tsunami does it, say that in `note`. A joke or an
  opinion needs no source.
- Prefer a rulebook, a medical body or a study over a blog, and never promise more than the source does.
