// @ts-check
// New player guide (#new-player): what to pack, how the first night goes, what to do in the scrimmage, the pool to tap,
// a referee who shows the signals, word cards, and what people wonder. Works signed out and never asks the database.
import { featureOn, S } from "./app-state.js?v=__BUILD__";
import { big, choose, confetti, guide, p, quiz, readDone, saveDone, styled } from "./guide-parts.js?v=__BUILD__";
import { fromBooks } from "./guide-sources.js?v=__BUILD__";
import { referee, welcome } from "./guide-people.js?v=__BUILD__";
import { signals } from "./home-workout.js?v=__BUILD__";
import { lane } from "./narwhal-lane.js?v=__BUILD__";
import { GLOSSARY, MORE_CALLS, SIGNALS } from "./new-player-words.js?v=__BUILD__";
import { arrowNodes, ballNode, capKey, capNode, poolSvg, svg } from "./pool-svg.js?v=__BUILD__";
import { BEFORE_CALL, EXAMPLES, signalPool } from "./signal-pool.js?v=__BUILD__";
import { whichMembership } from "./usawp-trial.js?v=__BUILD__";
import { fill, h } from "./view-helpers.js?v=__BUILD__";
import { getWhistle, whistleSound } from "./whistle-sound.js?v=__BUILD__";
export { styled };

const panel = (...kids) => h("section", { class: "panel" }, ...kids);
const out = (href, text) => h("a", { href, target: "_blank", rel: "noopener noreferrer", text });
// The guide opens without signing in, but most of what it links to doesn't, so those links say so.
const practices = (/** @type {string} */ cls) =>
  h("a", { class: cls, href: "#practices", text: S.session ? "See practices" : "Sign in to see practices" });
const signInFirst = () => S.session ? "" : " (sign in first)";
const RED = "#c9362c", GOLD = "#f6c945";

/* ---------- what to bring ---------- */
const PACKED = "tsunami.packed";
const BAG = [
  {
    id: "usawp",
    name: "A current USA Water Polo membership",
    line: "You need one before you get in the water. How to get one is under this list.",
  },
  { id: "suit", name: "A snug swimsuit", line: "Loose ones get grabbed." },
  { id: "goggles", name: "Goggles", line: "They're for the warm-up. You take them off to play." },
  { id: "towel", name: "A towel", line: "Everyone forgets it once." },
  { id: "water", name: "A bottle of water", line: "You'll be surrounded by water you can't drink." },
  { id: "snack", name: "Something to eat afterward", line: "You'll be hungrier than you expect." },
];
function packing() {
  const host = h("div", { class: "guide-page" });
  const far = h("div", { class: "guide-page", role: "status" });
  function draw() {
    const count = readDone(PACKED).filter((id) => BAG.some((x) => x.id === id)).length;
    fill(
      far,
      lane(count, BAG.length, `${count} of ${BAG.length} packed`),
      count === BAG.length
        ? h(
          "div",
          { class: "home-cheer" },
          confetti(),
          h("h3", { text: "You're packed." }),
          p("The narwhal has never packed a towel in its life and is very impressed."),
        )
        : p(`${count} of ${BAG.length} packed. This device remembers what you've checked.`, "muted"),
    );
  }
  draw();
  return fill(
    host,
    far,
    panel(
      BAG.map(({ id, name, line }) =>
        h(
          "label",
          { class: "check" },
          h("input", {
            type: "checkbox",
            checked: readDone(PACKED).includes(id),
            onchange: (e) => {
              saveDone(PACKED, id, e.target.checked);
              draw();
            },
          }),
          h("span", {}, h("b", { text: name }), h("br"), line),
        )
      ),
      h("h3", { text: "Your USA Water Polo membership" }),
      whichMembership(),
    ),
    panel(
      big("What we bring"),
      p("Caps and balls. You don't need to buy anything special."),
    ),
    panel(
      big("What it costs"),
      p("It's $15 to drop in at a regular indoor practice, at MLK Jr. Pool or CCSF. Sign up and pay from the Practices page."),
      practices("link"),
    ),
    panel(
      big("If you've never played before"),
      h(
        "p",
        {},
        "Start with ",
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

/* ---------- how the night goes ---------- */
const NIGHT = [
  [
    "6:45 PM",
    "Meet in the lobby",
    "Find the person leading practice and say it's your first time.",
  ],
  ["Next", "Change", "Use the locker room you're comfortable in. Please don't change on the pool deck."],
  [
    "On deck",
    "Say hello",
    "You get a cap, and we share names and pronouns before we get in. Sharing yours is up to you.",
  ],
  [
    "In the water",
    "Warm up",
    "A short swim, then eggbeater and passing in pairs. Tell your partner you're new.",
  ],
  [
    "The fun part",
    "Scrimmage",
    "Ask to start on the wing. You'll swim a lot and touch the ball a little, like everyone does on their first night. " +
    "Hold the ball with one hand. Only goalies get to use two.",
  ],
  ["8:30 PM", "Climb out", "Stay and say hi. If people are going for food, go with them."],
];
const night = () => [
  p("You don't need to know any plays. Here's what happens, from the lobby to the end.", "guide-lead"),
  h(
    "ol",
    { class: "guide-night" },
    NIGHT.map(([when, what, words]) => h("li", {}, h("small", { text: when }), h("h3", { text: what }), p(words))),
  ),
  p("These times are for a Tuesday or Thursday at MLK Jr. Pool. Every practice in the app lists its own.", "muted"),
  S.session && featureOn("board_page")
    ? h(
      "p",
      {},
      "To put faces to names before you come, ",
      h("a", { href: "#board", text: "meet the board" }),
      ", the volunteers who run Tsunami.",
    )
    : null,
  p("After your first practice, Plays & quizzes opens in Training."),
  practices("btn primary"),
];

/* ---------- lost in the scrimmage ---------- */
/** Someone in a small picture of the pool: you in gold, your team in white and theirs in navy.
 * @param {"you" | "us" | "them"} who @param {number[]} at */
const someone = (who, [x, y]) =>
  svg(
    "g",
    { transform: `translate(${x} ${y})` },
    who === "them" ? svg("rect", { x: -26, y: -26, width: 52, height: 52, rx: 9, fill: "#2c3870" }) : svg("circle", {
      r: who === "you" ? 38 : 27,
      fill: who === "you" ? GOLD : "#ffffff",
      stroke: "#111111",
      "stroke-width": 4,
    }),
    who === "you" ? svg("text", { class: "small", fill: "#111111" }, "You") : null,
  );
/** @type {{ title: string, say: string, goal: string, alt: string, people: ["you" | "us" | "them", number[]][],
 *   ball: number[], line: number[][] }[]} */
const LOST = [
  {
    title: "They have the ball",
    say: "Find the player on the other team nearest you. Stay between them and your goal.",
    goal: "Your goal",
    alt: "You swim to a spot between the nearest player on the other team and your goal",
    people: [["them", [180, 250]], ["them", [430, 330]], ["us", [420, 250]], ["you", [235, 160]]],
    ball: [468, 318],
    line: [[420, 130], [290, 150]],
  },
  {
    title: "Your team has the ball",
    say: "Swim to open water, turn to face the ball and put a hand up.",
    goal: "Their goal",
    alt: "You swim away from a defender to open water on the side",
    people: [["us", [400, 320]], ["them", [400, 235]], ["them", [260, 190]], ["you", [95, 230]]],
    ball: [440, 306],
    line: [[225, 240], [150, 234]],
  },
  {
    title: "You have the ball",
    say: "Pass it to whoever is yelling. They're yelling because they're open.",
    goal: "Their goal",
    alt: "You pass across the pool to a teammate with nobody near them",
    people: [["you", [170, 260]], ["them", [215, 175]], ["us", [560, 200]], ["them", [420, 130]]],
    ball: [215, 285],
    line: [[240, 280], [515, 214]],
  },
];
const LOST_CALLS = [
  {
    q: "The other team steals the ball and everyone starts swimming at your goal.",
    answers: ["Swim back with them", "Wait here for the ball to come back", "Tread water and admire the view"],
    right: 0,
    why: "Getting back is the most useful thing anyone new can do. You don't need any skills to do it.",
  },
  {
    q: "You catch the ball and a defender swims right at you.",
    answers: ["Hold it over your head and hope", "Pass it to someone open", "Give it to them, to be polite"],
    right: 1,
    why: "A quick, easy pass is a good play every single time. Nobody has ever been mad about one.",
  },
  {
    q: "Someone yells a word you don't know.",
    answers: ["Yell it back", "Ask them what it means at the next stop", "Get out and look it up"],
    right: 1,
    why: "Ask. People here love explaining water polo, and you may have to stop them.",
  },
  {
    q: "You're out of breath and the game is still going.",
    answers: ["Say nothing and sink", "Tell someone you need a sub", "Move to another city"],
    right: 1,
    why: "Everyone comes out for a rest. Put a hand up, say you need a sub, and hang on to the wall.",
  },
];
const lost = () => [
  p("If you don't know what to do, do one of these.", "guide-lead"),
  LOST.map(({ title, say, goal, alt, people, ball, line }) =>
    panel(
      big(title),
      poolSvg(
        { ariaLabel: alt },
        svg("text", { x: 360, y: 42, class: "small", fill: "#111111" }, goal),
        arrowNodes(line, "G"),
        people.map(([who, at]) => someone(who, at)),
        svg("g", { transform: `translate(${ball.join(" ")})` }, ballNode({ className: "", r: 15 })),
      ),
      p(say, "guide-lead"),
    )
  ),
  quiz(
    LOST_CALLS,
    (right) =>
      right === LOST_CALLS.length
        ? "You'll be fine. You may even be good."
        : "Close enough. You'll learn the rest at practice.",
  ),
];

/* ---------- the pool ---------- */
/** @type {Record<string, { name: string, says: string }>} */
const LINES = {
  "2m": {
    name: "The 2 m box",
    says:
      "Stay behind the ball in here. If you go in ahead of it, the other team gets the ball. The box reaches 2 m past " +
      "each post, so wings 1 and 5 can swim in close to the end line while they stay wide of it.",
  },
  "5m": { name: "The 5 m line", says: "Penalty shots are taken from here." },
  "6m": {
    name: "The 6 m line",
    says:
      "Fouled outside this line, you can shoot right away, in one motion. It's also as far out as a goalie can use " +
      "two hands.",
  },
};
const GOALIE =
  "They block shots and tell everyone what's coming. They're the only player who can use two hands, and only " +
  "within 6 m of their own goal.";
/** @type {Record<string, { label: string, note: string, spots: [string, [number, number], string, string][] }>} */
const FORMATIONS = {
  "6v6": {
    label: "6-on-6",
    note: "The usual setup. 1 to 5 go around the outside from left to right, and 6 is in front of the goal.",
    spots: [
      [
        "1",
        [110, 105],
        "Left wing",
        "A good first position. Stay wide, so there's room in the middle, and swim back as soon as you lose the ball.",
      ],
      [
        "2",
        [185, 250],
        "Left flat",
        "You pass a lot, swim at the goal to get open, and shoot when nobody comes out to you.",
      ],
      [
        "3",
        [360, 300],
        "Point",
        "You see the whole pool, so you move the ball from side to side. You're also the first one back.",
      ],
      [
        "4",
        [535, 250],
        "Right flat",
        "The same job as 2, on the other side. Left-handed players like it here, because their throwing arm is nearer the " +
        "middle.",
      ],
      [
        "5",
        [610, 105],
        "Right wing",
        "The same job as 1, on the other side. It's another good place to start, above all if you're left-handed.",
      ],
      [
        "6",
        [360, 165],
        "Hole set",
        "You sit in front of the goal with your back to it and hold off a defender until the ball comes. There's a lot of " +
        "wrestling. Some people find they love it.",
      ],
      ["G", [360, 61], "Goalie", GOALIE],
    ],
  },
  "6v5": {
    label: "6-on-5 (4-2)",
    note: "When the other team has someone sent out. The numbers count along the 2 m line, with 4 and 5 up top.",
    spots: [
      [
        "1",
        [115, 100],
        "Left wing",
        "Wide and close to the goal. Pass across it, or shoot when the goalie leaves your side open.",
      ],
      ["2", [225, 125], "Left post", "In front of the post with a hand up, ready to tip in a quick pass."],
      ["3", [495, 125], "Right post", "The same job as 2, at the other post."],
      ["6", [605, 100], "Right wing", "The same job as 1, on the other side."],
      [
        "4",
        [245, 265],
        "Top left",
        "Pass until a defender is late, then shoot. If the other team gets the ball, you're first back.",
      ],
      ["5", [475, 265], "Top right", "The same job as 4, on the other side."],
      ["G", [360, 61], "Goalie", GOALIE],
    ],
  },
};
function pool() {
  let mode = "6v6", on = "1";
  const host = h("section", { class: "panel", id: "guide-pool" });
  /** @param {string} [focus] */
  function draw(focus) {
    const f = FORMATIONS[mode], spot = f.spots.find(([s]) => s === on), line = LINES[on];
    const pick = (key) => () => {
      on = key;
      draw(`[data-k="spot${key}"]`);
    };
    // The see-through shapes on top are a shortcut for a finger: the buttons under the picture do the same.
    const tap = (key, tag, attrs) => {
      const el = svg(tag, { class: "guide-spot", fill: "#ffffff", "fill-opacity": 0.001, ...attrs });
      el.addEventListener("click", pick(key));
      return el;
    };
    fill(
      host,
      choose("Formation", Object.entries(FORMATIONS).map(([key, x]) => [key, x.label]), mode, (key) => {
        mode = key;
        draw(`[data-k="Formation${key}"]`);
      }),
      poolSvg(
        { ariaLabel: `Half the pool with the ${f.label} positions and the 2 m, 5 m and 6 m lines`, twoLabelY: 137 },
        svg("rect", {
          "data-k": "box",
          x: 83,
          y: 61,
          width: 553,
          height: 56,
          fill: RED,
          "fill-opacity": on === "2m" ? 0.45 : 0.14,
          stroke: RED,
          "stroke-width": 3,
          "stroke-dasharray": "8 6",
        }),
        on === "5m" || on === "6m"
          ? svg("path", { d: `M0 ${on === "5m" ? 342 : 391}H690`, stroke: RED, "stroke-width": 7 })
          : null,
        spot ? svg("circle", { cx: spot[1][0], cy: spot[1][1], r: 42, fill: GOLD }) : null,
        f.spots.map(([s, at]) => capNode(s, { transform: `translate(${at.join(" ")})` }, mode)),
        tap("2m", "rect", { x: 83, y: 61, width: 553, height: 56 }),
        tap("5m", "rect", { x: 0, y: 324, width: 720, height: 40 }),
        tap("6m", "rect", { x: 0, y: 368, width: 720, height: 44 }),
        f.spots.map(([s, [cx, cy]]) => tap(s, "circle", { cx, cy, r: 44 })),
      ),
      h(
        "div",
        { class: "guide-says", role: "status" },
        big(spot ? (on === "G" ? spot[2] : `${on}, ${spot[2].toLowerCase()}`) : line.name),
        p(spot ? spot[3] : line.says),
      ),
      h(
        "div",
        { class: "choices", role: "group", "aria-label": "A position or a line" },
        [...f.spots.map(([s]) => [s, s === "G" ? "Goalie" : s]), ["2m", "2 m"], ["5m", "5 m"], ["6m", "6 m"]].map((
          [key, text],
        ) =>
          h("button", {
            class: "btn sm",
            text,
            "aria-pressed": String(key === on),
            "data-k": "spot" + key,
            onclick: pick(key),
          })
        ),
      ),
      p(f.note + " " + capKey(f.spots.map(([s]) => s), mode) + ".", "muted"),
    );
    if (focus) /** @type {HTMLElement | null} */ (host.querySelector(focus))?.focus({ preventScroll: true });
  }
  draw();
  return host;
}

/* ---------- the whistle ---------- */
function whistles() {
  let at = 0, playing = false;
  const person = referee(SIGNALS[0].key, true, true), pool = signalPool(), host = h("div", { class: "guide-page" });
  person.root.setAttribute("role", "img");
  const name = (words) => person.root.setAttribute("aria-label", words);
  const turn = (i) => {
    at = i;
    person.show(SIGNALS[i].key, !playing);
    pool.show(playing ? BEFORE_CALL : EXAMPLES[SIGNALS[i].key]);
    sound.textContent = "";
    name("A referee. " + (playing ? SIGNALS[i].ask.q : SIGNALS[i].hear));
  };
  // The words are for a phone on silent, and for anyone who can't hear it.
  const sound = h("b", { role: "status" });
  getWhistle().catch(() => {}); // a tap tries again, and says so if it can't
  let quiet = () => {};
  const blow = () => {
    quiet(); // one whistle at a time
    const cue = signals(), { blow: whistle } = SIGNALS[at];
    const stop = () => {
      clearTimeout(end);
      removeEventListener("hashchange", stop);
      cue.close();
    };
    const fail = () => {
      stop();
      if (quiet === stop) sound.textContent = "The whistle didn't load. Try again when you have a signal.";
    };
    let end = setTimeout(fail, 15000);
    quiet = stop;
    addEventListener("hashchange", stop); // or it could play on the next page
    cue.open();
    cue.play((audio) => whistleSound(audio, whistle)).then(() => {
      // Counted from when it starts to play, because on a slow connection it can take a while to load.
      clearTimeout(end);
      end = setTimeout(stop, whistle.reduce((sum, long) => sum + long, 0) * 1000 + 2000);
    }, fail);
    sound.textContent = whistle.map((long) => long > 0.6 ? "Tweeeeeet!" : "Tweet!").join(" ");
  };
  const below = h("div", { class: "guide-page" });
  const answers = (i) => {
    const { name, ask } = SIGNALS[i], list = [...ask.wrong], right = i % 3;
    list.splice(right, 0, name);
    return { q: ask.q, answers: list, right, why: ask.why };
  };
  function draw(focus = false) {
    const s = SIGNALS[at];
    fill(
      below,
      playing
        ? quiz(
          SIGNALS.map((_, i) => answers(i)),
          (right) =>
            right === SIGNALS.length
              ? "Perfect. Somebody get this person a whistle."
              : right > 3
              ? "You'd survive as a referee, for about a quarter."
              : "The referee forgives you. Have another look, then try again.",
          undefined,
          turn,
        )
        : [
          h(
            "div",
            { class: "choices", role: "group", "aria-label": "Signal" },
            SIGNALS.map((x, i) =>
              h("button", {
                class: "btn sm",
                text: x.name,
                "aria-pressed": String(i === at),
                "data-k": "signal" + i,
                onclick: () => {
                  turn(i);
                  draw(true);
                },
              })
            ),
          ),
          h(
            "div",
            { class: "panel", role: "status" },
            big(s.name),
            h("div", {}, p(s.hear + ".", "muted")),
            h("div", {}, p(s.means)),
            h("div", {}, h("b", { text: "What you do" }), p(s.you)),
          ),
        ],
    );
    if (focus) {
      const to = below.querySelector(playing ? "h3" : `[data-k=signal${at}]`);
      /** @type {HTMLElement} */ (to).focus({ preventScroll: true });
    }
  }
  const ways = h("div", {});
  function start(play, focus = false) {
    playing = play;
    fill(
      ways,
      choose("Learn or play", [[false, "Learn them"], [true, "Guess the call"]], playing, (to) => start(to, true)),
    );
    turn(0);
    draw();
    if (focus) /** @type {HTMLElement} */ (ways.querySelector("[aria-pressed=true]")).focus({ preventScroll: true });
  }
  start(false);
  return fill(
    host,
    ways,
    h("div", { class: "signal-both" }, person.root, pool.root),
    h(
      "div",
      { class: "row guide-blow" },
      h("button", { class: "btn", text: "Hear the whistle", onclick: blow }),
      sound,
    ),
    below,
    panel(
      big("Two more calls"),
      h(
        "dl",
        { class: "np-dl" },
        MORE_CALLS.map(([term, words]) => [h("dt", { text: term }), h("dd", { text: words })]),
      ),
    ),
    h(
      "p",
      { class: "muted" },
      "Want more? The ",
      h("a", { href: "#rules", text: "rules and referee guide" + signInFirst() }),
      " has every signal, and plays where you make the call. You can also watch the ",
      out("https://www.youtube.com/watch?v=uVnRwsBAwTo", "CWPA referee education video"),
      ". The whistle you hear is real, and was ",
      out("https://freesound.org/s/218318", "recorded in a gym by SpliceSound"),
      ".",
    ),
  );
}

/* ---------- words ---------- */
function words() {
  /** @type {number[]} */ let left = GLOSSARY.map((_, i) => i);
  let open = false;
  const host = h("section", { class: "guide-page", id: "guide-words", "aria-label": "Word cards" });
  function draw(focus = "") {
    const card = GLOSSARY[left[0]];
    if (!card) {
      fill(
        host,
        h(
          "div",
          { class: "home-cheer" },
          confetti(),
          h("h3", { text: "You speak water polo.", tabindex: -1 }),
          p("Use it at dinner. Nobody will know what you mean, and that's half the fun."),
        ),
        h("button", {
          class: "btn",
          text: "Start over",
          onclick: () => {
            left = GLOSSARY.map((_, i) => i);
            open = false;
            draw(".guide-card");
          },
        }),
      );
    } else {
      const next = (/** @type {number[]} */ rest) => () => {
        left = rest;
        open = false;
        draw(rest.length ? ".guide-card" : "h3");
      };
      const [now, ...rest] = left;
      fill(
        host,
        h(
          "button",
          {
            class: "guide-card" + (open ? " open" : ""),
            "aria-expanded": String(open),
            onclick: () => {
              open = !open;
              draw(".guide-card");
            },
          },
          h("b", { text: card[0] }),
          open ? h("span", { text: card[1] }) : h("small", { text: "Tap to see what it means" }),
        ),
        h(
          "div",
          { class: "guide-two guide-pair" },
          h("button", { class: "btn", text: "Show me again", onclick: next([...rest, now]) }),
          h("button", { class: "btn primary", text: "Got it", onclick: next(rest) }),
        ),
        p(left.length === 1 ? "Last card" : left.length + " cards left", "muted"),
      );
    }
    if (focus) /** @type {HTMLElement | null} */ (host.querySelector(focus))?.focus({ preventScroll: true });
  }
  draw();
  return [
    host,
    panel(
      h(
        "details",
        { class: "fold" },
        h("summary", { text: "All the words in a list" }),
        h(
          "dl",
          { class: "np-dl" },
          GLOSSARY.map(([term, means]) => [h("dt", { text: term }), h("dd", { text: means })]),
        ),
      ),
    ),
  ];
}

/* ---------- what people wonder ---------- */
/** @type {[string, string, (string[] | null)?][]} */
const WONDER = [
  ["Do I have to be LGBTQ+?", "Tsunami is an LGBTQ+ team first, and allies are welcome."],
  ["Which locker room do I use?", "The one you're comfortable in."],
  [
    "I'm trans or nonbinary. Is there a place for me?",
    "Yes. Trans and nonbinary players belong on this team. We go by the name and pronouns you give us, and there's a section " +
    "on binding, tucking, hormones and surgery.",
    ["#at-home/trans", "For trans and nonbinary players"],
  ],
  [
    "What name will people call me?",
    "The one you go by. Put it in your account, with your pronouns if you'd like teammates to see them.",
    ["#account", "Open your account"],
  ],
  ["What if I get tired?", "Hold the wall or sit one out whenever you like. Everyone does."],
  [
    "How good is everyone?",
    "It's a real range. Some of us played in college, and some of us are still working out eggbeater. You'll find people at " +
    "your level.",
  ],
  [
    "What if I'm the worst one there?",
    "Somebody has to be, and next month it'll be somebody else. We were all new once.",
  ],
  [
    "What if I foul someone?",
    "You will, probably in the first minute. The whistle blows, they pass the ball, and everyone swims on.",
  ],
  ["Will anyone talk to me?", "Yes. Good luck getting us to stop."],
];
const wonder = () => [
  panel(
    WONDER.map(([ask, answer, to], i) =>
      h(
        "details",
        { class: "fold", open: !i },
        h("summary", { text: ask }),
        h(
          "div",
          { class: "fold-body" },
          p(answer),
          to ? h("a", { class: "link", href: to[0], text: to[1] + (to[0] === "#account" ? signInFirst() : "") }) : null,
        ),
      )
    ),
  ),
  featureOn("incident_reporting")
    ? h(
      "p",
      {},
      "If something happens that isn't okay, ",
      h("a", { href: "#safety", text: "Safety and conduct" }),
      " says who to tell.",
    )
    : null,
  practices("btn primary"),
];

/* ---------- the guide ---------- */
const cover = () => [
  h("h2", { class: "page-title", text: "New player guide" }),
  p("Everyone on this team had a first practice. You don't have to be good yet.", "guide-lead"),
  welcome().root,
  h(
    "section",
    { class: "home-cheer guide-one" },
    h("small", { text: "If you only read one thing" }),
    h("h3", { text: "Be in the lobby at 6:45 PM and say it's your first time." }),
    p("Someone will take it from there."),
  ),
];

/** @type {import("./guide-parts.js").Chapter[]} */
const CHAPTERS = [
  {
    id: "bring",
    title: "What to bring",
    line: "A list to check off, what it costs, and where to start",
    words: BAG.map(({ name, line }) => [name, line]),
    draw: () => [packing()],
  },
  {
    id: "night",
    title: "How the night goes",
    line: "From the lobby to the end of practice",
    words: NIGHT,
    draw: night,
  },
  {
    id: "lost",
    title: "When you're lost in the scrimmage",
    line: "Three things that always help",
    words: [LOST.map(({ title, say }) => [title, say]), LOST_CALLS],
    draw: lost,
  },
  {
    id: "pool",
    title: "The pool",
    line: "Tap a position or a line to see what it's for",
    words: [LINES, FORMATIONS],
    draw: () => [
      pool(),
      fromBooks([
        ["rules", "WP 15.3, 21.8, 21.10 and 24.1", "What each line is for, and who can use two hands."],
        ["manual", "pages 47 and 53", "The numbers, where each one goes, and why left-handed players go on the right."],
        ["snyder", "pages 59 to 63, and 95", "What the hole set does, and the spots on a 6-on-5."],
      ], "Which position to try first is our advice."),
    ],
  },
  {
    id: "whistles",
    title: "Whistles",
    line: "Watch the referee and guess the call",
    words: [SIGNALS, MORE_CALLS],
    draw: () => [
      whistles(),
      fromBooks(
        [["rules", "WP 13.1, 21, 22 and 23, and Appendix B", "What each call means, and a drawing of every signal."]],
        "The rules don't say how many times to blow the whistle. The numbers here are what referees usually do.",
      ),
    ],
  },
  {
    id: "words",
    title: "Words you'll hear",
    line: "Eighteen cards to flip",
    words: GLOSSARY,
    draw: () => [
      words(),
      fromBooks([
        ["rules", "WP 17.1, 20.4, 21.14 and 22.3", "The end line, the free throw, the shot clock and the kickout."],
        ["snyder", "pages 51, 59, 65, 66 and 69 to 77", "Passes, picks, V-outs, ball side and the drop."],
      ]),
    ],
  },
  {
    id: "wonder",
    title: "Things people wonder",
    line: "Who's welcome, locker rooms, and how good everyone is",
    words: WONDER,
    draw: wonder,
  },
];

/** @param {{ open: string, mark?: import("./coach-reads.js").Mark, act?: any }} options */
export const view = ({ open, mark }) =>
  guide({
    id: "new-player",
    name: "New player guide",
    cover,
    chapters: CHAPTERS,
    open,
    mark,
    back: S.session ? undefined : h("a", { href: "#practices", class: "link", text: "← Sign in" }),
    more: [{
      title: "Game lessons" + signInFirst(),
      line: "Next: watch a play move and make the call",
      href: "#lessons",
    }],
  });
