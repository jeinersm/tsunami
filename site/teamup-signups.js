// @ts-check
// While an admin sends practice signups to TeamUp (Club tools, Setup; 20270107260000_teamup_signups.sql): what the
// practices, the Membership section and the sign-in page show instead of booking and paying here. It loads only while
// that setting is on, and for its panel in Setup. The database refuses a booking or payment here whatever this shows.
import { rpc } from "./supabase-client.js?v=__BUILD__";
import { full, pausedNote, S, toast } from "./app-state.js?v=__BUILD__";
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

// Tries TeamUp never clearly answered. The page says so until a copy has settled it.
const open = new Map();
/** @param {string} practice @param {"in" | "out" | null} what */
export const unclear = (practice, what) => what ? open.set(practice, { what, at: Date.now() }) : open.delete(practice);
const stillAsking = (practice, what) => {
  const x = open.get(practice);
  return x?.what === what && Date.now() - x.at < 5 * 60_000;
};

/**
 * For whoever is looking: url is where they sign up, or null for someone an admin lets sign up here anyway.
 * @param {string} address what the setting holds
 */
export async function readTeamup(address) {
  // If this can't be asked, they're sent to TeamUp: booking here would be refused.
  const [url, copied, mode] = await Promise.all([
    rpc("teamup_signup_url").catch(() => address),
    rpc("teamup_practices").catch(() => []),
    rpc("my_teamup_mode").catch(() => null),
  ]);
  return teamup(url || null, address, copied || [], mode === "behind");
}
/**
 * @param {string | null} url @param {string} address
 * @param {any[]} copied what TeamUp says about each practice, or nothing while it isn't being copied
 * @param {boolean} behind they sign up here, and it's booked in TeamUp for them
 */
export function teamup(url, address, copied = [], behind = false) {
  // Without the copy, the app can't tell which practice is which in TeamUp, so they go to its page.
  behind = behind && copied.length > 0;
  // Someone on TeamUp's waitlist gets the next spot, so one with a waitlist is full for everyone else.
  if (behind) copied = copied.map((x) => ({ ...x, is_full: x.is_full || x.waiting > 0 }));
  const booking = () => import("./teamup-booking.js?v=__BUILD__");
  const failed = () => toast("Couldn't load that. Check your connection and try again.", true);
  const at = (/** @type {string} */ id) => copied.filter((x) => x.practice_id === id);
  const page = (id, role) => at(id).find((x) => x.role === role)?.url || address;
  // The counts with TeamUp's limits and waitlists, since that's where the spots are.
  const counts = (id, b) => {
    const there = at(id), out = { ...b };
    for (const role of ["field", "goalie"]) {
      const rows = there.filter((x) => x.role === role);
      // TeamUp has this practice, but no class for this position, so there's nothing to sign up for.
      if (there.length && !rows.length) out[role] = { ...b[role], cap: b[role].taken };
      if (!rows.length || rows.some((x) => x.spots == null)) continue;
      const sum = (/** @type {string} */ k) => rows.reduce((n, x) => n + (x[k] || 0), 0);
      out[role] = {
        ...b[role],
        taken: Math.max(b[role].taken, sum("taken")),
        // Spots that are only here count too for someone who signs up here, so the lower limit is the one that counts.
        cap: behind ? Math.min(b[role].cap, sum("spots")) : sum("spots"),
        waiting: sum("waiting"),
        queue: behind && sum("waiting") > 0,
      };
    }
    return out;
  };
  return {
    url,
    // Whether the counts here include TeamUp's people. They don't for one TeamUp doesn't have, or too far ahead to copy.
    live: (/** @type {string} */ id) => at(id).length > 0,
    counts,
    behind,
    /** @param {{ id: string, start: number }} p @param {boolean} isFull @param {string} role */
    canTap: (p, isFull, role) =>
      behind && !isFull && p.start > S.now && at(p.id).some((x) => x.role === role && !x.is_full) && !pausedNote() &&
      !stillAsking(p.id, "in"),
    // What a new player can hold as their first spot. null: the app decides, as without TeamUp.
    /** @param {{ id: string, start: number }} p @param {any} b @param {number} opens @returns {string[] | null} */
    roles(p, b, opens) {
      if (!behind) return null;
      const now = counts(p.id, b);
      return ["field", "goalie"].filter((r) => S.now >= opens && this.canTap(p, full(now, r), r));
    },
    // Whether the list says "Sign up" or "Waitlist" for it.
    /** @param {{ id: string, start: number }} p @param {number} opens */
    offers: ({ id, start }, opens) =>
      !at(id).some((x) => x.on_waitlist) &&
      (!behind || (at(id).length > 0 && start > S.now && S.now >= opens && !pausedNote() && !stillAsking(id, "in"))),
    waits: (/** @type {string} */ id) => at(id).some((x) => x.is_full),
    book: (id, role, show, first) => booking().then((m) => m.book(id, role, show, first), failed),
    giveBack: (signup, p) => booking().then((m) => m.giveBack(signup, p), failed),
    /** @param {{ id: string, start: number }} p @param {any} b */
    chip: ({ id, start }, b) => {
      const there = at(id), wait = there.find((x) => x.on_waitlist);
      if (wait) return [wait.my_place ? "Waitlist #" + wait.my_place : "Waitlist", "warn"];
      if (behind && start <= S.now) return ["Started", ""];
      if (behind && stillAsking(id, "in")) return ["Checking", "warn"];
      // Their way to a spot is TeamUp's page: it isn't in the copy, or a spot they held here was never paid for.
      if (behind && (!there.length || b.mine === "held")) return ["See TeamUp", "blue"];
      const now = counts(id, b);
      return there.length && (there.every((x) => x.is_full) || (behind && full(now, "field") && full(now, "goalie")))
        ? ["Full", "warn"]
        : [behind ? "Open" : "In TeamUp", "blue"];
    },
    // Under a spot TeamUp has too, for someone who signs up and cancels here.
    kept: (/** @type {{ id: string, start: number, goalieCap: number }} */ p) =>
      p.start > S.now && !p.goalieCap && !stillAsking(p.id, "out") ? null : h("div", {
        class: "pill",
        text: stillAsking(p.id, "out")
          ? "TeamUp didn't answer when you canceled. This page catches up in a few minutes."
          : p.start > S.now
          ? "To switch between field and goalie, cancel this spot and sign up again."
          : "This has started, so it can't be canceled here.",
      }),
    // A practice they don't have a spot at. A held spot can't be paid for now, and waitlists have stopped.
    /** @param {{ id: string, label: string, over: boolean, started?: boolean, mine: string | null, b: any, tiles: any, problem: string | null, opens: number, pay: any, first: any, giveUp: () => void }} p */
    signUp: (p) => {
      const there = at(p.id), wait = there.find((x) => x.on_waitlist);
      // Goalies have their own page in TeamUp.
      const goalie = there.find((x) => x.role === "goalie" && x.url);
      const field = there.find((x) => x.role === "field");
      // Why nothing can be tapped here, for someone who signs up here. Every spot gone here but not in TeamUp: its page
      // would still take them, so they aren't sent there.
      const waits = there.filter((x) => x.is_full);
      const errors = S.bookingErrors || {};
      const stuck = pausedNote() ||
        (errors.owed || errors.prices || errors.counts
          ? "Booking details are unavailable. Try reloading them above."
          : p.problem) ||
        (stillAsking(p.id, "in")
          ? "TeamUp didn't answer, so your spot may or may not be saved. This page catches up in a few minutes."
          : p.started
          ? "This has already started."
          : !there.length
          ? "We can't find this one in TeamUp from here. Look for it on TeamUp's page."
          : S.now < p.opens
          ? "Signups open " + dt(p.opens) + "."
          : null);
      const now = counts(p.id, p.b);
      const fullHere = !stuck && full(now, "field") && full(now, "goalie") && waits.length < there.length;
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
          : behind
          ? h(
            "div",
            { class: "pill" },
            stuck || (fullHere
              ? "This one is full. Check back in case a spot opens."
              : waits.length === there.length
              ? "This one is full. You can join the waitlist in TeamUp."
              : "We'll use your TeamUp membership or pack if it covers this one. If not, you'll pay in TeamUp."),
            /Account page/.test(p.problem || "") ? [" ", h("a", { href: "#account", text: "Open Account" })] : null,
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
          p.over ? null : wait ? link(wait.url || url, "Open TeamUp", p.label) : behind && !p.mine
            ? [
              p.pay,
              p.first,
              ...(stuck
                ? [link(field?.url || url, "Open TeamUp", p.label)]
                : waits.map((x) =>
                  link(x.url || url, x.role === "goalie" ? "Goalie waitlist" : "Field waitlist", p.label)
                )),
            ]
            : [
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
      "Check-in then includes everyone who signed up in TeamUp. Who's going, teams and practice history include the ones who have an account here. Canceling in TeamUp cancels the spot here, and so does canceling a whole practice. Copying changes nothing in TeamUp. Memberships, packs and payments aren't copied, so keep uploading TeamUp's reports for those.",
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
        : h("p", { class: "muted", text: "Bootcamps need a price, so add those on the Schedule page." }),
    ),
    rows(
      "Canceled in TeamUp, still on here",
      "Someone booked these here. Cancel them on the Schedule page to send refunds.",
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
    rows(
      "Different limits",
      "For people who sign up here, the lower one counts.",
      c.limits || [],
      (x) => [...practice(x), h("span", { text: x.here + " " + x.role + " spots here, " + x.there + " in TeamUp" })],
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
                "What's already here stays, but new signups and cancellations in TeamUp won't show." +
                  (S.settings?.teamup_behind || signups?.here?.some((x) => x.behind)
                    ? " Signing up in The Pod stops too, so everyone goes to TeamUp's page."
                    : ""),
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

let signups = /** @type {any} */ (null); // what the panel below read last
export function teamupPanel(settings, { act, ask, typed }) {
  const on = !!settings.teamup_signups_at, behind = on && settings.teamup_behind, v = typed.teamup ??= {};
  const address = h("input", {
    type: "url",
    id: "c_teamup_url",
    maxLength: 300,
    value: v.url ?? settings.teamup_url ?? "",
    oninput: (e) => {
      v.url = e.target.value;
    },
  });
  const people = h("div", { id: "teamup-here" }), trouble = h("div", { id: "teamup-trouble" });
  const box = h(
    "section",
    { class: "panel", id: "teamup-signups" },
    h("h2", { text: "Practice signups in TeamUp" }),
    on ? h("p", { class: "banner info", text: "On since " + dt(ms(settings.teamup_signups_at)) + "." }) : null,
    explain(
      behind
        ? "Players sign up here, and The Pod books it in TeamUp."
        : "Players sign up and pay for practices in TeamUp, not here.",
      (behind
        ? "They pay, buy memberships and join waitlists on TeamUp's page."
        : "Every practice gets a button that opens TeamUp, and so does the Membership section.") +
        " Players keep the spots they already have here, and can cancel them. Waitlists here stop until this is off. Tournaments, training, news and everything else work as usual.",
    ),
    h("label", { class: "f" }, "Tsunami's page in TeamUp", address),
    on ? behindChoice(settings, { act, ask }) : null,
    trouble,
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
          const here = await rpc("coach_teamup_signups").catch(() => null);
          let detail = "Waitlists start moving again, and everyone can book and pay here." +
            (here?.there
              ? " TeamUp still has " + plural(here.there, "spot") +
                " at upcoming practices. When someone cancels one here, cancel it there too."
              : "");
          if (!on) {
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
  const read = rpc("coach_teamup_signups").then((r) => signups = r, () => null);
  read.then((r) => drawTrouble(trouble, on, behind, r));
  drawPeople(people, act, read);
  return box;
}

// Everyone signs up in the app, and the app books it in TeamUp (20270107390000_teamup_behind.sql).
function behindChoice(settings, { act, ask }) {
  const on = !!settings.teamup_behind;
  return [
    h("h3", { text: "Sign up in The Pod, with TeamUp behind it" }),
    h("p", {
      class: "muted",
      text: on
        ? "On for everyone. The Pod books and cancels in TeamUp for them."
        : "Players tap a spot here, and The Pod books it in TeamUp. Payment stays in TeamUp.",
    }),
    h(
      "div",
      { class: "row end" },
      h("button", {
        class: "btn",
        text: on ? "Send everyone to TeamUp's page" : "Turn on for everyone",
        onclick: async () => {
          if (
            !await ask(
              on ? "Send everyone to TeamUp's page?" : "Let everyone sign up here?",
              on
                ? "Spots they already have stay. Players you named below don't change."
                : "The Pod will sign people up and cancel for them in TeamUp. Try it with a few named players first.",
              on ? "Turn off" : "Turn on",
            )
          ) return;
          act(
            () => rpc("coach_set_teamup_behind", { p_on: !on }),
            on ? "Everyone signs up on TeamUp's page." : "Everyone signs up here now.",
          );
        },
      }),
    ),
  ];
}

// What an admin can't see anywhere else: that signing up here isn't working, and for whom.
const TROUBLE = {
  unsure: "TeamUp didn't answer. The next copy shows what happened.",
  refused: "TeamUp turned it down.",
  not_ready: "TeamUp couldn't be asked, or didn't let The Pod change anything.",
  still_there: "TeamUp didn't cancel it.",
  busy: "TeamUp was busy.",
  closed: "TeamUp said it isn't taking signups for this one.",
  other_account:
    "Another TeamUp account that may be theirs has a spot. Say if it's the same person on the TeamUp page.",
  not_here: "TeamUp has a spot for them, but it isn't here. If they aren't coming, cancel it in TeamUp.",
};
function drawTrouble(box, on, behind, r) {
  const used = on && (behind || r?.here?.some((x) => x.behind));
  fill(
    box,
    used && r.copying === false
      ? h("p", {
        class: "banner warn",
        text: "The copy from TeamUp isn't working or is off, so everyone goes to TeamUp's page for now.",
      })
      : null,
    r?.asks?.length
      ? [
        h("h3", { text: "Signups and cancels that didn't work" }),
        h("p", { class: "muted", text: "From the last day. Check these in TeamUp." }),
        h(
          "div",
          { class: "list" },
          r.asks.map((x) =>
            h(
              "div",
              { class: "li" },
              h("b", { text: x.name + (x.wants === "in" ? ", signing up" : ", canceling") }),
              h("a", { class: "link", href: "#practice-" + x.id, text: dt(ms(x.starts_at)) }),
              h("small", { text: x.title }),
              h("span", { text: TROUBLE[x.why] || TROUBLE.refused }),
              h("small", { text: "Asked " + dt(ms(x.at)) }),
            )
          ),
        ),
      ]
      : null,
  );
}

// The players who sign up and pay here anyway, to try it with a small group before everyone moves.
async function drawPeople(box, act, read) {
  const list = (await read)?.here;
  const change = (id, here, said, behind = false) =>
    act(async () => {
      await rpc("coach_set_teamup_exception", { p_user: id, p_here: here, p_behind: behind });
    }, said);
  const how = h(
    "select",
    { id: "c_teamup_how" },
    h("option", { value: "behind", text: "Signs up here, booked in TeamUp" }),
    h("option", { value: "here", text: "Signs up and pays here only" }),
  );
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
              onclick: () =>
                how.value === "behind"
                  ? change(x.id, true, name + " signs up here, and it's booked in TeamUp.", true)
                  : change(x.id, true, name + " can sign up and pay here."),
            }),
          );
        }
      }, 250);
    },
  });
  fill(
    box,
    h("h3", { text: "Players who sign up differently" }),
    h("p", { class: "muted", text: "Try a change with a few players before everyone." }),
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
              h("span", { text: x.behind ? "Signs up here, booked in TeamUp" : "Signs up and pays here only" }),
              h("button", {
                class: "btn sm ghost",
                text: "Remove",
                "aria-label": "Remove " + x.name,
                onclick: () => change(x.id, false, x.name + " signs up like everyone else."),
              }),
            )
          )
          : h("p", { class: "muted", text: "Nobody yet." }),
      )
      : h("p", { class: "muted", text: "Couldn't load the list. Open Setup again to retry." }),
    h("label", { class: "f" }, "How they sign up", how),
    h("label", { class: "f" }, "Add a player", who),
    results,
  );
}
