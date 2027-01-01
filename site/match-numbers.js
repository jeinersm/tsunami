// @ts-check
// What the numbers say, in Level up (level-up.js): what two studies of top matches counted, and what to do about it. You
// guess first. The percentages in the first two were worked out here from the study's averages; the rest are the study's.
import { big, confetti, p } from "./guide-parts.js?v=__BUILD__";
import { FIELD } from "./field-sources.js?v=__BUILD__";
import { cite, whereFrom } from "./sources.js?v=__BUILD__";
import { fill, h } from "./view-helpers.js?v=__BUILD__";

/** rows are what you guess from, each with its number out of 100. right is the one to pick. bars is what to show when that
 * isn't the same list. given is a row the question already names, so it isn't a choice.
 * @typedef {{ id: string, name: string, ask: string, rows: [string, number][], right: number, bars?: [string, number][],
 *   given?: number, shows: string, means: string, doIt: string, link: [string, string], from: "knockouts" | "rome" }} Finding */

/** @type {Finding[]} */
export const FINDINGS = [
  {
    id: "goals",
    name: "Where goals come from",
    ask: "After regular play, what brings the most goals?",
    rows: [
      ["Regular play", 44],
      ["An extra player", 35],
      ["Penalty shots", 15],
      ["Counterattacks", 4],
      ["Shots right after a foul", 2],
    ],
    right: 1,
    given: 0,
    shows: "Out of every 100 goals",
    means: "More than a third of the goals came right after a kickout, with an extra player.",
    doIt: "Learn where you go when your team gets an extra player, before you work on anything else.",
    link: ["#shooting/extra", "With an extra player"],
    from: "knockouts",
  },
  {
    id: "shots",
    name: "How often each shot goes in",
    ask: "Which of these shots goes in the least?",
    rows: [
      ["Penalty shots", 77],
      ["Counterattacks", 60],
      ["With an extra player", 48],
      ["Regular play", 28],
      ["Right after a foul", 19],
    ],
    right: 4,
    shows: "Goals out of every 100 shots",
    means: "A shot with an extra player goes in almost twice as often as a shot in regular play.",
    doIt:
      "In regular play, one more pass is often worth it. Counterattack shots are rare, less than one a game for each team, so that number is rougher than the others. Those were men's games. In the semifinals and finals of five big women's tournaments, the extra-player number was about the same: 54 for the winners and 44 for the losers.",
    link: ["#shooting/where", "From where you are"],
    from: "knockouts",
  },
  {
    id: "attack",
    name: "How an attack ends",
    ask: "In a close game, six on six, what is the next most common ending after a missed or saved shot?",
    rows: [
      ["A shot that doesn't score", 32],
      ["A kickout on the defense", 23],
      ["The ball is lost", 20],
      ["A foul on the offense", 15],
      ["A goal", 7],
      ["A penalty shot", 2],
    ],
    right: 1,
    given: 0,
    shows: "Out of every 100 attacks in regular play",
    means: "A regular attack earned a kickout about three times as often as it scored.",
    doIt:
      "Count an attack that draws a kickout as a good one. Look for your center forward before you shoot from far out.",
    link: ["#center-forward/kickouts", "Earn the kickout"],
    from: "rome",
  },
  {
    id: "center",
    name: "Who finishes the attack",
    ask: "How many regular attacks end with the center forward?",
    rows: [["About 1 in 6", 17], ["About 1 in 3", 33], ["About half", 50]],
    right: 2,
    bars: [["The center forward", 50], ["The other five together", 50]],
    shows: "Out of every 100 attacks in regular play",
    means: "One player was part of how half of the attacks ended: a shot, a foul drawn, or a ball lost.",
    doIt:
      "If you play center forward, get there early and hold your spot. If you don't, practice the pass in until you can make it from either side.",
    link: ["#center-forward/ask", "Ask for the ball"],
    from: "rome",
  },
  {
    id: "close",
    name: "Winning a close game",
    ask: "In games won by three goals or fewer, what did the winners clearly do more of?",
    rows: [["Counterattack", 9], ["Get an extra player", 20], ["Shoot from the middle, up close", 26]],
    right: 0,
    bars: [["Winners", 9], ["Losers", 3]],
    shows: "Counterattacks out of every 100 attacks",
    means:
      "Winners counterattacked about three times as often. Both teams got about the same share of extra-player attacks. Winners also took a little longer on a regular attack, 22 seconds to the losers' 20.",
    doIt: "When the other team shoots, start swimming before you see where the ball goes.",
    link: ["#flat/counter", "Counterattack"],
    from: "rome",
  },
];

const CITES = {
  knockouts: ["Marković and others, 2025", FIELD.knockouts.link],
  rome: ["Lupo and others, 2012", FIELD.rome.link],
};

/** @param {Finding} f @param {number} top the longest bar stands for this */
const bars = (f, top) =>
  h(
    "div",
    { class: "num-bars" },
    h("b", { text: f.shows }),
    h(
      "dl",
      {},
      (f.bars || f.rows).map(([name, n]) => {
        const bar = h("i", { "aria-hidden": "true" });
        bar.style.setProperty("--part", `${100 * n / top}%`);
        return h("div", {}, h("dt", { text: name }), h("dd", {}, bar, h("span", { class: "num", text: String(n) })));
      }),
    ),
  );

function guesses() {
  let at = 0, got = 0;
  const root = h("div", { class: "num-game", id: "numbers" });
  /** @param {boolean} [focus] */
  const ask = (focus) => {
    const f = FINDINGS[at];
    fill(
      root,
      h("div", { class: "eyebrow", text: `${at + 1} of ${FINDINGS.length}` }),
      h("h3", { class: "guide-big", text: f.name, tabindex: -1 }),
      p(f.ask),
      h(
        "div",
        { class: "guide-answers" },
        f.rows.map(([name], i) =>
          i === f.given ? null : h("button", { class: "btn", text: name, onclick: () => tell(i) })
        ),
      ),
    );
    if (focus) root.querySelector("h3")?.focus({ preventScroll: true });
  };
  /** @param {number} picked */
  const tell = (picked) => {
    const f = FINDINGS[at], right = picked === f.right, last = at === FINDINGS.length - 1;
    if (right) got++;
    fill(
      root,
      h("div", { class: "eyebrow", text: `${at + 1} of ${FINDINGS.length}` }),
      h("h3", { class: "guide-big", text: f.name, tabindex: -1 }),
      h("p", {
        class: right ? "num-right" : "num-wrong",
        role: "status",
        text: right ? "You got it." : `It's "${f.rows[f.right][0].toLowerCase()}".`,
      }),
      h(
        "section",
        { class: "panel" },
        bars(f, Math.max(...(f.bars || f.rows).map((r) => r[1]))),
        p(f.means),
        cite(.../** @type {[string, string]} */ (CITES[f.from])),
      ),
      h(
        "section",
        { class: "panel" },
        h("b", { text: "What to do about it" }),
        p(f.doIt),
        h("a", { class: "link", href: f.link[0], text: f.link[1] }),
      ),
      h("button", {
        class: "btn primary",
        text: last ? "See how you did" : "Next",
        onclick: () => {
          at++;
          last ? end() : ask(true);
        },
      }),
    );
    root.querySelector("h3")?.focus({ preventScroll: true });
  };
  const end = () => {
    fill(
      root,
      h(
        "div",
        { class: "home-cheer" },
        got === FINDINGS.length ? confetti() : null,
        h("small", { text: "Your guesses" }),
        big(`${got} of ${FINDINGS.length}`),
        p(
          got === FINDINGS.length ? "Somebody get this person a whiteboard." : "Every number is in the list below.",
        ),
      ),
      h("button", {
        class: "btn",
        text: "Guess again",
        onclick: () => {
          at = got = 0;
          ask(true);
        },
      }),
    );
    root.querySelector("button")?.focus({ preventScroll: true });
  };
  ask();
  return root;
}

export const matchNumbers = () => [
  p("Two studies counted what happens in top games. Guess first, then see the number.", "guide-lead"),
  guesses(),
  h(
    "details",
    { class: "fold", id: "all-numbers" },
    h("summary", {}, h("span", {}, h("b", { text: "All the numbers" }), h("small", { text: "Without guessing" }))),
    h(
      "div",
      { class: "fold-body num-all" },
      FINDINGS.map((f) =>
        h(
          "section",
          {},
          h("h3", { text: f.name }),
          bars(f, Math.max(...(f.bars || f.rows).map((r) => r[1]))),
          p(f.means),
          cite(.../** @type {[string, string]} */ (CITES[f.from])),
        )
      ),
    ),
  ),
  whereFrom(
    [FIELD.knockouts, FIELD.rome, FIELD.women],
    "We worked out the percentages for goals and shots from the first study's averages. For how an attack ends, we averaged the winners and losers of close games, so it adds up to 99 after rounding. Those two studies are of men's national teams, and the games in Rome were in 2009, when some rules were different. We haven't read one about a mixed team or a club like ours, so our games may look different. What to do about each number is our own advice.",
  ),
];
