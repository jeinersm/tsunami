// @ts-check
// Level up: a shooting game, pool tests, a six-week plan and what match studies say, for anyone who wants to get better
// (#level-up). Each part is in a file of its own.
import { beatGoalie, READS } from "./beat-goalie.js?v=__BUILD__";
import { guide, p, styled } from "./guide-parts.js?v=__BUILD__";
import { TOPICS, watchMe, weekly } from "./level-up-team.js?v=__BUILD__";
import { playLive } from "./live.js?v=__BUILD__";
import { CHALLENGES } from "./live-challenges.js?v=__BUILD__";
import { FINDINGS, matchNumbers } from "./match-numbers.js?v=__BUILD__";
import { poolTests, TESTS } from "./pool-tests.js?v=__BUILD__";
import { GOALS, sixWeeks } from "./six-weeks.js?v=__BUILD__";
import { h, rowLinks } from "./view-helpers.js?v=__BUILD__";
export { styled };

/** The chapters that take weeks. Every other one is something to play for a few minutes. */
const WEEKS = ["six-weeks", "test", "watch"];
const row = (/** @type {import("./guide-parts.js").Chapter} */ c) => ({
  href: "#level-up/" + c.id,
  title: c.title,
  desc: c.line,
});
const TWO_SECONDS = {
  href: "#two-seconds",
  title: "Two seconds",
  desc: "A play stops, and you decide before time's up",
};

/** @param {{ open: string, act: any }} options */
export const view = ({ open, act }) => {
  /** @type {import("./guide-parts.js").Chapter[]} */
  const chapters = [
    {
      id: "play-it-live",
      title: "Play it live",
      line: "Swim, pass and shoot in a play that moves",
      words: CHALLENGES.map(({ title, goal, how, done }) => [title, goal, how, done]),
      draw: () => [playLive()],
    },
    {
      id: "beat-the-goalie",
      title: "Beat the goalie",
      line: "Read their hands, then choose your corner",
      words: READS,
      draw: beatGoalie,
    },
    {
      id: "weekly",
      title: "Weekly challenge",
      line: "The same ten plays for the whole team",
      words: null,
      draw: () => weekly(act),
    },
    {
      id: "numbers",
      title: "What the numbers say",
      line: "Guess where goals come from, then see",
      words: FINDINGS,
      draw: matchNumbers,
    },
    {
      id: "six-weeks",
      title: "Six weeks to one goal",
      line: "Pick one thing, and get a plan for each week",
      words: GOALS,
      draw: sixWeeks,
    },
    {
      id: "test",
      title: "Test yourself",
      line: "Four pool tests that studies of top players use",
      words: TESTS,
      draw: poolTests,
    },
    {
      id: "watch",
      title: "Watch one thing for me",
      line: "Ask a teammate what they see you do",
      words: TOPICS,
      draw: () => watchMe(act),
    },
  ];
  return guide({
    id: "level-up",
    name: "Level up",
    open,
    chapters,
    rows: false,
    cover: () => [
      h("h2", { class: "page-title", text: "Level up", tabindex: -1 }),
      p("For anyone who wants to get better, however long you've played.", "guide-lead"),
      h(
        "div",
        { class: "row-groups" },
        rowLinks("Play for a few minutes", [
          ...chapters.filter((c) => !WEEKS.includes(c.id)).map(row),
          TWO_SECONDS,
        ]),
        rowLinks("Work on it for weeks", chapters.filter((c) => WEEKS.includes(c.id)).map(row)),
      ),
    ],
  });
};
