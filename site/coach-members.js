// @ts-check
// Members directory and detail actions for Club tools. Member rules remain in the database.
import { creditEntries, historyInto } from "./history-view.js?v=__BUILD__";
import { showProblem } from "./problems.js?v=__BUILD__";
import { allRows, client as sb, fn, rpc } from "./supabase-client.js?v=__BUILD__";
import {
  countWord,
  fill,
  h,
  kindsText,
  liveList,
  loading,
  money,
  ms,
  pacificDate,
  plural,
  redrawList,
  reportDayText,
  shortDate,
  usawPrompting,
  usawStatusText,
} from "./view-helpers.js?v=__BUILD__";

// Draws a part of another file once it has loaded; once loaded, draws right away so redraws don't shift the page.
const parts = {
  lifecycle: () => import("./lifecycle.js?v=__BUILD__"),
  "my-picture": () => import("./my-picture.js?v=__BUILD__"),
  "coach-new-players": () => import("./coach-new-players.js?v=__BUILD__"),
};
const loaded = {};
export function later(draw, part = "lifecycle") {
  if (loaded[part]) return h("div", {}, draw(loaded[part]));
  const box = h("div", {});
  parts[part]().then((m) => {
    loaded[part] = m;
    fill(box, draw(m));
  }).catch(() => {});
  return box;
}

// People in a list, by what someone typed. When nobody matches, the ones whose names are spelled almost like it, with
// a line that says so, because opening the wrong person is worse than finding nobody. An email, phone or number that
// matches nobody finds nobody. The code for that loads the first time it is needed, then the list draws again.
/** @type {typeof import("./search-words.js") | null} */
let speller = null;
/** @template T @param {T[]} list @param {string} typed @param {(x: T) => boolean} matches
 * @param {(x: T) => string} name @param {() => void} again @returns {{ found: T[], note: HTMLElement | null }} */
export function findPeople(list, typed, matches, name, again) {
  const found = list.filter(matches);
  if (found.length || !list.length || !typed.trim() || /[@\d]/.test(typed)) return { found, note: null };
  if (speller) {
    const near = speller.almost(typed), words = speller.searchWords;
    const similar = list.filter((x) => near(words(name(x) || "")));
    return { found: similar, note: similar.length ? speller.similarNames() : null };
  }
  import("./search-words.js?v=__BUILD__").then((m) => {
    speller = m;
    again();
  }).catch(() => {});
  return { found, note: null };
}

// Why a discount code, Complimentary or credit was given, for the Treasurer report (grant_reason in the database).
export const GRANT_REASONS = [
  ["scholarship", "Financial aid"],
  ["board_50", "Board member discount"],
  ["coach", "PDC"],
  ["promo", "Promotion"],
  ["other", "Other"],
];
export const grantReasonField = (value, onpick, id) =>
  h(
    "label",
    { class: "f" },
    "Reason (for the Treasurer report)",
    h(
      "select",
      { id, onchange: (e) => onpick(e.target.value) },
      [["", "Not set"], ...GRANT_REASONS].map(([key, text]) =>
        h("option", { value: key, text, selected: key === (value || "") })
      ),
    ),
  );

export function readCoachMembers(days) {
  return allRows(() =>
    sb.rpc("coach_members", { p_days: days || null }).order("last_name").order("first_name").order("id")
  );
}

const memberStatus = (
  m,
) => (!m.can_sign_up
  ? "Blocked"
  : m.complimentary
  ? "Complimentary"
  : m.membership_covers
  ? (m.membership_plan || "Member")
  : "Drop in");
const SOURCE = {
  stripe: "pays through Stripe",
  once: "paid once",
  coach: "given by an admin",
  teamup: "carried over from TeamUp",
};
const CREDIT_KINDS = [["practice", "Practices"], ["bootcamp", "Bootcamps"], ["olympic_club", "Olympic Club"], [
  "event",
  "Events",
]];

export function createCoachMembers({
  act,
  ask,
  modal,
  render,
  toast,
  copyEmails,
  isAdmin,
  tiersEnabled,
  blockedSpots,
  invalidateMembers,
  changeDays,
  openPackRefund,
  openActivity,
}) {
  let query = "", filter = "all";

  function reset() {
    query = "";
    filter = "all";
  }

  function memberFilters(tiers, now) {
    const today = pacificDate(now);
    const f = [
      ["all", "All", () => true],
      ["pending", "Pending", (m) => !m.agreements_ok || !m.first_name],
      [
        "expired",
        "USAWP needs action",
        (m) => !m.usaw_expires || m.usaw_expires < today || usawPrompting(m.usaw_status),
      ],
      ["choose", "USAWP: player to choose", (m) => m.usaw_choice_pending],
      ["staff", "Staff", (m) => m.role === "admin" || m.role === "coach"],
      ["stripe", "Members", (m) => m.membership_covers && !m.complimentary],
      ["comp", "Complimentary", (m) => m.complimentary],
      ["unconfirmed", "Details not confirmed", (m) => !m.profile_confirmed_at],
      ["blocked", "Blocked", (m) => !m.can_sign_up],
    ];
    if (tiersEnabled()) { for (const t of tiers) f.push(["tier:" + t.id, t.name, (m) => m.tier_id === t.id]); }
    return f;
  }
  function memberRows(list, openMember) {
    if (list === null) return loading("Loading members…");
    if (!list.length) return h("div", { class: "empty", text: "Nobody matches. Try part of a name or email." });
    return [
      h("small", { class: "muted", text: plural(list.length, "person").replace("persons", "people") }),
      h(
        "div",
        { class: "list" },
        list.map((m) =>
          h(
            "button",
            { class: "li member", onclick: () => openMember(m) },
            h(
              "div",
              {},
              h("b", { text: (m.first_name + " " + m.last_name).trim() || m.email }),
              h("small", { text: m.email }),
            ),
            h(
              "div",
              { class: "stats" },
              tiersEnabled()
                ? h("span", {
                  class: "chip" + (m.can_sign_up ? m.tier_set ? " blue" : "" : " bad"),
                  text: m.tier_name + (m.tier_set && m.tier_until ? " to " + m.tier_until.slice(5) : ""),
                })
                : h("span", {
                  class: "chip" + (!m.can_sign_up ? " bad" : m.membership_covers ? " blue" : ""),
                  text: memberStatus(m),
                }),
              m.credits_left ? h("span", { class: "chip", text: plural(m.credits_left, "credit") }) : null,
              m.role === "admin"
                ? h("span", { class: "chip blue", text: "Admin" })
                : m.role === "coach"
                ? h("span", { class: "chip blue", text: "PDC" })
                : null,
              !m.agreements_ok ? h("span", { class: "chip warn", text: "Pending" }) : null,
              h("small", {
                text: plural(m.practices, "practice") + " · " + m.cancels + " cancel" + (m.cancels === 1 ? "" : "s") +
                  (m.late_cancels ? " (" + m.late_cancels + " late)" : "") + " · " + plural(m.no_shows, "no-show"),
              }),
            ),
          )
        ),
      ),
    ];
  }
  function view({ members, days, now, tiers }) {
    const filters = /** @type {Array<[string, string, (m: any) => boolean]>} */ (memberFilters(tiers, now));
    const [, , matchesFilter] = filters.find(([key]) => key === filter) || filters[0];
    const matching = () => {
      const text = query.trim().toLowerCase();
      return findPeople(
        members.filter(matchesFilter),
        text,
        (m) =>
          !text ||
          [m.first_name + " " + m.last_name, m.email, m.phone, m.usaw_number].some((x) =>
            x && String(x).toLowerCase().includes(text)
          ),
        (m) => m.first_name + " " + m.last_name,
        () => redrawList("memberlist", draw),
      );
    };
    const draw = () => {
      const { found, note } = members ? matching() : { found: null, note: null };
      return [note, memberRows(found, (m) => memberDetail(m, { days, now, tiers }))];
    };
    return [
      h(
        "section",
        { class: "panel" },
        h("h2", { text: "Members" }),
        h(
          "label",
          { class: "f" },
          "Search",
          h("input", {
            type: "search",
            id: "m_search",
            value: query,
            placeholder: "Name, email, phone or USAWP number",
            oninput: (e) => {
              query = e.target.value;
              redrawList("memberlist", draw);
            },
          }),
        ),
        h(
          "div",
          { class: "filters", role: "group", "aria-label": "Show" },
          filters.map(([k, t]) =>
            h("button", {
              class: "fchip",
              "aria-pressed": filter === k,
              text: t,
              onclick: () => {
                filter = k;
                render();
              },
            })
          ),
        ),
        h(
          "div",
          { class: "row between" },
          h(
            "div",
            { class: "filters", role: "group", "aria-label": "Counts over" },
            [[90, "Last 90 days"], [0, "All time"]].map(([d, t]) =>
              h("button", {
                class: "fchip",
                "aria-pressed": days === d,
                text: t,
                onclick: () => changeDays(d),
              })
            ),
          ),
          h("button", {
            class: "btn sm",
            text: "Copy emails",
            onclick: () => copyEmails(members ? matching().found.map((m) => m.email) : [], "member_emails"),
          }),
        ),
        liveList("memberlist", draw),
      ),
    ];
  }
  // Credits are listed from the database (how many are left is worked out there).
  function creditsBox(m, close) {
    const box = h("div", { class: "list" }, h("small", { class: "muted", text: "Loading credits…" }));
    rpc("coach_member_credits", { p_user: m.id }).then((rows) => {
      fill(
        box,
        ...(rows && rows.length
          ? rows.map((c) =>
            h(
              "div",
              { class: "li" },
              h(
                "div",
                {},
                h("b", { text: c.left_count + " of " + c.granted + " left · " + kindsText(c.kinds) }),
                h("small", {
                  text: [
                    c.note,
                    c.source === "teamup" ? "from TeamUp" : "",
                    c.expires_on ? "use by " + c.expires_on : "",
                  ].filter(Boolean).join(" · "),
                }),
              ),
              c.left_count > 0 && c.source === "pack"
                ? h("button", {
                  class: "btn sm",
                  text: "Refund",
                  onclick: () => {
                    close();
                    openPackRefund({ credit: c.id });
                  },
                })
                : c.left_count > 0
                ? h("button", {
                  class: "btn sm ghost",
                  text: "Take back",
                  onclick: () => {
                    close();
                    invalidateMembers();
                    act(() => rpc("coach_revoke_credits", { p_credit: c.id }), "Unused credits taken back.");
                  },
                })
                : null,
            )
          )
          : [h("small", { class: "muted", text: "No credits." })]),
      );
    }).catch((e) => fill(box, h("small", { class: "muted", text: e.message })));
    return box;
  }
  // 027: the staff-only note about a member (admins write it; players never see it), TeamUp's notes and allergies.
  function staffNoteBox(m) {
    const box = h("div", { class: "staff-note-box" }, h("small", { class: "muted", text: "Loading notes…" }));
    rpc("coach_member_note", { p_user: m.id }).then((n) => {
      const v = { note: (n && n.note) || "" };
      fill(
        box,
        n && n.allergies
          ? h("div", { class: "kv" }, h("span", { text: "Allergies" }), h("b", { text: n.allergies }))
          : null,
        h(
          "label",
          { class: "f" },
          "Staff note (only the PDC and admins see it)",
          h("textarea", {
            id: "sn_note",
            rows: 2,
            maxLength: 4000,
            oninput: (e) => {
              v.note = e.target.value;
            },
          }, v.note),
        ),
        n && n.teamup_note ? h("small", { class: "staff-note", text: "From TeamUp: " + n.teamup_note }) : null,
        h(
          "div",
          { class: "row end" },
          h("button", {
            class: "btn sm",
            text: "Save note",
            onclick: async (e) => {
              e.target.disabled = true;
              try {
                await rpc("coach_set_staff_note", { p_user: m.id, p_note: v.note });
                toast("Staff note saved.");
              } catch (err) {
                toast(err.message, true);
              }
              e.target.disabled = false;
            },
          }),
        ),
      );
    }).catch((e) => fill(box, h("small", { class: "muted", text: e.message })));
    return box;
  }
  // 030: pausing a membership (injury, travel). The database decides what is allowed and moves the end date of
  // memberships it keeps; pause-membership then moves a Stripe subscription's next charge by the same days.
  async function pauseThenBilling(m, call) {
    const r = await call();
    if (r && r.stripe_subscription_id) {
      try {
        await fn("pause-membership", { user_id: m.id });
      } catch (e) {
        throw new Error("Saved, but Stripe's renewal date didn't move: " + e.message);
      }
    }
    return r;
  }
  function memberPauseBox(m, close, today) {
    const box = h("div", { id: "member-pause" }, h("small", { class: "muted", text: "Loading pauses…" }));
    rpc("coach_pauses", { p_user: m.id }).then((list) => {
      const v = { start: "", end: "", note: "" };
      const act2 = (call, msg) => {
        close();
        invalidateMembers();
        act(() => pauseThenBilling(m, call), msg);
      };
      fill(
        box,
        h("h4", { text: "Pause membership" }),
        h("p", {
          class: "muted",
          text:
            "Their membership doesn't cover practices on paused days. The renewal (or end date) moves later by the same number of days. The pause has to start before their next renewal.",
        }),
        list.length
          ? h(
            "div",
            { class: "list" },
            list.map((z) =>
              h(
                "div",
                { class: "li" },
                h(
                  "div",
                  {},
                  h("b", {
                    text: reportDayText(z.starts_on) + " – " + reportDayText(z.ends_on) + " · " +
                      plural(z.shift_days, "day"),
                  }),
                  h("small", { text: z.note || "" }),
                ),
                z.ends_on < today ? null : h("button", {
                  class: "btn sm ghost",
                  text: z.starts_on > today ? "Remove" : "End early",
                  onclick: () =>
                    act2(
                      () => rpc("coach_end_pause", { p_pause: z.id }),
                      z.starts_on > today ? "Pause removed." : "Pause ended. Today is covered again.",
                    ),
                }),
              )
            ),
          )
          : null,
        h(
          "div",
          { class: "row wrap" },
          h(
            "label",
            { class: "f" },
            "First day",
            h("input", {
              id: "pz_start",
              type: "date",
              min: today,
              oninput: (e) => {
                v.start = e.target.value;
              },
            }),
          ),
          h(
            "label",
            { class: "f" },
            "Last day",
            h("input", {
              id: "pz_end",
              type: "date",
              min: today,
              oninput: (e) => {
                v.end = e.target.value;
              },
            }),
          ),
          h("input", {
            id: "pz_note",
            placeholder: "Why (injury, travel…)",
            maxLength: 500,
            oninput: (e) => {
              v.note = e.target.value;
            },
          }),
          h("button", {
            class: "btn sm",
            text: "Pause membership",
            onclick: () => {
              if (!v.start || !v.end) {
                return showProblem("Pick the first and last day.", v.start ? "pz_end" : "pz_start");
              }
              act2(
                () =>
                  rpc("coach_save_pause", { p_user: m.id, p_starts: v.start, p_ends: v.end, p_note: v.note.trim() }),
                (r) =>
                  "Paused for " + plural(r.shift_days, "day") + ". Their renewal moved " + plural(r.shift_days, "day") +
                  " later." +
                  (r.still_booked
                    ? " They still have " + plural(r.still_booked, "spot") +
                      " in that time. Remove them from any they won't come to."
                    : ""),
              );
            },
          }),
        ),
        h("button", {
          class: "btn sm ghost",
          text: "Update billing",
          title: "If the Stripe renewal date didn't move, tap this to try again",
          onclick: () => {
            close();
            act(() => fn("pause-membership", { user_id: m.id }), "Stripe's renewal date is up to date.");
          },
        }),
      );
    }).catch((e) => fill(box, h("small", { class: "muted", text: e.message })));
    return box;
  }
  // 029: a member's account credit, and adding or removing some (with a note, which the player sees).
  function memberCreditBox(m, close, onbalance) {
    const box = h("div", { id: "member-credit" }, h("small", { class: "muted", text: "Loading account credit…" }));
    rpc("coach_account_credit", { p_user: m.id }).then((c) => {
      onbalance(c.balance);
      const v = { amount: "", note: "" };
      const change = (sign) => {
        const cents = Math.round(+v.amount * 100);
        if (!(cents > 0)) return showProblem("Enter an amount.", "ac_amount");
        if (!v.note.trim()) return showProblem("Add a note saying why.", "ac_note");
        close();
        invalidateMembers();
        act(
          () => rpc("coach_change_account_credit", { p_user: m.id, p_cents: sign * cents, p_note: v.note.trim() }),
          (bal) => "Their account credit is now " + money(bal) + ".",
        );
      };
      fill(
        box,
        h("h4", { text: "Account credit " + money(c.balance) }),
        c.teamup_cents ? h("p", { class: "muted", text: money(c.teamup_cents) + " carried over from TeamUp." }) : null,
        c.entries.length ? creditEntries(c) : null,
        h(
          "div",
          { class: "row wrap" },
          h("input", {
            id: "ac_amount",
            type: "number",
            min: "0.01",
            step: "0.01",
            placeholder: "Amount ($)",
            oninput: (e) => {
              v.amount = e.target.value;
            },
          }),
          h("input", {
            id: "ac_note",
            placeholder: "Why (they see this)",
            maxLength: 500,
            oninput: (e) => {
              v.note = e.target.value;
            },
          }),
          h("button", { class: "btn sm", text: "Add credit", onclick: () => change(1) }),
          h("button", { class: "btn sm ghost", text: "Remove credit", onclick: () => change(-1) }),
        ),
      );
    }).catch((e) => fill(box, h("small", { class: "muted", text: e.message })));
    return box;
  }
  // Blocking someone from signing up, with an optional last day. The database also hides other people's names from them.
  function blockFields(m, name, g, close) {
    const save = (blocked, said) => {
      close();
      invalidateMembers();
      act(() => setBlocked(m, blocked, g), said);
    };
    return [
      h("h4", { text: "Signups" }),
      m.can_sign_up ? null : h("p", {
        text: m.tier_until ? "Blocked through " + reportDayText(m.tier_until) + "." : "Blocked until you unblock them.",
      }),
      h(
        "div",
        { class: "grid2" },
        h(
          "label",
          { class: "f" },
          "Reason, for other admins (optional)",
          h("input", {
            id: "block_note",
            value: g.blockNote,
            oninput: (e) => {
              g.blockNote = e.target.value;
            },
          }),
        ),
        h(
          "label",
          { class: "f" },
          "Last day blocked (optional)",
          h("input", {
            id: "block_until",
            type: "date",
            min: pacificDate(Date.now()),
            value: g.blockUntil,
            oninput: (e) => {
              g.blockUntil = e.target.value;
            },
          }),
        ),
      ),
      h(
        "div",
        { class: "row wrap" },
        m.can_sign_up
          ? h("button", {
            class: "btn sm danger",
            text: "Block signups…",
            onclick: () => {
              close();
              askToBlock(m, name, g);
            },
          })
          : [
            h("button", {
              class: "btn sm",
              text: "Save reason and last day",
              onclick: () => save(true, "Saved."),
            }),
            h("button", { class: "btn sm", text: "Unblock", onclick: () => save(false, "Unblocked.") }),
          ],
      ),
    ];
  }
  const setBlocked = (m, blocked, g) =>
    rpc("coach_set_blocked", {
      p_user: m.id,
      p_blocked: blocked,
      p_note: g.blockNote.trim(),
      p_until: (blocked && g.blockUntil) || null,
    });
  // Asks what happens to the spots they hold. Setup decides which answer it starts on, if any.
  async function askToBlock(m, name, g) {
    let held;
    try {
      held = await rpc("coach_spots_held", { p_user: m.id, p_until: g.blockUntil || null });
    } catch (e) {
      return toast(e.message, true);
    }
    const spots = [...held.practices, ...held.tournaments], paid = held.practices.reduce((n, s) => n + s.paid_cents, 0);
    const WAITING = { waitlist: " · on the waitlist", pending: " · not paid yet" };
    const start = blockedSpots();
    let choice = start === "ask" ? "" : start;
    const pick = (value, text, detail) =>
      h(
        "label",
        { class: "check" },
        h("input", {
          type: "radio",
          name: "blocked_spots",
          value,
          checked: choice === value,
          onchange: () => {
            choice = value;
          },
        }),
        h("span", {}, h("b", { text }), h("br"), detail),
      );
    const close = modal([
      h("h3", { text: "Block " + name + "?" }),
      h("p", {
        text: (g.blockUntil ? "Through " + reportDayText(g.blockUntil) + ", they" : "They") +
          " can sign in but can't sign up for anything or see who else is going. The app doesn't tell them, so let them know.",
      }),
      m.membership_source === "stripe"
        ? h("p", { class: "muted", text: "Their membership keeps renewing. Blocking doesn't cancel it." })
        : null,
      spots.length
        ? [
          h("h4", { text: "They hold " + plural(spots.length, "spot") }),
          h(
            "ul",
            { id: "blocked-spots" },
            spots.map((s) => h("li", { text: s.label + (WAITING[s.status] || "") })),
          ),
          h(
            "div",
            { role: "radiogroup", "aria-label": "Their spots" },
            pick(
              "cancel",
              "Cancel and refund",
              (paid ? money(paid) + " goes back to their card. " : "") +
                "Membership practices and credits come back too." +
                (held.tournaments.length ? " A tournament refund follows that tournament's refund rules." : ""),
            ),
            pick("keep", "Let them keep their spots", "You can still remove them from one practice on its roster."),
          ),
        ]
        : h("p", { class: "muted", text: "They hold no spots" + (g.blockUntil ? " through that day." : ".") }),
      h(
        "div",
        { class: "row end" },
        h("button", { class: "btn ghost", "data-dismiss": "true", text: "Go back", onclick: () => close() }),
        h("button", {
          class: "btn danger",
          text: "Block",
          onclick: () => {
            if (spots.length && !choice) return showProblem("Choose what happens to their spots.");
            close();
            invalidateMembers();
            act(
              async () => {
                await setBlocked(m, true, g);
                return choice === "cancel" ? cancelHeld(m.id, held) : "Blocked.";
              },
              (said) => said,
              choice === "cancel" ? { doing: "Canceling their spots…" } : {},
            );
          },
        }),
      ),
    ]);
  }
  // One at a time: each may refund a card. They are blocked by now, so what fails is named and the rest still goes.
  async function cancelHeld(user, { practices, tournaments }) {
    const failed = [], unpaid = [];
    for (const s of practices) {
      try {
        const r = await fn("cancel-signup", { signup_id: s.signup_id, force_refund: true });
        if (s.paid_cents && !r.refunded) unpaid.push(s.label);
      } catch (_) {
        failed.push(s.label);
      }
    }
    for (const t of tournaments) {
      try {
        await rpc("coach_remove_tournament_player", { p_tournament: t.tournament_id, p_user: user });
      } catch (_) {
        failed.push(t.label);
      }
    }
    if (failed.length) {
      throw new Error(
        "They are blocked, but these spots weren't canceled: " + failed.join("; ") +
          ". Remove them from each roster.",
      );
    }
    return "Blocked, and their spots are canceled." +
      (unpaid.length ? " " + plural(unpaid.length, "refund") + " still on the way. Payments shows any that fail." : "");
  }
  // Whether they can book like everyone else while new accounts can't (Setup, "What new accounts can book").
  function clearedField(m, b, close) {
    const WHY = {
      staff: "Cleared: staff.",
      admin: "Cleared by an admin.",
      teamup: "Cleared: they were in TeamUp.",
      before: "Cleared: their account is older than the rule.",
    };
    return [
      h("h4", { text: "Booking" }),
      h("p", {
        class: "muted",
        text: b.rule === "any"
          ? "New accounts can book any practice right now, so this changes nothing yet."
          : WHY[b.why] || (b.rule === "none" ? "Not cleared: can't book yet." : "Not cleared: Saturdays only."),
      }),
      h(
        "label",
        { class: "f" },
        "Cleared to book any practice",
        h(
          "select",
          {
            onchange: (e) => {
              const v = e.target.value;
              close();
              act(
                () => rpc("coach_set_cleared", { p_user: m.id, p_cleared: v === "" ? null : v === "true" }),
                "Saved.",
              );
            },
          },
          [["", "Automatic"], ["true", "Yes"], ["false", "No"]].map(([value, text]) =>
            h("option", { value, text, selected: value === (b.set == null ? "" : String(b.set)) })
          ),
        ),
      ),
    ];
  }
  // Whether they count as a new player and where they stand against the drop-in limit, with an admin's own choice. Also
  // fills in why they have Complimentary.
  function dropinBox(m, g, close) {
    const box = h("div", { id: "member-dropins" });
    rpc("coach_member_standing", { p_user: m.id }).then((r) => {
      const reason = /** @type {HTMLInputElement | null} */ (document.getElementById("comp_reason"));
      if (reason && r.comp_reason && m.complimentary && g.compReason == null) {
        reason.value = g.compReason = r.comp_reason;
      }
      const b = r.booking;
      const booking = b && (b.rule !== "any" || b.set != null) ? clearedField(m, b, close) : [];
      const d = r.dropins;
      if (!d) return fill(box, booking);
      const WHY = {
        lifted: "Not a new player: set by an admin.",
        returning: "Not a new player: they came to practice while the club used TeamUp.",
        member: "No limit: they have had a membership.",
        staff: "No limit for staff.",
      };
      const now = d.set == null ? "" : String(d.set);
      fill(
        box,
        booking,
        h("h4", { text: "New player" }),
        h("p", {
          class: "muted",
          text: (WHY[d.exempt] ||
            "New player: " + d.used + " of " + plural(d.limit, "drop-in practice") + " used.") +
            (d.on ? "" : " The drop-in limit is off."),
        }),
        h(
          "label",
          { class: "f" },
          "Counts as a new player",
          h(
            "select",
            {
              onchange: (e) => {
                const v = e.target.value;
                close();
                act(
                  () => rpc("coach_set_new_player", { p_user: m.id, p_new: v === "" ? null : v === "true" }),
                  "Saved.",
                );
              },
            },
            [["", "Automatic"], ["true", "Yes"], ["false", "No"]].map(([value, text]) =>
              h("option", { value, text, selected: value === now })
            ),
          ),
        ),
      );
    }).catch((e) => fill(box, h("small", { class: "muted", text: e.message })));
    return box;
  }
  // How they agreed to the current USA Water Polo agreement: as a member or on a trial (filled in once it loads).
  function usawAgreedAs(m) {
    const val = h("b", { text: "…" });
    sb.from("agreement_status").select("accepted_version, on_trial").eq("user_id", m.id).eq("kind", "usa_water_polo")
      .then(({ data, error }) => {
        const x = !error && data && data[0];
        val.textContent = error
          ? "—"
          : !x
          ? "Not agreed yet"
          : x.on_trial === true
          ? "Agreed as on a trial"
          : x.on_trial === false
          ? "Agreed as a member"
          : "Agreed (version " + x.accepted_version + ")";
      });
    return h("div", { class: "kv" }, h("span", { text: "USA Water Polo agreement" }), val);
  }
  const memberHistory = (m, box) => historyInto(box, () => rpc("coach_member_history", { p_user: m.id }));
  function memberDetail(m, { days, now, tiers }) {
    const today = pacificDate(now);
    const name = (m.first_name + " " + m.last_name).trim() || m.email;
    const v = { tier: m.tier_set ? m.tier_id : "", until: m.tier_until || "", note: m.tier_note || "" };
    const line = (k, val) => h("div", { class: "kv" }, h("span", { text: k }), h("b", { text: val || "—" }));
    const usaw = m.usaw_number
      ? m.usaw_number + (m.usaw_expires
        ? (m.usaw_expires < today ? " · expired " : " · expires ") + m.usaw_expires
        : " · no expiration date") +
        (m.usaw_status ? " · " + usawStatusText(m.usaw_status, m.usaw_status_as_of) : "")
      : "";
    const plan = m.membership_plan
      ? m.membership_plan + " (" + m.membership_status + ")" +
        (m.membership_renews
          ? (m.membership_ends ? " · ends " : " · renews ") + shortDate(ms(m.membership_renews))
          : "")
      : "";
    const g = {
      note: "",
      count: "1",
      kinds: ["practice"],
      expires: "",
      compNote: m.membership_note || "",
      blockNote: m.tier_note || "",
      blockUntil: (!m.can_sign_up && m.tier_until) || "",
    };
    const usawDue = !m.usaw_expires || m.usaw_expires < today || usawPrompting(m.usaw_status);
    const button = (text, href) => h("a", { class: "btn sm", href, text });
    const emergency = [m.emergency_name, m.emergency_relationship ? "(" + m.emergency_relationship + ")" : ""]
      .filter(Boolean).join(" ");
    const creditText = h("small", { text: plural(m.credits_left, "session credit") });
    const history = h("div", { class: "mhist" });
    // One row of the list under the staff note: what it is, how it stands now, and the rest once it is opened.
    const row = (title, now, body, onopen) =>
      h(
        "details",
        {
          class: "fold",
          ontoggle: (e) => {
            if (e.target === e.currentTarget && e.target.open) onopen?.();
          },
        },
        h("summary", {}, h("span", {}, h("b", { text: title }), now instanceof Node ? now : h("small", { text: now }))),
        h("div", { class: "fold-body" }, body),
      );
    const close = modal([
      h(
        "div",
        { class: "sheet-head" },
        h("h3", { text: name }),
        h("button", { class: "btn sm ghost", text: "Close", onclick: () => close() }),
      ),
      isAdmin() ? later((mod) => mod.memberPhoto(m, name, toast), "my-picture") : null,
      h(
        "div",
        { class: "row wrap" },
        h("span", {
          class: "chip" + (!m.can_sign_up ? " bad" : m.membership_covers ? " blue" : ""),
          text: memberStatus(m),
        }),
        m.agreements_ok ? null : h("span", { class: "chip warn", text: "Agreements not accepted" }),
        usawDue || m.usaw_choice_pending
          ? h("span", {
            class: "chip warn",
            text: m.usaw_choice_pending ? "USAWP: player to choose" : "USAWP needs action",
          })
          : null,
      ),
      h(
        "div",
        { class: "row wrap" },
        m.phone ? [button("Call", "tel:" + m.phone), button("Text", "sms:" + m.phone)] : null,
        button("Email", "mailto:" + m.email),
        h("button", { class: "btn sm", text: "Copy email", onclick: () => copyEmails([m.email]) }),
      ),
      h(
        "div",
        { class: "kvs" },
        line("Phone", m.phone),
        line("Email", m.email),
        h(
          "div",
          { class: "kv" },
          h("span", { text: "Emergency contact" }),
          h(
            "b",
            {},
            emergency || (m.emergency_phone ? "" : "—"),
            " ",
            m.emergency_phone ? h("a", { href: "tel:" + m.emergency_phone, text: m.emergency_phone }) : null,
          ),
        ),
        m.emergency_note ? line("Before you call them", m.emergency_note) : null,
        line("Medical notes", m.medical_notes),
      ),
      staffNoteBox(m),
      h(
        "div",
        {},
        row(
          "Membership",
          !m.membership_plan
            ? "None"
            : m.membership_plan + (m.membership_renews
              ? (m.membership_ends ? ", ends " : ", renews ") + shortDate(ms(m.membership_renews))
              : ""),
          [
            plan
              ? h(
                "div",
                { class: "kvs" },
                line(
                  "Membership",
                  plan + (m.membership_source ? " · " + (SOURCE[m.membership_source] || m.membership_source) : ""),
                ),
              )
              : null,
            isAdmin() && m.membership_plan ? memberPauseBox(m, () => close(), today) : null,
            isAdmin() && m.membership_covers && m.membership_source === "once"
              ? h("button", {
                class: "btn sm ghost",
                text: "End membership",
                onclick: async () => {
                  const sure = await ask(
                    "End this membership?",
                    (m.first_name + " " + m.last_name).trim() + "'s " + m.membership_plan +
                      " membership will end today instead of " +
                      shortDate(ms(m.membership_renews)) +
                      ". This doesn't refund the payment; do that in Payments. They keep the spots they've booked.",
                    "End membership",
                    true,
                  );
                  if (!sure) return;
                  close();
                  invalidateMembers();
                  act(() => rpc("coach_end_membership", { p_user: m.id }), "Membership ended.");
                },
              })
              : null,
            h("h4", { text: "Complimentary" }),
            h("p", {
              class: "muted",
              text: "Free practices, Olympic Club and bootcamps for someone on financial aid. Only admins can give it.",
            }),
            grantReasonField("", (x) => {
              g.compReason = x;
            }, "comp_reason"),
            h(
              "div",
              { class: "row wrap" },
              h("input", {
                id: "comp_note",
                placeholder: "Note (optional)",
                value: g.compNote,
                oninput: (e) => {
                  g.compNote = e.target.value;
                },
              }),
              h("button", {
                class: "btn sm" + (m.complimentary ? " ghost" : ""),
                text: m.complimentary ? "End Complimentary" : "Give Complimentary",
                onclick: () => {
                  close();
                  invalidateMembers();
                  act(
                    () =>
                      rpc("coach_set_complimentary", {
                        p_user: m.id,
                        p_on: !m.complimentary,
                        p_note: g.compNote.trim(),
                        p_grant_reason: g.compReason ?? null,
                      }),
                    m.complimentary ? "Complimentary ended." : "Complimentary given.",
                  );
                },
              }),
              !m.complimentary ? null : h("button", {
                class: "btn sm",
                text: "Save note and reason",
                onclick: () => {
                  close();
                  invalidateMembers();
                  act(() =>
                    rpc("coach_set_complimentary", {
                      p_user: m.id,
                      p_on: true,
                      p_note: g.compNote.trim(),
                      p_grant_reason: g.compReason ?? null,
                    }), "Saved.");
                },
              }),
            ),
          ],
        ),
        row("Credits", creditText, [
          isAdmin()
            ? memberCreditBox(m, () => close(), (cents) => {
              if (cents) creditText.textContent = money(cents) + " account credit, " + creditText.textContent;
            })
            : null,
          h("h4", { text: "Session credits" }),
          h("p", {
            class: "muted",
            text: "Each credit pays for one session of the types you check. Canceling in time gives it back.",
          }),
          creditsBox(m, () => close()),
          h(
            "details",
            {},
            h("summary", { text: "Give credits" }),
            h(
              "div",
              { class: "row wrap" },
              CREDIT_KINDS.map(([k, t]) =>
                h(
                  "label",
                  { class: "check" },
                  h("input", {
                    type: "checkbox",
                    checked: g.kinds.includes(k),
                    onchange: (e) => {
                      g.kinds = e.target.checked ? [...g.kinds, k] : g.kinds.filter((x) => x !== k);
                    },
                  }),
                  h("span", { text: t }),
                )
              ),
            ),
            h(
              "div",
              { class: "grid2" },
              h(
                "label",
                { class: "f" },
                "How many",
                h("input", {
                  type: "number",
                  id: "cr_count",
                  min: 1,
                  value: g.count,
                  oninput: (e) => {
                    g.count = e.target.value;
                  },
                }),
              ),
              h(
                "label",
                { class: "f" },
                "Use by (blank = no end)",
                h("input", {
                  type: "date",
                  id: "cr_expires",
                  oninput: (e) => {
                    g.expires = e.target.value;
                  },
                }),
              ),
            ),
            h(
              "label",
              { class: "f" },
              "Note",
              h("input", {
                id: "cr_note",
                oninput: (e) => {
                  g.note = e.target.value;
                },
              }),
            ),
            grantReasonField("", (x) => {
              g.creditReason = x;
            }, "cr_reason"),
            h(
              "div",
              { class: "row end" },
              h("button", {
                class: "btn sm",
                text: "Give credits",
                onclick: () => {
                  if (!g.kinds.length) {
                    showProblem("Check what the credits pay for.");
                    return;
                  }
                  close();
                  invalidateMembers();
                  act(() =>
                    rpc("coach_grant_credits", {
                      p_user: m.id,
                      p_kinds: g.kinds,
                      p_count: Math.round(+g.count || 0),
                      p_expires: g.expires || null,
                      p_note: g.note.trim(),
                      p_grant_reason: g.creditReason || null,
                    }), "Credits given.");
                },
              }),
            ),
          ),
        ]),
        row(
          "Practice and payment history",
          plural(m.practices, "practice") + (days ? " in the last 90 days" : " in all"),
          [
            h(
              "div",
              { class: "kvs" },
              line(
                days ? "Last 90 days" : "All time",
                plural(m.practices, "practice") + " · " + m.cancels + " canceled (" + m.late_cancels + " late) · " +
                  plural(m.no_shows, "no-show"),
              ),
              line("Last practice", m.last_practice ? shortDate(ms(m.last_practice)) : ""),
            ),
            history,
          ],
          () => history.childNodes.length || memberHistory(m, history),
        ),
        row(
          "Profile",
          m.profile_confirmed_at ? "Confirmed " + shortDate(ms(m.profile_confirmed_at)) : "Not confirmed yet",
          h(
            "div",
            { class: "kvs" },
            line("Pronouns", m.pronouns),
            line("Gender", m.gender),
            line(
              "Birthday",
              m.birthday ? m.birthday + (m.age_dec31 != null ? " · " + m.age_dec31 + " on Dec 31" : "") : "",
            ),
            line(
              "Address",
              [
                m.address_line1,
                m.address_line2,
                m.city,
                [m.region, m.postcode].filter(Boolean).join(" "),
                m.country && m.country !== "United States" ? m.country : "",
              ].filter(Boolean).join(", "),
            ),
            line(
              "Signs in with",
              m.sign_in === "google" ? "Google" : m.sign_in === "email" ? "Email and password" : m.sign_in,
            ),
            line("Joined", shortDate(ms(m.created_at))),
          ),
        ),
        row(
          "USA Water Polo and agreements",
          (!m.usaw_number
            ? "No USA Water Polo number"
            : !m.usaw_expires
            ? "No expiration date"
            : (m.usaw_expires < today ? "Expired " : "Expires ") + shortDate(ms(m.usaw_expires + "T20:00:00Z"))) +
            (m.agreements_ok ? ", agreements up to date" : ", agreements not accepted"),
          h(
            "div",
            { class: "kvs" },
            line("USA Water Polo", usaw),
            m.usaw_choice_pending
              ? h("small", {
                class: "muted",
                text: "USA Water Polo: " + countWord(m.usaw_choice_count) +
                  " memberships, waiting for the player to choose",
              })
              : null,
            line("Agreements", m.agreements_ok ? "Up to date" : "Not accepted yet"),
            usawAgreedAs(m),
          ),
        ),
        row(
          "Sign-up access",
          (m.can_sign_up
            ? "Can sign up"
            : "Blocked" + (m.tier_until ? " through " + reportDayText(m.tier_until) : "")) +
            (tiersEnabled() && m.can_sign_up ? ", " + m.tier_name + " tier" : ""),
          [
            dropinBox(m, g, () => close()),
            ...blockFields(m, name, g, () => close()),
            tiersEnabled() ? h("h4", { text: "Tier" }) : null,
            tiersEnabled()
              ? h("p", {
                class: "muted",
                text: "Tiers set who can sign up and who can sign up early. They don't change prices.",
              })
              : null,
            !tiersEnabled() ? null : h(
              "div",
              { class: "grid2" },
              h(
                "label",
                { class: "f" },
                "Tier",
                h(
                  "select",
                  {
                    id: "t_tier",
                    onchange: (e) => {
                      v.tier = e.target.value;
                    },
                  },
                  h("option", {
                    value: "",
                    text: "Automatic (now " + (m.tier_set ? "set by an admin" : m.tier_name) + ")",
                    selected: !v.tier,
                  }),
                  tiers.map((t) => h("option", { value: t.id, text: t.name, selected: v.tier === t.id })),
                ),
              ),
              h(
                "label",
                { class: "f" },
                "Until (blank = no end)",
                h("input", {
                  type: "date",
                  id: "t_until",
                  value: v.until,
                  oninput: (e) => {
                    v.until = e.target.value;
                  },
                }),
              ),
            ),
            tiersEnabled()
              ? h(
                "label",
                { class: "f" },
                "Note for other admins",
                h("input", {
                  id: "t_note",
                  value: v.note,
                  oninput: (e) => {
                    v.note = e.target.value;
                  },
                }),
              )
              : null,
            tiersEnabled()
              ? h(
                "div",
                { class: "row end" },
                h("button", {
                  class: "btn primary",
                  text: "Save tier",
                  onclick: () => {
                    close();
                    invalidateMembers();
                    act(() =>
                      rpc("coach_set_tier", {
                        p_user: m.id,
                        p_tier: v.tier || null,
                        p_until: v.tier && v.until ? v.until : null,
                        p_note: v.note.trim(),
                      }), "Tier saved.");
                  },
                }),
              )
              : null,
          ],
        ),
        row(
          "Staff access",
          m.role === "admin" ? "Admin" : m.role === "coach" ? "PDC" : "Player, no staff access",
          [
            h(
              "label",
              { class: "f" },
              "What they can use",
              h(
                "select",
                {
                  id: "m_role",
                  "aria-label": "Staff access for " + name,
                  onchange: async (e) => {
                    const from = m.role || "player", to = e.target.value;
                    if (to === from) return;
                    const say = {
                      admin: [
                        "Make " + name + " an admin?",
                        "Admins can do everything: see everyone's details, refund payments, change prices and practices, and set staff access.",
                        "Make admin",
                      ],
                      coach: [
                        "Give " + name + " PDC access?",
                        "This is for the Player Development Committee (PDC). They see rosters with phone, emergency contact and medical notes, check people in and see attendance. They can also run tournaments and report a pool closure. They can't see payments or change practices.",
                        "Give access",
                      ],
                      player: [
                        "Remove staff access from " + name + "?",
                        "They keep their account and signups.",
                        "Remove access",
                      ],
                    }[to];
                    if (!(await ask(say[0], say[1], say[2], to === "player"))) {
                      e.target.value = from;
                      return;
                    }
                    close();
                    invalidateMembers();
                    act(
                      () => rpc("coach_set_role", { p_email: m.email, p_role: to }),
                      to === "player"
                        ? "Staff access removed."
                        : "Done. They see their tools after a refresh and two-step sign-in.",
                    );
                  },
                },
                [["player", "Player"], ["coach", "PDC (attendance)"], ["admin", "Admin (everything)"]].map(([v, t]) =>
                  h("option", { value: v, text: t, selected: (m.role || "player") === v })
                ),
              ),
            ),
            h(
              "div",
              { class: "row" },
              h("a", {
                href: "#coach/reports",
                class: "btn sm ghost",
                text: "What was changed for " + (m.first_name || "them"),
                onclick: () => {
                  close();
                  openActivity(m.id, name);
                },
              }),
            ),
          ],
        ),
      ),
    ]);
  }

  return { view, reset };
}
