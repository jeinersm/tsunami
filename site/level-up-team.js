// @ts-check
// The two parts of Level up (level-up.js) that take a teammate: asking someone to watch one thing at practice, and the
// weekly challenge. The database decides who may ask whom (ask_to_watch) and whose score others see (challenge_board).
import { S } from "./app-state.js?v=__BUILD__";
import { big, confetti, p } from "./guide-parts.js?v=__BUILD__";
import { rpc } from "./supabase-client.js?v=__BUILD__";
import { twoSeconds, weekPlays } from "./two-seconds.js?v=__BUILD__";
import { F, fill, h, ms } from "./view-helpers.js?v=__BUILD__";

/** @typedef {{ id: string, practice?: string, starts_at: string, name: string, topic: string, note: string, status: string,
 *   saw: string, started?: boolean }} Watch
 * @typedef {{ practices: { id: string, starts_at: string, going: { id: string, name: string, pronouns: string | null }[] }[],
 *   asked: Watch[], watching: Watch[] }} Watches
 * @typedef {{ week: string, can_play: boolean, mine: { score: number, shown: boolean } | null, shown_before: boolean,
 *   players: number, list: { name: string, score: number, me: boolean }[], last: string[] }} Board */

const day = (/** @type {string} */ iso) => F(ms(iso), { weekday: "long", month: "long", day: "numeric" });
const panel = (/** @type {any[]} */ ...kids) => h("section", { class: "panel" }, ...kids);
const signIn = (/** @type {string} */ why) =>
  panel(p(why), h("a", { class: "btn primary", href: "#practices", text: "Sign in" }));

/** Draws once the answer is here, and says so when it doesn't come. @param {Element} root @param {() => Promise<void>} load */
function loading(root, load) {
  fill(root, p("Loading…", "muted"));
  const go = () =>
    load().catch(() =>
      fill(
        root,
        panel(
          p("We couldn't load this. Check your connection."),
          h("button", { class: "btn", text: "Try again", onclick: () => loading(root, load) }),
        ),
      )
    );
  go();
}

/* ---------- watch one thing for me ---------- */
/** What to ask for, by what it's about. Each is something one person can see in one practice. */
export const TOPICS = [
  ["Swimming and legs", [
    "My hips: do they drop when I stop or pass?",
    "How high I get when I shoot",
    "Whether I'm late when the ball turns over",
  ]],
  ["With the ball", [
    "Whether I look at the goalie before I shoot",
    "Which corner I shoot at, every time",
    "Whether I hold the ball too long",
    "A pass I keep missing",
  ]],
  ["On offense", [
    "Whether I move after I pass",
    "When I drive, and if it's the right time",
    "At center forward: do I keep my spot?",
  ]],
  ["On defense", [
    "Where I am when my player doesn't have the ball",
    "My hands: am I fouling when I don't need to?",
    "At center defender: which side I let them have",
  ]],
];

/** @param {any} act */
export function watchMe(act) {
  const root = h("div", { class: "guide-page", id: "watch-me" });
  const lead = p("Ask one teammate to watch one thing at practice, and tell you what they saw.", "guide-lead");
  if (!S.session) return [lead, signIn("Sign in to ask a teammate.")];
  /** What's chosen and typed so far. */
  const now = { practice: "", who: "", topic: "", note: "" };
  /** @type {Record<string, string>} */ const wrote = {};
  /** @type {Watches} */ let data;
  const load = async () => {
    data = await rpc("my_watches");
    draw();
  };
  const send = (/** @type {string} */ name, /** @type {any} */ args, /** @type {string} */ said) =>
    act(async () => {
      await rpc(name, args);
      if (name === "ask_to_watch") now.who = now.topic = now.note = "";
      await load();
    }, said);

  /** @param {Watch} w */
  const forThem = (w) =>
    h(
      "div",
      { class: "watch-one" },
      h("b", { text: `For ${w.name}, ${day(w.starts_at)}` }),
      p(w.topic),
      w.note ? p(`They wrote: ${w.note}`, "muted") : null,
      w.status === "asked"
        ? h(
          "div",
          { class: "guide-two" },
          h("button", {
            class: "btn primary",
            text: "Yes, I'll watch",
            "aria-label": `Yes, I'll watch for ${w.name}`,
            onclick: () => send("answer_watch", { p_id: w.id, p_yes: true }, `${w.name} knows you'll watch.`),
          }),
          h("button", {
            class: "btn",
            text: "Not this time",
            "aria-label": `Not this time, ${w.name}`,
            onclick: () => send("answer_watch", { p_id: w.id, p_yes: false }, "No problem. They can ask someone else."),
          }),
        )
        : w.status === "told"
        ? p(`You wrote: ${w.saw}`)
        : w.started
        ? [
          h(
            "label",
            { class: "f" },
            "What you saw",
            h("textarea", {
              rows: 3,
              maxLength: 500,
              value: wrote[w.id] || "",
              oninput: (/** @type {any} */ e) => wrote[w.id] = e.target.value,
            }),
          ),
          p("Say one thing they did well, and one thing to try. Say what you saw, and when.", "muted"),
          h("button", {
            class: "btn primary",
            text: "Send it to " + w.name,
            onclick: () =>
              send("tell_watched", { p_id: w.id, p_saw: wrote[w.id] || "" }, "Sent. Only they can read it."),
          }),
        ]
        : p("After practice, come back here and write what you saw.", "muted"),
    );
  /** @param {Watch} w */
  const mine = (w) => {
    const said = {
      asked: `Waiting for ${w.name} to answer.`,
      watching: `${w.name} will watch. What they write shows up here.`,
      not_now: `${w.name} can't this time. Ask someone else below.`,
    }[w.status];
    return h(
      "div",
      { class: "watch-one" },
      h("b", { text: day(w.starts_at) }),
      p(w.topic),
      w.status === "told" ? h("blockquote", {}, p(w.saw), h("small", { text: w.name })) : p(said, "muted"),
      w.status === "told" ? null : h("button", {
        class: "btn",
        text: "Take it back",
        onclick: () => send("stop_asking", { p_id: w.id }, "Taken back."),
      }),
    );
  };

  function ask() {
    const asked = (/** @type {string} */ id) =>
      data.asked.some((w) => w.practice === id && (w.status === "watching" || w.status === "told"));
    const open = data.practices.filter((x) => !asked(x.id));
    if (!data.practices.length) {
      return panel(
        big("Ask someone"),
        p("Sign up for a practice first. Then you can ask anyone who's going."),
        h("a", { class: "btn primary", href: "#practices", text: "See practices" }),
      );
    }
    if (!open.length) return null;
    const at = open.find((x) => x.id === now.practice) || open[0];
    now.practice = at.id;
    if (!at.going.some((x) => x.id === now.who)) now.who = "";
    const pick = (/** @type {string} */ label, /** @type {string} */ key, /** @type {any[]} */ options) =>
      h(
        "label",
        { class: "f" },
        label,
        h(
          "select",
          {
            "data-k": key,
            onchange: (/** @type {any} */ e) => {
              now[key] = e.target.value;
              if (key === "practice") draw(key);
            },
          },
          options,
        ),
      );
    const option = (/** @type {string} */ value, /** @type {string} */ text, /** @type {boolean} */ selected) =>
      h("option", { value, text, selected });
    return panel(
      big("Ask someone"),
      pick("Which practice", "practice", open.map((x) => option(x.id, day(x.starts_at), x.id === at.id))),
      at.going.length
        ? [
          pick("Who", "who", [
            option("", "Choose a teammate", !now.who),
            ...at.going.map((x) => option(x.id, x.name + (x.pronouns ? ` (${x.pronouns})` : ""), x.id === now.who)),
          ]),
          pick("What to watch", "topic", [
            option("", "Choose one thing", !now.topic),
            ...TOPICS.map(([label, list]) =>
              h(
                "optgroup",
                { label },
                /** @type {string[]} */ (list).map((text) => option(text, text, text === now.topic)),
              )
            ),
          ]),
          h(
            "label",
            { class: "f" },
            "Anything else (optional)",
            h("input", {
              type: "text",
              maxLength: 140,
              value: now.note,
              oninput: (/** @type {any} */ e) => now.note = e.target.value,
            }),
          ),
          h("button", {
            class: "btn primary",
            text: "Ask them",
            onclick: () =>
              send(
                "ask_to_watch",
                { p_practice: now.practice, p_watcher: now.who || null, p_topic: now.topic, p_note: now.note },
                "Asked. We sent them an email.",
              ),
          }),
        ]
        : p("You can't see anyone else on that practice yet. Look again closer to the day.", "muted"),
    );
  }
  function draw(focus = "") {
    fill(
      root,
      data.watching.length ? panel(big("You're watching for"), data.watching.map(forThem)) : null,
      data.asked.length ? panel(big("You asked"), data.asked.map(mine)) : null,
      ask(),
      p("Only the two of you can read what you ask and what they write.", "muted"),
      h("a", { class: "link", href: "#feedback", text: "Tell the board about a problem" }),
    );
    if (focus) {
      /** @type {HTMLElement | null} */ (root.querySelector(`[data-k=${focus}]`))?.focus({ preventScroll: true });
    }
  }
  loading(root, load);
  return [lead, root];
}

/* ---------- the weekly challenge ---------- */
/** @param {any} act */
export function weekly(act) {
  const root = h("div", { class: "guide-page", id: "weekly" });
  const lead = p("Ten plays at game speed, the same for the whole team. Your first try counts.", "guide-lead");
  if (!S.session) return [lead, signIn("Sign in to play this week's.")];
  /** @type {Board} */ let board;
  let shown = false, fresh = false;
  const load = async () => {
    board = await rpc("challenge_board");
    shown = board.mine ? board.mine.shown : board.shown_before;
    draw();
  };
  const tick = (/** @type {(on: boolean) => void} */ change) =>
    h(
      "label",
      { class: "check" },
      h("input", {
        type: "checkbox",
        checked: shown,
        onchange: (/** @type {any} */ e) => change(shown = e.target.checked),
      }),
      h("span", { text: "Show my name and score to the team" }),
    );
  function play() {
    const week = board.week;
    let right = 0;
    const save = () =>
      act(async () => {
        board = await rpc("save_challenge", { p_week: week, p_score: right, p_shown: shown });
        fresh = true;
        draw();
      });
    fill(
      root,
      twoSeconds({
        week: {
          plays: weekPlays(week),
          done: (got) => {
            right = got;
            // If saving fails, the score is still here to send again.
            fill(
              root,
              panel(
                big(`${right} of 10`),
                h("button", { class: "btn primary", text: "Save my score", onclick: save }),
              ),
            );
            save();
          },
        },
      }),
    );
  }
  function draw() {
    const { mine, list, last, players } = board;
    const count = players === 1 ? "1 person has played this week." : `${players} people have played this week.`;
    fill(
      root,
      !board.can_play
        ? panel(p("This opens after your first practice. Until then, you can play Two seconds as much as you like."))
        : mine
        ? h(
          "div",
          { class: "home-cheer" },
          fresh && mine.score >= 8 ? confetti() : null,
          h("small", { text: "This week" }),
          h("h3", { text: `${mine.score} of 10`, tabindex: -1 }),
          p("Ten new plays on Monday."),
        )
        : panel(
          p("You get 4 seconds at first, and 2 by the end. Once you start, finish it in one go."),
          tick(() => {}),
          h("button", { class: "btn primary", text: "Start", onclick: play }),
        ),
      mine
        ? panel(tick((on) =>
          act(async () => {
            board = await rpc("show_challenge", { p_shown: on });
            draw();
          }, on ? "Your name is on the list." : "Your name is off the list.")
        ))
        : null,
      board.can_play
        ? panel(
          big("This week's list"),
          list.length
            ? h(
              "ol",
              { class: "week-list" },
              list.map((x) =>
                h(
                  "li",
                  { class: x.me ? "me" : null },
                  h("span", { text: x.name }),
                  h("b", { text: x.score + " of 10" }),
                )
              ),
            )
            : p("Nobody is on the list yet."),
          p(`${count} The list has only people who chose to be on it.`, "muted"),
          last.length ? p(`Last week's best: ${last.join(", ").replace(/\.$/, "")}.`) : null,
        )
        : null,
      h("a", { class: "btn", href: "#two-seconds", text: "Practice with other plays" }),
    );
    if (fresh) root.querySelector("h3")?.focus({ preventScroll: true });
    fresh = false;
  }
  loading(root, load);
  return [lead, root];
}
