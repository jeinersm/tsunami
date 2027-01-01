// @ts-check
// Rules guide (#rules): make the call like a referee, from never having seen a game to the calls that start arguments. Five
// levels of plays to watch and call, how a referee decides, every signal, what's new for 2027, the rules abroad, questions,
// and a page to read before refereeing a scrimmage. The words are in rules-words.js.
import {
  big,
  choose,
  confetti,
  guide,
  meters,
  p,
  quiz,
  readDone,
  saveDone,
  styled as styles,
} from "./guide-parts.js?v=__BUILD__";
import { contactBoard } from "./app-state.js?v=__BUILD__";
import { referee, still } from "./guide-people.js?v=__BUILD__";
import { lane } from "./narwhal-lane.js?v=__BUILD__";
import { DECK, deckPage, notChecked } from "./rules-deck.js?v=__BUILD__";
import { facingMap, playMap, whereMap } from "./rules-map.js?v=__BUILD__";
import { afterPlay, BEFORE_CALL, EXAMPLES, signalPool } from "./signal-pool.js?v=__BUILD__";
import { waterScene } from "./rules-scenes.js?v=__BUILD__";
import {
  ABROAD_BOOK,
  ASKED,
  CALLS,
  CHANGES,
  CHANGES_LIST,
  COLLEGE,
  DIFFERENCES,
  GRABS,
  LEVELS,
  QUESTIONS,
  SIGNAL_PARTS,
  WHO_PLAYS,
} from "./rules-words.js?v=__BUILD__";
import { RULEBOOK } from "./guide-sources.js?v=__BUILD__";
import { cite, whereFrom } from "./sources.js?v=__BUILD__";
import { fill, h } from "./view-helpers.js?v=__BUILD__";

/** @typedef {import("./rules-words.js").Play} Play */
/** @typedef {keyof typeof CALLS} Call */
/** @typedef {typeof LEVELS[number]} Level */
/** @typedef {import("./rules-scenes.js").Scene} Scene */

export const styled = styles;
const STORE = "tsunami.rules";
const SIGNALS = SIGNAL_PARTS.flatMap((x) => x.signals);
const ALL = LEVELS.flatMap((l) => l.plays.map((x) => l.id + "/" + x.id));
const focus = (/** @type {HTMLElement} */ box, /** @type {string} */ what) =>
  /** @type {HTMLElement | null} */ (box.querySelector(what))?.focus({ preventScroll: true });
const isNew = () => h("span", { class: "tag", text: "New for 2027" });
/** @param {string} rule */
const ruleLine = (rule) => cite("USA Water Polo, " + rule, RULEBOOK.link);

/* ---------- how a referee decides ---------- */
const HAS = [["hold", "White has it"], ["reach", "Just about to"], ["far", "Out of reach"]];
const WHERE = [["out", "Outside 6 m"], ["in", "Inside 6 m"]];
const FACING = [[true, "Facing it"], [false, "Back to it"]];
/** Blue grabs White from behind. What White has and where they are change the call. */
function whatIf() {
  let has = "hold", where = "out", facing = true;
  const stage = h("div", {}), above = h("div", { class: "guide-page" }), map = h("div", {});
  let shown = "";
  /** @param {string} [key] */
  function draw(key) {
    const inside = where === "in", place = inside ? facing ? "face" : "back" : "out";
    const kind = has === "hold" && place === "face" ? "behind" : has, grab = GRABS[has + " " + place];
    fill(
      above,
      h(
        "div",
        {},
        h("b", { text: "Where's the ball?" }),
        choose("The ball", HAS, has, (to) => (has = to, draw("The ball" + to))),
      ),
      h(
        "div",
        {},
        h("b", { text: "Where is White?" }),
        choose("Place", WHERE, where, (to) => (where = to, draw("Place" + to))),
      ),
      h(
        "div",
        {},
        h("b", { text: "Are they facing the goal?" }),
        choose("Facing", FACING, facing, (to) => (facing = to, draw("Facing" + to))),
      ),
      h(
        "div",
        { class: "guide-says", role: "status" },
        h("b", { class: "rules-call", text: CALLS[grab.call].name }),
        p(grab.why + (inside || facing ? "" : " From out here, it doesn't matter which way they face.")),
        ruleLine(grab.rule),
      ),
    );
    fill(map, facingMap(inside, facing, has !== "far"));
    if (kind !== shown) {
      const scene = waterScene(/** @type {Scene} */ (kind));
      shown = kind;
      fill(stage, scene.root);
      scene.play();
    }
    if (key) focus(above, `[data-k="${key}"]`);
  }
  draw();
  return h(
    "section",
    { class: "panel", id: "what-if" },
    big("Change it and see"),
    p("Blue grabs White from behind. Change where the ball is, where White is and which way they face, and see what the call becomes."),
    above,
    h("div", { class: "rules-result" }, stage, map),
  );
}
const decide = () => [
  p("Every call comes from the same four questions. Ask them in this order.", "guide-lead"),
  h("ol", { class: "rules-questions" }, QUESTIONS.map(({ q, a }) => h("li", {}, h("b", { text: q }), p(a)))),
  whatIf(),
  h("section", { class: "panel" }, big("The five calls"), callList()),
  whereFrom([RULEBOOK, COLLEGE[1]]),
];
const callList = () =>
  h(
    "dl",
    { class: "np-dl" },
    Object.values(CALLS).map(({ name, means }) => [h("dt", { text: name }), h("dd", { text: means })]),
  );

/* ---------- the plays ---------- */
/** The referee, doing one signal after another. A signal with two meanings says which: "foul:Goal throw".
 * @param {string[]} asked @param {Play} play */
function signalling(asked, play) {
  const names = asked.map((x) => {
    const [key, name] = x.split(":"), signal = SIGNALS.find((s) => s.key === key);
    return signal ? [name || signal.name, signal.see] : null;
  }).filter((x) => !!x);
  const keys = asked.map((x) => x.split(":")[0]),
    person = referee(keys[0] + (play.whiteOut ? "-white" : ""), true, true);
  let i = 0;
  if (keys.length > 1 && !still()) {
    const turn = setInterval(() => {
      if (!person.root.isConnected) return clearInterval(turn);
      person.show(keys[++i % keys.length] + (play.whiteOut ? "-white" : ""));
    }, 2600);
  }
  // Where the arms point, on the pool from above.
  const back = [...play.pool || []].reverse(), last = back[0];
  const at = play.at || back.find((f) => f.foul)?.foul || last?.ball;
  const points = keys.find((key) => POINTS.includes(key));
  const pool = points && at &&
    afterPlay(points, at, play.next || last?.ball, { white: play.whiteOut, outside: !!play.next });
  const says = names.length
    ? names.map(([name, see], n) =>
      (n ? "Then: " : "") + name + ". " + (pool && n === keys.indexOf(points) ? "" : see + ".")
    )
      .join(" ")
    : "No whistle and no signal. The referee lets play go on.";
  person.root.setAttribute("role", "img");
  person.root.setAttribute("aria-label", "The referee. " + says);
  return [h("div", { class: "signal-both" }, person.root, pool), p(says, "muted")];
}
/** The signals that point somewhere. */
const POINTS = ["foul", "turnover", "exclusion", "both", "goal", "neutral"];

/** @param {Level} level */
function level({ id, intro, plays }) {
  const asked = location.hash.split("/")[2], next = LEVELS[LEVELS.findIndex((l) => l.id === id) + 1];
  let at = Math.max(0, plays.findIndex((x) => x.id === asked)), right = 0, slow = false, under = false;
  /** @type {number | null} */ let picked = null;
  const box = h("div", { class: "guide-page" }),
    stage = h("div", { class: "guide-page" }),
    tools = h("div", { class: "row rules-tools" });
  const ask = h("section", { class: "guide-quiz", "aria-label": "Your call" }), rest = h("div", {});
  /** @type {ReturnType<typeof waterScene> | null} */ let scene = null;
  let again = () => {};

  function toolbar() {
    const button = (/** @type {string} */ text, /** @type {() => void} */ onclick, /** @type {boolean} */ on) =>
      h("button", { class: "btn sm", text, "aria-pressed": String(on), onclick });
    fill(
      tools,
      h("button", { class: "btn sm", text: "Play it again", onclick: () => again() }),
      scene && !still() &&
        button("Slow", () => {
          slow = !slow;
          toolbar();
          again();
          focus(tools, "[aria-pressed]");
        }, slow),
      scene && button("Look underwater", () => {
        under = !under;
        scene?.look(under);
        toolbar();
        focus(tools, "[aria-pressed]:last-child");
      }, under),
    );
  }
  function show() {
    const play = plays[at];
    scene = null, under = false;
    if (play.scene) {
      const s = scene = waterScene(/** @type {Scene} */ (play.scene));
      s.root.setAttribute("role", "img");
      s.root.setAttribute("aria-label", play.what);
      again = () => s.play(slow ? 0.4 : 1);
      fill(stage, s.root);
    } else {
      const map = playMap(play.pool || [], play.what);
      again = map.play;
      fill(stage, map.root);
    }
    toolbar();
    again();
  }
  /** What to pick from: the calls, or the play's own answers. @param {Play} play */
  const options = (play) =>
    play.answers
      ? play.answers.map((text, i) => ({ text, right: i === play.right }))
      : Object.entries(CALLS).map(([key, c]) => ({ text: c.name, right: key === play.right }));

  function draw(to = "") {
    const play = plays[at];
    if (!play) return ending();
    const said = picked != null, list = options(play), good = said && list[picked || 0].right;
    fill(
      ask,
      h("div", { class: "eyebrow", text: `Play ${at + 1} of ${plays.length}` }),
      h("h3", { class: "guide-ask", tabindex: -1, text: said ? good ? "Good call." : "Not that one." : play.title }),
      said ? null : p(play.what),
      said ? null : h("b", { text: play.ask || "What's the call?" }),
      h(
        "div",
        { class: "guide-answers" + (play.answers || said ? "" : " rules-calls") },
        list.map(({ text, right: yes }, i) => {
          if (said && !yes && i !== picked) return null;
          return h("button", {
            class: "btn" + (said ? yes ? " guide-right" : " guide-wrong" : ""),
            text: (said ? yes ? "✓ " : "✕ " : "") + text,
            disabled: said,
            onclick: () => {
              picked = i;
              if (list[i].right) {
                right++;
                saveDone(STORE, id + "/" + play.id);
              }
              draw("h3");
              drawRest();
            },
          });
        }),
      ),
      said ? null : play.answers ? null : h(
        "details",
        { class: "fold" },
        h("summary", { text: "What do these mean?" }),
        h("div", { class: "fold-body" }, callList()),
      ),
      said
        ? h(
          "div",
          { class: "rules-why", role: "status" },
          p(play.why),
          play.answers && play.signals[0] === "none"
            ? null
            : h("div", { class: "rules-referee" }, signalling(play.signals, play)),
          play.at && !play.signals.some((s) => POINTS.includes(s.split(":")[0]))
            ? h("div", {}, h("b", { text: "Where it happened" }), whereMap(play.at))
            : null,
          play.change ? h("div", {}, h("b", { text: "What would change it" }), p(play.change)) : null,
          play.abroad ? h("div", {}, h("b", { text: "Abroad" }), p(play.abroad)) : null,
          h("div", { class: "row" }, ruleLine(play.rule), play.isNew ? isNew() : null),
        )
        : null,
      said
        ? h("button", {
          class: "btn guide-next",
          text: at + 1 === plays.length ? "See how you did" : "Next play",
          onclick: () => go(at + 1),
        })
        : null,
    );
    if (to) {
      focus(ask, to);
      if (said) ask.scrollIntoView({ block: "start", behavior: still() ? "auto" : "smooth" });
    }
  }
  function ending() {
    fill(stage), fill(tools);
    fill(
      ask,
      right === plays.length ? confetti() : null,
      h("div", { class: "eyebrow", text: "Full time" }),
      h("h3", { class: "guide-big", tabindex: -1, text: `${right} of ${plays.length}` }),
      p(
        right === plays.length
          ? "All of them. You may now be yelled at by both teams."
          : right * 2 >= plays.length
          ? "That's a referee who gets asked back. Try the ones you missed."
          : "Referees miss some too, and they do it in front of everyone. Have another go.",
      ),
      h("button", { class: "btn guide-next", text: "Start over", onclick: () => (right = 0, go(0)) }),
      next ? h("a", { class: "btn", href: "#rules/" + next.id, text: "Next level: " + next.name }) : null,
    );
    focus(ask, "h3");
  }
  function drawRest() {
    const done = readDone(STORE), count = plays.filter((x) => done.includes(id + "/" + x.id)).length;
    fill(
      rest,
      h(
        "details",
        { class: "fold" },
        h(
          "summary",
          {},
          h(
            "span",
            {},
            h("b", { text: "All the plays in this level" }),
            h("small", { text: `You've called ${count} of ${plays.length} right` }),
          ),
        ),
        h(
          "div",
          { class: "fold-body play-list" },
          plays.map((x, i) =>
            h(
              "button",
              { class: "play-link", "aria-current": i === at ? "true" : null, onclick: () => go(i) },
              h("b", { text: x.title }),
              h("small", {
                text: done.includes(id + "/" + x.id) ? "✓ Called right" : x.isNew ? "New for 2027" : "Not yet",
              }),
            )
          ),
        ),
      ),
    );
  }
  /** @param {number} to */
  function go(to) {
    at = to, picked = null;
    if (plays[at]) show();
    draw("h3");
    drawRest();
    box.scrollIntoView({ block: "start" });
  }
  show();
  draw();
  drawRest();
  const sources = [RULEBOOK];
  if (plays.some((x) => /change \d/.test(x.rule))) sources.push(CHANGES_LIST);
  if (plays.some((x) => x.abroad)) sources.push(ABROAD_BOOK);
  if (plays.some((x) => x.rule.includes("NCAA"))) sources.push(...COLLEGE);
  return [p(intro, "guide-lead"), fill(box, stage, tools, ask), rest, whereFrom(sources)];
}

/* ---------- the signals ---------- */
function signals() {
  let playing = false, now = SIGNALS[0];
  const person = referee(now.key, true, true),
    pool = signalPool(),
    below = h("div", { class: "guide-page" }),
    ways = h("div", {});
  person.root.setAttribute("role", "img");
  const turn = (/** @type {typeof now} */ to) => {
    now = to;
    person.show(to.key, !playing);
    pool.show(playing ? BEFORE_CALL : POINTS.includes(to.key) ? EXAMPLES[to.key] : null);
    person.root.setAttribute("aria-label", "The referee. " + to.see);
  };
  /** Ten to guess, each with two wrong ones from the same part. */
  const guesses = () => {
    const ten = [...SIGNALS].map((s) => ({ s, r: Math.random() })).sort((a, b) => a.r - b.r).slice(0, 10).map((x) =>
      x.s
    );
    return ten.map((s, i) => {
      const part = SIGNAL_PARTS.find((x) => x.signals.includes(s))?.signals || SIGNALS;
      const from = part.indexOf(s), answers = [1, 2].map((n) => part[(from + n * 2) % part.length].name), right = i % 3;
      answers.splice(right, 0, s.name);
      return { s, q: "What does this mean?", answers, right, why: s.means };
    });
  };
  function draw(to = "") {
    if (playing) {
      const ten = guesses();
      fill(
        below,
        quiz(
          ten,
          (right) =>
            right === 10
              ? "Ten out of ten. You could referee from across the pool."
              : right > 5
              ? "You'd know what just happened, most of the time."
              : "Nobody knows these on the first try. Look them up, then come back.",
          undefined,
          (i) => turn(ten[i].s),
        ),
      );
    } else {
      fill(
        below,
        h(
          "div",
          { class: "panel", role: "status" },
          h("div", { class: "row" }, big(now.name), now.isNew ? isNew() : null),
          p(now.see + ".", "muted"),
          p(now.means),
          ruleLine(now.rule.replace("Fig.", "Appendix B, figure")),
        ),
        SIGNAL_PARTS.map((part) =>
          h(
            "div",
            {},
            h("b", { text: part.part }),
            h(
              "div",
              { class: "choices", role: "group", "aria-label": part.part },
              part.signals.map((x) =>
                h("button", {
                  class: "btn sm",
                  text: x.name,
                  "aria-pressed": String(x === now),
                  "data-k": "signal-" + x.key,
                  onclick: () => {
                    turn(x);
                    draw(`[data-k=signal-${x.key}]`);
                    person.root.scrollIntoView({ block: "nearest", behavior: still() ? "auto" : "smooth" });
                  },
                })
              ),
            ),
          )
        ),
        h(
          "section",
          { class: "panel" },
          big("Which number was that?"),
          p("After a kickout or a penalty shot, the referee shows the cap number on their fingers."),
          p("Up to five, count the fingers. From six to nine, it's a whole hand and some more. A fist is ten, and a fist with fingers is eleven and up."),
          p("Our referee has four fingers on each hand, so we've spared them this one.", "muted"),
          ruleLine("Appendix B, figure Z"),
        ),
      );
    }
    if (to) focus(below, to);
  }
  function start(/** @type {boolean} */ play, /** @type {string} */ key = "") {
    playing = play;
    fill(
      ways,
      choose(
        "Learn or play",
        [[false, "Look one up"], [true, "Guess the call"]],
        playing,
        (to) => start(to, `[data-k="Learn or play${to}"]`),
      ),
    );
    turn(SIGNALS[0]);
    draw();
    if (key) focus(ways, key);
  }
  start(false);
  return [
    ways,
    h("div", { class: "signal-both" }, person.root, pool.root),
    below,
    whereFrom([{ ...RULEBOOK, backs: "Appendix B has a drawing of every signal." }, CHANGES_LIST]),
  ];
}

/* ---------- what's new, abroad, and questions ---------- */
const changes = () => [
  p("USA Water Polo's new rules start January 1, 2027. If you learned the game before that, start here.", "guide-lead"),
  h(
    "div",
    { class: "guide-two" },
    CHANGES.map((c) =>
      h(
        "section",
        { class: "panel" },
        h("h3", { text: c.title }),
        p(c.text),
        ruleLine(c.rule.replace(/^Change \d+, /, "")),
        c.play ? h("a", { class: "link", href: "#rules/" + c.play, text: "Watch it" }) : null,
      )
    ),
  ),
  whereFrom(
    [RULEBOOK, CHANGES_LIST],
    "USA Water Polo made one more change that's only for players 12 and under, so it isn't here.",
  ),
];

const abroad = () => [
  p(
    "At home we play by USA Water Polo's rules. Tournaments abroad usually play by World Aquatics rules. World Aquatics rewrote its own in November 2026, and many now match ours. These still don't.",
    "guide-lead",
  ),
  h(
    "section",
    { class: "msg info" },
    h("b", { text: "Ask the tournament which rules it uses" }),
    " It can also set its own, such as shorter quarters or a mixed-gender rule.",
  ),
  h(
    "section",
    {},
    DIFFERENCES.map(({ part, rows }, i) =>
      h(
        "details",
        { class: "fold", open: !i },
        h("summary", {}, h("span", {}, h("b", { text: part }), h("small", { text: `${rows.length} differences` }))),
        h(
          "div",
          { class: "fold-body" },
          rows.map(({ what, rule, usa, abroad }) =>
            h(
              "div",
              { class: "rules-row2" },
              h("b", { text: meters(what) }),
              h(
                "dl",
                {},
                h("div", {}, h("dt", { text: "At home" }), h("dd", { text: meters(usa) })),
                h("div", {}, h("dt", { text: "Abroad" }), h("dd", { text: meters(abroad) })),
              ),
              cite(rule),
            )
          ),
        ),
      )
    ),
  ),
  whereFrom([RULEBOOK, CHANGES_LIST, ABROAD_BOOK, WHO_PLAYS]),
];

const questions = () => [
  p("Answers about the rules, from your first night to the hard calls.", "guide-lead"),
  LEVELS.map((l) =>
    h(
      "section",
      {},
      big(l.name),
      ASKED.filter((x) => x.level === l.id).map(({ q, a, rule }) =>
        h(
          "details",
          { class: "fold" },
          h("summary", {}, h("b", { text: q })),
          h("div", { class: "fold-body" }, p(a), rule.startsWith("WP") ? ruleLine(rule) : cite(rule, COLLEGE[0].link)),
        )
      ),
    )
  ),
  whereFrom([RULEBOOK, ...COLLEGE]),
];

/* ---------- the guide ---------- */
/** @type {import("./guide-parts.js").Chapter[]} */
const CHAPTERS = [
  {
    id: "decide",
    title: "How a referee decides",
    line: "Four questions, and a grab you can change",
    words: [QUESTIONS, GRABS, CALLS],
    draw: decide,
  },
  ...LEVELS.map((l) => ({ id: l.id, title: l.name, line: l.line, words: l, draw: () => level(l) })),
  {
    id: "signals",
    title: "Every signal",
    line: "See the referee do all 24",
    words: SIGNAL_PARTS,
    draw: signals,
  },
  { id: "2027", title: "New for 2027", line: "What changed on January 1", words: CHANGES, draw: changes },
  {
    id: "abroad",
    title: "When we play abroad",
    line: "How World Aquatics rules differ from ours",
    words: DIFFERENCES,
    draw: abroad,
  },
  {
    id: "ask",
    title: "Ask the referee",
    line: "Common questions about the rules, easy to hard",
    words: ASKED,
    draw: questions,
  },
  {
    id: "scrimmage",
    title: "Before you referee a scrimmage",
    line: "One page to read at the pool",
    words: DECK,
    draw:
      () => [...deckPage(), whereFrom([RULEBOOK], "What to do about slurs, names and pronouns is Tsunami's own rule.")],
  },
];

/** Each page says that no referee has checked it. The scrimmage page says it by itself, because it also opens with no signal. */
const LABELED = CHAPTERS.map((c) =>
  c.id === "scrimmage" ? c : { ...c, draw: () => [notChecked(), ...[c.draw()].flat()] }
);

function cover() {
  const done = readDone(STORE), count = ALL.filter((x) => done.includes(x)).length;
  const person = referee("foul", true), turns = ["foul", "exclusion", "penalty", "goal"];
  let i = 0;
  person.root.setAttribute("aria-hidden", "true");
  if (!still()) {
    const turn = setInterval(() => {
      if (!person.root.isConnected) return clearInterval(turn);
      person.show(turns[++i % turns.length]);
    }, 2600);
  }
  /** @param {string} id @param {string} [note] */
  const row = (id, note) => {
    const c = CHAPTERS.find((x) => x.id === id);
    return c &&
      h(
        "a",
        { class: "play-link", href: "#rules/" + id },
        h("b", { text: c.title }),
        h("small", { text: c.line }),
        note && h("small", { class: "rules-done", text: note }),
      );
  };
  const part = (/** @type {string} */ title, /** @type {unknown[]} */ rows) =>
    h("section", { class: "lesson-part" }, big(title), h("nav", { class: "play-list", "aria-label": title }, rows));
  return [
    h("h2", { class: "page-title", text: "Rules guide" }),
    p(
      "Watch a play, make the call, and see what the referee does. You don't need to know any rules to start.",
      "guide-lead",
    ),
    notChecked() &&
    h(
      "div",
      { class: "msg info" },
      h("b", { text: "No referee has checked this guide yet" }),
      " Every call comes from the official rulebook, and its rule number is beside it. If one looks wrong, ",
      contactBoard(),
      ".",
    ),
    person.root,
    lane(count, ALL.length, `${count} of ${ALL.length} plays called right`),
    p(
      count === ALL.length
        ? "Every single play. Somebody get this person a whistle and a very thick skin."
        : `${count} of ${ALL.length} plays called right on this device.`,
      "muted",
    ),
    part("Start here", [row("decide")]),
    part(
      "Make the call",
      LEVELS.map((l) => {
        const n = l.plays.filter((x) => done.includes(l.id + "/" + x.id)).length;
        return row(
          l.id,
          n === l.plays.length ? "✓ All nine called right" : n ? `${n} of ${l.plays.length} called right` : "",
        );
      }),
    ),
    part("Look it up", ["signals", "2027", "abroad", "ask", "scrimmage"].map((id) => row(id))),
    whereFrom([RULEBOOK, CHANGES_LIST, ABROAD_BOOK, ...COLLEGE]),
  ];
}

/** @param {{ open: string, mark?: import("./coach-reads.js").Mark, act?: any }} options */
export const view = ({ open, mark }) =>
  guide({ id: "rules", name: "Rules guide", cover, rows: false, chapters: LABELED, open, mark });
