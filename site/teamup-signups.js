// @ts-check
// While an admin sends practice signups to TeamUp (Club tools, Setup; 20270107260000_teamup_signups.sql): what the
// practices, the Membership section and the sign-in page show instead of booking and paying here. It loads only while
// that setting is on, and for its panel in Setup. The database refuses a booking or payment here whatever this shows.
import { rpc } from "./supabase-client.js?v=__BUILD__";
import { toast } from "./app-state.js?v=__BUILD__";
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
  const booking = () => import("./teamup-booking.js?v=__BUILD__");
  const failed = () => toast("Couldn't load that. Check your connection and try again.", true);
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
    behind,
    book: (id, role) => booking().then((m) => m.book(id, role), failed),
    giveBack: (signup) => booking().then((m) => m.giveBack(signup), failed),
    chip: (id) => {
      const there = at(id), wait = there.find((x) => x.on_waitlist);
      if (wait) return [wait.my_place ? "Waitlist #" + wait.my_place : "Waitlist", "warn"];
      return there.length && there.every((x) => x.is_full) ? ["Full", "warn"] : [behind ? "Open" : "In TeamUp", "blue"];
    },
    // A practice they don't have a spot at. A held spot can't be paid for now, and waitlists have stopped.
    /** @param {{ id: string, label: string, over: boolean, mine: string | null, tiles: any, problem: string | null, giveUp: () => void }} p */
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
          : behind
          ? h(
            "div",
            { class: "pill" },
            p.problem ||
              "Your TeamUp membership or pack covers your spot. If you don't have one, you'll pay in TeamUp.",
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
          p.over
            ? null
            : wait
            ? link(wait.url || url, "Open TeamUp", p.label)
            : behind
            ? there.filter((x) => x.is_full).map((x) =>
              link(x.url || url, x.role === "goalie" ? "Goalie waitlist" : "Field waitlist", p.label)
            )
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
// Copying TeamUp's practices and signups here every 2 minutes (20270107270000_teamup_copy.sql).
let lastCopy = /** @type {any} */ (null);
export function copyPanel({ act, ask }) {
  const box = h("section", { class: "panel", id: "teamup-copy" });
  const draw = (c) => {
    lastCopy = c;
    fill(box, h("h2", { text: "Copy from TeamUp" }));
    drawCopy(box, c, { act, ask });
  };
  // What it said last shows right away, so nothing below moves when Setup redraws.
  if (lastCopy) draw(lastCopy);
  else add(box, h("h2", { text: "Copy from TeamUp" }));
  rpc("coach_teamup_copy").then(
    (c) => {
      if (JSON.stringify(c) !== JSON.stringify(lastCopy)) draw(c);
    },
    () => lastCopy || add(box, h("p", { class: "muted", text: "Couldn't load this. Open Setup again to retry." })),
  );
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
  const said = !c.on ? null : c.failure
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
    c.on && c.no_email
      ? h("p", {
        class: "muted",
        text: plural(c.no_email, "signup") + " had no email address, so they aren't counted.",
      })
      : null,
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
      c.cancel,
      practice,
    ),
    rows(
      "Canceled here, still on in TeamUp",
      "People can still sign up for these in TeamUp. Cancel them there too.",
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
    h(
      "div",
      { class: "row end" },
      h("button", {
        class: "btn",
        text: c.on ? "Stop copying" : "Start copying",
        onclick: async () => {
          if (
            c.on &&
            !await ask(
              "Stop copying from TeamUp?",
              "What's already here stays, but new signups and cancellations in TeamUp won't show.",
              "Stop copying",
            )
          ) return;
          act(
            () => rpc("coach_set_teamup_copy", { p_on: !c.on }),
            c.on ? "Stopped copying." : "Copying starts within 2 minutes.",
          );
        },
      }),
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
    on ? behindChoice(settings, { act, ask }) : null,
    people,
    h(
      "div",
      { class: "row end" },
      on
        ? h("button", {
          class: "btn",
          text: "Save address",
          onclick: () =>
            act(async () => {
              await rpc("coach_set_teamup_signups", { p_on: true, p_url: address.value });
              delete v.url;
            }, "Address saved."),
        })
        : null,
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

// Everyone signs up in the app, and the app books it in TeamUp (20270107350000_teamup_behind.sql).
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

// The players who sign up and pay here anyway, to try it with a small group before everyone moves.
async function drawPeople(box, act) {
  const list = await rpc("coach_teamup_signups").then((r) => r.here, () => null);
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
