// @ts-check
// Test yourself, in Level up (level-up.js): four pool tests that studies of top players use, with a timer for a teammate to
// run, your results over time, and what to work on next. Kept on this device. How much a score has to move before it means
// something (noise) comes from how much it moved from try to try in the study.
import { list, p } from "./guide-parts.js?v=__BUILD__";
import { keptAs } from "./kept-as.js?v=__BUILD__";
import { FIELD } from "./field-sources.js?v=__BUILD__";
import { svg } from "./pool-svg.js?v=__BUILD__";
import { cite, whereFrom } from "./sources.js?v=__BUILD__";
import { fill, h } from "./view-helpers.js?v=__BUILD__";

/** tries is how many numbers to enter. less is true when a lower number is better. range is the lowest and highest number
 * that could be real. noise is a percentage.
 * @typedef {{ id: string, name: string, line: string, needs: string, how: string[], tries: number, rest: number, unit: string,
 *   less: boolean, range: [number, number], noise: number, timed: boolean, others: string, better: [string, string, string][],
 *   from: "fitness" | "repeats", women?: [string, string] }} Test better is a link, its name, and what it helps */

/** @type {Test[]} */
export const TESTS = [
  {
    id: "repeats",
    name: "Eight sprints",
    line: "How fast you are, and how much you slow down",
    needs: "A teammate to time you, and 15 meters marked. Use the same pool and the same mark each time.",
    how: [
      "Swim easy for 10 minutes, do four short sprints, then rest.",
      "Push off the wall and sprint 15 meters, with no gliding underwater.",
      "Swim back slowly. Start the next one 30 seconds after you finished.",
      "Do eight, and go all out on every one. Don't save anything for the end.",
    ],
    tries: 8,
    rest: 30,
    unit: "s",
    less: true,
    range: [5, 60],
    noise: 3,
    timed: true,
    others:
      "Players on Israel's national team took about 62 seconds for all eight, and slowed down by about 9 percent. National team swimmers slowed down by about 4 percent.",
    better: [["#sets/solo-sprint", "Swim on your own", "“Sprint & recover” is the closest set to this test."]],
    from: "repeats",
  },
  {
    id: "sprint",
    name: "One sprint",
    line: "20 meters, as if you're swimming for the ball",
    needs: "A teammate to time you, and 20 meters marked.",
    how: [
      "Warm up well, with a few short sprints.",
      "Start in the water, away from the wall, with no push.",
      "Sprint 20 meters when your teammate says go.",
      "Rest 3 to 5 minutes, and do it twice more. Your best one counts.",
    ],
    tries: 3,
    rest: 180,
    unit: "s",
    less: true,
    range: [7, 90],
    noise: 3,
    timed: true,
    others: "Boys of 15 to 17 from three top Croatian clubs averaged 11.4 seconds.",
    women: ["Women in Greece's first division took about 14.2 seconds, swimming with their heads up.", "greece"],
    better: [
      ["#sets/swim-sprint", "Lip Sprint for Your Life", "Short sprints from a flat start, for a whole practice."],
      ["#at-home/counter", "Counterattack", "This class builds the legs for it on land."],
    ],
    from: "fitness",
  },
  {
    id: "jump",
    name: "Jump",
    line: "How high you can reach out of the water",
    needs:
      "A teammate with a phone, and a goal. The bottom of the crossbar is 35 inches above the water in deep water.",
    how: [
      "Warm up well, with a few easy jumps.",
      "Get beside the goal, far enough away that you can't hit it, and level with the posts.",
      "Jump and reach up with one hand, as if you're blocking a shot.",
      "Your teammate films from straight in front, as far back as they can, with the crossbar in the picture.",
      "Pause at the top, and use the crossbar to work out how high your fingertips are.",
      "Rest 3 minutes, and do it twice more. Your best one counts.",
    ],
    tries: 3,
    rest: 180,
    unit: "in",
    less: false,
    range: [15, 90],
    noise: 8,
    timed: false,
    others: "Boys of 15 to 17 from three top Croatian clubs averaged 56 inches. Taller players reach higher.",
    better: [
      ["#sets/goalie", "Swim sets, Goalie", "“Jumps & recovery” is good for field players too."],
      ["#at-home/chair", "First Chair", "This class is all legs."],
    ],
    from: "fitness",
  },
  {
    id: "throw",
    name: "Throw",
    line: "How fast your shot is",
    needs: "A radar gun, and someone to hold it behind the net. Skip this one if you can't borrow one.",
    how: [
      "Warm up your shoulder, then take ten shots that get faster.",
      "From 5 meters, pick the ball up and shoot as hard as you can, with no fake.",
      "Rest 3 minutes, and do it twice more. Your best one counts.",
      "Stop if your shoulder hurts.",
    ],
    tries: 3,
    rest: 180,
    unit: "mph",
    less: false,
    range: [8, 70],
    noise: 2,
    timed: false,
    others: "Boys of 15 to 17 from three top Croatian clubs averaged 42 miles per hour.",
    women: ["Women on France's national team averaged 34 miles per hour.", "france"],
    better: [
      ["#shooting/power", "Throw harder", "How to get your legs and hips into the shot."],
      ["#at-home/cannon", "Loose Cannon", "This class gets your shoulder ready to throw."],
    ],
    from: "fitness",
  },
];

const STORE = "pool-tests";
/** @typedef {{ id: string, day: string, tries: number[] }} Result */
/** @param {Test} t @param {unknown} n @returns {n is number} */
const real = (t, n) => typeof n === "number" && n >= t.range[0] && n <= t.range[1];
/** @returns {Result[]} oldest first */
export function readResults() {
  try {
    const all = JSON.parse(localStorage.getItem(keptAs(STORE)) || "[]");
    return all.filter((/** @type {Result} */ r) => {
      const t = TESTS.find((x) => x.id === r?.id);
      return t && /^\d{4}-\d\d-\d\d$/.test(r.day) && Array.isArray(r.tries) && r.tries.length &&
        r.tries.every((n) => real(t, n)) && (t.id !== "repeats" || r.tries.length === t.tries);
    });
  } catch (_) {
    return [];
  }
}
/** @param {Result[]} all */
function keepResults(all) {
  try {
    localStorage.setItem(keptAs(STORE), JSON.stringify(all));
  } catch (_) {
    // Private browsing: the results last until the page closes.
  }
}

const sum = (/** @type {number[]} */ xs) => xs.reduce((a, b) => a + b, 0);
/** The number a result is judged by: the total of eight sprints, or the best try. @param {Test} t @param {number[]} tries */
export const score = (t, tries) => t.id === "repeats" ? sum(tries) : t.less ? Math.min(...tries) : Math.max(...tries);
/** How much someone slowed down: the total next to eight of their fastest, as the study does it. @param {number[]} tries */
export const slowed = (tries) => 100 * sum(tries) / (Math.min(...tries) * tries.length) - 100;
const NAMES = { s: "seconds", in: "inches", mph: "miles per hour" };
/** @param {Test} t @param {number} n */
const say = (t, n) => `${n.toFixed(1)} ${NAMES[/** @type {"s"} */ (t.unit)]}`;
const day = (/** @type {string} */ iso) =>
  new Date(iso + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

/** What changed since last time, in words. @param {Test} t @param {number} now @param {number} before */
export function change(t, now, before) {
  const by = 100 * (now - before) / before, better = t.less ? by < 0 : by > 0;
  if (Math.abs(by) < t.noise) {
    return "That's about the same as last time. Scores move this much from one try to the next.";
  }
  const how = t.less ? better ? "faster" : "slower" : better ? t.unit === "in" ? "higher" : "faster" : "lower";
  return `That's ${Math.abs(by).toFixed(0)} percent ${how} than last time.` +
    (better ? " That's a real change." : " A hard week or a bad night's sleep can do that. Try again in a few weeks.");
}

/** A line of one test's scores, oldest on the left. @param {Test} t @param {Result[]} rows */
function line(t, rows) {
  const last = rows.slice(-8), ys = last.map((r) => score(t, r.tries)), lo = Math.min(...ys), hi = Math.max(...ys);
  const at = ys.map((y, i) => [40 + i * 240 / (ys.length - 1), hi === lo ? 60 : 90 - 60 * (y - lo) / (hi - lo)]);
  return svg(
    "svg",
    {
      viewBox: "0 0 320 110",
      class: "test-line",
      role: "img",
      "aria-label": `${t.name}: ${last.map((r, i) => `${day(r.day)}, ${say(t, ys[i])}`).join("; ")}`,
    },
    svg("path", { d: "M" + at.map((xy) => xy.join(" ")).join("L") }),
    at.map(([cx, cy], i) => svg("circle", { cx, cy, r: 5 }, svg("title", {}, `${day(last[i].day)}: ${say(t, ys[i])}`))),
    [0, ys.length - 1].map((i) =>
      svg("text", { x: at[i][0], y: at[i][1] - 12, "text-anchor": "middle" }, ys[i].toFixed(1))
    ),
  );
}

export function poolTests() {
  let all = readResults();
  /** @type {ReturnType<typeof setInterval> | undefined} */
  let tick;
  const root = h("div", { class: "test-page", id: "pool-tests" });
  const head = () => root.querySelector("h3")?.focus({ preventScroll: true });

  /** @param {boolean} [focus] */
  function pick(focus) {
    clearInterval(tick);
    fill(
      root,
      focus ? h("h3", { class: "guide-big", text: "The four tests", tabindex: -1 }) : null,
      h(
        "div",
        { class: "play-list" },
        TESTS.map((t) => {
          const mine = all.filter((r) => r.id === t.id).at(-1);
          return h(
            "button",
            { class: "play-link six-goal", onclick: () => open(t) },
            h("b", { text: t.name }),
            h("small", { text: mine ? `Last time: ${say(t, score(t, mine.tries))}, ${day(mine.day)}` : t.line }),
          );
        }),
      ),
    );
    if (focus) head();
  }

  /** @param {Test} t @param {boolean} [fresh] someone just saved a result */
  function open(t, fresh) {
    clearInterval(tick);
    const rows = all.filter((r) => r.id === t.id), now = rows.at(-1), before = rows.at(-2);
    /** @type {HTMLInputElement[]} */
    const fields = Array.from({ length: t.tries }, (_, i) => /** @type {HTMLInputElement} */ (h("input", {
      type: "text",
      inputmode: "decimal",
      autocomplete: "off",
      "aria-label": `${t.id === "repeats" ? "Sprint" : "Try"} ${i + 1}, in ${NAMES[/** @type {"s"} */ (t.unit)]}`,
    })));
    const wrong = h("p", { class: "msg err", role: "alert", hidden: true });
    const save = () => {
      const typed = fields.map((f) => f.value.trim().replace(",", ".")).filter(Boolean), tries = typed.map(Number);
      const say = t.id === "repeats" && tries.length < t.tries
        ? "Fill in all eight sprints."
        : !tries.length
        ? "Fill in at least one try."
        : !tries.every((n) => real(t, n))
        ? `Each one should be a number from ${t.range[0]} to ${t.range[1]}.`
        : "";
      wrong.textContent = say;
      wrong.hidden = !say;
      if (say) return;
      all = [...all, { id: t.id, day: new Date().toLocaleDateString("en-CA"), tries }];
      keepResults(all);
      open(t, true);
    };
    fill(
      root,
      h("button", { class: "link", text: "← The four tests", onclick: () => pick(true) }),
      h("h3", { class: "guide-big", text: t.name, tabindex: -1 }),
      now
        ? h(
          "section",
          { class: "panel" },
          h("b", { text: fresh ? "Your result" : "Last time" }),
          p(say(t, score(t, now.tries)) + (t.id === "repeats" ? " for all eight." : ".")),
          t.id === "repeats" ? p(`You slowed down by ${slowed(now.tries).toFixed(0)} percent.`) : null,
          before ? p(change(t, score(t, now.tries), score(t, before.tries))) : null,
          rows.length > 1
            ? [line(t, rows), p(t.less ? "Lower is faster." : "Higher is better.", "muted")]
            : p("Do it again in about six weeks to see what changed.", "muted"),
        )
        : null,
      now ? next(t, now) : null,
      h(
        "section",
        { class: "panel" },
        h("b", { text: "What you need" }),
        p(t.needs),
        h("b", { text: "How to do it" }),
        list(t.how),
        cite(.../** @type {[string, string]} */ (CITES[t.from])),
      ),
      h(
        "section",
        { class: "panel test-form" },
        h("b", { text: now ? "A new result" : "Your result" }),
        t.timed ? timer(t, fields) : null,
        h(
          "div",
          { class: "test-times" },
          fields.map((f, i) => h("label", {}, h("span", { "aria-hidden": "true", text: `${i + 1} (${t.unit})` }), f)),
        ),
        wrong,
        h("button", { class: "btn primary", text: "Save", onclick: save }),
      ),
      h(
        "details",
        { class: "fold" },
        h(
          "summary",
          {},
          h(
            "span",
            {},
            h("b", { text: "What players in the study did" }),
            h("small", { text: "Your own last score is the one to beat" }),
          ),
        ),
        h(
          "div",
          { class: "fold-body" },
          p(t.others),
          cite(.../** @type {[string, string]} */ (CITES[t.from])),
          t.women && p(t.women[0]),
          t.women && cite(.../** @type {[string, string]} */ (CITES[t.women[1]])),
        ),
      ),
      rows.length ? past(t, rows) : null,
    );
    head();
  }

  /** What to work on. @param {Test} t @param {Result} now */
  function next(t, now) {
    const fade = t.id === "repeats" ? slowed(now.tries) : 0;
    return h(
      "section",
      { class: "panel" },
      h("b", { text: "What to work on" }),
      t.id !== "repeats" ? null : p(
        fade > 9
          ? "Your first sprints were much faster than your last ones. Do short sprints with short rests, so the last one looks more like the first."
          : "You kept your speed well. Now work on one fast sprint, because in the study that had the most to do with the total.",
      ),
      h(
        "ul",
        { class: "set-steps" },
        (fade > 9 || t.id !== "repeats" ? t.better : TESTS[1].better).map(([href, name, why]) =>
          h("li", {}, h("a", { class: "link", href, text: name }), " ", why)
        ),
      ),
    );
  }

  /** A stopwatch for the teammate on the side. It fills in the boxes. @param {Test} t @param {HTMLInputElement[]} fields */
  function timer(t, fields) {
    const clock = h("div", { class: "test-clock", text: "0.0", role: "timer", "aria-live": "off" });
    const words = h("p", { class: "muted", role: "status", text: "Hand your phone to the person timing you." });
    const name = t.id === "repeats" ? "sprint" : "try";
    let from = 0, on = false, at = 0;
    const watch = (/** @type {() => void} */ each) => {
      clearInterval(tick);
      tick = setInterval(() => root.isConnected ? each() : clearInterval(tick), 100);
    };
    const button = h("button", {
      class: "btn primary",
      text: `Start ${name} 1`,
      onclick: () => {
        if (!on) {
          on = true;
          from = performance.now();
          button.textContent = "Stop";
          words.textContent = `${name === "try" ? "Try" : "Sprint"} ${at + 1} of ${t.tries}`;
          watch(() => clock.textContent = ((performance.now() - from) / 1000).toFixed(1));
          return;
        }
        on = false;
        const took = (performance.now() - from) / 1000, ended = performance.now();
        clock.textContent = took.toFixed(1);
        fields[at].value = took.toFixed(1);
        at++;
        if (at === t.tries) {
          clearInterval(tick);
          button.hidden = true;
          words.textContent = "That's all of them. Check the numbers, then save.";
          return;
        }
        button.textContent = `Start ${name} ${at + 1}`;
        words.textContent = `${took.toFixed(1)} seconds. Now rest.`;
        watch(() => {
          const left = t.rest - (performance.now() - ended) / 1000;
          clock.textContent = left > 0 ? `Rest ${Math.ceil(left)}` : "Go";
          if (left <= 0) clearInterval(tick);
        });
      },
    });
    return h("div", { class: "test-go" }, clock, button, words);
  }

  /** @param {Test} t @param {Result[]} rows */
  const past = (t, rows) =>
    h(
      "details",
      { class: "fold" },
      h(
        "summary",
        {},
        h(
          "span",
          {},
          h("b", { text: "Every result" }),
          h("small", { text: rows.length === 1 ? "1 so far" : `${rows.length} so far` }),
        ),
      ),
      h(
        "div",
        { class: "fold-body" },
        h(
          "ul",
          { class: "test-list" },
          [...rows].reverse().map((r) =>
            h(
              "li",
              {},
              h("span", { text: day(r.day) }),
              h("b", { text: say(t, score(t, r.tries)) }),
              h("button", {
                class: "btn",
                text: "Delete",
                "aria-label": `Delete ${day(r.day)}, ${say(t, score(t, r.tries))}`,
                onclick: () => {
                  all = all.filter((x) => x !== r);
                  keepResults(all);
                  open(t);
                },
              }),
            )
          ),
        ),
      ),
    );

  pick();
  return [
    p("Pick a test, do it again in six weeks, and see what changed.", "guide-lead"),
    root,
    p(
      "These are all-out efforts. Wait if you're sick, hurt, or just starting to exercise again. Your results are kept on this device.",
      "muted",
    ),
    h("a", { class: "link", href: "#body-care", text: "Open Body care" }),
    whereFrom(
      [FIELD.repeats, FIELD.fitness, FIELD.france, FIELD.greece],
      "The studies used electronic timing and a marked board, so your numbers won't match theirs exactly. Filming the jump next to a goal is our own way to do it. The same study tried a passing test, and scores jumped around too much to mean anything, so we left it out. The totals for the eight sprints are read off a chart in the study, and 3 percent as a real change is our own estimate. What to work on is our own advice.",
    ),
  ];
}
const CITES = {
  fitness: ["Uljević and others, 2013", FIELD.fitness.link],
  repeats: ["Meckel and others, 2013", FIELD.repeats.link],
  france: ["Olivier and Daussin, 2018", FIELD.france.link],
  greece: ["Malliaros and others, 2025", FIELD.greece.link],
};
