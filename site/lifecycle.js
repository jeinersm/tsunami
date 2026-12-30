// @ts-check
// Pausing your own membership (Account page), and the two cards above the practices: coming back after a break, and a
// new player's introduction. Each has a switch in Setup, Features (20261229160000_player_lifecycle.sql).
import { ask, S } from "./app-state.js?v=__BUILD__";
import { fn, rpc } from "./supabase-client.js?v=__BUILD__";
import { explain, fill, h, loading, pacificDate, plural, shortDate } from "./view-helpers.js?v=__BUILD__";

const day = (d) => shortDate(Date.parse(d + "T12:00:00Z"));
const DAY = 864e5;
const field = (label, input) => h("label", { class: "f" }, label, input);

// The pause is saved first; then Stripe's next charge moves by the same days.
let stuck = false;
async function moveBilling(call) {
  const r = await call();
  if (r?.stripe_subscription_id) {
    stuck = true;
    await fn("pause-membership", { user_id: S.me.id });
    stuck = false;
  }
  return r;
}

// Returns what draws the Account section, or null when there is nothing to pause.
export async function readMyPause(act) {
  const o = await rpc("my_pause_options");
  if (!o.can_pause && !o.upcoming.length) return null;
  const v = { start: "", end: "" };
  return () => {
    const today = pacificDate(S.now);
    const lasts = h("small", { class: "muted", role: "status" });
    const count = () => {
      const days = v.start && v.end ? Math.round((Date.parse(v.end) - Date.parse(v.start)) / DAY) + 1 : 0;
      lasts.textContent = days > 0
        ? plural(days, "day") + ". Your next payment moves " + plural(days, "day") + "."
        : "";
      return days;
    };
    const date = (key) =>
      h("input", {
        type: "date",
        min: today,
        value: v[key],
        oninput: (e) => {
          v[key] = e.target.value;
          count();
        },
      });
    count();
    const pause = async () => {
      const days = count();
      if (days > 0) {
        const sure = await ask(
          "Pause your membership?",
          "Practices from " + day(v.start) + " through " + day(v.end) + " won't be covered. Your next payment moves " +
            plural(days, "day") + " later. Once the pause starts, an admin can end it early.",
          "Pause membership",
        );
        if (!sure) return;
      }
      act(
        () => moveBilling(() => rpc("pause_my_membership", { p_starts: v.start || null, p_ends: v.end || null })),
        "Your membership is paused for those days.",
      );
    };
    return h(
      "section",
      { class: "panel", id: "pause" },
      h("h2", { text: "Pause membership" }),
      explain(
        "For " + o.min_days + " to " + o.max_days + " days, up to " + plural(o.per_year, "time") + " a year.",
        "Your membership doesn't cover practices on paused days. Your next payment moves later by the same number of days. Start the pause before your next renewal.",
      ),
      o.upcoming.length
        ? h(
          "div",
          { class: "list" },
          o.upcoming.map((z) =>
            h(
              "div",
              { class: "li" },
              h("b", { text: day(z.starts_on) + " to " + day(z.ends_on) }),
              h("button", {
                class: "btn sm",
                text: "Remove pause",
                onclick: () =>
                  act(() => moveBilling(() => rpc("remove_my_pause", { p_pause: z.id })), "Pause removed."),
              }),
            )
          ),
        )
        : null,
      o.can_pause && o.left
        ? [
          h("div", { class: "grid2" }, field("First day", date("start")), field("Last day", date("end"))),
          lasts,
          h(
            "div",
            { class: "row end" },
            h("button", { class: "btn", text: "Pause membership", onclick: pause }),
          ),
        ]
        : o.can_pause
        ? h("p", { class: "muted", text: "You've used your pauses for the last 12 months. Ask an admin for another." })
        : null,
      S.membership?.stripe && (stuck || S.membership.pause)
        ? h("button", {
          class: "linkish",
          text: "Update billing",
          title: "If your next payment date didn't move, tap this to try again",
          onclick: () =>
            act(async () => {
              await fn("pause-membership", { user_id: S.me.id });
              stuck = false;
            }, () => "Your next payment date is up to date."),
        })
        : null,
    );
  };
}

const HIDDEN = "tsunami-welcome-back-hidden";
const hiddenLately = () => {
  try {
    return Date.now() - Number(localStorage.getItem(HIDDEN)) < 30 * DAY;
  } catch {
    return false;
  }
};

const toAccount = (section, text, about) =>
  h("a", {
    class: "btn sm",
    href: "#account",
    text,
    "aria-label": text + ": " + about,
    onclick: () => {
      S.goTo = section;
    },
  });

function welcomeBack(back, act, render) {
  const away = back.status !== "active";
  const steps = [
    ["Renew USA Water Polo", back.steps.usawp, () => toAccount("details", "Update", "USA Water Polo membership")],
    [
      "Agree to the current club agreements",
      back.steps.agreements,
      () => toAccount("agreements", "Read", "agreements"),
    ],
    [
      "Pick a membership, or pay per practice",
      back.steps.membership,
      () => toAccount("membership", "See prices", "memberships"),
    ],
  ];
  return h(
    "section",
    { class: "first-steps", id: "welcome-back" },
    h("h3", { text: "Welcome back! " + plural(steps.filter((s) => !s[1]).length, "step") + " to get in the pool" }),
    h(
      "ol",
      {},
      steps.map(([name, done, button]) =>
        h(
          "li",
          { class: done ? "done" : "" },
          h("span", { class: "tick", "aria-hidden": "true", text: done ? "✓" : "" }),
          h("span", {}, name, done ? h("span", { class: "sr", text: " (done)" }) : null),
          done ? null : button(),
        )
      ),
    ),
    h("p", { class: "muted", text: "If cost is a concern, talk to a coach about financial aid." }),
    h(
      "div",
      { class: "row end" },
      h("button", {
        class: "btn sm ghost",
        text: "Hide",
        "aria-label": "Hide welcome back steps",
        onclick: () => {
          try {
            localStorage.setItem(HIDDEN, String(Date.now()));
          } catch { /* shown again next time */ }
          S.lifecycle.back = null;
          render();
        },
      }),
      away
        ? h("button", {
          class: "btn sm",
          text: "I'm playing again",
          onclick: () =>
            act(() => rpc("set_my_member_status", { p_status: "active" }), "Playing status set to Active."),
        })
        : null,
    ),
  );
}

export const EXPERIENCE = {
  new: "New to water polo",
  swimmer: "Swimmer, new to water polo",
  played: "Played before",
  club: "Playing at another club",
};

let typed = null; // an introduction not saved yet, kept if saving fails
function introCard(saved, act) {
  const me = S.session?.user.id;
  const v = (typed?.me === me && typed) || saved || { experience: "", swim_member: false, about: "" };
  const experience = h(
    "select",
    {},
    h("option", { value: "", text: "Choose one" }),
    Object.entries(EXPERIENCE).map(([value, text]) => h("option", { value, text, selected: value === v.experience })),
  );
  const swim = h("input", { type: "checkbox", checked: v.swim_member });
  const about = h("textarea", { maxLength: 500, rows: 3 });
  about.value = v.about;
  const keep = () => {
    typed = { me, experience: experience.value, swim_member: swim.checked, about: about.value };
  };
  return h(
    "details",
    { class: "panel gaps", id: "intro", "data-k": "intro", oninput: keep },
    h("summary", { text: saved ? "Your introduction" : "Introduce yourself to the club" }),
    h("p", { class: "muted", text: "Admins read this so someone can say hello and answer questions." }),
    field("Water polo experience", experience),
    h("label", { class: "check" }, swim, h("span", { text: "I'm a Tsunami Swim member" })),
    field("About you (optional)", about),
    h(
      "div",
      { class: "row end" },
      h("button", {
        class: "btn",
        text: saved ? "Save changes" : "Send introduction",
        onclick: () =>
          act(
            () =>
              rpc("save_my_intro", {
                p_experience: experience.value || null,
                p_swim_member: swim.checked,
                p_about: about.value,
              }).then(() => {
                typed = null;
              }),
            "Introduction saved.",
          ),
      }),
    ),
  );
}

// What shows above the practices. back stays set while the welcome back card is up, so its steps aren't listed twice.
export async function readCards(act, render) {
  const [back, intro] = await Promise.all([
    hiddenLately() ? null : rpc("my_welcome_back"),
    rpc("my_intro"),
  ]);
  const undone = back && (back.status !== "active" || Object.values(back.steps).includes(false));
  const cards = { back: undone ? back : null };
  let introduction = null;
  cards.view = () => [
    cards.back ? welcomeBack(cards.back, act, render) : null,
    intro?.show ? introduction ||= introCard(intro.intro, act) : null,
  ];
  return cards;
}

// Setup, for admins: how long and how often members may pause.
export function pauseLimits(settings, act) {
  const number = (value, max) => h("input", { type: "number", min: 1, max, step: 1, value });
  const min = number(settings.self_pause_min_days ?? 14, 180), max = number(settings.self_pause_max_days ?? 60, 180);
  const times = number(settings.self_pause_per_year ?? 2, 12);
  return h(
    "section",
    { class: "panel", id: "pause-limits" },
    h("h2", { text: "Membership pauses" }),
    h("p", {
      class: "sub",
      text: "What members can choose. Admins can pause anyone for up to 180 days.",
    }),
    h("div", { class: "grid2" }, field("Shortest pause (days)", min), field("Longest pause (days)", max)),
    field("Pauses in 12 months", times),
    h(
      "div",
      { class: "row end" },
      h("button", {
        class: "btn",
        text: "Save pause limits",
        onclick: () =>
          act(
            () =>
              rpc("coach_set_pause_limits", {
                p_min: min.valueAsNumber || null,
                p_max: max.valueAsNumber || null,
                p_per_year: times.valueAsNumber || null,
              }),
            "Pause limits saved.",
          ),
      }),
    ),
  );
}

// Members, for admins: accounts that can't book everything until someone clears them, the longest waiting first.
// The last answer, so drawing the page again doesn't take the section away and move everything under it.
let toClear = null;
export function accountsToClear(act) {
  const box = h("section", { class: "panel", id: "to-clear" });
  const draw = () =>
    fill(
      box,
      h("h2", { text: "New accounts to clear" }),
      toClear &&
        h("p", {
          class: "muted",
          text: toClear.length
            ? "Clear someone once they are ready for any practice."
            : "Nobody is waiting. New accounts show here.",
        }),
      toClear ? h("div", { class: "list" }, toClear.map((r) => accountToClear(r, act))) : loading("Loading…"),
    );
  draw();
  rpc("coach_accounts_to_clear").then((rows) => {
    toClear = rows;
    draw();
  }).catch((e) => fill(box, h("small", { class: "muted", text: e.message })));
  return box;
}
const accountToClear = (r, act) =>
  h(
    "div",
    { class: "li" },
    h(
      "div",
      {},
      h("b", { text: r.name }),
      h("small", {
        text: "Joined " + day(r.joined) + " · " +
          (r.came ? "Came to " + plural(r.came, "practice") : "No practices yet"),
      }),
    ),
    h("button", {
      class: "btn sm",
      text: "Clear",
      "aria-label": "Clear " + r.name,
      onclick: () =>
        act(
          () => rpc("coach_set_cleared", { p_user: r.user_id, p_cleared: true }),
          r.name + " can book any practice now.",
        ),
    }),
  );

// Members, for admins: new players' introductions, Tsunami Swim members first, then the longest waiting.
let intros = null;
export function introsPanel(act) {
  const box = h("div", {});
  const draw = () => {
    const waiting = intros.filter((i) => !i.welcomed).length;
    fill(
      box,
      h(
        "details",
        { class: "panel", id: "intros", "data-k": "intros" },
        h("summary", { text: "New player introductions (" + waiting + ")" }),
        intros.length ? null : h("p", { class: "empty", text: "No introductions yet." }),
        h(
          "div",
          { class: "list" },
          intros.map((i) =>
            h(
              "div",
              { class: "li" },
              h(
                "div",
                {},
                h("b", { text: i.name }),
                h("small", {
                  text: [
                    EXPERIENCE[i.experience],
                    i.swim_member ? "Tsunami Swim member" : null,
                    i.came ? "Has been to a practice" : null,
                    "Sent " + day(i.sent_on),
                  ].filter(Boolean).join(" · "),
                }),
                i.about ? h("p", { text: i.about }) : null,
                i.email ? h("a", { class: "link", href: "mailto:" + i.email, text: i.email }) : null,
              ),
              h("button", {
                class: "btn sm",
                text: i.welcomed ? "Undo welcomed" : "Mark welcomed",
                "aria-label": (i.welcomed ? "Undo welcomed: " : "Mark welcomed: ") + i.name,
                onclick: () =>
                  act(
                    () => rpc("coach_welcome_intro", { p_user: i.user_id, p_welcomed: !i.welcomed }),
                    i.welcomed ? "Moved back to new." : i.name + " is marked as welcomed.",
                  ),
              }),
            )
          ),
        ),
      ),
    );
  };
  if (intros) draw();
  rpc("coach_intros").then((rows) => {
    const open = box.querySelector("details")?.open;
    intros = rows;
    draw();
    if (open) box.querySelector("details").open = true;
  }).catch((e) => fill(box, h("small", { class: "muted", text: e.message })));
  return box;
}
