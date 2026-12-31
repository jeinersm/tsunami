// @ts-check
// New player path: 5 short cards readable in under 5 minutes before practice #1.
// Loaded only when opened (#new-player). Zero database calls and zero auto-loaded third-party embeds.
import { capKey, capNode, poolSvg, svg } from "./pool-svg.js?v=__BUILD__";
import { featureOn } from "./app-state.js?v=__BUILD__";
import { fill, h } from "./view-helpers.js?v=__BUILD__";

const out = (href, text) => h("a", { href, target: "_blank", rel: "noopener", text });
const poolBase = (ariaLabel, ...extras) => poolSvg({ ariaLabel }, ...extras);
const boxPool = (ariaLabel, ...extras) => poolSvg({ ariaLabel, twoLabelY: 137 }, ...extras); // below the line: cap 5 sits above
const placedCap = (spot, [x, y], formation) =>
  capNode(spot, { transform: "translate(" + x + " " + y + ")" }, formation);

function boxDiagram() {
  return boxPool(
    "Pool lines showing the 6 meter line, 5 meter line, 2 meter line, and the 2 meter box",
    svg("rect", {
      x: 83,
      y: 61,
      width: 553,
      height: 56,
      fill: "#c9362c",
      "fill-opacity": "0.18",
      stroke: "#c9362c",
      "stroke-width": 3,
      "stroke-dasharray": "8 6",
    }),
    svg("text", { x: 360, y: 87, class: "small", fill: "#c9362c" }, "2m box"),
    placedCap("1", [45, 89]),
    placedCap("5", [675, 89]),
    placedCap("G", [360, 61]),
  );
}

const FORMATIONS = {
  "6v6": {
    label: "6-on-6",
    note: "Standard US 6-on-6 numbering: 1–5 arc around the perimeter left to right, and 6 is hole set.",
    spots: [
      ["1", [110, 105], "Left wing"],
      ["2", [185, 250], "Left flat"],
      ["3", [360, 300], "Point"],
      ["4", [535, 250], "Right flat"],
      ["5", [610, 105], "Right wing"],
      ["6", [360, 165], "Hole set"],
      ["G", [360, 61], "Goalie"],
    ],
  },
  "6v5": {
    label: "6-on-5 (4-2)",
    note: "Standard US 6-on-5 numbering counts left-to-right on the 2 m line (1, 2, 3, 6) with 4 and 5 up top.",
    spots: [
      ["1", [115, 100], "Left wing"],
      ["2", [225, 125], "Left post"],
      ["3", [495, 125], "Right post"],
      ["6", [605, 100], "Right wing"],
      ["4", [245, 265], "Top left"],
      ["5", [475, 265], "Top right"],
      ["G", [360, 61], "Goalie"],
    ],
  },
};

function formationCard(mode, onMode) {
  const f = FORMATIONS[mode];
  return h(
    "div",
    { class: "np-body" },
    h(
      "div",
      { class: "row np-toggle", role: "group", "aria-label": "Formation numbering" },
      h("button", {
        class: "btn sm",
        text: "6-on-6",
        "aria-pressed": String(mode === "6v6"),
        onclick: () => onMode("6v6"),
      }),
      h("button", {
        class: "btn sm",
        text: "6-on-5 (4-2)",
        "aria-pressed": String(mode === "6v5"),
        onclick: () => onMode("6v5"),
      }),
    ),
    poolBase(
      f.label + " standard US position numbers",
      ...f.spots.map(([spot, pt]) => placedCap(spot, pt, mode)),
    ),
    h("p", { class: "muted pool-key", text: capKey(f.spots.map(([spot]) => spot), mode) }),
    h("p", { class: "muted", text: f.note }),
    h(
      "ul",
      { class: "plain np-list" },
      f.spots.filter(([s]) => s !== "G").map(([spot, , name]) => h("li", {}, h("b", { text: spot + " — " }), name)),
    ),
  );
}

export const GLOSSARY = [
  [
    "Hole set (Set)",
    "The center forward posted right in front of the goal (spot 6 in 6-on-6), holding position with their back to the cage.",
  ],
  ["Hole D", "The defender guarding hole set, working to deny entry passes or steal the ball."],
  [
    "6-on-5 (Man-up)",
    "A power play after a defender is excluded. Count down the 20-second exclusion and watch for re-entry after a turnover.",
  ],
  [
    "Press vs. Drop / Zone",
    "Press means guarding your player closely, 1-on-1. Drop (or zone) means backing off a perimeter player to help double-team hole set.",
  ],
  ["Counter", "Fast break swimming the other way right after a turnover or save."],
  [
    "Ordinary foul vs. Exclusion",
    "An ordinary foul stops play briefly for a quick free pass. An exclusion (kickout) sends the defender to the re-entry corner for up to 20 seconds of play.",
  ],
  [
    "Shot clock",
    "USA Water Polo gives you 30 seconds on a new possession. Events can reset it to 20 after a corner throw or a rebound your team recovers. A defensive exclusion gives you at least 20. Shoot before the horn.",
  ],
  [
    "Taking a free throw",
    "Restart promptly. Pass, dribble, pop the ball up, or drop it onto the water from a raised hand. Sliding it hand to hand on the surface doesn't count. Put it in play before you fake a shot.",
  ],
  [
    "Ball off the end line",
    "The end line is the lane line beside the goal. A ball that bounces off it back into the pool is live, so keep playing.",
  ],
  [
    "Dry pass vs. Wet pass",
    "A dry pass goes straight to your hand in the air. A wet pass lands on the water in front of you, and you pick it up.",
  ],
  [
    "Strong side / Weak side",
    "Relative to the ball (or right-handed shooters). Calling 'weak!' points out the open side away from the ball and goalie.",
  ],
  ["Inside water", "Beating your defender so your body is closer to the goal than theirs."],
  [
    "Ball-side defense & hips up",
    "Staying between the ball and your player with hips near the surface so you can pivot without getting turned.",
  ],
  [
    "V-out & Pick (Screen)",
    "A short drive to commit a defender before popping back out for space (V-out), or using your hips to screen a teammate's defender (pick).",
  ],
];

export const WHISTLES = [
  ["1 short whistle", "Ordinary foul. The player who was fouled gets a quick free pass."],
  [
    "2 short + 1 long whistle (cap # signal)",
    "Exclusion (kickout). The defender swims to the re-entry corner for 20 seconds (6-on-5). " +
    "Three personal fouls (exclusions or penalties) and you're out for the game.",
  ],
  [
    "Exclusion + one-hand roll",
    "Minor misconduct, such as taunting or shoving. A second one puts you out for the game.",
  ],
  ["1 long whistle + 5 fingers", "5 m penalty throw (also counts as a personal foul)."],
  ["1 long whistle + point to center", "Goal scored (or end of a quarter)."],
  ["Hands in a 'T'", "Timeout. The clock stops for 1 minute."],
  ["Ball under", "Turnover if you push or hold the ball underwater while a defender is guarding you."],
  ["Offensive foul", "Turnover for pushing off a defender with your free arm or swimming over them."],
];

export const CARDS = [
  { short: "1. Practice", title: "What to expect at practice #1" },
  { short: "2. 2 m box", title: "Pool lines & the 2 m box" },
  { short: "3. Positions", title: "US position numbers" },
  { short: "4. Glossary", title: "Glossary" },
  { short: "5. Whistles", title: "Whistles & hand signals" },
];

export function newPlayerView() {
  const state = { index: 0, formation: "6v6" };
  let startX = null, startY = null;
  const host = h("section", { class: "panel np-card", id: "new-player" });

  function go(next) {
    state.index = Math.max(0, Math.min(CARDS.length - 1, next));
    draw();
  }

  host.addEventListener("touchstart", (e) => {
    startX = e.touches[0]?.clientX ?? null;
    startY = e.touches[0]?.clientY ?? null;
  }, { passive: true });
  host.addEventListener("touchend", (e) => {
    if (startX === null || startY === null) return;
    const dx = (e.changedTouches[0]?.clientX ?? startX) - startX;
    const dy = (e.changedTouches[0]?.clientY ?? startY) - startY;
    startX = startY = null;
    if (Math.abs(dx) >= 48 && Math.abs(dx) > Math.abs(dy) * 1.5) go(state.index + (dx < 0 ? 1 : -1));
  }, { passive: true });

  function cardContent() {
    if (state.index === 0) {
      return h(
        "div",
        { class: "np-body" },
        h("p", { text: "Welcome to SF Tsunami! You don't need to know any plays before jumping in." }),
        h(
          "ul",
          { class: "plain np-list" },
          h(
            "li",
            {},
            h("b", { text: "Getting there: " }),
            "be in the lobby at 6:45 PM. Find the person leading practice and tell them it's your first time.",
          ),
          h(
            "li",
            {},
            h("b", { text: "Cost: " }),
            "$15 to drop in at a regular indoor practice, at MLK Jr. Pool or CCSF.",
          ),
          h(
            "li",
            {},
            h("b", { text: "USA Water Polo: " }),
            "you need a membership or its free 14-day trial before you get in the water. Sign up for the trial at " +
              "least two days before your first practice.",
          ),
          h(
            "li",
            {},
            h("b", { text: "Changing: " }),
            "use the locker room you're comfortable in. Please don't change on the pool deck.",
          ),
          h(
            "li",
            {},
            h("b", { text: "Introductions: " }),
            "we share names and pronouns before we get in. Sharing yours is up to you.",
          ),
          featureOn("board_page")
            ? h(
              "li",
              {},
              h("b", { text: "Who to look for: " }),
              h("a", { href: "#board", text: "meet the board" }),
              ", the volunteers who run Tsunami.",
            )
            : null,
          h(
            "li",
            {},
            h("b", { text: "What to bring: " }),
            "a snug swimsuit, goggles, towel, and water. The club provides caps and balls.",
          ),
          h(
            "li",
            {},
            h("b", { text: "Typical flow: " }),
            "short swim warm-up, eggbeater & passing drills, then a balanced scrimmage.",
          ),
          h(
            "li",
            {},
            h("b", { text: "One hand on the ball: " }),
            "field players use only one hand at a time (goalies can use two).",
          ),
          h(
            "li",
            {},
            h("b", { text: "Plays unlock after #1: " }),
            "after your first practice, you can open Plays & quizzes in Training.",
          ),
          h(
            "li",
            {},
            h("b", { text: "Never played before: " }),
            "start with ",
            out(
              "https://www.ccsf.edu/courses/spring-2027/beginning-water-polo-34563",
              "CCSF's Beginning Water Polo class",
            ),
            ". To build swim fitness, try ",
            out("https://www.sftsunami.org/swim", "Tsunami Swim"),
            ", if you can already swim 200 yards in under 5 minutes.",
          ),
        ),
      );
    }
    if (state.index === 1) {
      return h(
        "div",
        { class: "np-body" },
        boxDiagram(),
        h(
          "ul",
          { class: "plain np-list" },
          h(
            "li",
            {},
            h("b", { text: "6 m line: " }),
            "after an ordinary foul outside 6 m, you can shoot directly in one continuous motion.",
          ),
          h(
            "li",
            {},
            h("b", { text: "5 m line: " }),
            "penalty throws are taken from 5 m.",
          ),
          h(
            "li",
            {},
            h("b", { text: "2 m box (shaded): " }),
            "it reaches 2 m past each post. Stay behind the line of the ball if you enter it without the ball, like a post player coming in for a tip-in.",
          ),
          h(
            "li",
            {},
            h("b", { text: "Wings inside 2 m: " }),
            "wings 1 and 5 show how you can swim inside 2 m while staying wide of the box.",
          ),
        ),
      );
    }
    if (state.index === 2) {
      return formationCard(state.formation, (m) => {
        state.formation = m;
        draw();
      });
    }
    if (state.index === 3) {
      return h(
        "dl",
        { class: "np-dl" },
        ...GLOSSARY.flatMap(([term, def]) => [h("dt", { text: term }), h("dd", { text: def })]),
      );
    }
    return h(
      "div",
      { class: "np-body" },
      h(
        "dl",
        { class: "np-dl" },
        ...WHISTLES.flatMap(([term, def]) => [h("dt", { text: term }), h("dd", { text: def })]),
      ),
      h(
        "p",
        { class: "muted" },
        "Want to see referee hand signals in motion? ",
        h("a", {
          href: "https://assets.nfhs.org/storyblok/f/1022696/x/82e4847e4e/2026-28-nfhs-water-polo-official-signals.pdf",
          target: "_blank",
          rel: "noopener noreferrer",
          text: "Official water polo hand signals chart",
        }),
        " or ",
        h("a", {
          href: "https://www.youtube.com/watch?v=uVnRwsBAwTo",
          target: "_blank",
          rel: "noopener noreferrer",
          text: "CWPA referee education video",
        }),
        " (opens in a new tab; requires a connection).",
      ),
    );
  }

  function draw() {
    const card = CARDS[state.index];
    fill(
      host,
      h(
        "nav",
        { class: "np-steps", "aria-label": "New player guide cards" },
        CARDS.map((c, i) =>
          h("button", {
            class: "btn sm",
            text: c.short,
            "aria-current": i === state.index ? "step" : null,
            "aria-pressed": String(i === state.index),
            onclick: () => go(i),
          })
        ),
      ),
      h("p", { class: "eyebrow", text: "Card " + (state.index + 1) + " of " + CARDS.length }),
      h("h2", { text: card.title }),
      cardContent(),
      h(
        "div",
        { class: "row np-nav" },
        h("button", { class: "btn", text: "Back", disabled: state.index === 0, onclick: () => go(state.index - 1) }),
        state.index < CARDS.length - 1
          ? h("button", { class: "btn primary", text: "Next", onclick: () => go(state.index + 1) })
          : h("a", { class: "btn primary", href: "#practices", text: "Back to practices" }),
      ),
    );
  }

  draw();
  return [
    h("a", { href: "#training", class: "link", text: "← Training" }),
    h("h2", { class: "page-title", text: "New player guide" }),
    host,
  ];
}
