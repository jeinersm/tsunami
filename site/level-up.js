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
import { h } from "./view-helpers.js?v=__BUILD__";
export { styled };

/** @param {{ open: string, act: any }} options */
export const view = ({ open, act }) =>
  guide({
    id: "level-up",
    name: "Level up",
    open,
    cover: () => [
      h("h2", { class: "page-title", text: "Level up", tabindex: -1 }),
      p("For anyone who wants to get better, however long you've played.", "guide-lead"),
    ],
    chapters: [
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
        id: "test",
        title: "Test yourself",
        line: "Four pool tests that studies of top players use",
        words: TESTS,
        draw: poolTests,
      },
      {
        id: "six-weeks",
        title: "Six weeks to one goal",
        line: "Pick one thing, and get a plan for each week",
        words: GOALS,
        draw: sixWeeks,
      },
      {
        id: "watch",
        title: "Watch one thing for me",
        line: "Ask a teammate what they see you do",
        words: TOPICS,
        draw: () => watchMe(act),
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
    ],
  });
