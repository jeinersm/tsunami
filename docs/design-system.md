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

## The curtain

"Hide" in the menu bar turns the screen into a plain swim schedule, with no team, names or spots, until someone taps Back
(`site/curtain.js`). It uses the phone's own font and none of the club's colors, title or icon. Nothing on it may give the
team away. The browser still shows the address, and an app installed on the Home Screen keeps its name and icon there.

## Rules

- Every text size, padding, margin, gap and corner uses a step. If none fits, use the nearest one.
- A screen has one main button (`.btn.primary`) at most. Everything else is plain or quiet (`.ghost`).
- Everything you tap is at least 44 by 44 px, except links inside a sentence. The team picker, where 2 to 4 teams share a
  phone's width, and the caps in the play editor may go down to 24.
- Color never carries a meaning alone. On a pool diagram offense is a ringed circle, a player in front of the goal has a
  double ring, defense is a dashed square and the goalie a plain square (`capNode` in `site/pool-svg.js`).
- Everything works from a keyboard. Buttons that share a word ("Edit") get an `aria-label` that says which one ("Edit
  tier Member"), and a tap that swaps part of a page moves focus to what it opened.
- Something waiting for the player is a row in the "needs you" area (`need(...)` in `site/booking.js`): what, by when,
  and one button. A banner is only for something they can do nothing about, or that belongs to one page.
- An error goes where it happened and stays: under its field (`showProblem(message, field)`, or throw `fieldError` inside
  `act()`), otherwise beside the button that was tapped. A toast only confirms something short. `site/problems.js` does
  the placing.
- An explanation before a screen's content is one line, two at most on a phone. The rest goes behind "How this works":
  `explain(line, more)` in `site/view-helpers.js`. Keep what costs someone money or a spot in the visible line.
- Anything that takes more than a moment says what it is doing from the tap: `act(work, done, { doing: "Saving your spot…" })`.
  Leaving for Stripe goes through `leaveFor(url)`, which keeps the words up while its page loads.
- While something loads, show grey shapes of it: `loading(words, rows)` in `site/view-helpers.js`. The words are for screen
  readers. No spinners.
- Motion says what happened, in 0.2 seconds or less: a new screen fades in, a dialog or message rises from the foot of the
  screen, a pressed button gives a little. Redrawing the same screen moves nothing, and neither does anything with Reduce
  Motion on. Motion started from JavaScript has to check that setting itself.
- An inline style is only for something worked out as the app runs, such as the width of a bar. Anything else is a class.
- To hide something, use the `hidden` attribute.
- A new kind of part goes in `site/styleguide.js` too.

`tests/site/palette.cjs` checks the steps, the contrast and the inline styles. The browser suite checks the main button, and
`tests/site/taps.cjs` the tap sizes.
The few fixed measurements it allows are listed, with the reason, in that file.
