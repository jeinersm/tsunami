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
  const url = await rpc("teamup_signup_url").catch(() => address) || null;
  return teamup(url, address);
}
/** @param {string | null} url @param {string} address */
export function teamup(url, address) {
  return {
    url,
    chip: ["In TeamUp", "blue"],
    // A practice they don't have a spot at. A held spot can't be paid for now, and waitlists have stopped.
    /** @param {{ id: string, label: string, over: boolean, mine: string | null, giveUp: () => void }} p */
    signUp: (p) =>
      h(
        "div",
        { class: "spot" },
        h("div", { class: "eyebrow", text: "Signups" }),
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
          : h("div", { class: "pill", text: "Sign up and pay for this one in TeamUp." }),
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
          p.over ? null : link(url, "Sign up in TeamUp", p.label),
        ),
      ),
    // A spot that came from TeamUp is canceled there, or TeamUp would still hold it.
    cancel: (label) =>
      h(
        "div",
        { class: "msg" },
        h("b", { text: "Can't make it?" }),
        "Cancel in TeamUp, where you signed up, so someone else can play.",
        h("div", { class: "acts" }, link(address, "Cancel in TeamUp", label)),
      ),
    plans: () =>
      h(
        "div",
        { class: "msg", id: "teamup-plans" },
        h("b", { text: "Memberships are in TeamUp" }),
        "Buy or renew yours there. It covers the practices you sign up for in TeamUp.",
        h("div", { class: "acts" }, link(url, "Open TeamUp", "memberships")),
      ),
    // On the sign-in page, above the list of practices.
    visitors: () => h("div", { class: "acts" }, link(url, "Sign up in TeamUp")),
  };
}

/* ----- Setup, for admins ----- */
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
