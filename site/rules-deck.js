// @ts-check
// "Before you referee a scrimmage", one page of the rules guide (rules-guide.js). It's kept on the phone, so it opens at a pool
// with no signal (sw.js, offline-page.js).
import { big, list, p } from "./guide-parts.js?v=__BUILD__";
import { h } from "./view-helpers.js?v=__BUILD__";

/** One page to read at the pool before refereeing a scrimmage. */
export const DECK = [
  {
    title: "Before you start",
    items: [
      "Count both teams. Seven each, with one goalie.",
      "Rings, watches and other jewelry come off. Nails are short.",
      "Caps are tied under the chin.",
      "Show everyone the corner where a kicked-out player waits.",
      "Say how long you're playing, and who's keeping score.",
    ],
  },
  {
    title: "Where to stand",
    items: [
      "On the side of the pool, where you can see the ball and the front of the goal.",
      "With two referees, take one side each. You lead when the attack goes to your right.",
      "Walk with the ball. You can't see much from a chair.",
    ],
  },
  {
    title: "When you see something",
    items: [
      "Whistle first, loudly. Then point.",
      "Not holding the ball and got grabbed? Kickout.",
      "Holding the ball and got grabbed? Nothing.",
      "Inside 6 m, facing the goal and about to score? Penalty shot.",
      "A push, two hands, a hand on the wall? Ordinary foul.",
      "Would the whistle help the team that fouled? Let it go.",
    ],
  },
  {
    title: "When you aren't sure",
    items: [
      "Call what you saw. If you didn't see it, don't call it.",
      "Both at once, and you can't tell? Throw the ball in for both.",
      "Explain it in one sentence, then start again. New players want to know why.",
      "If someone disagrees, tell them what you saw and start the game again.",
    ],
  },
  {
    title: "Stop the game right away",
    serious: true,
    items: [
      "Someone is hurt, bleeding or calling for help.",
      "Someone kicked, hit or tried to hurt another player. They're out of the scrimmage.",
      "Someone uses a slur, or keeps calling a teammate by the wrong name or pronouns on purpose. Get whoever is leading practice.",
    ],
  },
];

/** Shown at the top of every page of the rules guide until a referee has read it and signed it off. Then make this return null. */
export const notChecked = () =>
  p("No referee has checked this guide yet. The calls come from the official rulebook.", "muted");

export const deckPage = () => [
  notChecked(),
  p("Nobody starts out good at this. Whistle loudly, and explain your calls calmly.", "guide-lead"),
  ...DECK.map(({ title, items, serious }) =>
    h("section", { class: serious ? "msg err" : "panel" }, big(title), list(items))
  ),
];
