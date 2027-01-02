// @ts-check
// While an admin sends practice signups to TeamUp (Club tools, Setup; 20270107260000_teamup_signups.sql): what the
// practices, the Membership section and the sign-in page show instead of booking and paying here. It loads only while
// that setting is on, and for its panel in Setup. The database refuses a booking or payment here whatever this shows.
import { rpc } from "./supabase-client.js?v=__BUILD__";
import { add, dt, explain, fill, h, ms, plural } from "./view-helpers.js?v=__BUILD__";

// A link that opens TeamUp in its own tab, so The Pod stays where it was.
const link = (url, text, about) =>
  h("a", {
    class: "btn",
    href: url,
    target: "_blank",
    rel: "noopener",
    text,
    "aria-label": about ? text + ": " + about : null,
  });

/**
 * For whoever is looking: url is where they sign up, or null for someone an admin lets sign up here anyway.
 * @param {string} address what the setting holds
 */
export async function readTeamup(address) {
  // If this can't be asked, they're sent to TeamUp: booking here would be refused.
  const [url, copied] = await Promise.all([
    rpc("teamup_signup_url").catch(() => address),
    rpc("teamup_practices").catch(() => []),
  ]);
  return teamup(url || null, address, copied || []);
}
/**
 * @param {string | null} url @param {string} address
 * @param {any[]} copied what TeamUp says about each practice, or nothing while it isn't being copied
 */
export function teamup(url, address, copied = []) {
  const at = (/** @type {string} */ id) => copied.filter((x) => x.practice_id === id);
  const page = (id, role) => at(id).find((x) => x.role === role)?.url || address;
  return {
    url,
    // Whether the counts here include TeamUp's people. They don't for one TeamUp doesn't have, or too far ahead to copy.
    live: (/** @type {string} */ id) => at(id).length > 0,
    // The counts with TeamUp's limits and waitlists, since that's where the spots are.
    counts: (id, b) => {
      const there = at(id), out = { ...b };
      for (const role of ["field", "goalie"]) {
        const rows = there.filter((x) => x.role === role);
        if (!rows.length || rows.some((x) => x.spots == null)) continue;
        const sum = (/** @type {string} */ k) => rows.reduce((n, x) => n + (x[k] || 0), 0);
        out[role] = {
          ...b[role],
          taken: Math.max(b[role].taken, sum("taken")),
          cap: sum("spots"),
          waiting: sum("waiting"),
        };
      }
      return out;
    },
    chip: (id) => {
      const there = at(id), wait = there.find((x) => x.on_waitlist);
      if (wait) return [wait.my_place ? "Waitlist #" + wait.my_place : "Waitlist", "warn"];
      return there.length && there.every((x) => x.is_full) ? ["Full", "warn"] : ["In TeamUp", "blue"];
    },
    // A practice they don't have a spot at. A held spot can't be paid for now, and waitlists have stopped.
    /** @param {{ id: string, label: string, over: boolean, mine: string | null, tiles: any, giveUp: () => void }} p */
    signUp: (p) => {
      const there = at(p.id), wait = there.find((x) => x.on_waitlist);
      // Goalies have their own page in TeamUp.
      const goalie = there.find((x) => x.role === "goalie" && x.url);
      const field = there.find((x) => x.role === "field");
      const go = (x) => (x?.is_full ? "Join the waitlist in TeamUp" : "Sign up in TeamUp");
      return h(
        "div",
        { class: "spot" },
        h("div", { class: "eyebrow", text: "Signups" }),
        p.tiles,
        p.over ? h("div", { class: "pill", text: "This is over" }) : p.mine === "wait"
          ? h(
            "div",
            { class: "msg" },
            h("b", { text: "You're on a waitlist here" }),
            "It isn't moving right now. Sign up in TeamUp to get a spot.",
          )
          : p.mine === "held"
          ? h(
            "div",
            { class: "msg" },
            h("b", { text: "Your spot here wasn't paid for" }),
            "Sign up and pay in TeamUp to get a spot.",
          )
          : wait
          ? h(
            "div",
            { class: "msg" },
            h("b", {
              text: "You're " + (wait.my_place ? "number " + wait.my_place + " " : "") + "on TeamUp's waitlist",
            }),
            "TeamUp tells you if a spot opens.",
          )
          : h("div", {
            class: "pill",
            text: "Sign up and pay for this one in TeamUp." +
              (there.length ? " Your spot shows here a few minutes later." : ""),
          }),
        h(
          "div",
          { class: "acts" },
          p.mine
            ? h("button", {
              class: "btn out",
              text: p.mine === "wait" ? "Leave waitlist" : "Give up spot",
              onclick: p.giveUp,
            })
            : null,
          p.over ? null : wait ? link(wait.url || url, "Open TeamUp", p.label) : [
            link(field?.url || url, go(field), p.label),
            goalie && field ? link(goalie.url, goalie.is_full ? "Goalie waitlist" : "Goalie spot", p.label) : null,
          ],
        ),
      );
    },
    // A spot that came from TeamUp is canceled there, or TeamUp would still hold it.
    cancel: (label, id, role) =>
      h(
        "div",
        { class: "msg" },
        h("b", { text: "Can't make it?" }),
        "Cancel in TeamUp, where you signed up, so someone else can play.",
        h("div", { class: "acts" }, link(page(id, role), "Cancel in TeamUp", label)),
      ),
    plans: () =>
      h(
        "div",
        { class: "msg", id: "teamup-plans" },
        h("b", { text: "Memberships are in TeamUp" }),
        "Buy or renew yours there. It covers the practices you sign up for in TeamUp.",
        h("div", { class: "acts" }, link(url, "Open TeamUp", "memberships")),
      ),
  };
}

/* ----- Setup, for admins ----- */
const people = (/** @type {number} */ n) => n === 1 ? "1 person" : n + " people";
// Copying TeamUp's practices and signups here every 2 minutes (20270107270000_teamup_copy.sql).
let lastCopy = /** @type {any} */ (null);
export function copyPanel({ act, ask }) {
  const box = h("section", { class: "panel", id: "teamup-copy" });
  const draw = (c) => {
    lastCopy = c;
    // A check takes up to 2 minutes, so its answer shows by itself.
    if (c.checking) setTimeout(() => box.isConnected && load(), 10_000);
    fill(box, h("h2", { text: "Copy from TeamUp" }));
    drawCopy(box, c, { act, ask });
  };
  // What it said last shows right away, so nothing below moves when Setup redraws.
  if (lastCopy) draw(lastCopy);
  else add(box, h("h2", { text: "Copy from TeamUp" }));
  const load = () =>
    rpc("coach_teamup_copy").then(
      (c) => {
        if (c.checking || JSON.stringify(c) !== JSON.stringify(lastCopy)) draw(c);
      },
      () => lastCopy || add(box, h("p", { class: "muted", text: "Couldn't load this. Open Setup again to retry." })),
    );
  load();
  return box;
}
function drawCopy(box, c, { act, ask }) {
  const when = (x) => dt(ms(x.starts_at));
  const practice = (x) => [
    h("a", { class: "link", href: "#practice-" + x.id, text: when(x) }),
    h("small", { text: x.title }),
  ];
  const rows = (title, about, list, line, button) =>
    list.length
      ? [
        h("h3", { text: title }),
        h("p", { class: "muted", text: about }),
        h("div", { class: "list" }, list.slice(0, 20).map((x) => h("div", { class: "li" }, line(x)))),
        list.length > 20 ? h("p", { class: "muted", text: "And " + (list.length - 20) + " more." }) : null,
        button || null,
      ]
      : null;
  const canAdd = c.missing.filter((x) => x.can_add).length;
  const said = c.checking
    ? ["info", "Checking what it would change. That takes up to 2 minutes, and changes nothing."]
    : c.stuck
    ? ["warn", "The check hasn't come back after 10 minutes. Nothing changed. Try it again."]
    : !c.on
    ? c.failure ? ["warn", "The check didn't work. " + c.failure] : null
    : c.failure
    ? [
      "warn",
      c.failure + " It tries again every 2 minutes." +
      (c.worked_at ? " It last worked " + dt(ms(c.worked_at)) + "." : ""),
    ]
    : c.worked_at
    ? [
      c.working ? "info" : "warn",
      "Last copied " + dt(ms(c.worked_at)) + ": " + plural(c.practices, "upcoming practice") + " and " +
      plural(c.signups, "signup") + ".",
    ]
    : ["info", "The first copy starts within 2 minutes. Open Setup again to see how it went."];
  add(
    box,
    said ? h("p", { class: "banner " + said[0], text: said[1] }) : null,
    explain(
      "TeamUp's practices and signups show here, a few minutes behind.",
      "Check-in then includes everyone who signed up in TeamUp. Who's going, teams and practice history include the ones who have an account here. Canceling in TeamUp cancels the spot here, and so does canceling a whole practice. Nothing here changes anything in TeamUp. Memberships, packs and payments aren't copied, so keep uploading TeamUp's reports for those.",
    ),
    c.trial ? drawTrial(c.trial, rows, practice) : null,
    c.held
      ? h(
        "div",
        { id: "teamup-held" },
        h("p", {
          class: "banner warn",
          text:
            "TeamUp's list leaves these out, which looks wrong. They stay until you say. Everything else is copied.",
        }),
        losses(c.held, rows, practice),
      )
      : null,
    c.held
      ? h(
        "div",
        { class: "row end" },
        h("button", {
          class: "btn",
          text: "They can go",
          onclick: async () => {
            if (
              await ask(
                "Take these away here too?",
                taken(c.held) + " First check TeamUp: if they're still signed up there, leave this alone.",
                "They can go",
                true,
              )
            ) act(() => rpc("coach_accept_teamup_copy", { p_seen: c.held.key }), "Done. They go with the next copy.");
          },
        }),
      )
      : null,
    c.stay_out
      ? h("p", {
        class: "muted",
        text: "Not at check-in: " + people(c.stay_out) + " in TeamUp who closed their account here.",
      })
      : null,
    c.waits_hidden
      ? h("p", { class: "muted", text: "TeamUp has people on waitlists, but didn't say who they are." })
      : null,
    rows(
      "Can't be connected to an account",
      "They have no email address of their own in TeamUp. Check-in lists them.",
      c.alone || [],
      (x) => h("b", { text: x }),
    ),
    rows(
      "One person, or two?",
      "Answer on the TeamUp page, under Possible duplicates. Until then they count once.",
      c.same || [],
      (x) => [h("b", { text: x.a + " and " + x.b }), h("small", { text: WHY_SAME[x.why] || x.why })],
    ),
    rows(
      "Not connected to their account",
      "The name or email address is different. Connect them on the TeamUp page.",
      c.by_hand || [],
      (x) => [h("b", { text: x.name }), h("small", { text: "Account: " + x.account })],
    ),
    rows(
      "Did they close their account?",
      "An account with their email address was closed, under another name.",
      c.asked || [],
      (x) => [
        h("b", { text: x.name }),
        x.also?.length ? h("small", { text: "Also called " + x.also.join(", ") + " in TeamUp" }) : null,
        h(
          "div",
          { class: "row end" },
          h("button", {
            class: "btn sm out",
            text: "Someone else",
            "aria-label": "Someone else: " + x.name,
            onclick: async () => {
              if (
                await ask(
                  "Keep " + x.name + "?",
                  "Choose this if they're not the person who closed their account. You won't be asked about them again.",
                  "Keep them",
                )
              ) act(() => rpc("coach_teamup_asked", { p_customer: x.id, p_same: false }), "They stay.");
            },
          }),
          h("button", {
            class: "btn sm out",
            text: "Same person",
            "aria-label": "Same person: " + x.name,
            onclick: async () => {
              if (
                await ask(
                  "Take " + x.name + " out?",
                  "Their practice history, memberships, packs, payments and credit from TeamUp are deleted here" +
                    (x.also?.length ? ", also what is under " + x.also.join(" or ") : "") +
                    ". They aren't copied again. You can't undo this.",
                  "Take out",
                  true,
                )
              ) act(() => rpc("coach_teamup_asked", { p_customer: x.id, p_same: true }), "They're out.");
            },
          }),
        ),
      ],
    ),
    rows(
      "Left out, because that account was closed",
      "Same person? Keep them out. Someone else with that address? Add them.",
      c.left_out || [],
      (x) => {
        const name = x.name || "Someone with no name in TeamUp";
        const answer = (add, text, done) =>
          h("button", {
            class: "btn sm out",
            text,
            "aria-label": text + ": " + name,
            onclick: async () => {
              if (!add && !await ask("Keep " + name + " out?", "You can't undo this here.", "Keep out", true)) return;
              act(() => rpc("coach_teamup_left_out", { p_number: x.number, p_add: add }), done);
            },
          });
        return [
          h("b", { text: name }),
          h(
            "div",
            { class: "row end" },
            answer(false, "Keep out", "They stay out."),
            answer(true, "Add", "Added. Their signups show here in a few minutes."),
          ),
        ];
      },
    ),
    rows(
      "Past signups TeamUp doesn't list anymore",
      "They stay in people's practice history.",
      c.kept || [],
      (x) => [h("b", { text: x.name }), h("small", { text: when(x) })],
    ),
    rows(
      "Classes that aren't practices",
      "These don't show here, because their names don't say practice.",
      c.other || [],
      (x) => h("b", { text: x || "A class with no name" }),
    ),
    rows(
      "In TeamUp but not here",
      "Players can't see these in The Pod yet.",
      c.missing,
      (x) => [h("b", { text: when(x) }), h("small", { text: [x.name, x.venue].filter(Boolean).join(", ") })],
      canAdd
        ? h("button", {
          class: "btn",
          text: "Add " + plural(canAdd, "practice"),
          onclick: () =>
            act(() => rpc("coach_add_teamup_practices"), "Added. Their signups show here in a few minutes."),
        })
        : h("p", { class: "muted", text: "Bootcamps need a price, so add those on the Practices page." }),
    ),
    rows(
      "Canceled in TeamUp, still on here",
      "Someone booked these here. Cancel them on the Practices page to send refunds.",
      c.cancel.filter((x) => !x.role),
      practice,
    ),
    rows(
      "One class is off in TeamUp",
      "Don't cancel the practice: the rest of it is still on. If someone booked that class here, give back their spot.",
      c.cancel.filter((x) => x.role),
      (x) => [...practice(x), h("span", { text: x.role === "goalie" ? "Goalies are off" : "Field players are off" })],
    ),
    rows(
      "Canceled here, still on in TeamUp",
      "If one is on after all, reopen it here. If it's off, cancel it in TeamUp too.",
      c.still_on || [],
      practice,
    ),
    rows(
      "Different times",
      "Change the one that's wrong.",
      c.moved,
      (x) => [
        ...practice(x),
        h("span", { text: "TeamUp says " + dt(ms(x.teamup_starts_at)) }),
      ],
    ),
    c.address === false
      ? h("p", { class: "muted", text: "First save Tsunami's page in TeamUp, under Practice signups in TeamUp." })
      : null,
    h(
      "div",
      { class: "row end" },
      c.on || c.checking || c.address === false ? null : h("button", {
        class: c.trial ? "btn out" : "btn",
        text: c.trial ? "Check again" : "Check what would change",
        onclick: () => act(() => rpc("coach_try_teamup_copy"), "Checking. Nothing changes yet."),
      }),
      !c.on && !c.trial ? null : h("button", {
        class: "btn",
        text: c.on ? "Stop copying" : "Start copying",
        onclick: async () => {
          if (
            c.on
              ? !await ask(
                "Stop copying from TeamUp?",
                "What's already here stays, but new signups and cancellations in TeamUp won't show.",
                "Stop copying",
              )
              : c.trial.big &&
                !await ask(
                  "Start with this much changing?",
                  taken(c.trial) + " Start only if the lists above are right.",
                  "Start anyway",
                  true,
                )
          ) return;
          act(
            () => rpc("coach_set_teamup_copy", c.on ? { p_on: false } : { p_on: true, p_seen: c.trial.key }),
            c.on ? "Stopped copying." : "Copying starts within 2 minutes.",
          );
        },
      }),
    ),
  );
}

const only = (/** @type {string} */ role) => "Only " + (role === "goalie" ? "goalies" : "field players");
const WHY_SAME = {
  "they use the same email address in TeamUp": "Same email address",
  "TeamUp has this name with another email address": "Same name, other email address",
};
const WHY_GONE = {
  empty: "Nobody would be left.",
  short: "TeamUp counts more people there than it lists.",
  many: "Many people are missing at once.",
};
const WHY_OFF = {
  cancelled: "More than 2 practices were canceled within a day.",
  gone: "TeamUp doesn't list this class anymore.",
  renamed: "Its name in TeamUp doesn't say practice anymore.",
};
// What a list would take away, in a sentence and then by practice.
const taken = (f) =>
  [
    f.gone.length ? plural(f.gone.length, "signup") + " would go." : "",
    f.off.some((x) => !x.role) ? plural(f.off.filter((x) => !x.role).length, "practice") + " would be canceled." : "",
    f.off.some((x) => x.people)
      ? people(f.off.reduce((n, x) => n + x.people, 0)) + " would lose a spot in a class that's off."
      : "",
  ].filter(Boolean).join(" ") || "Nobody would lose a spot.";
function losses(f, rows, practice) {
  const at = new Map();
  for (const x of f.gone) {
    const k = x.starts_at + (x.id || x.title);
    at.set(k, { ...x, names: [...(at.get(k)?.names || []), x.name] });
  }
  return [
    rows(
      "Practices that are off in TeamUp",
      "They'd be canceled here too, and players told.",
      f.off,
      (x) => [
        ...practice(x),
        h("span", {
          text: [people(x.people) + ".", x.role ? only(x.role) + "." : "", WHY_OFF[x.why]].filter(Boolean).join(" "),
        }),
      ],
    ),
    rows(
      "Signups that would go",
      "TeamUp has no matching signup for these people.",
      [...at.values()],
      (x) => [
        ...(x.id ? practice(x) : [h("b", { text: dt(ms(x.starts_at)) }), h("small", { text: x.title })]),
        h("span", { text: people(x.names.length) + ": " + x.names.join(", ") }),
        WHY_GONE[x.why] ? h("small", { text: WHY_GONE[x.why] }) : null,
      ],
    ),
  ];
}

// What the first copy would do, before anyone starts it.
function drawTrial(t, rows, practice) {
  const note = (text) => h("p", { class: "muted", text });
  return h(
    "div",
    { id: "teamup-trial" },
    h("h3", { text: "What starting would change" }),
    h("p", {
      text: "TeamUp has " + plural(t.practices, "upcoming practice") + " and " + plural(t.signups, "signup") +
        ". Starting adds " + plural(t.add, "spot") + " here. " + taken(t),
    }),
    note("Checked " + dt(ms(t.at)) + ". Check again if that was a while ago."),
    t.missing
      ? note(plural(t.missing, "practice") + " in TeamUp can't be found here. You can add them after starting.")
      : null,
    t.waiting ? note(plural(t.waiting, "waitlist place") + " in TeamUp.") : null,
    t.no_email ? note(people(t.no_email) + " can't be connected to an account.") : null,
    t.same
      ? note(people(t.same) + " may be in TeamUp twice. They keep their spot, and Setup asks you about them.")
      : null,
    t.by_hand ? note(people(t.by_hand) + " can only be connected to an account by you. Setup lists them.") : null,
    t.left_out ? note(people(t.left_out) + " left out, because an account with their address was closed.") : null,
    t.other.length ? note("Left out, because their names don't say practice: " + t.other.join(", ") + ".") : null,
    losses(t, rows, practice),
    rows(
      "Canceled here, still signed up in TeamUp",
      "They don't get a spot here. Ask them to cancel in TeamUp too.",
      t.gave_up || [],
      (x) => [h("b", { text: x.name }), ...practice(x)],
    ),
  );
}

export function teamupPanel(settings, { act, ask, typed }) {
  const on = !!settings.teamup_signups_at, v = typed.teamup ??= {};
  const address = h("input", {
    type: "url",
    id: "c_teamup_url",
    maxLength: 300,
    value: v.url ?? settings.teamup_url ?? "",
    oninput: (e) => {
      v.url = e.target.value;
    },
  });
  const people = h("div", { id: "teamup-here" });
  const box = h(
    "section",
    { class: "panel", id: "teamup-signups" },
    h("h2", { text: "Practice signups in TeamUp" }),
    on ? h("p", { class: "banner info", text: "On since " + dt(ms(settings.teamup_signups_at)) + "." }) : null,
    explain(
      "Players sign up and pay for practices in TeamUp, not here.",
      "Every practice gets a button that opens TeamUp, and so does the Membership section. Players keep the spots they already have here, and can cancel them. Waitlists here stop until this is off. Tournaments, training, news and everything else work as usual.",
    ),
    h("label", { class: "f" }, "Tsunami's page in TeamUp", address),
    people,
    h(
      "div",
      { class: "row end" },
      h("button", {
        class: "btn",
        text: "Save address",
        onclick: () =>
          act(async () => {
            await (on
              ? rpc("coach_set_teamup_signups", { p_on: true, p_url: address.value })
              : rpc("coach_set_teamup_address", { p_url: address.value }));
            delete v.url;
          }, "Address saved."),
      }),
      h("button", {
        class: "btn " + (on ? "primary" : "danger"),
        text: on ? "Take signups here again" : "Send signups to TeamUp",
        onclick: async () => {
          let detail = "Waitlists start moving again, and everyone can book and pay here.";
          if (!on) {
            const here = await rpc("coach_teamup_signups").catch(() => null);
            detail = !here
              ? "Players can't book or pay for practices here until you turn this off."
              : here.spots || here.waiting
              ? plural(here.spots, "spot") + " and " + plural(here.waiting, "waitlist place") + " at " +
                plural(here.practices, "upcoming practice") +
                " were booked here. TeamUp doesn't know about them, so count them when you check how full it is."
              : "Nobody has a spot at an upcoming practice here.";
          }
          if (
            !await ask(
              on ? "Take signups here again?" : "Send signups to TeamUp?",
              detail,
              on ? "Turn off" : "Turn on",
              !on,
            )
          ) {
            return;
          }
          act(async () => {
            await rpc("coach_set_teamup_signups", on ? { p_on: false } : { p_on: true, p_url: address.value });
            delete v.url;
          }, on ? "Practice signups are here again." : "Practice signups are in TeamUp.");
        },
      }),
    ),
  );
  drawPeople(people, act);
  return box;
}

// The players who sign up and pay here anyway, to try it with a small group before everyone moves.
async function drawPeople(box, act) {
  const list = await rpc("coach_teamup_signups").then((r) => r.here, () => null);
  const change = (id, here, said) =>
    act(async () => {
      await rpc("coach_set_teamup_exception", { p_user: id, p_here: here });
    }, said);
  const results = h("div", { class: "list picks", "aria-live": "polite" });
  let timer, search = 0;
  const who = h("input", {
    type: "search",
    id: "c_teamup_here",
    autocomplete: "off",
    maxLength: 60,
    oninput: (e) => {
      clearTimeout(timer);
      const mine = ++search, query = e.target.value.trim();
      fill(results);
      if (query.length < 2) return;
      timer = setTimeout(async () => {
        const found = await rpc("staff_find_players", { p_query: query }).catch(() => null);
        if (mine !== search) return;
        if (!found?.length) {
          const text = found ? "No one by that name." : "Couldn't search. Check your connection and try again.";
          add(results, h("p", { class: "muted", text }));
          return;
        }
        for (const x of found) {
          const name = (x.first_name + " " + x.last_name).trim();
          add(
            results,
            h("button", {
              class: "li pick",
              type: "button",
              text: name,
              onclick: () => change(x.id, true, name + " can sign up and pay here."),
            }),
          );
        }
      }, 250);
    },
  });
  fill(
    box,
    h("h3", { text: "Players who sign up here anyway" }),
    h("p", { class: "muted", text: "They book and pay here while everyone else uses TeamUp." }),
    list
      ? h(
        "div",
        { class: "list" },
        list.length
          ? list.map((x) =>
            h(
              "div",
              { class: "li" },
              h("b", { text: x.name }),
              h("button", {
                class: "btn sm ghost",
                text: "Remove",
                "aria-label": "Remove " + x.name,
                onclick: () => change(x.id, false, x.name + " signs up in TeamUp now."),
              }),
            )
          )
          : h("p", { class: "muted", text: "Nobody yet." }),
      )
      : h("p", { class: "muted", text: "Couldn't load the list. Open Setup again to retry." }),
    h("label", { class: "f" }, "Add a player", who),
    results,
  );
}
