// @ts-check
// Watch a game like a player (#watch): full games to watch for free, one thing to look for in each quarter, and a short
// question after it. How far someone got stays on this device. The games are on other sites, so they open there.
import { FIELD } from "./field-sources.js?v=__BUILD__";
import { big, choose, list, p, quiz, readDone, saveDone, styled } from "./guide-parts.js?v=__BUILD__";
import { whereFrom } from "./sources.js?v=__BUILD__";
import { fill, h } from "./view-helpers.js?v=__BUILD__";
export { styled };

const STORE = "tsunami.watched";
const GAMES = [
  {
    title: "UCLA and USC, 2025",
    line: "The men's college championship final. It was decided by one goal.",
    href: "https://www.youtube.com/watch?v=_Rs_qM4Z4Aw",
  },
  {
    title: "USA and Italy, 2016",
    line: "The women's Olympic final in Rio. The rules have changed a little since.",
    href: "https://www.youtube.com/watch?v=0B3NAnHCfHM",
  },
];
/** What to look for, by what someone wants to get better at.
 * @type {Record<string, { title: string, look: string[], ask: Parameters<typeof quiz>[0][number] }[]>} */
const PLANS = {
  offense: [
    {
      title: "Watch the center forward only",
      look: [
        "Keep your eyes on the center forward, even when the ball is somewhere else.",
        "Each time down, see which shoulder the defender is on.",
        "Count how often the ball goes in, and how often it comes straight back out.",
      ],
      ask: {
        q: "The defender is on the center forward's right shoulder, and they throw right.",
        answers: ["The sweep is open", "The backhand is open", "Nothing is open"],
        right: 0,
        why: "The defender is on that side, so the ball goes past the other one. The center forward guide shows it.",
      },
    },
    {
      title: "Watch the people without the ball",
      look: [
        "Pick one flat and stay with them for three possessions.",
        "Notice when they drive, and what happened just before.",
        "See who takes their place when they go.",
      ],
      ask: {
        q: "Most good drives start at the same moment.",
        answers: ["When the driver feels ready", "When a whistle blows", "When the shot clock hits 5"],
        right: 1,
        why: "On a whistle the passer has a free throw, so there's someone who can get them the ball.",
      },
    },
    {
      title: "Watch every kickout",
      look: [
        "Count the passes before the shot.",
        "See where the shot comes from. Is it 1 and 2, or 4 and 5?",
        "Watch the goalie move with each pass, and where they are when the shot goes.",
      ],
      ask: {
        q: "With an extra player, a team gets the better shot when...",
        answers: ["the first person open takes it", "everybody outside has touched it", "center forward gets it first"],
        right: 1,
        why: "When everyone outside has been a threat, the defense has had to move every time. Somebody is late.",
      },
    },
    {
      title: "Watch the clock",
      look: [
        "Each possession, see what they do with 10 seconds left.",
        "Notice who starts swimming back before the shot.",
        "If it's close, see who they want to have the ball.",
      ],
      ask: {
        q: "There are 10 seconds left on the shot clock, and nothing is open.",
        answers: [
          "Everybody drives",
          "One or two go for a shot, and the rest get ready to go back",
          "Pass until it runs out",
        ],
        right: 1,
        why: "You want one last good chance, without giving up a goal at the other end.",
      },
    },
  ],
  defense: [
    {
      title: "Watch the center defender only",
      look: [
        "See when they're in front, and when they're behind.",
        "Look at the outside defenders at the same moment. Are they pressing or dropping?",
        "Count their kickouts. At three, they're done.",
      ],
      ask: {
        q: "The center defender is behind, and the ball is outside.",
        answers: ["Everybody should press", "Somebody should drop in front", "The goalie should come out"],
        right: 1,
        why: "Behind, they can't stop the pass. Somebody else has to be in the way of it.",
      },
    },
    {
      title: "Watch the press",
      look: [
        "Look at the defenders next to the ball, then the ones further away.",
        "See how much they move on each pass, even when nobody swims.",
        "Watch which way a player has to face when the pass arrives.",
      ],
      ask: {
        q: "Your player gets the ball in a press. You want them...",
        answers: ["facing the goal", "with their back to the goal", "swimming"],
        right: 1,
        why: "With their back to it they can't shoot, and it's hard to pass in.",
      },
    },
    {
      title: "Watch five against six",
      look: [
        "Watch the two at the posts. They go out to block, and have to get back.",
        "See which shooter they leave alone. It's usually on purpose.",
        "After the shot, see who turns to the rebound.",
      ],
      ask: {
        q: "You're one player short, and you have to leave somebody. They all throw right.",
        answers: ["Leave 1", "Leave 3", "Leave 5"],
        right: 2,
        why: "For someone who throws right, 5 is the lowest percentage shot.",
      },
    },
    {
      title: "Watch what happens after a turnover",
      look: [
        "Each time the ball changes hands, look at the first three strokes, not the ball.",
        "Count how many people get back in front of their player.",
        "See who was late, and what they were doing just before.",
      ],
      ask: {
        q: "A counterattack is coming at you. When does a good team decide what to do with it?",
        answers: ["In the middle of the pool", "At your 2 meter line", "When the goalie comes out"],
        right: 0,
        why: "By the time they're close, you've had time to get organized. So slow them down in the middle.",
      },
    },
  ],
};

/** @param {{ open: string }} options */
export const view = ({ open }) => {
  const root = h("div", { class: "guide-page", id: "guide" });
  root.dataset.open = "watch/" + open;
  let plan = open === "defense" ? "defense" : "offense", at = 0;
  const box = h("section", { class: "panel" });
  function draw(focus = "") {
    const done = readDone(STORE), quarter = PLANS[plan][at];
    fill(
      box,
      big("What to look for"),
      choose("What to look for", [["offense", "With the ball"], ["defense", "Without it"]], plan, (to) => {
        plan = to;
        at = 0;
        draw(".seg [aria-pressed=true]");
      }),
      choose(
        "Quarter",
        [0, 1, 2, 3].map((n) => [n, (done.includes(plan + n) ? "✓ " : "") + "Q" + (n + 1)]),
        at,
        (to) => {
          at = to;
          draw(".seg:nth-of-type(2) [aria-pressed=true]");
        },
      ),
      h("h3", { text: quarter.title, tabindex: -1 }),
      list(quarter.look),
      h("p", { class: "muted", text: "After the quarter, answer this one." }),
      quiz(
        [quarter.ask],
        () => at === 3 ? "That's all four. Next time, try the other list." : "Now watch the next quarter.",
        () => saveDone(STORE, plan + at),
      ),
    );
    if (focus) /** @type {HTMLElement | null} */ (box.querySelector(focus))?.focus({ preventScroll: true });
  }
  draw();
  return fill(
    root,
    h("a", { href: "#training", class: "link", text: "← Training" }),
    h("h2", { class: "page-title", text: "Watch a game like a player", tabindex: -1 }),
    p("Look for one thing in each quarter, then answer a question about it.", "guide-lead"),
    h(
      "section",
      { class: "panel" },
      big("Pick a game"),
      p("These are free and full length, on YouTube. Any other full game works too."),
      h(
        "div",
        { class: "play-list" },
        GAMES.map((g) =>
          h(
            "a",
            { class: "play-link", href: g.href, target: "_blank", rel: "noopener" },
            h("b", { text: g.title }),
            h("small", { text: g.line }),
          )
        ),
      ),
    ),
    box,
    whereFrom(
      ["forward", "defender", "drives", "tactics", "press", "counter"].map((id) => FIELD[id]),
      "What to look for is Tsunami's own list. The answers come from these.",
    ),
  );
};
