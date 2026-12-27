// New player path (D5, docs/gold-star-plan.md): 5 short cards readable in under 5 minutes before practice #1.
// Loaded only when opened (#new-player). Zero database calls and zero auto-loaded third-party embeds.
import { capNode, poolSvg, svg } from "./pool-svg.js?v=__BUILD__";
import { fill, h } from "./view-helpers.js?v=__BUILD__";

const poolBase = (ariaLabel, ...extras) => poolSvg({ ariaLabel }, ...extras);
const placedCap = (spot, [x, y]) => capNode(spot, { transform: "translate(" + x + " " + y + ")" });

function boxDiagram() {
  return poolBase(
    "Pool lines showing the 5 meter line, 2 meter line, and the 2 meter box in front of the goal",
    svg("rect", {
      x: 241,
      y: 298,
      width: 237,
      height: 56,
      fill: "#c9362c",
      "fill-opacity": "0.18",
      stroke: "#c9362c",
      "stroke-width": 3,
      "stroke-dasharray": "8 6",
    }),
    svg("text", { x: 360, y: 328, class: "small", fill: "#c9362c" }, "2m box"),
    placedCap("1", [125, 326]),
    placedCap("5", [595, 326]),
    placedCap("G", [360, 354]),
  );
}

const FORMATIONS = {
  "6v6": {
    label: "6-on-6",
    note: "Standard US 6-on-6 numbering: 1–5 arc around the perimeter left to right, and 6 is hole set.",
    spots: [
      ["1", [110, 310], "Left wing"],
      ["2", [185, 165], "Left flat"],
      ["3", [360, 115], "Point"],
      ["4", [535, 165], "Right flat"],
      ["5", [610, 310], "Right wing"],
      ["6", [360, 250], "Hole set"],
      ["G", [360, 354], "Goalie"],
    ],
  },
  "6v5": {
    label: "6-on-5 (4-2)",
    note: "Standard US 6-on-5 numbering counts right-to-left on the 2 m line (1, 2, 3, 6) with 4 and 5 up top.",
    spots: [
      ["6", [115, 315], "Left wing"],
      ["3", [225, 290], "Left post"],
      ["2", [495, 290], "Right post"],
      ["1", [605, 315], "Right wing"],
      ["5", [245, 150], "Top left"],
      ["4", [475, 150], "Top right"],
      ["G", [360, 354], "Goalie"],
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
      ...f.spots.map(([spot, pt]) => placedCap(spot, pt)),
    ),
    h("p", { class: "muted", text: f.note }),
    h(
      "ul",
      { class: "plain np-list" },
      f.spots.filter(([s]) => s !== "G").map(([spot, , name]) => h("li", {}, h("b", { text: spot + " — " }), name)),
    ),
  );
}

const GLOSSARY = [
  [
    "Hole set (Set)",
    "The center forward posted right in front of the goal (spot 6 in 6-on-6), holding position with their back to the cage.",
  ],
  ["Hole D", "The defender guarding hole set, working to deny entry passes or steal the ball."],
  ["6-on-5 (Man-up)", "A 20-second power play after a defender is excluded (kicked out)."],
  [
    "Press vs. Drop / Zone",
    "Press means guarding tightly 1-on-1; drop (or zone) means sagging off a perimeter player to help double-team hole set.",
  ],
  ["Counter", "Fast break swimming the other way right after a turnover or save."],
  [
    "Ordinary foul vs. Exclusion",
    "An ordinary foul stops play briefly for a quick free pass. An exclusion (kickout) sends the defender to the corner for 20 seconds.",
  ],
  [
    "Dry pass vs. Wet pass",
    "A dry pass lands directly in your hand in the air; a wet pass lands on the water just in front of you to pick up.",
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

const WHISTLES = [
  ["1 short whistle", "Ordinary foul — player who was fouled gets a quick free pass."],
  [
    "2 short + 1 long whistle (cap # signal)",
    "Exclusion (kickout) — defender swims to the re-entry corner for 20 seconds (6-on-5). " +
    "Three personal fouls (exclusions or penalties) and you're out for the game.",
  ],
  ["1 long whistle + 5 fingers", "5 m penalty throw (also counts as a personal foul)."],
  ["1 long whistle + point to center", "Goal scored (or end of a quarter)."],
  ["Hands in a 'T'", "Timeout — clock stops for 1 minute."],
  ["Ball under", "Turnover if you push or hold the ball underwater while a defender is guarding you."],
  ["Offensive foul", "Turnover for pushing off a defender with your free arm or swimming over them."],
];

const CARDS = [
  { short: "1. Practice", title: "What to expect at practice #1" },
  { short: "2. 2 m box", title: "Pool lines & the 2 m box" },
  { short: "3. Positions", title: "US position numbers" },
  { short: "4. Glossary", title: "Plain-English glossary" },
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
            h("b", { text: "What to bring: " }),
            "swimsuit, goggles, towel, and water. The club provides caps and balls.",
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
            "once you check in to your first practice, the team Plays tab opens up automatically.",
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
            "no offensive player may enter the 2 m box ahead of the ball (an offside turnover).",
          ),
          h(
            "li",
            {},
            h("b", { text: "Wings inside 2 m: " }),
            "wings (like 1 and 5 above) may swim inside the 2 m line as long as they stay outside the goal-mouth box.",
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
