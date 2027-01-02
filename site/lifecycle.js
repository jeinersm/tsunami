// @ts-check
// Pausing your own membership (Account page), and the cards above the practices for coming back after a break. Each has a
// switch in Setup, Features (20261229160000_player_lifecycle.sql).
import { ask, featureOn, S } from "./app-state.js?v=__BUILD__";
import { fieldError } from "./problems.js?v=__BUILD__";
import { client as sb, fn, q, rpc } from "./supabase-client.js?v=__BUILD__";
import { explain, F, fill, h, loading, money, pacificDate, plural, shortDate } from "./view-helpers.js?v=__BUILD__";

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

function welcomeBack(back, act, render, lastOn) {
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
    lastOn ? freePractice(lastOn, act) : null,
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
    h("p", { class: "muted", text: "If cost is a concern, ask the board about financial aid." }),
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

// One free practice for coming back (20270104020000_free_practice_back.sql). It becomes a credit, so the schedule shows
// it as covered. It's part of the welcome back card, or a card by itself when nothing else is left to do.
const freePractice = (lastOn, act) =>
  h(
    "div",
    { id: "free-practice" },
    h("p", {
      text: "Your first practice is free. You last came on " +
        F(Date.parse(lastOn + "T12:00:00Z"), { month: "long", day: "numeric", year: "numeric" }) +
        ". It works for any regular practice and doesn't expire.",
    }),
    h(
      "div",
      { class: "row end" },
      h("button", {
        class: "btn sm",
        text: "Add my free practice",
        onclick: () => act(() => rpc("claim_comeback_practice"), "Added. It covers the next practice you sign up for."),
      }),
    ),
  );

// What shows above the practices. back stays set while the welcome back card is up, so its steps aren't listed twice.
export async function readCards(act, render, settings) {
  const [back, newPlayers, lastOn] = await Promise.all([
    hiddenLately() || !featureOn("alumni_mode", settings) ? null : rpc("my_welcome_back"),
    featureOn("waitlist_intake", settings)
      ? import("./new-players.js?v=__BUILD__").then((m) => m.readNewPlayers(act)).catch(() => null)
      : null,
    featureOn("comeback_practice", settings) ? rpc("my_comeback_practice") : null,
  ]);
  const undone = back && (back.status !== "active" || Object.values(back.steps).includes(false));
  const free = () => S.teamup?.url ? null : lastOn;
  // greets: one of these cards says welcome back, so the schedule doesn't say it again.
  const cards = {
    back: undone ? back : null,
    get greets() {
      return !!(cards.back || free());
    },
  };
  cards.view = () => [
    cards.back
      ? welcomeBack(cards.back, act, render, free())
      : free()
      ? h("section", { class: "first-steps" }, h("h3", { text: "Welcome back!" }), freePractice(free(), act))
      : null,
    ...(newPlayers?.() || []),
  ];
  return cards;
}

// Setup, for admins: how long and how often members may pause. What was typed is kept if saving it fails.
export function pauseLimits(settings, act, typed) {
  const v = typed.pauses ??= {};
  const number = (key, saved, max) =>
    h("input", {
      type: "number",
      min: 1,
      max,
      step: 1,
      value: v[key] ?? saved,
      oninput: (e) => {
        v[key] = e.target.value;
      },
    });
  const min = number("min", settings.self_pause_min_days ?? 14, 180);
  const max = number("max", settings.self_pause_max_days ?? 60, 180);
  const times = number("times", settings.self_pause_per_year ?? 2, 12);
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
          act(async () => {
            await rpc("coach_set_pause_limits", {
              p_min: min.valueAsNumber || null,
              p_max: max.valueAsNumber || null,
              p_per_year: times.valueAsNumber || null,
            });
            delete typed.pauses;
          }, "Pause limits saved."),
      }),
    ),
  );
}

// Setup, for admins: who gets a free practice for coming back. Kept if the page draws itself again before saving.
let comebackDraft = null;
let comebackTotals = null;
export function comebackPractice(settings, act) {
  const v = comebackDraft ?? {
    months: String(settings.comeback_months ?? 6),
    before: String(settings.comeback_min_practices ?? 1),
    repeat: settings.comeback_repeat || "once",
  };
  const number = (key, id, max) =>
    h("input", {
      id,
      type: "number",
      min: 1,
      max,
      value: v[key],
      oninput: (e) => {
        v[key] = e.target.value;
        comebackDraft = v;
      },
    });
  const repeat = h(
    "select",
    {
      id: "c_comeback_repeat",
      onchange: (e) => {
        v.repeat = e.target.value;
        comebackDraft = v;
      },
    },
    [["once", "Once per person"], ["each_break", "Again after each break that long"]].map(([value, text]) =>
      h("option", { value, text, selected: value === v.repeat })
    ),
  );
  const totals = h("p", { class: "muted" });
  const count = () => {
    const t = comebackTotals;
    totals.textContent = t
      ? plural(t.given, "free practice") + " given so far, " + t.used + " used (" + money(t.value_cents) +
        " at drop-in prices)."
      : "Counting the free practices given so far…";
  };
  count();
  rpc("coach_comeback_summary").then((t) => {
    comebackTotals = t;
    count();
  }).catch(() => {});
  return h(
    "section",
    { class: "panel", id: "comeback-setup" },
    h("h2", { text: "Free practice for coming back" }),
    explain(
      featureOn("comeback_practice", settings)
        ? "On. Players who qualify see it above the practices."
        : "Off. Turn it on under Features when the club has agreed to it.",
      "The free practice covers one regular practice and doesn't expire. It doesn't cover Olympic Club, bootcamps or events. Practices from TeamUp count once a player's TeamUp history is connected. Members and blocked players don't get one. The Treasurer report lists the ones used under Promotion.",
    ),
    h(
      "div",
      { class: "grid2" },
      field("Months since their last practice", number("months", "c_comeback_months", 60)),
      field("Practices they came to before", number("before", "c_comeback_before", 100)),
    ),
    field("How often", repeat),
    totals,
    h(
      "div",
      { class: "row end" },
      h("button", {
        class: "btn",
        text: "Save who qualifies",
        onclick: () =>
          act(async () => {
            const months = Math.round(+v.months), before = Math.round(+v.before);
            if (!(months >= 1 && months <= 60)) throw fieldError("Enter 1 to 60 months.", "c_comeback_months");
            if (!(before >= 1 && before <= 100)) throw fieldError("Enter 1 to 100 practices.", "c_comeback_before");
            await q(
              sb.from("settings").update({
                comeback_months: months,
                comeback_min_practices: before,
                comeback_repeat: v.repeat,
              }).eq("id", 1),
            );
            comebackDraft = null;
          }, "Saved."),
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
